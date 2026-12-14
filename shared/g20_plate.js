'use strict';
// G20 developer prototype, straight RGBA. No Canvas, browser or external library on the target.
const zlib = require('zlib');
const source = require('./hud_data');
const W = 1920, PLATE_H = 646, H = 660, BYTES = W * H * 4;
const PLATE_BYTES = W * PLATE_H * 4;
const textRaster = require('./hud_text');
const paintIcon = require('./icons').paintIcon;
const finite = v => typeof v === 'number' && isFinite(v);
function unpack(s, len) {
    const b = zlib.inflateSync(Buffer.from(s, 'base64'));
    if (b.length !== len) throw Error('G20 invalid image length');
    return b;
}
const { mapAlpha } = require('./g20_matte');
function viewport(r) {
    if(r.w!==1088||r.h!==480)throw Error('G20 map dimensions');
    r.src_w=1088;r.src_h=480;r.src_x=0;r.src_y=0;
    return r;
}
function markName(h) {
    const opt=h.setting('g20Mark');
    if(opt==='modell')return h.setting('badge')==='318i'&&h.setting('badgeBMW')===true?'bmw318i':'318i';
    return ['titan','graphit','klar','aus'].indexOf(opt)>=0?opt:'titan';
}
// Straight alpha source-over, for legible numerals over the source image.
function ink(b,o,opacity,gray){
    const base=b[o+3]*(1-opacity/255),sum=base+opacity;
    for(let k=0;k<3;k++)b[o+k]=Math.round((b[o+k]*base+gray*opacity)/sum);
    b[o+3]=Math.round(sum)
}
function applyMark(pix,mark,name) {
    if(name==='aus')return;
    if(!mark || mark.x<0||mark.y<150||mark.x+mark.w>W||mark.y+mark.h>H)throw Error('G20 badge');
    const buf=unpack(mark.buf[name],mark.w*mark.h*4);
    for(let i=0;i<buf.length/4;i++){
        const o=((mark.y+Math.floor(i/mark.w))*W+mark.x+i%mark.w)*4;
        // The map is on the layer beneath the plate. A fully transparent plate pixel
        // still needs to accept opaque and anti-aliased parts of the badge above it.
        const fg=buf[4*i+3];
        if(!fg)continue;
        const bg=pix[o+3]*(1-fg/255),sum=fg+bg;
        for(let k=0;k<3;k++)pix[o+k]=Math.round((buf[4*i+k]*fg+pix[o+k]*bg)/sum);
        pix[o+3]=Math.round(sum);
    }
}
// Keep only the last map aperture. Drive modes often share its entire
// geometry, so there is no need to re-evaluate a half-million curves.
let aperture;
function windowMask(pix,r,plan){
    const key=JSON.stringify([plan.hole,plan.profile]);
    if(!aperture||aperture.key!==key){
        const mask=Buffer.alloc(r.w*r.h);
        for(let y=0;y<r.h;y++)for(let x=0;x<r.w;x++)mask[y*r.w+x]=mapAlpha(x+r.x,y+r.y,plan);
        aperture={key,mask};
    }
    const mask=aperture.mask;
    for(let y=0;y<r.h;y++){
        let o=4*((y+r.y)*W+r.x)+3;
        for(let x=0;x<r.w;x++,o+=4){
            const alpha=mask[y*r.w+x];
            if(alpha)pix[o]=Math.round(pix[o]*(255-alpha)/255);
        }
    }
}

function inkOutline(b,offset,mask,w,h,pitch) {
    // Limit contrast treatment to a narrow glyph contour.
    for(let i=0;i<mask.length;i++)if(mask[i]){
        const x=i%w,y=Math.floor(i/w);
        ink(b,offset+4*(y*pitch+x),mask[i],12)
    }
}
function load(host, x) {
    const w = x.w;
    if (!/^g20_(m_fi|(comfort|eco|sport|plus|ecoindividual|sportindividual|comfortpower)_(drive|focus|gallery|reduziert))$/.test(w.asset) ||
        w.w !== W || w.h !== H || w.x !== 0 || w.y !== 0 || w.own !== true) throw Error('G20 invalid geometry');
    const spec = source.json('g20/' + w.asset + '.json');
    if (spec.id !== w.asset) throw Error('G20 plate unavailable');
    const view=host.setting('g20View')||'map';
    const live=!!(w.hole&&(view==='map'||view==='dash')&&host.setting('mapUp')===true);
    const map=view!=='map'||live;
    const pix = Buffer.alloc(BYTES);
    unpack(map && spec.mapBase || spec.rgba, PLATE_BYTES).copy(pix);
    extendWings(pix,w.asset);
    finishScales(pix,w.asset);
    // The original artwork includes a static mode caption. Always clear it, even in OEM mode.
    if (w.asset !== 'g20_m_fi') eraseDesignMode(pix);
    if (live) {
        const r = host.mapRect;
        if (!r || r.x < 0 || r.y < 0 || r.x+r.w > W || r.y+r.h > PLATE_H) throw Error('G20 map geometry');
        if([r.x,r.y,r.w,r.h].join(',')!==spec.plan.hole.join(','))throw Error('G20 map mismatch');
        windowMask(pix,r,spec.plan);
    }
    const style=markName(host);
    applyMark(pix,map?spec.mark.nav:spec.mark.idle,style);
    const a = map && spec.mapSpeed ? spec.mapSpeed : spec.speed;
    const unit = unpack(spec.unit,160*56);
    if(map)inkOutline(pix,4*((a.y+(a.h>>1))*W+a.x-80),unpack(spec.unitEdge,160*56),160,56,W);
    for(let i=0;i<unit.length;i++){
        const off = 4*((a.y+(a.h>>1)+Math.floor(i/160))*W+a.x-80+(i%160));
        if(unit[i])ink(pix,off,unit[i],245);
    }
    const glyphs = a.glyphs.map(item => ({ w:item.w, mask:unpack(item.data, item.w*a.h),edge:map?unpack(item.edge,item.w*a.h):null }));
    let shift=null;
    if(spec.shift && (map||!/_focus$/.test(w.asset))){
        const g=spec.shift,atlas={};
        for(const letter in g.glyphs){
            const item=g.glyphs[letter],length=g.h*item.w;
            atlas[letter]={w:item.w,mask:unpack(item.data,length),edge:map?unpack(item.edge,length):null}
        }
        shift={pix,a:g,glyphs:atlas,showDNumber:spec.showDNumber,tone:palette(w.asset,true)[1]};
    }
    const lower=host.setting('g20NativeStrip')===true?null:makeSill(pix,w.asset);
    return { pix, lower, tone:palette(w.asset,false)[1], asset:w.asset, a, map, live, view, style, glyphs, shift, rails:spec.rails, last:[], value:null, blank:false, started:false, readoutKey:null, readoutAt:0 };
}
function pos(axis, v) {
    if (!finite(v) || v < 0) return null;
    let i = 1;
    while (i < axis.length-1 && v > axis[i][0]) i++;
    const p = axis[i-1], q = axis[i];
    return Math.round(p[1] + (q[1]-p[1])*Math.max(0, Math.min(1, (v-p[0])/(q[0]-p[0]))));
}
function box(base, x, y, w, h) {
    const buf = Buffer.allocUnsafe(w*h*4);
    for (let row=0; row<h; row++) {
        const offset = ((y+row)*W+x)*4;
        base.copy(buf,row*w*4,offset,offset+w*4);
    }
    return {rect:{x,y,w,h},buf};
}
function eraseDesignMode(pix) {
    const l=826,r=1094;
    for(let y=600;y<637;y++){
        const a=4*(y*W+l-1),b=4*(y*W+r);
        for(let x=l;x<r;x++){
            const o=4*(y*W+x),t=(x-l+1)/(r-l+1);
            for(let k=0;k<3;k++)pix[o+k]=Math.round(pix[a+k]*(1-t)+pix[b+k]*t);
        }
    }
}
// Logical 1920x720 layout, four non-overlapping physical images. Never place
// a layer over BMW's gear slot (1380..1459), belt, or lower centre message.
const STRIPS = [
    {id:'g20Left', x:0, w:570},
    {id:'g20Mode', x:1120, w:260},
    {id:'g20Right',x:1460, w:460}
];
function splitLayers(shown,host){
    const i=shown.findIndex(w=>w.type==='g20plate' && w.id==='g20');
    if(i<0)return;
    const plate=shown[i];
    if(plate.w!==W || plate.h!==720 || plate.x!==0 || plate.y!==0)throw Error('G20 panel geometry');
    const strips=host.setting('g20NativeStrip')===true ? [] : STRIPS.map(s=>Object.assign({
        type:'g20strip',own:true,y:H,h:720-H,class:plate.class,z:plate.z,conn:plate.conn
    },s));
    // The plate paints the strip images. Create their handles first.
    shown.splice(i,1,...strips,Object.assign({},plate,{h:H}),
        {id:'g20Wings',type:'g20wings',class:plate.class,conn:plate.conn,x:0,y:0,w:W,h:H,z:plate.z+1});

}
function clearStrips(host){
    STRIPS.forEach(s=>{
        const widget=host.widgets.get(s.id);
        if(widget)host._blit(widget,null,Buffer.alloc(s.w*(720-H)*4));
    });
}
function readouts(host,d,now){
    if(host.setting('g20NativeStrip')===true || d.demo)return {enabled:false};
    const valid=(v,min,max)=>finite(v)&&v>=min&&v<=max;
    const pct=valid(host.fuelObd,0,100)&&finite(host.fuelObdAt)&&host.fuelObdAt>0&&
        now>=host.fuelObdAt&&now-host.fuelObdAt<60000 ? host.fuelObd : null;
    // Do not turn the generic X3 tank capacity into a G20 fuel percentage.
    const litres=valid(host.fuelL,0,100)?Math.round(host.fuelL):null;
    const range=valid(host.rangeKm,0,4094)?Math.round(host.rangeKm):null;
    const ambient=valid(host.ambient,-60,70)?host.ambient:null;
    const oil=valid(d.oil,-48,200)?Math.round(d.oil):null;
    const fahrenheit=!!(host._us&&host._us('temp'));
    const token=k=>host._token?host._token(k):'';
    const time=token('time'),ampm=token('ampm'),mode=token('mode');
    const clock=/^([01]?\d|2[0-3]):[0-5]\d$/.test(time)?time:'';
    const actual=/^(ADAPTIVE|COMFORT|ECO PRO( INDIVIDUAL)?|SPORT( PLUS| INDIVIDUAL)?)$/.test(mode)?mode:'';
    const warn=host.setting('warnOil');
    return {enabled:true,pct,litres,range,ambient,oil,fahrenheit,clock,
        ampm:/^(AM|PM)$/.test(ampm)?ampm:'',mode:actual,hot:oil!==null&&finite(warn)&&warn>0&&oil>=warn};
}
const WHITE=[245,247,250],DIM=[185,195,206],AMBER=[255,168,58],RED=[255,65,58];
function fill(part,x,y,w,h,color){
    const pitch=part.rect.w,b=part.buf;
    const rgba=(0xff000000|(color[2]<<16)|(color[1]<<8)|color[0])>>>0;
    for(let j=y;j<y+h;j++){
        let o=4*(pitch*j+x);
        for(let i=0;i<w;i++,o+=4)b.writeUInt32LE(rgba,o);
    }
}
function overlay(part,x,y,w,h,src){
    const b=part.buf;
    for(let j=0;j<h;j++)for(let i=0;i<w;i++){
        const s=4*(j*w+i),alpha=src[s+3];
        if(!alpha)continue;
        const o=4*((y+j)*part.rect.w+x+i);
        for(let k=0;k<3;k++)b[o+k]=Math.round((b[o+k]*(255-alpha)+src[s+k]*alpha)/255);
        b[o+3]=255;
    }
}
function label(part,x,y,w,h,s,font,color){
    overlay(part,x,y,w,h,textRaster.drawText(w,h,s,{font,color:color.concat(255),align:'center'}));
}
function icon(part,x,y,type,color){
    overlay(part,x,y,34,34,paintIcon(type,34,34,color));
}
// Slanted, lightly bevelled tracks. Oil uses the same 50..150 C span as Sport.
function track(part,x,y,w,t,oil,low){
    const n=Math.round(Math.max(0,Math.min(1,t))*(w-1));
    for(let j=0;j<10;j++){
        const left=x+Math.round((oil?1:-1)*(j-4)*0.82);
        for(let i=0;i<w;i++){
            const u=i/w,sep=i<4||i>=w-4||(!oil&&Math.abs(i-w/2)<3);
            let col;
            if(sep)col=DIM;
            else if(oil){
                const cold=Math.max(0,1-u*2.7),hot=Math.max(0,(u-.62)/.38);
                col=Math.abs(i-n)<5?WHITE:[42+207*hot,48+107*cold-14*hot,59+180*cold-18*hot];
            }else col=i<n?(low?AMBER:WHITE):[54,61,73];
            const o=4*((y+j)*part.rect.w+left+i),light=j===0?1.13:1-j*.024;
            for(let k=0;k<3;k++)part.buf[o+k]=Math.min(255,Math.round(col[k]*light));
            part.buf[o+3]=255;
        }
    }
}
// Continue the instrument paint through y=646 down to the physical edge.
// Split only at BMW's native windows, shading to black before each cut.
// Palette pairs are the deep reflection and the bright edge of the bevel.
const SPORT=[[116,13,66],[255,82,28]], ECO=[[4,63,103],[24,223,203]],
      COMFORT=[[17,40,132],[55,163,255]];
function palette(asset,right){
    if(asset==='g20_m_fi')return right?SPORT:COMFORT;
    return /^g20_(sport|plus)/.test(asset)?SPORT:/^g20_eco/.test(asset)?ECO:COMFORT;
}
function sat(t){return Math.max(0,Math.min(1,t));}
function ease(t){t=sat(t);return t*t*(3-2*t);}
function crease(x){
    return 637+Math.min(14,Math.max(0,(x-195)*.19))-5*ease((x-435)/305);
}
let reflectionMask;
function buildReflection(){
    const weights=Buffer.alloc(W*152*2);
    // Two slim swept wings, with a continuous highlight across the mode caption.
    for(let x=0;x<W;x++){
        const right=x>=960,u=right?1919-x:x;
        const ridge=crease(u);
        const flare=.54+.46*ease(1-Math.abs(u-238)/380);
        const wing=ease(((right?460:570)-u)/100);
        const tail=right?ease((u-540)/95)*ease((800-u)/94):0;
        const tint=wing+.41*tail;
        const centre=.56*ease((u-630)/280);
        const intensity=.58+.42*ease(1-Math.abs(u-311)/365);
        for(let y=568;y<720;y++){
            const d=y-ridge,dist=Math.abs(d);
            const base=(.29+.14*ease((y-630)/88)) * tint * ease((y-570)/92)*intensity;
            const edge=flare*(.53*ease(1-dist/2.1)+.16*ease(1-dist/10)+.14*ease(1-dist/44));
            const taper=ease((y-646)/14);
            const rim=edge*((.49+.51*wing+centre)*(1-taper)+tint*taper);
            const floor=tint*intensity*(.115+.07*ease((y-666)/54))*ease((y-622)/65);
            const fold=tint*.065*ease(1-Math.abs(u+1.6*(y-660)-342)/38)*ease((y-632)/40);
            const i=2*((y-568)*W+x);
            weights[i]=Math.round(510*base);
            weights[i+1]=Math.min(255,Math.round(255*(rim+floor+fold)));
        }
    }
    return weights;
}
function makeSill(pix,asset){
    const mask=reflectionMask||(reflectionMask=buildReflection());
    const lower=Buffer.alloc(W*60*4),l=palette(asset,false),r=palette(asset,true);
    for(let y=568;y<720;y++){
        const buffer=y<660?pix:lower;
        let offset=(y<660?y:y-660)*W*4,i=(y-568)*W*2;
        for(let x=0;x<W;x++,offset+=4,i+=2){
            if(y<646&&!buffer[offset+3])continue;
            const c=x<960?l:r,base=mask[i]/510,rim=mask[i+1]/255;
            for(let k=0;k<3;k++){
                const v=base*c[0][k]+rim*c[1][k];
                const old=buffer[offset+k];
                buffer[offset+k]=Math.min(255,old+Math.round(v*(1-old/255)));
            }
            if(y>=646)buffer[offset+3]=255;
        }
    }
    return lower;
}
function underlay(q,p,x,width){
    const stride=q.rect.w;
    for(let y=0;y<60;y++){
        const src=((y*W)+q.origin+x)*4;
        p.lower.copy(q.buf,(y*stride+x)*4,src,src+4*width);
    }
}

function strip(w,origin){
    return {origin,rect:{w,h:60},buf:Buffer.alloc(w*60*4)};
}
// The small readouts use the same outlines as the speedometer. Average the
// source coverage once per size and plate so the strokes survive downsampling.
function smallDigit(p,ch,h){
    const cache=p.numbers||(p.numbers={}),key=ch+h;
    if(cache[key])return cache[key];
    const g=p.glyphs[ch],w=g?Math.round(.64*h):Math.ceil(h*('+-'.includes(ch) ? .64 : .19));
    const a=Buffer.alloc(w*h);
    if(g){
        let l=g.w,r=0,t=p.a.h,b=0;
        for(let i=0;i<g.mask.length;i++)if(g.mask[i]>10){
            const x=i%g.w,y=Math.floor(i/g.w);
            l=Math.min(l,x);r=Math.max(r,x);t=Math.min(t,y);b=Math.max(b,y);
        }
        const span=ch==='1'?Math.round(w*.57):w,dx=Math.floor((w-span)/2);
        for(let i=0;i<span*h;i++){
            const x=i%span,y=Math.floor(i/span);
            let sum=0;
            for(let j=0;j<5;j++)for(let k=0;k<5;k++){
                const v=t+Math.floor((y+(j+.5)/5)*(b-t+1)/h);
                const u=l+Math.floor((x+(k+.5)/5)*(r-l+1)/span);
                sum+=g.mask[v*g.w+u];
            }
            a[y*w+x+dx]=Math.min(255,Math.round(sum*1.14/25));
        }
    }else{
        const stroke=Math.max(2,Math.round(h*.115));
        for(let y=0;y<h;y++)for(let x=0;x<w;x++){
            const u=Math.abs(x+.5-w/2),v=Math.abs(y+.5-h/2);
            const d=ch===':'?Math.abs(v-h*.223):h-y-.5-w/2;
            if(ch==='.'||ch===':')a[y*w+x]=Math.round(255*sat(w*.51+.5-Math.sqrt(u*u+d*d)));
            else if(v<stroke/2+.1||ch==='+'&&u<stroke/2+.1&&v<w/2)a[y*w+x]=255;
        }
    }
    return cache[key]={a,w};
}
function figures(q,p,cx,y,text,height,col,align){
    const s=String(text).replace(/−/g,'-');
    if(!/^[0-9+.:\-]+$/.test(s))return;
    const run=s.split('').map(ch=>smallDigit(p,ch,height)),gap=Math.round(height*.115);
    const width=run.reduce((n,g)=>n+g.w+gap,0)-gap;
    let x=Math.round(cx-(align==='left'?0:align==='right'?width:width/2));
    run.forEach(g=>{
        for(let i=0;i<g.a.length;i++)if(g.a[i])blend(q,x+i%g.w,y+Math.floor(i/g.w),col,g.a[i]/255);
        x+=g.w+gap;
    });
}
// A cool white face with a subtle reflection from the current mode at its
// foot. Retain the supplied scale geometry, including the redline colours.
function finishScales(pix,asset){
    if(/gallery|reduziert/.test(asset))return;
    const m=asset==='g20_m_fi', sport=/^g20_(sport|plus)/.test(asset);
    const left=m?[216,175,132,91,126,161,194,228,263]:sport?[417,363,309,265,299,342,385,421]:[412,357,294,235,259,306,354,394];
    const right=m?[1688,1728,1770,1810,1778,1743,1708,1675,1640]:sport?[1494,1556,1613,1662,1614,1570,1525,1458]:[1516,1580,1650,1710,1661,1616,1564,1511];
    const rows=m?[138,192,246,300,354,408,462,516,570]:[91,153,222,295,375,455,530,605];
    [left,right].forEach((xs,side)=>{
        const tint=palette(asset,!!side)[1];
        const radius=m?14:18;
        xs.forEach((cx,j)=>{
            const w=side?28:j<4?39:28;
            for(let y=-radius;y<=radius;y++){
                const k=.23*ease((y+6)/(radius+5))*ease((radius-y)/4);
                for(let x=cx-w;x<cx+w;x++){
                    const i=4*((rows[j]+y)*W+x);
                    if(pix[i]<116||pix[i+1]<116||pix[i+2]<116)continue;
                    const v=Math.max(pix[i],pix[i+1],pix[i+2]);
                    if(v-Math.min(pix[i],pix[i+1],pix[i+2])>30)continue;
                    const light=Math.min(255,v*(1+.09*ease((radius-Math.abs(y))/4)));
                    for(let c=0;c<3;c++)pix[i+c]=Math.round(light*(1-k*(1-tint[c]/255)));
                }
            }
        });
    });
}
function leftSide(r,bridge,p){
    const q=strip(570,0),fuel=r.pct!==null||r.litres!==null;
    const low=r.pct!==null&&r.pct<=12;
    // Do not discard the clock, range or fuel reading when a different signal is absent.
    if(r.range!==null){
        underlay(q,p,0,316);
        icon(q,15,13,'fuel',low?AMBER:WHITE);
        const v=String(r.range),width=v.length*21-3;
        const start=166-Math.round((width+41)/2);
        figures(q,p,start,3,v,28,WHITE,'left');
        label(q,start+width+4,4,43,32,'km','m_tiny',DIM);
        if(r.pct!==null){
            figures(q,p,59,38,'0',17,DIM);
            track(q,80,40,180,r.pct/100,false,low);
            figures(q,p,280,38,'1',17,DIM);
        }else if(fuel)label(q,60,32,214,27,r.litres+' L','head',WHITE);
    }else if(fuel){
        // No validated range. Leave the BMW range visible below the plate.
        if(r.pct!==null)track(bridge,80,2,180,r.pct/100,false,low);
    }
    if(r.clock){
        underlay(q,p,316,254);
        figures(q,p,r.ampm?403:434,15,r.clock,30,WHITE);
        if(r.ampm)label(q,486,21,52,24,r.ampm,'m_label',DIM);
    }
    return q;
}
function rightSide(r,p){
    const q=strip(460,1460),unit=r.fahrenheit?'°F':'°C';
    const degrees=v=>r.fahrenheit?v*9/5+32:v;
    if(r.ambient!==null){
        underlay(q,p,0,202);
        const value=degrees(r.ambient),s=(value>0?'+':'')+value.toFixed(1);
        const width=(s.length-1)*21+6,start=99-Math.round((width+34)/2);
        figures(q,p,start,16,s,28,WHITE,'left');
        label(q,start+width+2,18,40,32,unit,'m_tiny',WHITE);
    }
    if(r.oil!==null){
        underlay(q,p,202,258);
        const color=r.hot?RED:WHITE;
        const text=String(Math.round(degrees(r.oil)));
        const edge=302+Math.round((text.length*19-33)/2);
        figures(q,p,edge,4,text,25,color,'right');
        label(q,edge+3,2,36,32,unit,'m_tiny',color);
        track(q,212,40,180,(r.oil-50)/100,true,false);
        icon(q,410,13,'oilcan',color);
    }
    return q;
}
// The templates had an X3 hood crop and an open 56px column on either
// side. Paint through to both physical G20 edges before applying the map
// mask. The top middle (camera and telltales) stays exactly as supplied.
function extendWings(pix,asset){
    for(let side=0;side<2;side++){
        const rgb=palette(asset,side)[1];
        for(let y=0;y<PLATE_H;y++){
            const light=ease((y-116)/275)*ease((646-y)/100);
            const band=17+Math.abs(325-y)*.51;
            const width=y<150?730:234;
            for(let u=0;u<width;u++){
                const i=4*(W*y+(side?W-1-u:u));
                if(!pix[i+3])pix.writeUInt32LE(0xff000000,i);
                else pix[i+3]=255;
                if(u>=234||!light)continue;
                const f=light*ease(1-u/234)*(.098+.10*ease(1-Math.abs(u-band)/84));
                for(let k=0;k<3;k++){
                    const c=pix[i+k];
                    pix[i+k]=c+Math.round((255-c)*f*rgb[k]/255);
                }
            }
        }
    }
}
function updateReadouts(host,p,r,parts){
    const left=host.widgets.get('g20Left'),right=host.widgets.get('g20Right'),mode=host.widgets.get('g20Mode');
    const bridge=box(p.pix,0,PLATE_H,W,H-PLATE_H);
    const edgeL=box(p.pix,0,385,56,209),edgeR=box(p.pix,W-56,385,56,209);
    const caption=box(p.pix,818,600,284,38);
    if(!r.enabled)clearStrips(host);
    else{
        // The bridge and the side panels share the same continuous gradient.
        if(left){
            const q=leftSide(r,bridge,p);
            host._blit(left,null,q.buf);
        }
        if(right){
            host._blit(right,null,rightSide(r,p).buf);
        }
        if(mode){
            const q=strip(260,1120);
            if(r.mode){
                const col=/^SPORT/.test(r.mode)?[255,102,72]:/^ECO/.test(r.mode)?[91,208,239]:WHITE;
                label(caption,0,4,284,30,r.mode,'s_unit',col);
                underlay(q,p,0,260);
            }
            host._blit(mode,null,q.buf);
        }
    }
    // Fall back to the original gauge only if we cannot display a real reading.
    if(!r.enabled||(r.pct===null&&(r.range===null||r.litres===null)))edgeL.buf.fill(0);
    if(!r.enabled||r.oil===null)edgeR.buf.fill(0);
    parts.push(bridge,edgeL,edgeR,caption);
}
function stageString(d,host,showDNumber){
    // No inference from rpm, driving mode or speed. The OEM status line stays visible.
    if(!d)return '';
    const raw=d.stage;
    if(raw==='N'||raw==='P'||raw==='R')return raw;
    if(raw!=='D'&&raw!=='M'&&raw!=='S')return '';
    const stage=raw==='D'&&typeof host._program==='function'?host._program(d):raw;
    if(!/^[DSM]$/.test(stage))return '';
    const g=Number.isInteger(d.gear)&&d.gear>=1&&d.gear<=8?String(d.gear):'';
    return stage+(stage==='D'&&!showDNumber?'':g);
}
function number(p, speed) {
    const a=p.a, digits=String(speed).split('').map(v=>p.glyphs[v]);
    const b=box(p.pix,a.x-(a.w>>1),a.y-(a.h>>1),a.w,a.h);
    const width=digits.reduce((n,g)=>n+g.w+a.gap,0)-a.gap;
    let dx=Math.floor((a.w-width)/2);
    if(dx<0) throw Error('G20 speed does not fit');
    const face=p.face||(p.face=Array.from({length:a.h},(_,y)=>{
        const k=.13*ease((y/a.h-.53)/.42);
        return p.tone.map(v=>Math.round(255+k*(v-255)));
    }));
    digits.forEach(g=>{
        if(g.edge)inkOutline(b.buf,dx*4,g.edge,g.w,a.h,a.w);
        for(let y=0;y<a.h;y++)for(let x=0;x<g.w;x++){
            const opacity=g.mask[y*g.w+x];
            if(!opacity) continue;
            const o=4*(y*a.w+dx+x);
            const weight=Math.min(255,opacity*1.14);
            if(weight===255){
                b.buf[o]=face[y][0];b.buf[o+1]=face[y][1];b.buf[o+2]=face[y][2];b.buf[o+3]=255;
            }else blend(b,dx+x,y,face[y],weight/255);
        }
        dx+=g.w+a.gap;
    });
    return b;
}
function movement(p, rail, from, to) {
    if(from == null && to == null)return null;
    const prev=from==null?rail.end:from, next=to==null?rail.end:to;
    let y=Math.max(rail.start,Math.min(prev,next)-3),end=Math.min(rail.end,Math.max(prev,next)+52);
    let left=W,right=0;
    for(let i=y;i<=end;i++){
        const row=rail.spans[i-rail.start];
        left=Math.min(left,row[0]);right=Math.max(right,row[1]);
    }
    const w=right-left+1,b=box(p.pix,left,y,w,end-y+1);
    if(to==null)return b;
    for(let i=Math.max(y,to-2);i<=end;i++){
        const row=rail.spans[i-rail.start],f=Math.min(1, Math.max(0,(i-to)/51)),edge=Math.abs(i-to)<=2;
        for(let x=row[0];x<=row[1];x++){
            const o=((i-y)*w+x-left)*4;
            if(!b.buf[o+3])continue;
            for(let k=0;k<3;k++){
                const val=(1-f)*255+f*rail.rgb[k];
                b.buf[o+k]=edge?255:Math.round(b.buf[o+k]*.23+val*.77);
            }
        }
    }
    return b;
}
function update(host,x,now,force) {
    if(!force && now-x.lastPaint<33)return;
    x.lastPaint=now;
    const view=host.setting('g20View')||'map';
    const live=!!(x.w.hole&&(view==='map'||view==='dash')&&host.setting('mapUp')===true);
    if(x.g20&&(x.g20.view!==view||x.g20.live!==live||x.g20.style!==markName(host)))x.g20=null;
    const p=x.g20||(x.g20=load(host,x)),d=host.car.data();
    const speed=d&&d.speed;
    if(host.setting('units')!=='metric'||!finite(speed)||speed<0||speed>399){
        if(!p.blank||force){
            host._blit(x,null,Buffer.alloc(BYTES));
            clearStrips(host);
            x.motion=null;x.slide=null;sweepStart(host,null);
        }
        p.blank=true;p.started=false;p.value=null;p.last=[];p.readoutKey=null;return;
    }
    p.blank=false;
    const full=force||!p.started,parts=[],v=Math.round(speed);

    p.rails.forEach((rail,i)=>{
        // The host's fallback assumes a reference engine. Use only a fresh percentage reported by the car.
        const power=Date.now()-(host.sportAt||0)<3000 ? host.sportPower : null;
        const val=rail.key==='speed'?speed:rail.key==='rpm'?d.rpm:power;
        const next=pos(rail.axis,val),prior=full?null:p.last[i];
        if(next!==prior){
            const part=movement(p,rail,prior,next);
            if(part)parts.push(part);
        }
        p.last[i]=next;
    });
    // A long diagonal update can intersect the number's box even when the actual strip does not.
    const a=p.a;
    if(full||p.value!==v||parts.some(part=>{
        const r=part.rect;
        return r.x<a.x+a.w/2&&r.x+r.w>a.x-a.w/2&&r.y<a.y+a.h/2&&r.y+r.h>a.y-a.h/2;
    }))parts.push(number(p,v));
    p.value=v;
    if(p.shift){
        const text=stageString(d,host,p.shift.showDNumber),g=p.shift.a;
        const overlaps=parts.some(part=>{
            const r=part.rect;
            return r.x<g.x+g.w/2&&r.x+r.w>g.x-g.w/2&&r.y<g.y+g.h/2&&r.y+r.h>g.y-g.h/2;
        });
        if(full||text!==p.letter||overlaps)parts.push(number(p.shift,text));
        p.letter=text;
    }
    if(full||now-p.readoutAt>=250||now<p.readoutAt||p.demo!==!!d.demo){
        p.demo=!!d.demo;
        p.readoutAt=now;
        const rd=readouts(host,d,now),key=JSON.stringify(rd);
        if(full||key!==p.readoutKey){
            p.readoutKey=key;
            updateReadouts(host,p,rd,parts);
        }
    }
    if(p.view!=='map')centre(host,x,p,now,full,parts);
    paintFrame(host,x,p,now,full,parts);
    p.started=true;
}
// The map geometry moves speed and gear aside, including on Focus layouts.
// The middle rectangle sits between their two widest glyph boxes.
function fit(text,font,w){
    const glyphs=textRaster.loadFont(font).metrics.glyphs;
    let s=String(text||'').replace(/ß/g,'ss').normalize('NFD').replace(/[\u0300-\u036f]/g,'').slice(0,100)
        .split('').filter(c=>glyphs[c]).join('').trim();
    if(textRaster.measure(s,font,0)<=w)return s;
    while(s.length&&textRaster.measure(s+'...',font,0)>w)s=s.slice(0,-1);
    return s+'...';
}
function blend(q,x,y,color,opacity) {
    const b=q.buf,i=(y*q.rect.w+x)*4;
    const bg=(1-opacity)*b[i+3]/255, a=opacity+bg;
    if(!a)return;
    for(let k=0;k<3;k++)b[i+k]=Math.round((b[i+k]*bg+color[k]*opacity)/a);
    b[i+3]=Math.round(a*255);
}
function roundMask(x,y,w,h,r){
    const u=Math.max(0,r-.5-Math.min(x,w-1-x)),v=Math.max(0,r-.5-Math.min(y,h-1-y));
    return sat(r+.5-Math.sqrt(u*u+v*v));
}
function album(q,art,left,top,n,tint){
    const radius=n*.08, c=[0,0,0];
    for(let y=0;y<n;y++)for(let x=0;x<n;x++){
        const a=roundMask(x,y,n,n,radius);
        if(!a)continue;
        if(art){
            const i=4*(Math.floor(y*art.size/n)*art.size+Math.floor(x*art.size/n));
            for(let k=0;k<3;k++)c[k]=art.rgba[i+k];
        }else{
            // A dark metallic record with a label in the current mode colour.
            const u=(x+.5)/n-.5,v=(y+.5)/n-.5;
            const r=Math.sqrt(u*u+v*v), lobe=.5+.5*Math.cos(2*Math.atan2(v,u)-1.75);
            const groove=(.5+.5*Math.cos(380*r))*.035;
            const shine=Math.pow(lobe,5)*.24;
            const f=r>.438?.16+(.5-u)*.13:r<.156?.68+.22*lobe:.04+groove+shine;
            for(let k=0;k<3;k++)c[k]=Math.min(255,6+k*4+(r<.156||r>.438?tint[k]:204)*f);
        }
        blend(q,left+x,top+y,c,a);
        if(!art){
            const u=(x+.5)/n-.5,v=(y+.5)/n-.5;
            const beam=u>=-.038&&u<.070&&v>=-.078-u*.21&&v<-.046-u*.21;
            const stem=(Math.abs(u+.030)<.009&&v>-.060&&v<.067)||(Math.abs(u-.061)<.009&&v>-.083&&v<.043);
            const head=(a,b)=>a*a+.84*b*b<.00075;
            if(beam||stem||head(u+.049,v-.066)||head(u-.042,v-.043))blend(q,left+x,top+y,WHITE,1);
        }
        const rim=a*(1-roundMask(x-1,y-1,n-2,n-2,radius-1));
        if(rim)blend(q,left+x,top+y,WHITE,rim*(.48-.34*y/n));
    }
}
function timeline(q,x,y,w,pct,tint){
    if(!finite(pct))return;
    const lit=Math.round(w*sat(pct/100)),c=[0,0,0];
    for(let i=0;i<w;i++){
        const fade=ease(i/Math.max(1,lit));
        for(let k=0;k<3;k++)c[k]=Math.round(tint[k]+(255-tint[k])*fade*.90);
        for(let j=0;j<5;j++)blend(q,x+i,y+j,i<lit?c:WHITE,roundMask(i,j,w,5,2.5)*(i<lit?1:.24));
    }
    for(let i=-6;i<=6;i++)for(let j=-6;j<=6;j++)
        blend(q,x+lit+i,y+2+j,WHITE,sat(5.5-Math.sqrt(i*i+j*j)));
}
function musicPanel(host,p,meta,art){
    const dash=p.view==='dash';
    const left=p.a.x+p.a.w/2,right=p.shift?p.shift.a.x-p.shift.a.w/2:1200;
    const w=dash?408:2*Math.min(204,Math.floor(960-left-6),Math.floor(right-960-6));
    const tint=palette(p.asset,false)[1],mid=w/2;
    const hue=art?art.tint.map((c,k)=>Math.min(255,1.32*c+.25*tint[k])):tint;
    // Keep progress updates cheap. Regenerate the artwork and lettering only
    // on a track, layout or cover change.
    const key=JSON.stringify([meta[0],meta[1],meta[5],dash,w,finite(meta[2])]);
    if(!p.musicBase||p.musicBase.key!==key){
        const q=dash?box(p.pix,756,446,408,128):box(p.pix,960-mid,211,w,375);
        const title=meta[0]||(meta[1]?'Titel unbekannt':'Keine Musik'),artist=meta[1]||'';
        if(dash){
            for(let y=0;y<128;y++)for(let x=0;x<408;x++){
                const a=roundMask(x,y,408,128,24);
                if(!a)continue;
                blend(q,x,y,[11,14,23],.97*a);
                blend(q,x,y,hue,.41*ease(1-Math.abs(x-48)/305)*a);
                const edge=a*(1-roundMask(x-2,y-2,404,124,22));
                blend(q,x,y,WHITE,edge*(.23-.14*y/128));
            }
            album(q,art,14,14,100,tint);
            const row=(s,y,font,col)=>overlay(q,130,y,258,42,
                textRaster.drawText(258,42,fit(s,font,253),{font,color:col.concat(255),align:'left'}));
            row(title,15,'v_title',WHITE);row(artist,57,'v_artist',[218,220,229]);
        }else{
            const reflection=[0,0,0];
            for(let y=0;y<375;y++)for(let x=0;x<w;x++){
                const dx=Math.abs(x-mid+.5);
                const soft=ease((mid-dx)/Math.max(35,mid-98))*ease(y/37)*ease((375-y)/60);
                const dy=(y-106)/240;
                const f=ease(1-Math.sqrt(.42*dx*dx/(mid*mid)+dy*dy));
                blend(q,x,y,hue,soft*(.11+.87*f));
                if(art&&y<244&&dx>100){
                    // Reflect the outer colours of the actual cover into the glass.
                    const u=Math.floor(art.size*(x<mid ? .14 : .86));
                    const v=Math.floor((art.size-1)*sat((y-10)/204));
                    const i=4*(u+v*art.size);
                    const glow=.36*soft*ease(1-(dx-100)/65)*ease((238-y)/84);
                    for(let j=0;j<3;j++)reflection[j]=art.rgba[i+j];
                    blend(q,x,y,reflection,glow);
                }
                // Two receding bevels echo the dial geometry on either side.
                if(dx>102&&y<220){
                    const d=Math.abs(y-103),a=dx-109-.48*d;
                    const light=.42*ease(1-Math.abs(a)/2)+.18*ease(1-Math.abs(a)/16)
                        +.21*ease(1-Math.abs(a-12)/2);
                    if(light)blend(q,x,y,tint,soft*light*ease((110-d)/47));
                }
            }
            album(q,art,mid-102,8,204,tint);
            const f=textRaster.measure(fit(title,'v_title',620),'v_title',0)<=w-14?'v_title':'v_artist';
            label(q,0,f==='v_title'?222:229,w,42,fit(title,f,w-14),f,WHITE);
            label(q,0,266,w,31,fit(artist,'v_artist',w-18),'v_artist',[213,222,235]);
        }
        p.musicBase={key,rect:q.rect,buf:q.buf};
    }
    const q={rect:p.musicBase.rect,buf:Buffer.from(p.musicBase.buf)};
    const pct=meta[0]?meta[2]:null;
    if(dash)timeline(q,131,101,251,pct,tint);
    else if(finite(pct)){
        const margin=Math.max(14,mid-165);
        timeline(q,margin,315,w-2*margin,pct,tint);
        [meta[3],meta[4]].forEach((s,i)=>figures(q,p,i?w-margin:margin,332,s,21,[218,225,237],i?'right':'left'));
    }
    return q;
}
function centre(host,x,p,now,full,parts){
    const music=p.view!=='g', art=host.g20Art, slide=x.slide;
    const old=p.card;
    const overlap=old&&parts.some(t=>{
        const r=t.rect,a=old.rect;
        return r.x<a.x+a.w&&r.x+r.w>a.x&&r.y<a.y+a.h&&r.y+r.h>a.y;
    });
    if(!full&&!slide&&!overlap&&now-p.centreAt<(music?250:100))return;
    p.centreAt=now;
    let data;
    if(music){
        const value=host._raw('mediaPct');
        data=[host._token('mediaTitle'),host.media&&host.media.artist||host._token('mediaArtist'),finite(value)?Math.round(value*3)/3:null,
            host._token('mediaElapsed'),host._token('mediaLeft'),art&&art.revision];
    }else{
        const sign=host._gSigns(null),a=host._raw('gLat'),b=host._raw('gLong');
        const val=(v,k)=>finite(v)?Math.round(v*k*100)/100:null;
        data=[val(a,sign[0]),val(b,sign[1]),host._gRange(null)];
    }
    const key=JSON.stringify(data);
    if(!full&&!slide&&key===p.centreKey&&!overlap)return;
    if(!old||p.centreKey!==key){
        if(music)p.card=musicPanel(host,p,data,art&&art.cover);
        else{
            const q=box(p.pix,820,222,280,279);
            const x=data[0],y=data[1],range=data[2]||1;
            const valid=x!==null&&y!==null;
            const scale=valid?98/Math.max(range,Math.hypot(x,y)):0;
            const dx=x*scale,dy=y*scale;
            for(let j=-104;j<=104;j++)for(let i=-104;i<=104;i++){
                const r=Math.sqrt(i*i+j*j);
                const c=valid&&(i-dx)*(i-dx)+(j-dy)*(j-dy)<49?[118,205,255]:
                    Math.abs(r-99)<1?[169,185,204]:
                    Math.abs(r-49)<1||((!i||!j)&&r<99)?[71,89,110]:null;
                if(c)fill(q,140+i,117+j,1,1,c);
            }
            label(q,0,234,280,32,valid?Math.hypot(x,y).toFixed(2)+' g':'-- g','s_unit',WHITE);
            p.card=q;
        }
        p.centreKey=key;
    }
    const q=p.card,r=q.rect;
    if(!slide){
        if(!full&&!overlap&&old&&p.musicBase&&p.musicBase===p.lastMusicBase){
            const y=p.view==='dash'?92:306;
            parts.push({rect:{x:r.x,y:r.y+y,w:r.w,h:r.h-y},buf:q.buf.slice(y*r.w*4)});
        }else parts.push(q);
        p.lastMusicBase=p.musicBase;return;
    }
    if(x.motion&&x.motion.renderer){
        if(!x.motion.began || now-x.motion.began<395)return;
        x.slide=null;parts.push(q);p.lastMusicBase=p.musicBase;return;
    }
    const t=advance(slide,now,x.c);
    if(t>=480){x.slide=null;parts.push(q);return}
    // Clip the moving page inside its own aperture, leaving both readouts live.
    const delta=Math.round(r.h*Math.pow(1-t/480,2.4));
    const page=box(p.pix,r.x,r.y,r.w,r.h);
    q.buf.copy(page.buf,delta*r.w*4,0,(r.h-delta)*r.w*4);
    parts.push(page);
}
// Swap the backing image on the existing panel. Do not release the KOMBI
// target, unhost an unchanged phone map, or allocate a second full panel.
function swap(host,name){
    const plate=host.widgets.get('g20'),layout=host.layouts.load(name);
    if(!plate||!plate.g20||layout.widgets.length!==1||layout.widgets[0].id!=='g20'||
       layout.widgets[0].type!=='g20plate'||!layout.mapLive)return false;
    const plan=layout.widgets.slice();
    splitLayers(plan,host);
    if(!plan.every(w=>{
        const old=host.widgets.get(w.id);
        return old&&['type','x','y','w','h','z','class'].every(k=>old.w[k]===w[k]);
    }))return false;
    const w=plan.find(item=>item.id==='g20');
    const nextRect=host._mapHostRect(layout);
    if(!nextRect)return false;
    const oldName=host.activeName, previous=plate.g20;
    const view=host.setting('g20View')||'map', switched=view!==previous.view;
    host.mapRect=nextRect;
    host.activeName=name;
    host.g20View=host.setting('g20View');
    host.layoutTheme=layout.theme;
    host.shown=plan;
    host._setNeeds(plan);
    plate.w=w;
    host._wazeWant();
    host.mapShown=host.setting('mapUp');
    const live=(view==='map'||view==='dash')&&host.mapShown;
    // Keep the clean backing when only the centre page changes.
    if(oldName===name&&previous.live===live&&previous.map===(view!=='map'||live)&&previous.style===markName(host)){
        previous.view=view;previous.card=null;previous.musicBase=null;previous.centreKey=null;
        plate.g20=previous;
    }else plate.g20=load(host,plate);
    plate.slide=switched&&view!=='map'?{elapsed:0,last:null}:null;
    pulse(host,false,switched?view:null);
    update(host,plate,Date.now(),true);
    return true;
}
// The incoming caption moves across the emblem, clear of the camera area,
// speed and selector. One small patch per frame regardless of gauge geometry.
function pulse(host,lead,view){
    const x=host.widgets.get('g20');
    if(!x||!x.g20||x.g20.blank)return;
    const mode=host.driveMode;
    const tone=mode==='sport'?SPORT:mode==='eco'?ECO:mode==='comfort'?COMFORT:palette(x.w.asset,false);
    const name=({music:'MUSIK',dash:'DASHBOARD',g:'G-METER',map:'KARTE'})[view]||host._token('mode')||'G20';
    const color=tone[1];
    const font=textRaster.measure(name,'v_title',0)>366?'v_artist':'v_title';
    const letters=textRaster.drawText(384,42,name,{font,color:WHITE.concat(255),spacing:1,align:'center'});
    x.motion={name,color,letters,font,elapsed:0,last:null,lead:!!lead,view:!!view};
    sweepStart(host,x.motion);
}
function advance(fx,now,c){
    if(fx.last!==null)fx.elapsed+=Math.min(c.blocked?28:65,Math.max(0,now-fx.last));
    fx.last=now;
    return fx.elapsed;
}
function caption(p,fx,t){
    const q=box(p.pix,756,150,408,p.map?61:79);
    const duration=fx.view?800:1180;
    if(t>=duration)return q;
    const enter=ease(t/(fx.view?240:335)), leave=ease((t-duration+310)/310);
    const alpha=fx.lead?ease(t/185):1-leave;
    const offset=Math.round((fx.lead?0:1-enter)*84-65*leave);
    const half=fx.lead?190*ease(t/185):190*(.34+.66*enter)*(1-.72*leave);
    const col=fx.color,fg=[0,0,0];
    for(let y=0;y<q.rect.h;y++){
        const glow=ease(1-Math.abs(y-52)/48)*ease((61-y)/8);
        for(let x=0;x<408;x++){
            const d=Math.abs(x-203.5+(y-30)*.42), edge=ease((half+12-d)/20);
            const mask=edge*alpha*ease((q.rect.h-y)/7);
            if(!mask)continue;
            const light=glow*(.17+.27*ease(d/half))+.52*ease(1-Math.abs(y-56)/2);
            for(let k=0;k<3;k++)fg[k]=Math.min(255,6+3*k+light*col[k]);
            blend(q,x,y,fg,mask);
            if(fx.lead)continue;
            const u=x-12-offset,v=y-(fx.font==='v_title'?8:13);
            if(u<0||u>=384||v<0||v>=42)continue;
            const a=fx.letters[4*(384*v+u)+3];
            if(a)blend(q,x,y,WHITE,mask*a/255);
        }
    }
    return q;
}
function writePatch(dest,item){
    const r=item.rect,line=r.w*4;
    for(let i=0;i<r.h;i++)item.buf.copy(dest,((r.y+i)*W+r.x)*4,i*line,(i+1)*line);
}
// Compare against the renderer client's current image in native Buffer code.
// At most ten rectangles per swap, never a second retained full-size texture.
function changedBands(before,after){
    const out=[];
    for(let y=0;y<H;y+=66){
        let first=W,last=0;
        for(let j=y;j<y+66;j++){
            const a=j*W*4,b=a+W*4;
            if(!before.compare(after,a,b,a,b))continue;
            let l=0,r=W;
            while(l<first&&!before.compare(after,a+4*l,a+4*l+256,a+4*l,a+4*l+256))l+=64;
            while(r>last&&!before.compare(after,a+4*r-256,a+4*r,a+4*r-256,a+4*r))r-=64;
            first=Math.min(first,l);last=Math.max(last,r);
            if(!first&&last===W)break;
        }
        if(last>first)out.push(box(after,first,y,last-first,66));
    }
    return out;
}
function paintFrame(host,x,p,now,full,parts){
    const fx=x.motion;
    if(fx){
        if(!fx.attempted){
            fx.attempted=now;
            beginMotion(host,x,p,fx);
        }
        if(fx.renderer){
            if(!full&&!fx.began)playMotion(fx,now);
            if((fx.began&&now-fx.began>=(fx.view?720:920))||now-fx.attempted>1800){
                x.motion=null;
                if(x.slide&&p.card){parts.push(p.card);x.slide=null}
                sweepStart(host,null);
            }
        }else{
            const t=advance(fx,now,x.c);
            parts.push(caption(p,fx,t));
            if(t>=(fx.view?800:1180))x.motion=null;
        }
    }
    if(full){
        const out=Buffer.from(p.pix);
        parts.forEach(q=>writePatch(out,q));
        const l=x.c.layers&&x.c.layers.get(x.ref);
        if(!l||!l.have||!l.image||l.image.length!==BYTES||l.whole){
            host._blit(x,null,out);return;
        }
        parts=changedBands(l.image,out);
    }
    if(parts.length)host._blit(x,parts.map(q=>q.rect),Buffer.concat(parts.map(q=>q.buf)));
}
// Key-framed on cluster-render. Restrict the coloured wings to the two
// shoulders. The central speed/gear, camera, media and OEM strip stay clear.
const sheetBytes=408*456*4;
function mount(w){
    if(!w.c.connected)return;
    w.sheetRef=w.c.asset({target:'panel',format:'rgba8',w:408,h:456,sampling:'bilinear'});
    if(w.sheetRef){
        w.c.pixels(w.sheetRef,null,Buffer.alloc(sheetBytes));
        w.c.bind(w.ref,'u_sheet',w.sheetRef);
    }
}
function beginMotion(host,x,p,fx){
    const w=host.widgets.get('g20Wings');
    if(!w||!w.sheetRef||fx.lead)return false;
    const c=w.c;
    const error=ref=>{
        const state=host.layerStates.get(w.ci+':'+ref);
        return state&&(state.state==='error'||state.long);
    };
    if(!c.connected||error(w.ref)||error(w.sheetRef))return false;
    const title=caption(p,fx,360);
    const card=fx.view&&p.view!=='map'&&p.card;
    const region=card?card.rect:null;
    const rects=[{x:0,y:0,w:408,h:title.rect.h}];
    if(card)rects.push({x:0,y:80,w:region.w,h:region.h});
    if(!c.pixels(w.sheetRef,rects,card?Buffer.concat([title.buf,card.buf]):title.buf))return false;
    c.uniform(w.ref,'u_region',card?[region.x,region.y,region.w,region.h]:[0,0,0,0]);
    c.uniform(w.ref,'u_height',[title.rect.h]);
    c.uniform(w.ref,'u_kind',[fx.view?1:2]);
    c.uniform(w.ref,'u_tint',fx.color.map(v=>v/255));
    fx.renderer=w;
    return true;
}
function playMotion(fx,now){
    const w=fx.renderer,c=w.c;
    const layer=c.layers.get(w.sheetRef);
    if(!layer||layer.whole||layer.dirty.length||(c.blocked&&now-fx.attempted<160))return;
    w.anim=c.animate(w.ref,{property:'uniform',name:'u_phase',keys:[[0,0],[fx.view?720:920,1]]});
    fx.began=now;
}
const sweep=`precision mediump float;
varying vec2 v_uv;
uniform float u_phase;
uniform vec3 u_tint;
uniform sampler2D u_sheet;
uniform vec4 u_region;
uniform float u_height;
uniform float u_kind;
void main(){
    float t=u_phase;
    if(t<=0.0||t>=1.0){gl_FragColor=vec4(0.0);return;}
    vec2 pos=v_uv*vec2(1920.0,660.0);
    vec2 banner=pos-vec2(756.0,150.0);
    if(u_kind>0.0&&banner.y>=0.0&&banner.y<u_height&&banner.x>=0.0&&banner.x<408.0){
        float enter=smoothstep(.0,.27,t);
        float leave=smoothstep(.63,1.0,t);
        banner.x+=52.0*(leave+enter-1.0);
        vec4 title=texture2D(u_sheet,banner/vec2(408.0,456.0));
        title.a*=enter*(1.0-leave)*smoothstep(0.0,10.0,min(banner.x,408.0-banner.x));
        gl_FragColor=title;return;
    }
    if(u_kind==1.0){
        vec2 q=pos-u_region.xy;
        if(q.x<0.0||q.y<0.0||q.x>=u_region.z||q.y>=u_region.w){gl_FragColor=vec4(0.0);return;}
        float k=1.0-pow(1.0-min(1.0,t*2.0),3.0);
        q.y-=90.0*(1.0-k);
        if(q.y<0.0){gl_FragColor=vec4(0.0);return;}
        vec4 card=texture2D(u_sheet,(q+vec2(0.0,80.0))/vec2(408.0,456.0));
        card.a*=k*(1.0-smoothstep(.64,.78,t));
        gl_FragColor=card;return;
    }
    float y=v_uv.y;
    float x=abs(2.0*v_uv.x-1.0);
    float gate=smoothstep(.0,.11,t)*(1.0-smoothstep(.78,1.0,t));
    float side=smoothstep(.25,.36,x);
    float clearReadouts=smoothstep(.70,.77,x)+smoothstep(.65,.78,y);
    float mask=gate*side*min(1.0,clearReadouts)*smoothstep(.01,.13,y);
    float d=x-(.14+1.23*t)+.39*abs(y-.46);
    float beam=1.0-smoothstep(.003,.018,abs(d));
    float wake=smoothstep(-.40,-.02,d)*(1.0-smoothstep(.0,.12,d));
    float echo=1.0-smoothstep(.001,.008,abs(d+.061));
    vec3 rgb=mix(u_tint,vec3(1.0),.55*beam);
    gl_FragColor=vec4(rgb,mask*(.35*beam+.29*wake+.17*echo));
}`;
function sweepStart(host,fx){
    const w=host.widgets.get('g20Wings');
    if(!w)return;
    const c=w.c;
    if(w.anim)c.stop(w.ref,w.anim);
    w.anim=0;
    c.uniform(w.ref,'u_phase',[0]);
    c.uniform(w.ref,'u_kind',[0]);
    if(!fx||fx.view||fx.lead||w.sheetRef)return;
    c.uniform(w.ref,'u_tint',fx.color.map(v=>v/255));
    w.anim=c.animate(w.ref,{property:'uniform',name:'u_phase',keys:[[0,0],[360,.29],[690,.71],[1030,1]]});
}
module.exports={update,viewport,splitLayers,swap,pulse,sweep,mount,sheetBytes};

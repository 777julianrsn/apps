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
function windowMask(pix,r,plan){
    for(let y=r.y;y<r.y+r.h;y++){
        for(let x=r.x;x<r.x+r.w;x++){
            const opacity = mapAlpha(x,y,plan);
            if(!opacity)continue;
            const o=4*(y*W+x);
            if(opacity===255)pix.writeUInt32LE(0,o);
            else pix[o+3]=Math.round(pix[o+3]*(255-opacity)/255);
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
    const custom=view==='music'||view==='g';
    const map=custom||!!(w.hole && host.setting('mapUp')===true);
    const pix = Buffer.alloc(BYTES);
    unpack(map && spec.mapBase || spec.rgba, PLATE_BYTES).copy(pix);
    // The original artwork includes a static mode caption. Always clear it, even in OEM mode.
    if (w.asset !== 'g20_m_fi') eraseDesignMode(pix);
    if (map && !custom) {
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
        shift={pix,a:g,glyphs:atlas,showDNumber:spec.showDNumber};
    }
    return { pix, a, map, view, style, glyphs, shift, rails:spec.rails, last:[], value:null, blank:false, started:false, readoutKey:null, readoutAt:0 };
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
        {id:'g20Sweep',type:'g20sweep',class:'content',z:plate.z+1,x:80,y:150,w:1760,h:490,own:true});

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
const WHITE=[245,247,250],DIM=[185,195,206],BLACK=[0,0,0],AMBER=[255,168,58],RED=[255,65,58];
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
function strip(w){
    return {rect:{w,h:60},buf:Buffer.alloc(w*60*4)};
}
function leftSide(r,bridge){
    const q=strip(570),fuel=r.pct!==null||r.litres!==null;
    const low=r.pct!==null&&r.pct<=12;
    // Do not discard the clock, range or fuel reading when a different signal is absent.
    if(r.range!==null){
        fill(q,0,0,316,60,BLACK);
        icon(q,15,13,'fuel',low?AMBER:WHITE);
        const v=String(r.range),width=textRaster.measure(v,'m_mid',0);
        const start=166-Math.round((width+41)/2);
        label(q,start,1,width+2,30,v,'m_mid',WHITE);
        label(q,start+width+4,4,43,32,'km','m_tiny',DIM);
        if(r.pct!==null){
            label(q,48,33,23,26,'0','m_label',DIM);
            track(q,80,40,180,r.pct/100,false,low);
            label(q,268,33,23,26,'1','m_label',DIM);
        }else if(fuel)label(q,60,32,214,27,r.litres+' L','head',WHITE);
    }else if(fuel){
        // No validated range. Leave the BMW range visible below the plate.
        if(r.pct!==null)track(bridge,80,2,180,r.pct/100,false,low);
    }
    if(r.clock){
        fill(q,316,0,254,60,BLACK);
        label(q,r.ampm?327:345,15,168,30,r.clock,'m_mid',WHITE);
        if(r.ampm)label(q,486,21,52,24,r.ampm,'m_label',DIM);
    }
    return q;
}
function rightSide(r){
    const q=strip(460),unit=r.fahrenheit?'°F':'°C';
    const degrees=v=>r.fahrenheit?v*9/5+32:v;
    if(r.ambient!==null){
        fill(q,0,0,202,60,BLACK);
        const value=degrees(r.ambient),s=(value>0?'+':'')+value.toFixed(1);
        const width=textRaster.measure(s,'m_mid',0),start=99-Math.round((width+34)/2);
        label(q,start,15,width+2,30,s,'m_mid',WHITE);
        label(q,start+width+2,18,40,32,unit,'m_tiny',WHITE);
    }
    if(r.oil!==null){
        fill(q,202,0,258,60,BLACK);
        const color=r.hot?RED:WHITE;
        label(q,211,0,182,32,Math.round(degrees(r.oil))+unit,'s_unit',color);
        track(q,212,40,180,(r.oil-50)/100,true,false);
        icon(q,410,13,'oilcan',color);
    }
    return q;
}
function updateReadouts(host,p,r,parts){
    const left=host.widgets.get('g20Left'),right=host.widgets.get('g20Right'),mode=host.widgets.get('g20Mode');
    const bridge=box(p.pix,0,PLATE_H,W,H-PLATE_H);
    const edgeL=box(p.pix,0,385,56,209),edgeR=box(p.pix,W-56,385,56,209);
    const caption=box(p.pix,818,600,284,38);
    if(!r.enabled)clearStrips(host);
    else{
        fill(bridge,0,0,W,H-PLATE_H,BLACK);
        if(left){
            const q=leftSide(r,bridge);
            host._blit(left,null,q.buf);
            if(r.pct!==null||(r.range!==null&&r.litres!==null))fill(edgeL,0,0,56,209,BLACK);
        }
        if(right){
            host._blit(right,null,rightSide(r).buf);
            if(r.oil!==null)fill(edgeR,0,0,56,209,BLACK);
        }
        if(mode){
            const q=strip(260);
            if(r.mode){
                const col=/^SPORT/.test(r.mode)?[255,102,72]:/^ECO/.test(r.mode)?[91,208,239]:WHITE;
                label(caption,0,4,284,30,r.mode,'s_unit',col);
                fill(q,0,0,260,60,BLACK);
            }
            host._blit(mode,null,q.buf);
        }
    }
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
    digits.forEach(g=>{
        if(g.edge)inkOutline(b.buf,dx*4,g.edge,g.w,a.h,a.w);
        for(let y=0;y<a.h;y++)for(let x=0;x<g.w;x++){
            const opacity=g.mask[y*g.w+x];
            if(!opacity) continue;
            const o=4*(y*a.w+dx+x);
            ink(b.buf,o,opacity,255);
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
    const wide=view==='music'||view==='g'||!!(x.w.hole&&host.setting('mapUp')===true);
    if(x.g20&&(x.g20.view!==view||x.g20.map!==wide||x.g20.style!==markName(host)))x.g20=null;
    const p=x.g20||(x.g20=load(host,x)),d=host.car.data();
    const speed=d&&d.speed;
    if(host.setting('units')!=='metric'||!finite(speed)||speed<0||speed>399){
        if(!p.blank||force){
            host._blit(x,null,Buffer.alloc(BYTES));
            clearStrips(host);
            const fx=host.widgets.get('g20Sweep');
            if(fx&&fx.start){fx.start=0;animate(fx,now,true);}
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
    if(p.view==='music'||p.view==='g')centre(host,p,now,full,parts);
    if(full){
        const composite=Buffer.from(p.pix);
        parts.forEach(item=>{
            const b=item.buf,r=item.rect;
            for(let y=0;y<r.h;y++)b.copy(composite,4*(r.x+(y+r.y)*W),4*y*r.w,4*(y+1)*r.w);
        });
        host._blit(x,null,composite);
    }else if(parts.length)host._blit(x,parts.map(item=>item.rect),Buffer.concat(parts.map(item=>item.buf)));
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
function centre(host,p,now,full,parts){
    const music=p.view==='music',rect={x:820,y:222,w:280,h:279};
    const overlap=parts.some(t=>{
        const r=t.rect;
        return r.x<1100&&r.x+r.w>820&&r.y<501&&r.y+r.h>222;
    });
    if(!full&&!overlap&&now-p.centreAt<(music?500:100))return;
    p.centreAt=now;
    let key,data;
    if(music){
        const title=host._token('mediaTitle'),artist=host._token('mediaArtist');
        const pct=host._raw('mediaPct');
        data=[title,artist,finite(pct)?Math.max(0,Math.min(100,Math.round(pct))):null];
    }else{
        const sign=host._gSigns(null),a=host._raw('gLat'),b=host._raw('gLong');
        const val=(v,k)=>finite(v)?Math.round(v*k*100)/100:null;
        data=[val(a,sign[0]),val(b,sign[1]),host._gRange(null)];
    }
    key=JSON.stringify(data);
    if(!full&&key===p.centreKey&&!overlap)return;
    const q=box(p.pix,rect.x,rect.y,rect.w,rect.h);
    if(music){
        const col=[104,195,255];
        for(let i=0;i<5;i++){
            const h=[11,25,36,19,13][i];
            fill(q,119+i*9,55-(h>>1),5,h,col);
        }
        label(q,0,96,280,42,fit(data[0]||'Keine Musik','v_title',274),'v_title',WHITE);
        if(data[0]){
            label(q,0,148,280,31,fit(data[1],'v_artist',274),'v_artist',DIM);
            if(data[2]!==null){
                fill(q,18,204,244,4,[62,71,85]);
                fill(q,18,204,Math.round(data[2]*2.44),4,col);
            }
        }
    }else{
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
    }
    parts.push(q);
    p.centreKey=key;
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
    const preview=Object.create(host);
    preview.mapRect=nextRect;
    const next=load(preview,{w});
    const oldName=host.activeName;
    host.mapRect=nextRect;
    host.activeName=name;
    host.g20View=host.setting('g20View');
    host.layoutTheme=layout.theme;
    host.shown=plan;
    host._setNeeds(plan);
    plate.w=w;
    plate.g20=next;
    host._wazeWant();
    host.mapShown=host.setting('mapUp');
    update(host,plate,Date.now(),true);
    if(oldName!==name)pulse(host);
    return true;
}
// Two narrow moving highlights follow the sloping instruments. An effect
// changes a few floats per tick, never the opacity of the live plate.
const sweep=`precision mediump float;
varying vec2 v_uv;
uniform float u_phase;
uniform vec3 u_tint;
uniform vec3 u_shape;
void main(){
    float f=u_phase;
    if(f<=0.0 || f>=1.0){gl_FragColor=vec4(0.0);return;}
    float y=150.0+490.0*v_uv.y;
    float x=abs(v_uv.x-.5)*1760.0;
    float t=clamp((y-292.0)/336.0,0.0,1.0);
    float lane=mix(u_shape.x,u_shape.y,t)-max(292.0-y,0.0)*u_shape.z;
    float d=abs(x-lane);
    float band=abs(y-(732.0-710.0*f));
    float glow=(1.0-smoothstep(0.0,86.0,d))*(1.0-smoothstep(0.0,154.0,band));
    float edge=(1.0-smoothstep(1.0,6.0,d))*(1.0-smoothstep(0.0,97.0,band));
    float a=(glow*.42+edge*.52)*smoothstep(0.0,.2,f)*(1.0-smoothstep(.78,1.0,f));
    gl_FragColor=vec4(mix(u_tint,vec3(1.0),edge*.75),a);
}`;
function pulse(host){
    const s=host.widgets.get('g20Sweep'),x=host.widgets.get('g20');
    if(!s||!x||!x.g20||x.g20.blank)return;
    const mode=host.driveMode,asset=x.w.asset;
    const tint=mode==='sport'?[1,.19,.04]:mode==='eco'?[.04,.92,.78]:[.1,.53,1];
    const shape=/_reduziert$|_gallery$/.test(asset)?[538,218,.82]:
        asset==='g20_m_fi'?[655,456,.54]:
        /_(sport|plus|sportindividual)_/.test(asset)?[601,401,.77]:[827,607,.8];
    s.c.uniform(s.ref,'u_shape',shape);
    s.c.uniform(s.ref,'u_tint',tint);
    s.start=Date.now();
}
function animate(s,now,force){
    if(!s.start&&!force)return;
    const t=s.start?Math.max(0,(now-s.start)/780):1;
    s.c.uniform(s.ref,'u_phase',[t>=1?0:t]);
    if(t>=1)s.start=0;
}
module.exports={update,viewport,splitLayers,swap,sweep,animate,pulse};

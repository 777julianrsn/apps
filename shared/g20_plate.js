'use strict';
// G20 developer prototype, straight RGBA. No Canvas, browser or external library on the target.
const zlib = require('zlib');
const source = require('./hud_data');
const W = 1920, H = 646, BYTES = W * H * 4;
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
    const map = !!(w.hole && host.setting('mapUp') === true);
    const pix = unpack(map && spec.mapBase || spec.rgba, BYTES);
    if (map) {
        const r = host.mapRect;
        if (!r || r.x < 0 || r.y < 0 || r.x+r.w > W || r.y+r.h > H) throw Error('G20 map geometry');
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
    return { pix, a, map, style, glyphs, shift, rails:spec.rails, last:[], value:null, blank:false, started:false };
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
    if(x.g20&&(x.g20.map!==!!(x.w.hole&&host.setting('mapUp'))||x.g20.style!==markName(host)))x.g20=null;
    const p=x.g20||(x.g20=load(host,x)),d=host.car.data();
    const speed=d&&d.speed;
    if(host.setting('units')!=='metric'||!finite(speed)||speed<0||speed>399){
        if(!p.blank||force)host._blit(x,null,Buffer.alloc(BYTES));
        p.blank=true;p.started=false;p.value=null;p.last=[];return;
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
module.exports={update,viewport};


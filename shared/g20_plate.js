'use strict';
// G20 developer prototype, straight RGBA. No Canvas, browser or external library on the target.
const zlib = require('zlib');
const source = require('./hud_data');
const W = 1920, PLATE_H = 646, H = 720, BYTES = W * H * 4;
const PLATE_BYTES = W * PLATE_H * 4;
const textRaster = require('./hud_text');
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
    const pix = Buffer.alloc(BYTES);
    unpack(map && spec.mapBase || spec.rgba, PLATE_BYTES).copy(pix);
    // The label in the old art was the selected design, not the live drive mode.
    // Remove it using the neighbouring background on each row; the live mode is
    // shown in the lower strip only when the vehicle supplies it.
    if (w.asset !== 'g20_m_fi') eraseDesignMode(pix);
    if (map) {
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
    return { pix, a, map, style, glyphs, shift, rails:spec.rails, last:[], value:null, blank:false, started:false, readoutKey:null, readoutAt:0 };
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
// These are restricted to the known readout areas, not a full opaque panel.
// Preserve the upper telltales, camera opening, centre OEM information area,
// seat-belt warning window (x587..626) and the original gear window (x1380..1460).
// If a replacement has no real data, leave the corresponding OEM pixels clear.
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
function solid(part, x, y, w, h, color) {
    const b=part.buf,pitch=part.rect.w;
    for(let j=y;j<y+h;j++)for(let i=x;i<x+w;i++){
        const o=4*(j*pitch+i);b[o]=color[0];b[o+1]=color[1];b[o+2]=color[2];b[o+3]=255;
    }
}
function label(part,x,y,w,h,s,font,color) {
    const m=textRaster.drawText(w,h,s,{font,color,align:'center'});
    for(let j=0;j<h;j++)for(let i=0;i<w;i++){
        const q=4*(j*w+i),a=m[q+3];if(!a)continue;
        const o=4*((j+y)*part.rect.w+i+x);
        for(let k=0;k<3;k++)part.buf[o+k]=Math.round((part.buf[o+k]*(255-a)+m[q+k]*a)/255);
        part.buf[o+3]=255;
    }
}
const BLACK=[0,0,0,255], WHITE=[244,247,252,255], DIM=[158,173,194,255], TRACK=[43,50,62,255];
function column(part,x,w,title,value,color) {
    label(part,x,3,w,27,title,'head',DIM);
    label(part,x,24,w,36,value,'unit',color||WHITE);
}
function readouts(host,d,now){
    const enabled=host.setting('keepStrip')!==true&&!d.demo;
    if(!enabled)return {enabled:false};
    const pct=finite(host.fuelObd)&&finite(host.fuelObdAt)&&now-host.fuelObdAt>=0&&now-host.fuelObdAt<60000&&host.fuelObd>=0&&host.fuelObd<=100?Math.round(host.fuelObd):null;
    const litres=finite(host.fuelL)&&host.fuelL>=0&&host.fuelL<255?Math.round(host.fuelL):null;
    const range=finite(host.rangeKm)&&host.rangeKm>=0&&host.rangeKm<4095?Math.round(host.rangeKm):null;
    const ambient=finite(host.ambient)&&host.ambient>=-60&&host.ambient<=70?host.ambient:null;
    const oil=finite(d.oil)&&d.oil>=-48&&d.oil<=200?d.oil:null;
    const temp=typeof host._us==='function'&&host._us('temp')?'F':'C';
    const fmt=(n,dec)=>n===null?null:(temp==='F'?n*9/5+32:n).toFixed(dec)+'°'+temp;
    const time=typeof host._token==='function'?host._token('time'):'';
    const ampm=typeof host._token==='function'?host._token('ampm'):'';
    const mode=typeof host._token==='function'?host._token('mode'):'';
    const actualMode=/^(ADAPTIVE|COMFORT|ECO PRO( INDIVIDUAL)?|SPORT( PLUS| INDIVIDUAL)?)$/.test(mode)?mode:'';
    return {enabled:true,pct,litres,range,ambient:fmt(ambient,1),oil:fmt(oil,0),time:/^\d{1,2}:\d{2}$/.test(time)?time+(ampm?' '+ampm:'' ):'',mode:actualMode};
}
function readoutParts(p,r){
    // The first 14 rows close the gap between the old 646px plate and the OEM strip.
    // The middle strip and OEM gear / belt regions remain transparent below row 660.
    const bridge=box(p.pix,0,PLATE_H,W,14);
    if(r.enabled)solid(bridge,0,0,W,14,BLACK);
    const left=box(p.pix,0,660,570,60),right=box(p.pix,1460,660,460,60),mode=box(p.pix,1120,660,260,60);
    // Draw only with trustworthy replacements for the underlying readouts.
    const haveLeft=r.enabled&&r.range!==null&&!!r.time;
    const haveRight=r.enabled&&r.ambient!==null;
    const haveFuel=haveLeft&&(r.pct!==null||r.litres!==null);
    const haveOil=haveRight&&r.oil!==null;
    const edgeL=box(p.pix,0,385,56,199),edgeR=box(p.pix,W-56,385,56,199);
    if(haveFuel)solid(edgeL,0,0,56,199,BLACK);
    if(haveOil)solid(edgeR,0,0,56,199,BLACK);
    if(haveLeft){
        solid(left,0,0,570,60,BLACK);
        column(left,35,155,'TANK',r.pct!==null?r.pct+'%':r.litres!==null?r.litres+' L':'--',r.pct!==null&&r.pct<=12?[255,111,85,255]:WHITE);
        column(left,195,160,'RANGE',r.range+' KM');
        column(left,360,195,'TIME',r.time);
    }
    if(haveRight){
        solid(right,0,0,460,60,BLACK);
        column(right,10,205,'OUTSIDE',r.ambient);
        column(right,225,205,'OIL',r.oil===null?'--':r.oil);
    }
    if(r.enabled&&r.mode){
        solid(mode,0,0,260,60,BLACK);
        const a=r.mode.split(' ');
        if(r.mode.length>13){
            label(mode,0,4,260,27,a.slice(0,-1).join(' '),'head',DIM);
            label(mode,0,28,260,27,a[a.length-1],'head',WHITE);
        }else label(mode,0,13,260,37,r.mode,'unit',WHITE);
    }
    return [bridge,left,right,mode,edgeL,edgeR];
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
    if(x.g20&&(x.g20.map!==!!(x.w.hole&&host.setting('mapUp')===true)||x.g20.style!==markName(host)))x.g20=null;
    const p=x.g20||(x.g20=load(host,x)),d=host.car.data();
    const speed=d&&d.speed;
    if(host.setting('units')!=='metric'||!finite(speed)||speed<0||speed>399){
        if(!p.blank||force)host._blit(x,null,Buffer.alloc(BYTES));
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
    if(full||now-p.readoutAt>=250){
        p.readoutAt=now;
        const rd=readouts(host,d,now),key=JSON.stringify(rd);
        if(full||key!==p.readoutKey){
            p.readoutKey=key;
            readoutParts(p,rd).forEach(part=>parts.push(part));
        }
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


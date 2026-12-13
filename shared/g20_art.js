'use strict';
// Only accept locally supplied image bytes from the front HMI. Never resolve a
// URI, download a cover, or block an instrument update on media arriving.
const zlib = require('zlib');
const LIMIT = 1024 * 1024, SIZE = 204;
function bytes(v) {
    if (typeof v === 'string') {
        if (v.length > LIMIT * 1.4) return null;
        return Buffer.from(v.replace(/^data:image\/(jpeg|png);base64,/, ''), 'base64');
    }
    if (v && v.type === 'Buffer') v = v.data;
    if (!v || !v.length || v.length > LIMIT) return null;
    if (Buffer.isBuffer(v)) return v;
    return Array.isArray(v) || v instanceof Uint8Array ? Buffer.from(v) : null;
}
function square(img) {
    const w=img.width, h=img.height, step=Math.min(w,h)/SIZE;
    if (!step || w*h > LIMIT) return null;
    const rgba=Buffer.alloc(SIZE*SIZE*4), tint=[0,0,0];
    const left=(w-step*SIZE)/2, top=(h-step*SIZE)/2;
    for(let y=0;y<SIZE;y++)for(let x=0;x<SIZE;x++){
        const s=4*(Math.floor(top+(y+.5)*step)*w+Math.floor(left+(x+.5)*step)), i=4*(y*SIZE+x);
        for(let k=0;k<3;k++){
            rgba[i+k]=img.data[s+k]*img.data[s+3]/255;
            tint[k]+=rgba[i+k];
        }
        rgba[i+3]=255;
    }
    return {rgba,tint:tint.map(v=>Math.round(v/(SIZE*SIZE))),size:SIZE};
}
// 8 bit RGB/RGBA, non-interlaced. Bound output even on Node 8, where
// inflateSync does not support a maximum output length.
function png(b,done){
    if (b.length<45 || b.toString('hex',0,8)!=='89504e470d0a1a0a' || b.toString('ascii',12,16)!=='IHDR') return done(null);
    const w=b.readUInt32BE(16), h=b.readUInt32BE(20), n=b[25]===6?4:b[25]===2?3:0;
    if(!w||!h||w*h>LIMIT||w>2048||h>2048||!n||b[24]!==8||b[26]||b[27]||b[28])return done(null);
    const chunks=[];
    for(let at=33;at+12<=b.length;){
        const len=b.readUInt32BE(at), tag=b.toString('ascii',at+4,at+8);
        if(at+12+len>b.length||chunks.length>1024)return done(null);
        if(tag==='IDAT')chunks.push(b.slice(at+8,at+8+len));
        at+=len+12;
        if(tag==='IEND')break;
    }
    const stride=w*n+1, rows=Buffer.alloc(stride*h), stream=zlib.createInflate();
    let used=0,ended=false;
    const finish=v=>{if(!ended){ended=true;done(v)}};
    stream.on('error',()=>finish(null));
    stream.on('data',v=>{
        if(used+v.length>rows.length){stream.destroy();return finish(null)}
        used+=v.copy(rows,used);
    });
    stream.on('end',()=>{
        if(ended||used!==rows.length)return finish(null);
        const data=Buffer.alloc(w*h*4,255);
        for(let y=0;y<h;y++){
            const f=rows[y*stride];
            if(f>4)return finish(null);
            for(let col=0;col<w*n;col++){
                const i=y*stride+1+col, a=col<n?0:rows[i-n], u=y?rows[i-stride]:0, d=y&&col>=n?rows[i-stride-n]:0;
                let delta=0;
                if(f===1)delta=a;
                if(f===2)delta=u;
                if(f===3)delta=(a+u)>>1;
                if(f===4){
                    const pa=Math.abs(u-d),pb=Math.abs(a-d),pc=Math.abs(a+u-2*d);
                    delta=pa<=pb&&pa<=pc?a:pb<=pc?u:d;
                }
                rows[i]+=delta;
                data[4*(y*w+Math.floor(col/n))+col%n]=rows[i];
            }
        }
        finish(square({data,width:w,height:h}));
    });
    stream.end(Buffer.concat(chunks));
}
function id(v){return v==null?'':JSON.stringify(v)}
class Artwork {
    constructor(){this.revision=0;this.ticket=0;this.cover=null}
    clear(){
        this.ticket++;this.revision++;this.cover=null;this.packet=null;this.last=null;
    }
    track(v,title,artist){
        const key=JSON.stringify([title,artist]), tid=id(v.trackId);
        if(key!==this.key || (tid && tid!==this.tid)){
            const early=this.early;
            this.clear();
            this.key=key;this.tid=tid;this.early=null;
            if(early && early.tid===tid && Date.now()-early.when<2500)this.decode(early.bytes);
        }
    }
    feed(v){
        if(!v || (v.sink!==undefined && v.sink!==0 && v.sink!=='FRONT'))return;
        const b=bytes(v.coverArt||v.image||v.bytes||v.data||v.imageData||v.binaryData||v.picture||v);
        if(!b||!b.length){if(v.totalSize===0)this.clear();return}
        const total=v.totalSize||b.length, off=v.offset==null?0:v.offset, tid=id(v.trackId);
        if(!Number.isInteger(off)||!Number.isInteger(total)||total>LIMIT||off<0||off+b.length>total)return;
        let payload=b;
        if(total!==b.length){
            const key=JSON.stringify([tid,id(v.coverArtId),total]);
            if(!this.packet||this.packet.key!==key)this.packet={key,data:Buffer.alloc(total),seen:Buffer.alloc(total),left:total};
            const p=this.packet;
            b.copy(p.data,off);
            for(let i=off;i<off+b.length;i++)if(!p.seen[i]){p.seen[i]=1;p.left--}
            if(p.left)return;
            payload=p.data;this.packet=null;
        }else this.packet=null;
        if(!this.key || (tid && this.tid && tid!==this.tid)){
            this.early={tid,bytes:payload,when:Date.now()};return;
        }
        this.decode(payload);
    }
    decode(b){
        if(this.last && this.last.equals(b))return;
        this.last=b;const ticket=++this.ticket;
        const publish=cover=>{if(this.ticket===ticket){this.cover=cover;this.revision++}};
        setImmediate(()=>{
            if(this.ticket!==ticket)return;
            try{
                if(b[0]===137)return png(b,publish);
                if(b[0]!==255||b[1]!==216)return publish(null);
                const image=require('./g20_jpeg')(b,{useTArray:true,maxResolutionInMP:1,maxMemoryUsageInMB:24,tolerantDecoding:false});
                publish(square(image));
            }catch(_){publish(null)}
        });
    }
}
module.exports=Artwork;

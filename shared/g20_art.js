'use strict';
// Album art for the active BMW source.
const zlib = require('zlib');
const LIMIT = 2 * 1024 * 1024, SIZE = 204;
function bytes(v) {
    for(let i=0;i<5&&v&&typeof v==='object';i++){
        if(Buffer.isBuffer(v)||Array.isArray(v))break;
        if(v instanceof ArrayBuffer)return v.byteLength<=LIMIT?Buffer.from(v):null;
        if(ArrayBuffer.isView(v))return v.byteLength<=LIMIT?Buffer.from(v.buffer,v.byteOffset,v.byteLength):null;
        v=v.byteBufferValue||v.binaryValue||v.bytes||v.data||v.value||v.stringValue;
    }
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
// Only use local HMI media files, never a network location. Do not follow
// symlinks or read unbounded files. Validate the signature before decoding.
const fs=require('fs');
function localName(value){
    if(typeof value!=='string'||value.length>512)return '';
    let file;
    try{file=decodeURIComponent(value.replace(/\0+$/,'').trim().replace(/^file:\/\/(?:localhost)?(?=\/)/i,''))}
    catch(_){return ''}
    if(!/^\/(tmp|var|mnt|data|fs|dev\/shmem|run|private\/tmp)\//.test(file)||
       /[\x00-\x1f\\]|(?:^|\/)\.\.?(?:\/|$)/.test(file))return '';
    if(!/\.(jpe?g|png)$/i.test(file)&&!/cover|artwork|thumbnail/i.test(file))return '';
    return file;
}
function readLocal(file,done){
    fs.realpath(file,(error,resolved)=>{
        if(error||!localName(resolved))return done(null);
        fs.open(resolved,fs.constants.O_RDONLY|fs.constants.O_NOFOLLOW|fs.constants.O_NONBLOCK,(err,fd)=>{
            if(err)return done(null);
            const finish=v=>fs.close(fd,()=>done(v));
            fs.fstat(fd,(ex,st)=>{
                if(ex||!st.isFile()||st.size<16||st.size>LIMIT)return finish(null);
                const b=Buffer.alloc(st.size);
                let used=0;
                function more(){
                    fs.read(fd,b,used,used?b.length-used:8,used,(e,n)=>{
                        if(e||!n)return finish(null);
                        used+=n;
                        if(used>=8&&!(b[0]===255&&b[1]===216)&&b.toString('hex',0,8)!=='89504e470d0a1a0a')return finish(null);
                        if(used===b.length)return finish(b);
                        more();
                    });
                }
                more();
            });
        });
    });
}
function id(v){
    if(v==null)return '';
    if(typeof v!=='object')return String(v);
    if(v.value!==undefined&&v.value!==v)return id(v.value);
    if(v.low!=null)return v.high?String(v.high)+':'+String(v.low):String(v.low>>>0);
    return '';
}

class Artwork {
    constructor(){this.revision=0;this.request=0;this.ticket=0;this.cover=null}
    file(path,tid){
        const name=localName(path);
        if(!name||this.pendingFile===name)return;
        if(this.cover&&name===this.loadedFile)return;
        this.pendingFile=name;
        const request=++this.request;
        readLocal(name,b=>{
            if(this.request!==request)return;
            this.pendingFile='';
            if(b){this.loadedFile=name;this.feed({trackId:tid,coverArt:b})}
        });
    }
    clear(){
        this.request++;this.pendingFile='';this.loadedFile='';
        this.ticket++;this.revision++;this.cover=null;this.packet=null;this.last=null;this.bad=false;
    }
    track(v,title,artist){
        const key=JSON.stringify([title,artist]), tid=id(v.trackId);
        if(key!==this.key || (tid && this.tid && tid!==this.tid)){
            const early=this.early;
            this.clear();
            this.key=key;this.tid=tid;this.early=null;
            if(early && (!tid||!early.tid||early.tid===tid) && Date.now()-early.when<3500)this.decode(early.bytes);
        }else if(tid)this.tid=tid;
    }
    feed(v){
        if(!v)return;
        const uri=v.coverArtUri||v.coverArtURL||v.coverArtUrl||v.coverArtPath||v.coverPath||v.artworkUri||v.imageUri||v.uri||v.filePath||v.path||v.coverArt;
        const file=uri&&typeof uri==='object'?uri.stringValue||uri.uri||uri.path:uri;
        const src=v.coverArt||v.image||v.bytes||v.data||v.imageData||v.binaryData||v.picture;
        if(localName(file)&&(!src||src===uri||!src.length))return this.file(file,v.trackId);
        const b=bytes(src||v);
        if(!b||!b.length)return;
        const total=Number(id(v.totalSize))||b.length, off=v.offset==null?0:Number(id(v.offset)), tid=id(v.trackId);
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
        this.request++;this.pendingFile='';
        this.last=b;const ticket=++this.ticket;
        const publish=cover=>{if(this.ticket===ticket){if(!cover){this.last=null;this.bad=true;return}this.bad=false;this.cover=cover;this.revision++}};
        setImmediate(()=>{
            if(this.ticket!==ticket)return;
            try{
                if(b[0]===137)return png(b,publish);
                if(b[0]!==255||b[1]!==216)return publish(null);
                const image=require('./g20_jpeg')(b,{useTArray:true,maxResolutionInMP:2,maxMemoryUsageInMB:32,tolerantDecoding:true});
                publish(square(image));
            }catch(_){publish(null)}
        });
    }
}
Artwork.id=id;
module.exports=Artwork;

'use strict';
// Run with node tools/bake_g20_type.js. Builds the G20 numerals, selector
// and fixed dial lettering from these outlines. No system font dependency.
const path = require('path'), fs = require('fs'), zlib = require('zlib');
const dir = path.join(__dirname, '../apps/cluster_themes/hud/g20');
const pack = b => zlib.deflateSync(b,{level:9}).toString('base64');
const unpack = s => zlib.inflateSync(Buffer.from(s,'base64'));
const clamp = t => Math.max(0, Math.min(1,t));
const outlines = {
    '0': [68,'M31 0 L37 0 C58 0 68 10 68 30 L68 70 C68 90 58 100 37 100 L31 100 C10 100 0 90 0 70 L0 30 C0 10 10 0 31 0 Z M31 16 C21 16 18 21 18 32 L18 68 C18 79 21 84 31 84 L37 84 C47 84 50 79 50 68 L50 32 C50 21 47 16 37 16 Z'],
    '1': [39,'M0 19 L24 1 L39 1 L39 99 L21 99 L21 24 L0 39 Z'],
    '2': [67,'M2 5 C12 2 24 0 37 0 C57 0 66 8 66 25 L66 31 C66 44 61 50 49 57 L25 71 C19 75 18 77 18 83 L67 83 L67 99 L0 99 L0 85 C0 70 4 64 16 57 L40 43 C46 39 48 36 48 30 L48 27 C48 19 44 16 34 16 C22 16 12 18 2 21 Z'],
    '3': [66,'M1 4 C11 1 24 0 36 0 C55 0 64 8 64 23 L64 29 C64 38 60 44 52 48 C61 51 66 58 66 68 L66 75 C66 92 55 100 34 100 C20 100 8 99 0 96 L0 80 C10 83 21 84 32 84 C44 84 48 81 48 73 L48 69 C48 61 44 57 34 57 L13 57 L13 42 L33 42 C43 42 46 39 46 31 L46 27 C46 19 42 16 32 16 C20 16 10 17 1 20 Z'],
    '4': [72,'M0 64 L38 1 L59 1 L59 63 L72 63 L72 79 L59 79 L59 99 L41 99 L41 79 L0 79 Z M18 63 L41 63 L41 24 Z'],
    '5': [66,'M4 1 L64 1 L64 17 L20 17 L19 40 C26 39 33 39 38 39 C57 39 66 47 66 65 L66 73 C66 92 54 100 33 100 C20 100 8 99 0 96 L0 80 C11 83 20 84 32 84 C44 84 48 80 48 71 L48 67 C48 57 44 54 33 54 L2 54 Z'],
    '6': [68,'M63 3 L63 19 C57 17 49 16 40 16 C24 16 18 22 18 38 L18 42 C24 39 32 38 40 38 C58 38 68 46 68 64 L68 72 C68 91 56 100 34 100 C11 100 0 89 0 67 L0 39 C0 12 12 0 39 0 C48 0 56 1 63 3 Z M18 56 L18 67 C18 80 22 85 34 85 C46 85 50 81 50 71 L50 66 C50 57 46 53 36 53 C29 53 23 54 18 56 Z'],
    '7': [66,'M0 1 L66 1 L66 16 L28 99 L8 99 L47 17 L0 17 Z'],
    '8': [68,'M34 0 C56 0 66 8 66 24 L66 29 C66 39 62 45 54 49 C64 53 68 59 68 70 L68 75 C68 92 57 100 34 100 C11 100 0 92 0 75 L0 70 C0 59 4 53 14 49 C6 45 2 39 2 29 L2 24 C2 8 12 0 34 0 Z M34 15 C23 15 20 18 20 26 L20 30 C20 38 23 42 34 42 C45 42 48 38 48 30 L48 26 C48 18 45 15 34 15 Z M34 56 C22 56 18 60 18 69 L18 73 C18 82 22 85 34 85 C46 85 50 82 50 73 L50 69 C50 60 46 56 34 56 Z'],
    '9': [68,'6'],
    D: [81,'M0 1 L41 1 C68 1 81 14 81 40 L81 60 C81 86 68 99 41 99 L0 99 Z M19 18 L19 82 L39 82 C55 82 62 75 62 59 L62 41 C62 25 55 18 39 18 Z'],
    P: [73,'M0 1 L42 1 C63 1 73 11 73 30 L73 38 C73 57 63 67 42 67 L19 67 L19 99 L0 99 Z M19 18 L19 50 L40 50 C50 50 54 46 54 37 L54 31 C54 22 50 18 40 18 Z'],
    R: [79,'M0 1 L42 1 C63 1 73 11 73 30 L73 35 C73 49 66 59 55 62 L79 99 L56 99 L35 65 L19 65 L19 99 L0 99 Z M19 18 L19 49 L40 49 C51 49 54 45 54 36 L54 31 C54 22 51 18 40 18 Z'],
    N: [80,'M0 1 L20 1 L62 66 L62 1 L80 1 L80 99 L60 99 L18 34 L18 99 L0 99 Z'],
    M: [98,'M0 1 L22 1 L49 63 L76 1 L98 1 L98 99 L80 99 L80 33 L56 87 L42 87 L18 33 L18 99 L0 99 Z'],
    S: [70,'M66 4 L66 21 C57 18 47 16 35 16 C23 16 19 20 19 27 C19 34 22 36 30 39 L49 45 C64 50 70 56 70 72 C70 91 59 100 34 100 C19 100 8 98 0 95 L0 78 C11 82 22 84 34 84 C47 84 51 80 51 73 C51 66 48 64 40 61 L20 55 C6 50 0 43 0 28 C0 9 11 0 35 0 C47 0 57 1 66 4 Z']
};
// Polygonal approximation of cubic paths followed by even-odd scan conversion.
function trace(ch){
    const src=outlines[ch==='9'?'6':ch][1].match(/[MLCZ]|[0-9]+/g);
    const out=[];
    const next=()=>[+src.shift(),+src.shift()];
    let a,start;
    function line(b){out.push([a,b]);a=b}
    while(src.length){
        const cmd=src.shift();
        if(cmd==='M')start=a=next();
        else if(cmd==='L')line(next());
        else if(cmd==='Z')line(start);
        else if(cmd==='C'){
            const p=a,q=next(),r=next(),s=next();
            for(let j=1;j<=16;j++){
                const v=j/16,u=1-v;
                line([0,1].map(k=>p[k]*u*u*u+3*q[k]*u*u*v+3*r[k]*u*v*v+s[k]*v*v*v));
            }
        }
    }
    return out;
}
const edges={};
function glyph(ch,cap,cellHeight,stretch,lean,pad){
    const w=Math.ceil(cap*(outlines[ch][0]*stretch/100+lean))+pad*2;
    const mask=Buffer.alloc(w*cellHeight),lines=edges[ch]||(edges[ch]=trace(ch));
    const top=(cellHeight-cap)/2;
    for(let row=0;row<cellHeight;row++){
        const sum=new Float64Array(w);
        for(let j=0;j<8;j++){
            const t=(row+(j+.5)/8-top-(cellHeight===110&&/[0-9]/.test(ch)?5:0))/cap;
            if(t<0||t>=1)continue;
            const y=100*(ch==='9'?1-t:t),xs=[];
            for(const [[a,b],[c,d]] of lines){
                if((b>y)===(d>y))continue;
                const x=a+(c-a)*(y-b)/(d-b);
                xs.push(pad+cap*((ch==='9'?68-x:x)*stretch/100+lean*(1-t)));
            }
            xs.sort((a,b)=>a-b);
            for(let k=0;k<xs.length;k+=2){
                for(let i=Math.floor(xs[k]);i<xs[k+1];i++)
                    sum[i]+=Math.min(i+1,xs[k+1])-Math.max(i,xs[k]);
            }
        }
        for(let i=0;i<w;i++)mask[row*w+i]=Math.round(255*clamp(sum[i]/8));
    }
    return {w,mask};
}
function baked(ch,cap,h,stretch,lean){
    const {w,mask}=glyph(ch,cap,h,stretch,lean,3),edge=Buffer.alloc(w*h);
    for(let i=0;i<mask.length;i++)if(mask[i]){
        const x=i%w,y=Math.floor(i/w);
        for(let u=-3;u<=3;u++)for(let v=-3;v<=3;v++){
            if(x+u<0||x+u>=w||y+v<0||y+v>=h)continue;
            const j=i+v*w+u;
            edge[j]=Math.max(edge[j],Math.round(mask[i]*.80*clamp((3.6-Math.hypot(u,v))/1.75)));
        }
    }
    return {w,data:pack(mask),edge:pack(edge)};
}
function digits(a,m){
    const h=a.h,cap=h-10,lean=m ? .106 : .067,gap=-(Math.floor(cap*lean*.60)+1);
    const maxW=Math.floor((a.w-gap*2)/3);
    const stretch=Math.min(m?1.12:1,((maxW-6.02)/cap-lean)/.72);
    const glyphs=Array.from('0123456789',c=>baked(c,cap,h,stretch,lean));
    if(3*Math.max(...glyphs.map(g=>g.w))+2*gap>a.w)throw Error('Speed bounds');
    return {gap,glyphs};
}
function selector(m){
    const cap=m?71:78,lean=m ? .106 : .075,glyphs={},gap=-2;
    for(const c of 'DPMNRS12345678'){
        const digit=c>='0'&&c<='9';
        glyphs[c]=baked(c,digit?cap-10:cap,110,digit?1:1.04,lean);
    }
    for(const c of 'DMS')for(const v of '12345678')if(glyphs[c].w+glyphs[v].w+gap>176)throw Error('Gear bounds');
    return {gap,glyphs};
}
// Coordinates of the labels in the original plates. Values always come
// from the matching rail axis so that power and rpm never share a scale.
const classicL=[[412,97],[358,158],[293,227],[234,296],[261,373],[306,454],[357,535],[394,604]];
const classicR=[[1514,92],[1581,148],[1647,220],[1711,292],[1662,376],[1612,460],[1562,544],[1512,606]];
const percent=[[1516,96],[1587,182],[1688,292],[1644,394],[1632,484]];
const sportL=[[414,88],[362,148],[298,220],[250,292],[300,376],[356,460],[408,544],[470,610]];
const sportR=[[1492,92],[1550,148],[1608,220],[1666,292],[1614,376],[1562,460],[1510,544],[1458,606]];
const ml=[216,174,133,91,126,160,194,229,264].map((x,i)=>[x,138+54*i]);
const mr=[1688,1730,1771,1813,1778,1744,1709,1675,1640].map((x,i)=>[x,138+54*i]);
function scale(raw,cx,cy,text,h,style,red){
    const m=style==='m',focus=style==='focus';
    const sw=m?1.13:1,sl=m ? .095 : .055;
    const run=Array.from(text,ch=>glyph(ch,h,h,sw,sl,0));
    const gap=m?2:1, width=run.reduce((n,g)=>n+g.w+gap,0)-gap;
    const powerZero=cx===1632;
    const half=powerZero?38:Math.max(Math.ceil(width/2)+3,text.length===1?15:text.length===2?26:m?39:37);
    const height=38,w=half*2,x0=cx-half,y0=cy-height/2;
    const area=Buffer.alloc(w*height*4);
    // Continue the colour gradient from all four edges instead of
    // stamping an opaque rectangle over a reflective section of the dial.
    const field=new Float32Array(w*height*3);
    const bound=m?14:focus?15:17;
    const galleryZero=cx===688;
    const inside=(x,y)=>Math.abs(y-height/2)<bound&&x>0&&x<w-1;
    for(let y=0;y<height;y++)for(let x=0;x<w;x++){
        const i=y*w+x,off=((y0+y)*1920+x0+x)*4;
        for(let k=0;k<3;k++){
            const t=raw[off+k];
            field[i*3+k]=inside(x,y) ?
                (raw[off-4*x+k]+raw[off+4*(w-1-x)+k])*.5:t;
        }
        area[i*4+3]=raw[off+3];
    }
    for(let pass=0;pass<140;pass++)for(let y=height/2-bound+1;y<height/2+bound;y++){
        for(let j=3*(y*w+1);j<3*(y*w+w-1);j++){
            const avg=.25*(field[j-3]+field[j+3]+field[j-w*3]+field[j+w*3]);
            field[j]+=1.62*(avg-field[j]);
        }
    }
    for(let i=0;i<w*height;i++){
        const x=i%w,y=Math.floor(i/w),u=(x-w/2)/half,v=(y-height/2)/bound;
        const off=((y0+y)*1920+x0+x)*4;
        const shadow=Math.pow(clamp(1-u*u),1.6)*Math.pow(clamp(1-v*v),1.4);
        for(let k=0;k<3;k++){
            let val=field[i*3+k]*(1-shadow*(focus ? .24 : .06));
            if(powerZero){
                // The old percent zero straddles the diagonal. Continue the
                // two surfaces separately, sampling along the rail itself.
                const delta=y0+y-484;
                const step=delta<0?-25:25;
                const src=off+(step*1920-Math.round(step*.605))*4;
                const alpha=clamp((14-Math.abs(x-half))/3)*clamp((18-Math.abs(delta))/3);
                val=raw[off+k]*(1-alpha)+raw[src+k]*alpha;
            }
            if(galleryZero&&y0+y>=625)val=raw[off+k];
            area[i*4+k]=Math.round(val);
        }
    }
    const inset=powerZero?-21:0;
    let pen=Math.floor((w-width)/2)+inset;
    const y0ink=(height-h)>>1;
    for(const g of run){
        for(let y=0;y<h;y++)for(let x=0;x<g.w;x++){
            const v=g.mask[y*g.w+x]/255;
            if(!v)continue;
            for(let u=-2;u<=2;u++)for(let j=-2;j<=2;j++){
                if(u+x+pen<0||u+x+pen>=w)continue;
                const off=4*((y+y0ink+j)*w+pen+x+u);
                const dim=1-v*.21*clamp((2.5-Math.hypot(u,j))/1.8);
                for(let k=0;k<3;k++)area[off+k]=Math.round(area[off+k]*dim);
            }
        }
        pen+=g.w+gap;
    }
    pen=Math.floor((w-width)/2)+inset;
    for(const g of run){
        for(let y=0;y<h;y++)for(let x=0;x<g.w;x++){
            const v=g.mask[y*g.w+x]/255,i=4*((y+y0ink)*w+pen+x);
            const t=clamp((y/h-.6)*2.5);
            const col=red?[255,83-29*t,105-26*t]:[255-35*t,255-23*t,255-9*t];
            for(let k=0;k<3;k++)area[i+k]=Math.round(area[i+k]*(1-v)+v*col[k]);
            if(v)area[i+3]=255;
        }
        pen+=g.w+gap;
    }
    return {box:[x0,y0,w,height],area};
}
// Several drive modes have identical sections. Store each patch only
// once, in a single compressed buffer shared by the 27 layouts.
const offsets=new Map(),parts=[];
let length=0;
function store(o){
    const key=o.area.toString('base64');
    if(!offsets.has(key)){
        offsets.set(key,length);
        parts.push(o.area);
        length+=o.area.length;
    }
    return o.box.concat(offsets.get(key));
}
function labels(d,raw){
    const m=d.id==='g20_m_fi',sport=/^g20_(sport|plus)/.test(d.id),focus=/_focus$/.test(d.id);
    const style=m?'m':focus?'focus':'std',h=m?25:focus?25:28;
    const list=[];
    d.rails.forEach((r,side)=>{
        const positions=m?(side?mr:ml):r.key==='powerPct'?percent:r.axis.length===2?[[266,142],[688,608]]:
            sport?(side?sportR:sportL):(side?classicR:classicL);
        const values=r.axis.slice().reverse().map(v=>String(r.key==='rpm'?v[0]/1000:v[0]));
        if(positions.length!==values.length)throw Error(d.id);
        positions.forEach(([x,y],j)=>{
            const size=values[j].length===3&&!m?Math.min(26,h):h;
            list.push(scale(raw,x,y,values[j],size,style,m&&side&&j<2));
        });
    });
    return list.map(store);
}
const type={speeds:{},gears:{base:selector(false),m:selector(true)},dials:{}};
for(const name of fs.readdirSync(dir).filter(n=>/^g20_.*\.json$/.test(n)).sort()){
    const d=JSON.parse(fs.readFileSync(path.join(dir,name))),m=d.id==='g20_m_fi';
    for(const a of [d.speed,d.mapSpeed]){
        const id=a.w+'x'+a.h;
        if(!type.speeds[id])type.speeds[id]=digits(a,m);
    }
    if(!d.rails.length)continue;
    type.dials[d.id]=labels(d,unpack(d.rgba));
    if(d.mapBase)type.dials[d.id+'.map']=labels(d,unpack(d.mapBase));
}
type.bytes=length;
type.atlas=pack(Buffer.concat(parts));
fs.writeFileSync(path.join(dir,'type.json'),JSON.stringify(type)+'\n');

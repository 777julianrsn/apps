'use strict';
// The front display is a presentation of the current item. Its first two
// lines can be ARTIST + ALBUM. Resolve the item from the player as well.
const Artwork=require('./g20_art');
const PLAYER='de.bmw.infotainment.entertainment.mediaplayer.MediaPlayer';
const id=Artwork.id;
function tag(v){
    if(v&&typeof v==='object')v=v.name!=null?v.name:v.value;
    return v==null?'':String(v).toUpperCase();
}
function front(v){
    if(!v)return false;
    const dest=tag(v.sink);
    return !dest||dest==='0'||/(^|_)FRONT$/.test(dest);
}
function value(v){
    for(let i=0;i<5&&v&&typeof v==='object';i++){
        if(Array.isArray(v)||ArrayBuffer.isView(v)||v instanceof ArrayBuffer)return v;
        v=v.stringValue||v.byteBufferValue||v.binaryValue||v.bytes||v.data||v.text||v.value;
    }
    return v;
}
function sources(api){
    let names=[];
    try{
        const list=api.loadConfig(PLAYER).instances;
        names=Array.isArray(list)?list.map(v=>typeof v==='object'?v.name||v.instance||v.id:v):
            typeof list==='string'?[list]:Object.keys(list);
    }catch(_){}
    names=names.filter(s=>/carplay|a2dp|bluetooth|btmedia|ipod|usb|androidauto/i.test(s));
    if(!names.length)names=['CarPlayMedia'];
    return Array.from(new Set(names)).sort((a,b)=>Number(/carplay/i.test(b))-Number(/carplay/i.test(a))).slice(0,6);
}
class Media {
    constructor(host,clean,iface){
        this.host=host;this.clean=v=>typeof v==='string'?clean(v).slice(0,200):'';
        this.iface=iface;this.art=new Artwork();this.slots=[];this.base={};this.third={};
        this.next=0;this.sequence=0;this.version=0;this.stopped=false;
    }
    start(car){
        this.car=car;
        const api=this.host.ctx.signals;
        sources(api).forEach(name=>{
            const slot={name,state:null};
            this.slots.push(slot);
            const handlers={
                currentItemMetadata:v=>this.item(slot,v),
                playerState:v=>{
                    const t=tag(v&&(v.playerState!=null?v.playerState:v.playState!=null?v.playState:v.state!=null?v.state:v));
                    if(/^(1|PLAY|PLAYING|STATE_PLAYING|PLAYER_STATE_PLAYING)$/.test(t)){
                        if(slot.state!==true)slot.order=++this.sequence;
                        slot.state=true;
                    }else if(/^(0|2|3|4)$|PAUSE|STOP|INACTIVE|IDLE|NOT_PLAY/.test(t))slot.state=false;
                    this.select();
                }
            };
            slot.handlers=handlers;
            api.watch(PLAYER,name,handlers,this.host.log).then(sub=>{
                if(this.stopped&&sub.shutdown)sub.shutdown();else slot.sub=sub;
            }).catch(()=>{});
        });
    }
    stop(){
        this.stopped=true;this.art.clear();
        this.slots.forEach(s=>{if(s.sub&&s.sub.shutdown)s.sub.shutdown()});
    }
    hmi(v){
        if(!front(v))return;
        const o={tid:id(v.trackId)}, fallback=[];
        for(const line of ['first','second','third']){
            const kind=tag(v[line+'LineType']), text=this.clean(v[line+'LineText']);
            if(!text)continue;
            if(kind==='1'||/ARTIST$/.test(kind))o.artist=text;
            else if(kind==='2'||/ALBUM$/.test(kind))o.album=text;
            else if(kind==='3'||/TITLE$|TRACK$|SONG$/.test(kind))o.title=text;
            else fallback.push(text);
        }
        const rows=typeof v.threeRowText==='string'?v.threeRowText.split(/[\r\n]+/).map(this.clean):[];
        const distinct=s=>s&&s!==o.album&&s!==o.artist;
        if(!o.title)o.title=fallback.find(distinct)||rows.find(distinct)||'';
        // Some sources send the new player item just before the HMI track id.
        // Match it by title or the independently reported artist and album.
        if(!o.artist)o.artist=fallback.concat(rows).find(s=>s&&s!==o.album&&s!==o.title)||'';
        if(o.tid&&this.base.tid&&o.tid!==this.base.tid){
            this.baseChanged=++this.sequence;
            if(this.third.tid!==o.tid)this.third={};
        }
        this.base=o;
        this.select();
        if(v.coverArt||v.coverArtUri||v.coverArtPath||v.coverArtURL||v.coverArtUrl||v.artworkUri)this.cover(v);
    }
    menu(v){
        if(!front(v))return;
        this.third={tid:id(v.trackId),artist:this.clean(v.firstLineText),second:this.clean(v.secondLineText),
            title:this.clean(v.thirdLineText),when:Date.now()};
        this.select();
    }
    item(slot,v){
        if(!v)return;
        const rows=Array.isArray(v)?v:v.metadata;
        const o={title:this.clean(value(v.title||v.trackTitle||v.track)),artist:this.clean(value(v.artist)),
            album:this.clean(value(v.album)),art:v.coverArt||v.artwork||v.coverArtUri||v.artworkUri||v.coverFile};
        if(Array.isArray(rows))rows.forEach(row=>{
            if(!row)return;
            const key=tag(row.key), data=value(row.value);
            if(key==='3'||key==='40'||key==='EPISODE'||/(^|_)TITLE$|^TRACK$|^SONG$/.test(key))o.title=this.clean(data);
            else if(key==='5'||key==='ARTIST'||key==='PERFORMER'||key==='32'||key==='47'||key==='SERIES')o.artist=this.clean(data);
            else if(key==='7'||key==='ALBUM')o.album=this.clean(data);
            else if(!o.artist&&(key==='9'||key==='ALBUM_ARTIST'))o.artist=this.clean(data);
            else if(/^(16|17|18)$|COVER|ARTWORK|THUMB|IMAGE/.test(key)){
                const raw=row.value||{};
                const binary=raw.byteBufferValue||raw.binaryValue||raw.bytes;
                const art=binary&&binary.length?binary:data;
                if(art&&(!o.art||typeof art!=='string'))o.art=art;
            }
        });
        if(!o.title&&!o.artist&&!o.art)return;
        if(!o.title&&o.art&&slot.track&&(!o.artist||o.artist===slot.track.artist))Object.assign(o,slot.track,{art:o.art});
        if(!slot.track||slot.track.title!==o.title||slot.track.artist!==o.artist){
            slot.changed=++this.sequence;slot.changedAt=Date.now();
        }
        slot.track=o;
        this.select();
    }
    select(){
        if(this.stopped)return;
        const b=this.base,other=this.third;
        const eligible=this.slots.filter(s=>{
            const m=s.track;
            if(!m||!m.title||/^(Apple CarPlay|CarPlay|Bluetooth|Android Auto)$/i.test(m.title))return false;
            const match=(b.title&&b.title===m.title)||(!b.title&&b.artist&&m.artist===b.artist&&(!b.album||!m.album||b.album===m.album));
            if(m.title===b.album&&m.title!==b.title&&other.title&&other.title!==b.album)return false;
            if(s.state!==true)return match||(!b.title&&!b.artist&&s.state===null&&/carplay/i.test(s.name));
            if(this.baseChanged>s.changed&&b.title!==m.title){
                if(!match||!s.changedAt||Date.now()-s.changedAt>1200)return false;
            }
            return true;
        });
        const slot=eligible.sort((a,b)=>Number(b.state===true)-Number(a.state===true)||(b.order||0)-(a.order||0))[0];
        const player=slot&&slot.track;
        const paired=other.title&&(!other.tid||!b.tid||other.tid===b.tid)&&
            (!b.artist||b.artist===other.artist||b.artist===other.second||!other.artist)&&other.title!==b.album&&other.title!==b.artist;
        const title=player?player.title:b.title||(paired?other.title:'');
        const artist=(player&&player.artist)||b.artist||(paired&&other.artist!==b.album?other.artist:'')||'';
        const tid=b.tid||other.tid||'';
        const key=JSON.stringify([title,artist,tid]);
        this.source=slot?slot.name:paired&&!b.title?'BMW Menu':'BMW';
        const m=this.host.media||(this.host.media={});
        if(this.current!==key){
            const changed=this.tid&&tid&&this.tid!==tid;
            if(changed||m.title&&m.title!==title){m.total=0;m.elapsed=0;m.moved=0;m.at=0}
            if(!changed&&((!m.title&&artist===m.artist)||(title&&m.title===title&&(!artist||!m.artist)))){
                this.art.key=JSON.stringify([title,artist]);
            }
            this.current=key;this.tid=tid;this.version++;this.next=0;
            this.art.track({trackId:tid},title,artist);
            m.title=title;m.artist=artist;
        }
        if(player&&player.art){
            this.art.feed({coverArt:player.art,trackId:tid});
            player.art=null;
        }
    }
    cover(v){if(front(v)&&!this.stopped)this.art.feed(v)}
    refresh(now){
        if(this.stopped||now<this.next||!this.host.widgets.has('g20'))return;
        const view=this.host.setting('g20View');
        if(view!=='music'&&view!=='dash')return;
        const missing=!this.art.cover||!this.host.media||!this.host.media.title;
        this.next=now+(missing?2400:12000);
        const version=this.version;
        const read=(sub,f,handler)=>{
            if(!sub||!sub.proxy||sub.available===false||!sub.proxy.getValue)return;
            setImmediate(()=>{
                if(this.stopped||version!==this.version)return;
                try{sub.proxy.getValue(f,1700).then(v=>{
                    if(!this.stopped&&version===this.version&&v)handler(v);
                }).catch(()=>{})}catch(_){}
            });
        };
        const sub=(this.car.subs||[]).find(s=>s.iface===this.iface);
        read(sub,'playerMetadata',v=>this.hmi(v));
        if(!this.base.title)read(sub,'mainMenuMetadata',v=>this.menu(v));
        if(!this.art.cover)read(sub,'coverArt',v=>this.cover(v));
        const active=this.slots.find(s=>s.state===true)||this.slots[0];
        if(active)read(active.sub,'currentItemMetadata',v=>{
            if(!this.host.media.title&&this.baseChanged>active.changed)active.changed=++this.sequence;
            active.handlers.currentItemMetadata(v);
        });
    }
    status(){
        const source=this.source||'BMW';
        const a=this.art;
        return 'Musik  ·  '+source+'  ·  '+(this.host.media&&this.host.media.title?'Titel empfangen':'Kein Liedtitel')+
            '  ·  '+(a.cover?'Cover empfangen':a.bad?'Bildformat nicht lesbar':a.packet?'Cover wird geladen':'Kein Cover empfangen');
    }
}
module.exports=Media;

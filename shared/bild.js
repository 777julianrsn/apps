'use strict';
/**
 * bild.js - pictures for the "bild" widget (own designs, apps/cluster_themes/eigene/, EIGENE_DESIGNS.md).
 *
 * tools/eigene_designs.py turns each PNG of a design into hud/bilder/<name>.json:
 *   { "w", "h", "fmt": "etc2rgba", "data": base64 }   (ETC2 RGBA8, 16 bytes a 4x4 block, w and h multiples of 4)
 * It goes to cluster-render once per connection as an asset (one byte a pixel of its pixel memory: a whole
 * 1920x720 picture is 1.3 MiB) and every "bild" widget showing a part of it samples it in an effect layer
 * (shaders.js bild). A cluster-render that refuses etc2rgba (older than 0.5.9) gets the picture decoded here,
 * as plain RGBA at half size (bild_etc2.js), and the layout is built again.
 * Assets are kept across rebuilds while a layout uses them; the rest are dropped after each rebuild (sweep).
 */
const data = require('./hud_data');
const etc2 = require('./bild_etc2');

const mib = (b) => (b / 1048576).toFixed(2) + ' MiB';

class Bilder {
    constructor(log, target) {
        this.log = log;
        this.target = target;
        this.assets = new Map();     // "<conn>:<name>[:rgba]" -> { ref, c, w, h, fmt, bytes, name }
        this.used = new Set();
        this.noEtc2 = false;
    }

    /** The picture's file, checked; throws with the reason. */
    pic(name) {
        if (!/^[a-z0-9_-]+$/i.test(String(name))) throw new Error('Bildname "' + name + '" ist ungültig');
        const d = data.json('bilder/' + name + '.json');
        if (!d || !d.data || !(d.w > 0) || !(d.h > 0)) throw new Error('Bild "' + name + '" fehlt in hud/bilder');
        return d;
    }

    /** Called at the start of a rebuild: what it uses is noted, the rest is dropped by sweep(). */
    begin() { this.used.clear(); }

    /** The picture as an asset on connection c (index ci), made once and kept. */
    asset(c, ci, name) {
        const key = ci + ':' + name + (this.noEtc2 ? ':rgba' : '');
        this.used.add(key);
        if (this.assets.has(key)) return this.assets.get(key);
        const d = this.pic(name), raw = Buffer.from(d.data, 'base64');
        let a = null;
        if (!this.noEtc2 && d.fmt === 'etc2rgba') {
            const ref = c.asset({ target: this.target, format: 'etc2rgba', w: d.w, h: d.h, sampling: 'bilinear' });
            if (ref) { c.pixels(ref, null, raw); a = { ref, c, w: d.w, h: d.h, fmt: 'etc2rgba', bytes: d.w * d.h, name }; }
        }
        if (!a) {
            const rgba = d.fmt === 'etc2rgba' ? etc2.decode(raw, d.w, d.h) : raw;
            const small = etc2.half(rgba, d.w, d.h), w = d.w >> 1, h = d.h >> 1;
            const ref = c.asset({ target: this.target, format: 'rgba8', w, h, sampling: 'bilinear' });
            if (!ref) throw new Error('Bild "' + name + '": asset refused');
            c.pixels(ref, null, small);
            a = { ref, c, w, h, fmt: 'rgba8', bytes: w * h * 8, name };
        }
        this.assets.set(key, a);
        this.log.info('Bild "' + name + '": ' + a.fmt + ' ' + a.w + 'x' + a.h + ', ' + mib(a.bytes) + ' of pixel memory');
        return a;
    }

    /** cluster-render refused something: true when it was one of our ETC2 pictures (then build again without ETC2). */
    refused(ci, ref, reason) {
        if (this.noEtc2) return false;
        let ours = false;
        this.assets.forEach((a, k) => { if (a.ref === ref && k.indexOf(ci + ':') === 0 && a.fmt === 'etc2rgba') ours = true; });
        if (!ours && !/etc2/i.test(String(reason || ''))) return false;
        this.log.warn('Bilder: cluster-render refused ETC2 (' + reason + '); sending pictures as plain RGBA at half size');
        this.noEtc2 = true;
        this.assets.forEach((a) => { try { a.c.drop(a.ref); } catch (e) { /* gone */ } });
        this.assets.clear();
        return true;
    }

    /** After a rebuild: drop the pictures it doesn't use; returns the bytes of pixel memory the rest take. */
    sweep() {
        let n = 0;
        this.assets.forEach((a, k) => {
            if (this.used.has(k)) { n += a.bytes; return; }
            try { a.c.drop(a.ref); } catch (e) { /* gone */ }
            this.assets.delete(k);
        });
        return n;
    }

    /** The app stops or the connections are closed: the client forgets its assets. */
    clear() { this.assets.clear(); this.used.clear(); }
}

module.exports = Bilder;

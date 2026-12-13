'use strict';
/**
 * eigene_pruefen.js <layout.json> ... - checks own designs' layouts (tools/eigene_designs.py) with the app's own check
 * (shared/layouts.js: what the app would refuse) and shared/visible.js (what the driver can't see). Hints on stdout,
 * errors on stderr (exit 1). Run by eigene_designs.py; plain Node, no dependencies.
 */
const fs = require('fs');
const path = require('path');
const Module = require('module');

const ROOT = path.join(__dirname, '..');
const HUD = path.join(ROOT, 'apps', 'cluster_themes', 'hud');
// shared/ requires the kit as ./kit/... (the build puts it there); from the repo it is kit/runtime/
const resolve = Module._resolveFilename;
Module._resolveFilename = function (req, parent, ...rest) {
    if (req.indexOf('./kit/') === 0 && parent && parent.filename && path.dirname(parent.filename) === path.join(ROOT, 'shared')) {
        req = path.join(ROOT, 'kit', 'runtime', req.slice(6));
    }
    return resolve.call(this, req, parent, ...rest);
};

const Layouts = require('../shared/layouts');
const visible = require('../shared/visible');

const tmp = path.join(require('os').tmpdir(), 'eigene_pruefen_data');
const L = new Layouts(tmp, { info() {}, warn() {} }, [1920, 720]);
const exists = (sub, name) => fs.existsSync(path.join(HUD, sub, name + '.json'));
const BACKGROUND = { fill: true, bild: true, meter: false };
let bad = 0;

process.argv.slice(2).forEach((f) => {
    const name = path.basename(f, '.json');
    let raw;
    try { raw = JSON.parse(fs.readFileSync(f, 'utf8')); } catch (e) { console.error(name + ': kein gültiges JSON (' + e.message + ')'); bad++; return; }
    try { L._validate(raw, name); } catch (e) { console.error(e.message); bad++; return; }
    const pending = process.env.EIGENE_NUR_PRUEFEN === '1';     // --pruefen: pictures and fonts are not made yet
    raw.widgets.forEach((w) => {
        if (w.font && !pending && !exists('fonts', w.font)) { console.error(name + ': widget "' + w.id + '": Schrift "' + w.font + '" fehlt in hud/fonts'); bad++; }
        if (w.type === 'bild' && !pending && !exists('bilder', w.bild)) { console.error(name + ': widget "' + w.id + '": Bild "' + w.bild + '" fehlt in hud/bilder'); bad++; }
    });
    // what the driver can't see: only for what carries information (a background may run under the hood)
    visible.check(raw.widgets.filter((w) => !BACKGROUND[w.type] && !w.stripRow), 'panel').forEach((m) => {
        console.log(name + ': ' + m
            .replace(/ px under the hood/, ' px unter der Haube (dort sieht man nichts)')
            .replace(/top-left corner/, 'obere linke Ecke').replace(/top-right corner/, 'obere rechte Ecke').replace(/top edge at x/, 'Oberkante bei x')
            .replace(/overlaps BMW's seat-belt light/, 'liegt unter BMWs Gurt-Warnleuchte'));
    });
});
process.exit(bad ? 1 : 0);

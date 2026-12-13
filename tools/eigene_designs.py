#!/usr/bin/env python3
"""eigene_designs.py - baut die eigenen Designs aus eigene-designs/ in die App Cluster Themes ein.

    python3 tools/eigene_designs.py            # alles bauen, app.json anpassen, Version hochzählen wenn sich etwas geändert hat
    python3 tools/eigene_designs.py --pruefen  # nur prüfen, nichts schreiben (Fehler: Exit-Code 1)

Läuft auf GitHub (.github/workflows/eigene-designs.yml) bei jedem Push in eigene-designs/, oder auf dem eigenen Rechner
(pip install pillow numpy etcpak). Beschreibung für Nutzer: EIGENE_DESIGNS.md.

Pro Ordner eigene-designs/<ordner>/ entsteht das Design "eigen_<ordner>":
  hud/layouts/eigen_<ordner>.json    das Layout (Widgets wie die eingebauten Themes, shared/hud.js)
  hud/bilder/eigen_<ordner>_<bild>.json   jedes benutzte PNG als ETC2-Textur (shared/bild.js)
  hud/fonts/eigen_<schrift>.json     jede benutzte Schrift in jeder benutzten Größe (Atlas wie tools/bake_fonts.py)
  hud/previews/eigen_<ordner>.json   das Bild der App-Seite (groß und klein)
  eigene-designs/<ordner>/vorschau.png   dieselbe Vorschau in voller Größe, zum Anschauen auf GitHub
und die Auswahllisten in app.json bekommen den Eintrag (Theme, In Comfort, In Sport, In Eco Pro, Hybrid, Electric).
Ordner, die es nicht mehr gibt, fliegen samt ihren Dateien wieder raus. Alles mit dem Präfix eigen_ gehört diesem
Werkzeug; nichts anderes wird angefasst. Die Version in app.json zählt hoch, sobald sich das Ergebnis ändert
(eigene-designs/.stand merkt sich den letzten Stand), sonst bietet der Store kein Update an.
Die Quellen liegen außerhalb von apps/, weil der Build jeden Ordner der App mit ins Paket packt.
"""
import base64
import hashlib
import json
import os
import re
import subprocess
import sys
import zlib

import numpy as np
from PIL import Image, ImageDraw, ImageFont

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
APP = os.path.join(ROOT, 'apps', 'cluster_themes')
EIGENE = os.path.join(ROOT, 'eigene-designs')
STAND = os.path.join(EIGENE, '.stand')
HUD = os.path.join(APP, 'hud')
FONTS_SRC = os.path.join(HERE, 'fonts-src')
sys.path.insert(0, HERE)
import bake_fonts  # noqa: E402  (bake(): derselbe Atlas wie die eingebauten Schriften)

P = 'eigen_'
W, H = 1920, 720
TOP = 660                       # darunter die Infoleiste (Uhr, Reichweite, Außentemperatur) und BMWs Ganganzeige
GEAR_WINDOW = (1380, 1460)      # BMWs Gangbuchstabe unten rechts bleibt frei (sonst malt BMW eine schwarze Box drüber)

UPPER = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'
LOWER = 'abcdefghijklmnopqrstuvwxyz'
DIGITS = '0123456789'
VOLL = ''.join(chr(i) for i in range(32, 127)) + '°·äöüÄÖÜß€'

# "zeigt": (Text mit Platzhaltern, Zeichen die vorkommen können, breitestes Beispiel für die Box, Beispiel für die Vorschau)
ZEIGT = {
    'tempo': ('{{speed}}', '-' + DIGITS, '288', '98'),
    'einheit': ('{{u:speedLc}}', 'kmh/mp', 'km/h', 'km/h'),
    'gang': ('{{gear}}', 'PRNDSM-' + DIGITS, 'M8', 'D3'),
    'drehzahl': ('{{rpm}}', '-' + DIGITS, '8888', '4200'),
    'fahrmodus': ('{{mode}}', UPPER + ' -', 'SPORT INDIVIDUAL', 'SPORT'),
    'uhrzeit': ('{{time}}', DIGITS + ':-', '88:88', '14:07'),
    'reichweite': ('{{range}} {{u:distLc}}', DIGITS + '- kmi', '888 km', '451 km'),
    'aussentemperatur': ('{{ambientN}}{{u:temp}}', DIGITS + '-+°CF', '-88°C', '21°C'),
    'oeltemperatur': ('{{oil}}{{u:temp}}', DIGITS + '-°CF', '188°C', '95°C'),
    'kuehlwasser': ('{{coolant}}{{u:temp}}', DIGITS + '-°CF', '188°C', '90°C'),
    'ladedruck': ('{{boost}} {{u:boost}}', DIGITS + '.- BARPSI', '-0.88 BAR', '1.1 BAR'),
    'tank': ('{{fuelPct}} %', DIGITS + '- %', '100 %', '64 %'),
    'schnitt': ('{{avgSpeed}} {{u:speedLc}}', DIGITS + '- kmh/mp', '288 km/h', '54 km/h'),
    'leistung': ('{{powerPct}} %', DIGITS + '- %', '100 %', '72 %'),
}
# "balken": Wert -> (Signal, min, max, Vorschau-Anteil)
BALKEN = {
    'drehzahl': ('rpm', 0, 7000, 0.6),
    'tempo': ('speed', 0, 260, 0.38),
    'tank': ('fuel', 0, 1, 0.64),
    'ladedruck': ('boost', 0, 1.5, 0.5),
    'oeltemperatur': ('oil', 40, 150, 0.5),
    'kuehlwasser': ('coolant', 40, 130, 0.55),
}
# was ein Ordner mit nur hintergrund.png bekommt
STANDARD = [
    {'zeigt': 'tempo', 'x': 960, 'y': 215, 'groesse': 210, 'ausrichtung': 'mitte'},
    {'zeigt': 'einheit', 'x': 960, 'y': 460, 'groesse': 30, 'ausrichtung': 'mitte', 'farbe': 'dezent'},
    {'zeigt': 'gang', 'x': 1480, 'y': 360, 'groesse': 110, 'gewicht': 'Regular'},
    {'zeigt': 'fahrmodus', 'x': 1484, 'y': 490, 'groesse': 26, 'farbe': 'akzent', 'gewicht': 'Medium', 'abstand': 3},
    {'zeigt': 'balken', 'wert': 'drehzahl', 'x': 700, 'y': 540, 'breite': 520, 'hoehe': 8, 'segmente': 52, 'luecke': 2},
]
# Schriften: Name -> (Datei in tools/fonts-src, Gewichte der variablen Schrift oder None)
FAMILIEN = {
    'outfit': ('Outfit[wght].ttf', ['Thin', 'ExtraLight', 'Light', 'Regular', 'Medium', 'SemiBold', 'Bold', 'ExtraBold', 'Black']),
    'orbitron': ('Orbitron[wght].ttf', ['Regular', 'Medium', 'SemiBold', 'Bold', 'ExtraBold', 'Black']),
    'barlow': ('Barlow-Medium.ttf', None),
    'barlow condensed': ({'semibold': 'BarlowCondensed-SemiBold.ttf', 'bold': 'BarlowCondensed-Bold.ttf'}, None),
    'barlow semi condensed': ({'medium': 'BarlowSemiCondensed-Medium.ttf', 'semibold': 'BarlowSemiCondensed-SemiBold.ttf'}, None),
    'michroma': ('Michroma-Regular.ttf', None),
    'dseg7': ('DSEG7Classic-Bold.ttf', None),
}
AUSRICHTUNG = {'links': 'left', 'mitte': 'center', 'rechts': 'right', 'left': 'left', 'center': 'center', 'right': 'right'}


class Fehler(Exception):
    pass


def slug(s):
    s = s.lower().replace('ä', 'ae').replace('ö', 'oe').replace('ü', 'ue').replace('ß', 'ss')
    s = re.sub(r'[^a-z0-9]+', '_', s).strip('_')
    return s[:40]


def farbe(v, farben, wo):
    """'#rgb', '#rrggbb', '#rrggbbaa' oder ein Name aus "farben" -> [r, g, b, a]."""
    if isinstance(v, list) and len(v) in (3, 4) and all(isinstance(x, (int, float)) for x in v):
        return [int(x) for x in v] + ([255] if len(v) == 3 else [])
    if isinstance(v, str) and v in farben:
        return farbe(farben[v], {}, wo)
    if isinstance(v, str) and re.fullmatch(r'#([0-9a-fA-F]{3}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})', v):
        h = v[1:]
        if len(h) == 3:
            h = ''.join(c * 2 for c in h)
        out = [int(h[i:i + 2], 16) for i in range(0, len(h), 2)]
        return out + ([255] if len(out) == 3 else [])
    raise Fehler('%s: Farbe "%s" verstehe ich nicht (so: "#ff3040", "#ff304080" mit Deckkraft, oder ein Name aus "farben")' % (wo, v))


def zahl(e, k, wo, standard=None, mn=None, mx=None):
    v = e.get(k, standard)
    if v is None:
        raise Fehler('%s: "%s" fehlt' % (wo, k))
    if not isinstance(v, (int, float)) or isinstance(v, bool):
        raise Fehler('%s: "%s" muss eine Zahl sein (ist %r)' % (wo, k, v))
    if (mn is not None and v < mn) or (mx is not None and v > mx):
        raise Fehler('%s: "%s" = %s liegt nicht zwischen %s und %s' % (wo, k, v, mn, mx))
    return v


# ---------------------------------------------------------------- Schriften

class Schriften:
    """Sammelt (Datei, Gewicht, Größe) -> Zeichen und backt am Ende pro Kombination einen Atlas."""

    def __init__(self):
        self.wunsch = {}        # name -> [pfad, gewicht, groesse, set(zeichen)]

    def datei(self, ordner, familie, gewicht, wo):
        f = str(familie).strip()
        if f.lower().endswith(('.ttf', '.otf')):
            p = os.path.join(ordner, f)
            if not os.path.isfile(p):
                raise Fehler('%s: Schriftdatei "%s" liegt nicht im Ordner' % (wo, f))
            vs = None
            try:
                vs = [n.decode() if isinstance(n, bytes) else n for n in ImageFont.truetype(p, 20).get_variation_names()]
            except Exception:
                vs = None
            return p, (self._gewicht(gewicht, vs, f, wo) if vs else None), os.path.splitext(os.path.basename(f))[0]
        k = f.lower()
        if k not in FAMILIEN:
            raise Fehler('%s: Schrift "%s" gibt es nicht. Eingebaut: %s, oder eine .ttf/.otf-Datei im Ordner'
                         % (wo, f, ', '.join(sorted(n.title() for n in FAMILIEN))))
        src, vs = FAMILIEN[k]
        if isinstance(src, dict):
            g = (gewicht or '').lower().replace(' ', '').replace('-', '') or sorted(src)[0]
            if g not in src:
                raise Fehler('%s: %s gibt es in %s' % (wo, f, ', '.join(sorted(src))))
            return os.path.join(FONTS_SRC, src[g]), None, k.replace(' ', '') + g
        return os.path.join(FONTS_SRC, src), (self._gewicht(gewicht, vs, f, wo) if vs else None), k.replace(' ', '')

    @staticmethod
    def _gewicht(g, vs, f, wo):
        if not g:
            return 'Regular' if 'Regular' in vs else vs[0]
        for v in vs:
            if v.lower() == str(g).lower().replace(' ', ''):
                return v
        raise Fehler('%s: Gewicht "%s" gibt es bei %s nicht (%s)' % (wo, g, f, ', '.join(vs)))

    def wollen(self, ordner, familie, gewicht, groesse, zeichen, wo):
        pfad, gew, basis = self.datei(ordner, familie, gewicht, wo)
        groesse = int(round(groesse))
        if pfad.startswith(FONTS_SRC):
            name = P + slug(basis + ('_' + gew if gew else '')) + '_' + str(groesse)
        else:   # eine eigene Datei: am Inhalt erkannt, damit zwei Ordner mit gleichem Dateinamen sich nicht stören
            h = hashlib.sha1(open(pfad, 'rb').read()).hexdigest()[:6]
            name = P + slug(basis + ('_' + gew if gew else '')) + '_' + h + '_' + str(groesse)
        e = self.wunsch.setdefault(name, [pfad, gew, groesse, set()])
        e[3].update(zeichen)
        return name

    def masse(self, name):
        """Zellhöhe und Breitenmessung (für Boxen und Vorschau) ohne zu backen."""
        pfad, gew, groesse, zeichen = self.wunsch[name]
        font = ImageFont.truetype(pfad, groesse)
        if gew:
            font.set_variation_by_name(gew)
        ink = [c for c in zeichen if c != ' ' and font.getbbox(c, anchor='ls')[2] > font.getbbox(c, anchor='ls')[0]]
        boxes = [font.getbbox(c, anchor='ls') for c in ink] or [(0, -groesse, groesse, 0)]
        top = min(b[1] for b in boxes)
        bottom = max(b[3] for b in boxes)
        return font, bottom - top + 2 * bake_fonts.PAD, bake_fonts.PAD - top

    def backen(self, out):
        neu = []
        for name, (pfad, gew, groesse, zeichen) in sorted(self.wunsch.items()):
            font = ImageFont.truetype(pfad, groesse)
            if gew:
                font.set_variation_by_name(gew)
            # nur Zeichen, die die Schrift wirklich hat (sonst ein leeres Kästchen)
            cs = ''.join(sorted(c for c in zeichen if c == ' ' or self._hat(font, c)))
            if not cs.strip():
                cs += '0'     # bake() braucht wenigstens ein Zeichen mit Tinte
            # bake() nimmt die Datei relativ zu tools/fonts-src (und schreibt sie so als "source" ins JSON)
            bake_fonts.bake(out, name, os.path.relpath(pfad, FONTS_SRC), groesse, cs, 0, gew)
            neu.append(name)
        return neu

    @staticmethod
    def _hat(font, c):
        try:
            b = font.getbbox(c, anchor='ls')
            return b[2] > b[0] and b[3] > b[1]
        except Exception:
            return False


# ---------------------------------------------------------------- Bilder

def bleed(a):
    """Durchsichtige Pixel bekommen die Farbe der nächsten sichtbaren (sonst dunkle Ränder beim Filtern und in ETC2)."""
    if a[..., 3].min() > 8:
        return a
    out = a.astype(np.float32)
    known = a[..., 3] > 8
    rgb = out[..., :3] * known[..., None]
    wsum = known.astype(np.float32)
    for _ in range(12):
        if known.all():
            break
        pr = np.pad(rgb, ((1, 1), (1, 1), (0, 0)))
        pw = np.pad(wsum, 1)
        acc = sum(pr[1 + dy:pr.shape[0] - 1 + dy, 1 + dx:pr.shape[1] - 1 + dx] for dy in (-1, 0, 1) for dx in (-1, 0, 1))
        accw = sum(pw[1 + dy:pw.shape[0] - 1 + dy, 1 + dx:pw.shape[1] - 1 + dx] for dy in (-1, 0, 1) for dx in (-1, 0, 1))
        new = (~known) & (accw > 0)
        rgb[new] = acc[new] / accw[new][:, None]
        wsum[new] = 1
        known = known | new
    out[..., :3] = np.where(known[..., None], rgb, 0)
    return np.clip(out + 0.5, 0, 255).astype(np.uint8)


def bild_laden(pfad, wo):
    if not os.path.isfile(pfad):
        raise Fehler('%s: Bild "%s" liegt nicht im Ordner' % (wo, os.path.basename(pfad)))
    try:
        im = Image.open(pfad)
        im.load()
    except Exception as e:
        raise Fehler('%s: "%s" ist kein lesbares Bild (%s)' % (wo, os.path.basename(pfad), e))
    return im.convert('RGBA')


def hintergrund(im, wo, warn):
    """1920x720 oder 1920x660 (sonst passend skaliert und mittig beschnitten) -> die oberen 1920x660."""
    if im.size not in ((W, H), (W, TOP)):
        warn('%s: das Bild ist %dx%d, erwartet 1920x720: ich skaliere es passend und schneide den Rest ab' % (wo, im.size[0], im.size[1]))
        k = max(W / im.size[0], H / im.size[1])
        im = im.resize((max(W, round(im.size[0] * k)), max(H, round(im.size[1] * k))), Image.LANCZOS)
        x0, y0 = (im.size[0] - W) // 2, (im.size[1] - H) // 2
        im = im.crop((x0, y0, x0 + W, y0 + H))
    return im.crop((0, 0, W, TOP))


def bild_speichern(im, name):
    """PNG (RGBA) -> hud/bilder/<name>.json als ETC2 (Breite und Höhe auf ein Vielfaches von 4 aufgefüllt)."""
    import etcpak
    w4, h4 = (im.size[0] + 3) // 4 * 4, (im.size[1] + 3) // 4 * 4
    if (w4, h4) != im.size:
        pad = Image.new('RGBA', (w4, h4), (0, 0, 0, 0))
        pad.paste(im, (0, 0))
        im = pad
    a = bleed(np.asarray(im, dtype=np.uint8))
    data = etcpak.compress_etc2_rgba(np.ascontiguousarray(a).tobytes(), w4, h4)
    if len(data) != w4 * h4:
        raise Fehler('ETC2: unerwartete Größe für %s' % name)
    os.makedirs(os.path.join(HUD, 'bilder'), exist_ok=True)
    with open(os.path.join(HUD, 'bilder', name + '.json'), 'w') as f:
        json.dump({'w': w4, 'h': h4, 'fmt': 'etc2rgba', 'data': base64.b64encode(data).decode('ascii')}, f, separators=(',', ':'))
    return w4, h4


# ---------------------------------------------------------------- ein Design

class Design:
    def __init__(self, ordner, schriften, warn):
        self.ordner = ordner
        self.id = P + slug(os.path.basename(ordner))
        self.schriften = schriften
        self.warn = warn
        self.bilder = {}          # Dateiname -> (Bildname, PIL-Bild)
        self.vorschau = []        # was die Vorschau malt
        if self.id == P:
            raise Fehler('Ordner "%s": der Name braucht Buchstaben oder Ziffern' % os.path.basename(ordner))

    def lesen(self):
        wo = os.path.basename(self.ordner)
        p = os.path.join(self.ordner, 'design.json')
        if os.path.isfile(p):
            try:
                with open(p, encoding='utf-8-sig') as f:
                    self.d = json.load(f)
            except ValueError as e:
                raise Fehler('%s/design.json ist kein gültiges JSON: %s' % (wo, e))
        else:
            if not os.path.isfile(os.path.join(self.ordner, 'hintergrund.png')):
                raise Fehler('%s: es fehlt design.json (oder wenigstens hintergrund.png)' % wo)
            self.d = {'elemente': STANDARD}       # nur ein Bild: Tempo, Gang, Fahrmodus und Drehzahlbalken an den üblichen Stellen
        if not isinstance(self.d, dict):
            raise Fehler('%s/design.json: oben muss ein { ... } stehen' % wo)
        self.name = str(self.d.get('name') or os.path.basename(self.ordner)).strip()[:40]
        return self

    def bild(self, datei, wo):
        """Ein PNG des Ordners als Textur: (Bildname, Bild)."""
        if datei not in self.bilder:
            name = self.id + '_' + slug(os.path.splitext(datei)[0])
            self.bilder[datei] = (name, bild_laden(os.path.join(self.ordner, datei), wo))
        return self.bilder[datei]

    def layout(self):
        if 'widgets' in self.d:
            return self._profi()
        return self._einfach()

    # -- das einfache Format: hintergrund + elemente
    def _einfach(self):
        d, wo0 = self.d, os.path.basename(self.ordner)
        farben = d.get('farben') or {}
        if not isinstance(farben, dict):
            raise Fehler('%s: "farben" muss { "name": "#rrggbb", ... } sein' % wo0)
        farben = dict({'text': '#ffffff', 'dezent': '#8c93a0', 'akzent': '#ff3b30'}, **farben)
        std_schrift = d.get('schrift', 'Outfit')
        std_gewicht = d.get('gewicht')
        widgets = []
        # Hintergrund: Bild oder Farbe über die ganze Fläche bis zur Infoleiste
        hg = d.get('hintergrund', 'hintergrund.png' if os.path.isfile(os.path.join(self.ordner, 'hintergrund.png')) else None)
        if hg:
            name, im = self.bild(hg, wo0 + ' hintergrund')
            im = hintergrund(im, wo0 + ' hintergrund', self.warn)
            self.bilder[hg] = (name, im)
            widgets.append({'id': 'hintergrund', 'type': 'bild', 'class': 'content', 'z': 0, 'x': 0, 'y': 0, 'w': W, 'h': TOP,
                            'bild': name, 'quelle': [0, 0, W, TOP]})
            self.vorschau.append(('bild', im, 0, 0, 1))
        else:
            c = farbe(d.get('hintergrundfarbe', '#000000'), farben, wo0 + ' hintergrundfarbe')
            widgets.append({'id': 'hintergrund', 'type': 'fill', 'class': 'content', 'z': 0, 'x': 0, 'y': 0, 'w': W, 'h': TOP, 'color': c})
            self.vorschau.append(('rect', 0, 0, W, TOP, c))
        elemente = d.get('elemente', [])
        if not isinstance(elemente, list):
            raise Fehler('%s: "elemente" muss eine Liste [ ... ] sein' % wo0)
        n = {}
        for i, e in enumerate(elemente):
            wo = '%s Element %d' % (wo0, i + 1)
            if not isinstance(e, dict) or 'zeigt' not in e:
                raise Fehler('%s: jedes Element braucht "zeigt" (z. B. "tempo")' % wo)
            z = str(e['zeigt']).lower()
            n[z] = n.get(z, 0) + 1
            wid = slug(z) + ('' if n[z] == 1 else str(n[z]))
            wo = '%s ("%s")' % (wo, z)
            if z == 'balken':
                widgets.append(self._balken(e, wid, farben, wo))
            elif z == 'bild':
                widgets.append(self._ueberlager(e, wid, wo))
            elif z == 'text' or z in ZEIGT:
                widgets.append(self._text(e, z, wid, farben, std_schrift, std_gewicht, wo))
            else:
                raise Fehler('%s: "zeigt": "%s" gibt es nicht. Möglich: %s, text, balken, bild'
                             % (wo, z, ', '.join(sorted(ZEIGT))))
        widgets += self._leiste(d.get('infoleiste', {}), farben, std_schrift, std_gewicht, wo0)
        return {'schemaVersion': 2, 'name': self.name, 'theme': 'minimal', 'packWaste': 3,
                '_about': 'Eigenes Design aus eigene-designs/%s, gebaut von tools/eigene_designs.py. Nicht hier ändern: '
                          'design.json im Ordner ändern, das Layout wird neu gebaut.' % os.path.basename(self.ordner),
                'widgets': widgets}

    def _text(self, e, z, wid, farben, std_schrift, std_gewicht, wo):
        if z == 'text':
            if not isinstance(e.get('text'), str) or not e['text']:
                raise Fehler('%s: "text" fehlt' % wo)
            tpl = e['text']
            frei = re.sub(r'\{\{[^}]*\}\}', '', tpl)
            zeichen = set(frei) | (set(VOLL) if '{{' in tpl else set())
            breit = tpl if '{{' not in tpl else tpl.replace('{{', '').replace('}}', '') + '88'
            beispiel = re.sub(r'\{\{[^}]*\}\}', '42', tpl)
        else:
            tpl, zs, breit, beispiel = ZEIGT[z]
            zeichen = set(zs)
            if 'vorne' in e or 'hinten' in e:
                vor, nach = str(e.get('vorne', '')), str(e.get('hinten', ''))
                tpl, breit, beispiel = vor + tpl + nach, vor + breit + nach, vor + beispiel + nach
                zeichen |= set(vor + nach)
        groesse = zahl(e, 'groesse', wo, 48, 8, 400)
        x = zahl(e, 'x', wo, None, 0, W)
        y = zahl(e, 'y', wo, None, 0, H)
        al = AUSRICHTUNG.get(str(e.get('ausrichtung', 'links')).lower())
        if not al:
            raise Fehler('%s: "ausrichtung" ist links, mitte oder rechts' % wo)
        font = self.schriften.wollen(self.ordner, e.get('schrift', std_schrift), e.get('gewicht', std_gewicht), groesse, zeichen | set(breit) | set(beispiel), wo)
        pil, zelle, _ = self.schriften.masse(font)
        bw = int(e['breite']) if isinstance(e.get('breite'), (int, float)) else int(pil.getlength(breit) * 1.08 + groesse * 0.2 + 8)
        x0 = x if al == 'left' else x - bw / 2 if al == 'center' else x - bw
        x0 = int(round(max(0, min(W - 1, x0))))
        bw = max(1, min(bw, W - x0))
        if y + zelle > H:
            raise Fehler('%s: bei y %d und Größe %d ragt der Text unten über den Bildschirm (Zellhöhe %d px)' % (wo, y, groesse, zelle))
        c = farbe(e.get('farbe', 'text'), farben, wo)
        w = {'id': wid, 'type': 'text', 'z': 5, 'x': x0, 'y': int(round(y)), 'w': bw, 'h': zelle, 'text': tpl,
             'font': font, 'color': c, 'align': al}
        if z == 'gang' and e.get('rot_beim_schalten', True):
            w['hotWhen'] = 'now'
        if isinstance(e.get('abstand'), (int, float)):
            w['spacing'] = e['abstand']
        if 'farbe_unten' in e:
            w['color2'] = farbe(e['farbe_unten'], farben, wo)
        self.vorschau.append(('text', w, beispiel, font))
        return w

    def _balken(self, e, wid, farben, wo):
        wert = str(e.get('wert', '')).lower()
        if wert not in BALKEN:
            raise Fehler('%s: "wert" ist einer von %s' % (wo, ', '.join(sorted(BALKEN))))
        sig, mn, mx, anteil = BALKEN[wert]
        x, y = zahl(e, 'x', wo, None, 0, W), zahl(e, 'y', wo, None, 0, H)
        bw, bh = zahl(e, 'breite', wo, None, 1, W), zahl(e, 'hoehe', wo, None, 1, H)
        if x + bw > W or y + bh > H:
            raise Fehler('%s: der Balken ragt über den Bildschirm' % wo)
        c = farbe(e.get('farbe', 'akzent'), farben, wo)
        warn = farbe(e.get('farbe_warnung', '#ff2a2a'), farben, wo)
        track = farbe(e.get('farbe_leer', '#ffffff22'), farben, wo)
        w = {'id': wid, 'type': 'meter', 'class': 'content', 'z': 2, 'x': int(x), 'y': int(y), 'w': int(bw), 'h': int(bh),
             'signal': sig, 'min': zahl(e, 'min', wo, mn), 'max': zahl(e, 'max', wo, mx),
             'segments': int(zahl(e, 'segmente', wo, 40, 1, 200)), 'gap': zahl(e, 'luecke', wo, 3, 0, 50),
             'colors': [c, c, warn] if wert != 'tank' else [warn, c, c], 'at': [0.15, 1] if wert == 'tank' else [0.6, 0.86],
             'trackColor': track}
        if e.get('senkrecht'):
            w['vertical'] = True
        self.vorschau.append(('balken', w, anteil))
        return w

    def _ueberlager(self, e, wid, wo):
        datei = e.get('datei')
        if not isinstance(datei, str):
            raise Fehler('%s: "datei" fehlt (ein PNG im Ordner)' % wo)
        name, im = self.bild(datei, wo)
        x, y = int(zahl(e, 'x', wo, None, 0, W)), int(zahl(e, 'y', wo, None, 0, H))
        bw, bh = im.size
        if x + bw > W or y + bh > H:
            raise Fehler('%s: das Bild (%dx%d) ragt bei %d,%d über den Bildschirm' % (wo, bw, bh, x, y))
        a = zahl(e, 'deckkraft', wo, 1, 0, 1)
        self.vorschau.append(('bild', im, x, y, a))
        return {'id': wid, 'type': 'bild', 'class': 'content', 'z': 3, 'x': x, 'y': y, 'w': bw, 'h': bh, 'bild': name,
                'quelle': [0, 0, bw, bh], 'deckkraft': a}

    def _leiste(self, d, farben, std_schrift, std_gewicht, wo0):
        """Die Infoleiste unten wie bei den eingebauten Themes: Uhr, Reichweite, Außentemperatur. BMWs Gangbuchstabe bleibt frei."""
        if d is False:
            d = {'aus': True}
        if not isinstance(d, dict):
            raise Fehler('%s: "infoleiste" muss { ... } oder false sein' % wo0)
        wo = wo0 + ' infoleiste'
        bg = farbe(d.get('farbe', '#000000'), farben, wo)
        out = [
            {'id': 'leiste_l', 'type': 'fill', 'class': 'content', 'z': 0, 'x': 0, 'y': TOP, 'w': GEAR_WINDOW[0], 'h': H - TOP, 'color': bg, 'stripRow': 'l'},
            {'id': 'leiste_r', 'type': 'fill', 'class': 'content', 'z': 0, 'x': GEAR_WINDOW[1], 'y': TOP, 'w': W - GEAR_WINDOW[1], 'h': H - TOP, 'color': bg, 'stripRow': 'r'},
        ]
        self.vorschau.append(('rect', 0, TOP, GEAR_WINDOW[0], H - TOP, bg))
        self.vorschau.append(('rect', GEAR_WINDOW[1], TOP, W - GEAR_WINDOW[1], H - TOP, bg))
        if d.get('aus'):
            return out
        fg = farbe(d.get('textfarbe', 'text'), farben, wo)
        dim = farbe(d.get('einheitenfarbe', 'dezent'), farben, wo)
        g = zahl(d, 'groesse', wo, 26, 14, 40)
        font = self.schriften.wollen(self.ordner, d.get('schrift', std_schrift), d.get('gewicht', std_gewicht), g,
                                     set(DIGITS + ':-+°CFkmi ampAMP'), wo)
        _, zelle, _ = self.schriften.masse(font)
        y = TOP + (H - TOP - zelle) // 2
        row = [
            ('l_uhr', 185, 83, '{{time}}', 'right', fg, 'l', '14:07'), ('l_ampm', 274, 50, '{{ampm}}', 'left', dim, 'l', ''),
            ('l_reichweite', 900, 90, '{{range}}', 'right', fg, 'l', '451'), ('l_reichweite_e', 996, 40, '{{u:dist}}', 'left', dim, 'l', 'km'),
            ('l_aussen', 1690, 66, '{{ambientN}}', 'right', fg, 'r', '21'), ('l_aussen_e', 1762, 40, '{{u:temp}}', 'left', dim, 'r', '°C'),
        ]
        for wid, x, bw, tpl, al, c, side, bsp in row:
            w = {'id': wid, 'type': 'text', 'z': 3, 'x': x, 'y': y, 'w': bw, 'h': zelle, 'text': tpl, 'font': font, 'color': c,
                 'align': al, 'stripRow': side}
            if tpl == '{{u:dist}}':
                w['text'] = '{{u:distLc}}'
            out.append(w)
            if bsp:
                self.vorschau.append(('text', w, bsp, font))
        return out

    # -- das Profi-Format: ein ganzes Layout (schemaVersion 2) wie die eingebauten
    def _profi(self):
        d, wo0 = json.loads(json.dumps(self.d)), os.path.basename(self.ordner)
        if d.get('schemaVersion', 2) != 2:
            raise Fehler('%s: "schemaVersion" muss 2 sein' % wo0)
        d['schemaVersion'] = 2
        d['name'] = self.name
        d.setdefault('theme', 'minimal')
        for i, w in enumerate(d.get('widgets', [])):
            wo = '%s widgets[%d] ("%s")' % (wo0, i, w.get('id'))
            if w.get('type') == 'bild':
                datei = w.get('bild') or w.get('datei')
                if not isinstance(datei, str):
                    raise Fehler('%s: "bild" (ein PNG im Ordner) fehlt' % wo)
                name, im = self.bild(datei, wo)
                w.pop('datei', None)
                w['bild'] = name
                q = w.setdefault('quelle', [0, 0, im.size[0], im.size[1]])
                self.vorschau.append(('bild', im.crop((q[0], q[1], q[0] + q[2], q[1] + q[3])).resize((int(w['w']), int(w['h']))), int(w['x']), int(w['y']), w.get('deckkraft', 1)))
            if isinstance(w.get('schrift'), dict):     # {"familie", "groesse", "gewicht"}: wird gebacken
                s = w.pop('schrift')
                tpl = str(w.get('text', ''))
                zeichen = set(re.sub(r'\{\{[^}]*\}\}', '', tpl)) | (set(VOLL) if '{{' in tpl else set())
                w['font'] = self.schriften.wollen(self.ordner, s.get('familie', 'Outfit'), s.get('gewicht'), zahl(s, 'groesse', wo, None, 8, 400), zeichen, wo)
                _, zelle, _ = self.schriften.masse(w['font'])
                w.setdefault('h', zelle)
            for k, v in list(w.items()):     # "#rrggbb" überall, wo die App eine Farbe nimmt
                if isinstance(v, str) and re.fullmatch(r'#[0-9a-fA-F]{3,8}', v):
                    w[k] = farbe(v, {}, wo + ' ' + k)
                elif isinstance(v, list) and v and all(isinstance(x, str) and x.startswith('#') for x in v):
                    w[k] = [farbe(x, {}, wo + ' ' + k) for x in v]
            if w.get('type') == 'fill' and isinstance(w.get('color'), list):
                self.vorschau.append(('rect', w['x'], w['y'], w['w'], w['h'], w['color']))
            if w.get('type') == 'text' and isinstance(w.get('font'), str) and w['font'].startswith(P):
                self.vorschau.append(('text', w, re.sub(r'\{\{[^}]*\}\}', '42', str(w.get('text', ''))), w['font']))
        return d


# ---------------------------------------------------------------- Vorschau

def vorschau(design, schriften):
    im = Image.new('RGBA', (W, H), (0, 0, 0, 255))
    dr = ImageDraw.Draw(im)
    for v in design.vorschau:
        if v[0] == 'rect':
            _, x, y, w, h, c = v
            im.alpha_composite(Image.new('RGBA', (int(w), int(h)), tuple(c)), (int(x), int(y)))
        elif v[0] == 'bild':
            _, b, x, y, a = v
            if a < 1:
                b = b.copy()
                b.putalpha(b.getchannel('A').point(lambda p: int(p * a)))
            im.alpha_composite(b, (int(x), int(y)))
        elif v[0] == 'balken':
            _, w, anteil = v
            n, gap = w['segments'], w['gap']
            lit = int(round(n * anteil))
            for i in range(n):
                if w.get('vertical'):
                    sh = (w['h'] - gap * (n - 1)) / n
                    y1 = w['y'] + w['h'] - i * (sh + gap)
                    box = (w['x'], y1 - sh, w['x'] + w['w'], y1)
                else:
                    sw = (w['w'] - gap * (n - 1)) / n
                    x0 = w['x'] + i * (sw + gap)
                    box = (x0, w['y'], x0 + sw, w['y'] + w['h'])
                f = i / max(1, n - 1)
                c = w['colors'][0] if f < w['at'][0] else w['colors'][1] if f < w['at'][1] else w['colors'][2]
                seg = Image.new('RGBA', (max(1, int(box[2] - box[0])), max(1, int(box[3] - box[1]))), tuple(c if i < lit else w['trackColor']))
                im.alpha_composite(seg, (int(box[0]), int(box[1])))
        elif v[0] == 'text':
            _, w, text, font = v
            pil, zelle, base = schriften.masse(font)
            tw = pil.getlength(text)
            x = w['x'] if w['align'] == 'left' else w['x'] + (w['w'] - tw) / 2 if w['align'] == 'center' else w['x'] + w['w'] - tw
            c = w['color'] if isinstance(w['color'], list) else [255, 255, 255, 255]
            dr.text((x, w['y'] + base), text, font=pil, fill=tuple(c), anchor='ls')
    # BMWs Gangbuchstabe unten rechts (bleibt frei): angedeutet
    dr.text((1420, 700), 'D', font=ImageFont.truetype(os.path.join(FONTS_SRC, 'Barlow-Medium.ttf'), 30), fill=(200, 200, 200, 255), anchor='ms')
    return im.convert('RGB')


def preview_json(img):
    def one(w, h):
        px = img.resize((w, h), Image.LANCZOS).convert('RGBA').tobytes()
        return {'w': w, 'h': h, 'z': base64.b64encode(zlib.compress(px, 9)).decode('ascii')}
    return {'big': one(888, 333), 'small': one(280, 105)}


# ---------------------------------------------------------------- app.json

LISTEN = ['hudLayout', 'inComfort', 'inSport', 'inEco', 'inHybrid', 'inElectric']


def app_json(designs):
    p = os.path.join(APP, 'app.json')
    alt = open(p, encoding='utf-8').read()
    d = json.loads(alt)
    for s in d.get('settings', []):
        if s.get('key') not in LISTEN:
            continue
        o = [x for x in s['options'] if not str(x[0]).startswith(P)]
        # vor die Kalibrier-Einträge (grid, mapcal), sonst ans Ende
        at = next((i for i, x in enumerate(o) if x[0] in ('grid', 'mapcal', 'wincal')), len(o))
        o[at:at] = [[ds.id, ds.name] for ds in designs]
        s['options'] = o
    return p, alt, d


def fingerabdruck(d):
    """Alles, was dieses Werkzeug in die App schreibt: die eigen_-Dateien und die Auswahllisten."""
    h = hashlib.sha256()
    for sub in ('layouts', 'bilder', 'fonts', 'previews'):
        dd = os.path.join(HUD, sub)
        for f in sorted(os.listdir(dd)) if os.path.isdir(dd) else []:
            if f.startswith(P):
                h.update((sub + '/' + f + '\n').encode())
                h.update(open(os.path.join(dd, f), 'rb').read())
    h.update(json.dumps([s.get('options') for s in d.get('settings', []) if s.get('key') in LISTEN]).encode())
    return h.hexdigest()


def version_hoch(v):
    teile = str(v).split('.')
    teile[-1] = str(int(re.sub(r'\D.*', '', teile[-1]) or 0) + 1)
    return '.'.join(teile)


def node_pruefen(files, vorher=False):
    """Die Prüfung der App selbst (shared/layouts.js) über jedes Layout laufen lassen."""
    env = dict(os.environ, EIGENE_NUR_PRUEFEN='1' if vorher else '0')
    try:
        r = subprocess.run(['node', os.path.join(HERE, 'eigene_pruefen.js')] + files, capture_output=True, text=True, timeout=120, env=env)
    except FileNotFoundError:
        return ['(Node.js fehlt: die Layouts wurden nicht mit der Prüfung der App geprüft)'], []
    warn = [l for l in r.stdout.splitlines() if l.strip()]
    err = [l for l in r.stderr.splitlines() if l.strip()]
    if r.returncode and not err:
        err = ['Prüfung fehlgeschlagen (Exit %d)' % r.returncode]
    return warn, err


# ---------------------------------------------------------------- los

def main():
    nur_pruefen = '--pruefen' in sys.argv
    warnungen, fehler = [], []
    ordner = sorted(os.path.join(EIGENE, f) for f in os.listdir(EIGENE)
                    if os.path.isdir(os.path.join(EIGENE, f)) and not f.startswith(('.', '_'))) if os.path.isdir(EIGENE) else []
    schriften = Schriften()
    designs, ids = [], {}
    for o in ordner:
        try:
            ds = Design(o, schriften, warnungen.append).lesen()
            if ds.id in ids:
                raise Fehler('Ordner "%s" und "%s" ergeben denselben Namen %s' % (os.path.basename(o), ids[ds.id], ds.id))
            ids[ds.id] = os.path.basename(o)
            ds.lay = ds.layout()
            designs.append(ds)
        except Fehler as e:
            fehler.append(str(e))
    if fehler:
        print('FEHLER:\n  ' + '\n  '.join(fehler), file=sys.stderr)
        return 1
    if nur_pruefen:
        tmp = '/tmp/eigene_pruefen'
        os.makedirs(tmp, exist_ok=True)
        files = []
        for ds in designs:
            f = os.path.join(tmp, ds.id + '.json')
            json.dump(ds.lay, open(f, 'w'))
            files.append(f)
        w, e = node_pruefen(files, True) if files else ([], [])
        for l in warnungen + w:
            print('Hinweis: ' + l)
        if e:
            print('FEHLER:\n  ' + '\n  '.join(e), file=sys.stderr)
            return 1
        print('%d eigene Designs geprüft, alles in Ordnung.' % len(designs))
        return 0

    # alte eigene Dateien weg (gelöschte oder umbenannte Ordner, geänderte Schriften und Bilder)
    for sub in ('layouts', 'bilder', 'fonts', 'previews'):
        dd = os.path.join(HUD, sub)
        if os.path.isdir(dd):
            for f in os.listdir(dd):
                if f.startswith(P):
                    os.remove(os.path.join(dd, f))
    os.makedirs(os.path.join(HUD, 'previews'), exist_ok=True)
    schriften.backen(os.path.join(HUD, 'fonts'))
    files = []
    for ds in designs:
        for datei, (name, im) in sorted(ds.bilder.items()):
            bild_speichern(im, name)
        f = os.path.join(HUD, 'layouts', ds.id + '.json')
        with open(f, 'w', encoding='utf-8') as fh:
            json.dump(ds.lay, fh, indent=2, ensure_ascii=False)
            fh.write('\n')
        files.append(f)
        img = vorschau(ds, schriften)
        img.save(os.path.join(ds.ordner, 'vorschau.png'))
        with open(os.path.join(HUD, 'previews', ds.id + '.json'), 'w') as fh:
            json.dump(preview_json(img), fh, separators=(',', ':'))
    w, e = node_pruefen(files) if files else ([], [])
    for l in warnungen + w:
        print('Hinweis: ' + l)
    if e:
        print('FEHLER:\n  ' + '\n  '.join(e), file=sys.stderr)
        return 1
    p, alt, d = app_json(designs)
    # die Version zählt hoch, sobald sich am Ergebnis etwas geändert hat (sonst bietet der Store kein Update an)
    stand = fingerabdruck(d)
    vorher = open(STAND).read().strip() if os.path.isfile(STAND) else ''
    geaendert = stand != vorher
    if geaendert:
        d['version'] = version_hoch(d['version'])
        os.makedirs(EIGENE, exist_ok=True)
        with open(STAND, 'w') as fh:
            fh.write(stand + '\n')
    neu = json.dumps(d, indent=2, ensure_ascii=False) + '\n'
    if neu != alt:
        with open(p, 'w', encoding='utf-8') as fh:
            fh.write(neu)
    for ds in designs:
        print('%-28s "%s"' % (ds.id, ds.name))
    print('%d eigene Designs gebaut%s.' % (len(designs), ', Version jetzt ' + d['version'] if geaendert else ', nichts geändert'))
    return 0


if __name__ == '__main__':
    sys.exit(main())

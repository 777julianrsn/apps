# Eigene Designs für Cluster Themes

Mit diesem Fork kannst du eigene Kombi-Designs in die App **Cluster Themes** hochladen und sie im Auto auswählen, so wie die eingebauten Themes (GT3, Minimal, Ribbon …): fest als Theme oder je Fahrmodus (Comfort, Sport, Eco Pro).

Ein Design ist ein Ordner in `eigene-designs/`. Er enthält:

- `hintergrund.png`: dein Hintergrundbild, 1920 × 720 Pixel, gemalt in einem beliebigen Programm (Photoshop, Figma, Canva, Procreate …).
- `design.json` (optional): was wo angezeigt wird, also Tempo, Gang, Drehzahl, Balken, Farben und Schrift.

Lädst du den Ordner auf GitHub hoch, baut GitHub das Design automatisch in die App ein und zählt die Version hoch. Danach bietet dir der MGU Store im Auto das Update an.

---

## 1. Einmal einrichten

1. **Fork anlegen:** Auf <https://github.com/bimmer-lab/apps> oben rechts auf **Fork** tippen. Dein Fork heißt dann `<dein-name>/apps`.
2. **Diese Erweiterung in den Fork bringen:** mit `fork-hochladen.sh` aus dem Paket (siehe LIESMICH.md im Paket).
3. **Automatik einschalten:** In deinem Fork oben auf den Reiter **Actions** gehen und dort **„I understand my workflows, go ahead and enable them“** bestätigen. Bei Forks ist das am Anfang aus.
4. **Im Auto:** MGU Store → Settings → Add source → `<dein-name>/apps`. Dann **Cluster Themes** aus deiner Quelle installieren. Wie bisher braucht die App **cluster-render** aus `robertnisipeanu/idrive-apps`.

## 2. Ein Design hochladen

**Am einfachsten geht es auf github.com, im Browser oder am Handy:**

1. In deinem Fork den Ordner `eigene-designs` öffnen.
2. **Add file → Upload files**.
3. Deinen Design-Ordner hineinziehen. Der Ordnername wird der interne Name, zum Beispiel `mein_design`; erlaubt sind Buchstaben, Ziffern und `_`. Alternativ einzelne Dateien hochladen und oben im Pfad `eigene-designs/mein_design/` eintippen.
4. Unten auf **Commit changes** tippen.
5. Etwa 1–2 Minuten warten. Unter **Actions** muss der Lauf „Eigene Designs einbauen“ einen **grünen Haken** bekommen. Danach liegt in deinem Ordner eine `vorschau.png`, auf der du siehst, wie es ungefähr aussieht.
6. **Im Auto:** MGU Store → Cluster Themes → **Update**. Danach in der App auf der Seite „Themes“ dein Design antippen. Über die Fahrmodus-Felder (Comfort / Sport / Eco Pro) kannst du jedem Modus ein anderes Design geben.

**Ändern:** die Dateien im Ordner ersetzen oder bearbeiten (auf GitHub: Datei öffnen → Stift). **Löschen:** den Ordner löschen; das Design verschwindet beim nächsten Lauf aus der App. Jeder Lauf zählt die Version hoch, damit der Store das Update anbietet.

**Rotes X unter Actions?** Den Lauf anklicken → „Designs bauen und prüfen“. Dort steht auf Deutsch, was nicht passt, etwa „Element 3: `zeigt`: `geschwindigkeit` gibt es nicht“. Solange es rot ist, bleibt die App unverändert.

## 3. Das Bild

- **1920 × 720 px**, PNG. Andere Größen werden passend skaliert und beschnitten.
- Sichtbar sind nur die **oberen 660 px**. Darunter (y 660–720) liegt die Infoleiste mit Uhr, Reichweite und Außentemperatur. Unten rechts bleibt BMWs Gangbuchstabe frei, sonst malt BMW eine schwarze Box drüber.
- **Die Lenkradhaube verdeckt die oberen Ecken.** Lege dort nichts Wichtiges hin. `eigene-designs/_vorlage/vorlage_1920x720.png` zeigt den Bereich rot, außerdem die Infoleiste, die Gurt-Warnleuchte und BMWs Gang. Am besten legst du die Vorlage als unterste Ebene in dein Programm.
- Durchsichtige Stellen sind erlaubt, aber dort scheint dann BMWs eigenes Kombi durch. Für den Hintergrund also deckend malen.
- Tempo, Gang und die anderen Werte malst du **nicht** ins Bild. Die setzt die App live darüber (`design.json`).
- Jedes Bild kostet etwa 1,2 MiB vom Grafikspeicher des Kombis (16 MiB für alle Apps zusammen). Geladen wird nur das Design, das gerade angezeigt wird.

**Nur ein Bild, kein `design.json`?** Dann bekommt das Design Tempo in der Mitte, Gang und Fahrmodus rechts, einen Drehzahlbalken und die Infoleiste.

## 4. design.json

Ein vollständiges Beispiel liegt in `eigene-designs/beispiel/`. Der Aufbau:

```json
{
  "name": "Mein Design",
  "hintergrund": "hintergrund.png",
  "schrift": "Outfit",
  "gewicht": "Light",
  "farben": { "text": "#f2f5f8", "dezent": "#7f8a99", "akzent": "#3fd6e8" },
  "elemente": [
    { "zeigt": "tempo", "x": 960, "y": 205, "groesse": 230, "ausrichtung": "mitte" },
    { "zeigt": "gang", "x": 1490, "y": 360, "groesse": 120 },
    { "zeigt": "balken", "wert": "drehzahl", "x": 700, "y": 540, "breite": 520, "hoehe": 8, "farbe": "akzent" }
  ],
  "infoleiste": { "groesse": 26 }
}
```

### Oben im Design

| Schlüssel | Bedeutung | Standard |
|---|---|---|
| `name` | Name in der App (bis 40 Zeichen) | Ordnername |
| `hintergrund` | PNG im Ordner | `hintergrund.png` |
| `hintergrundfarbe` | statt eines Bilds eine Farbe | `#000000` |
| `schrift`, `gewicht` | Schrift für alle Texte (siehe unten) | `Outfit`, `Regular` |
| `farben` | eigene Farbnamen, z. B. `"rot": "#ff2020"` | `text`, `dezent`, `akzent` |
| `elemente` | Liste der Anzeigen | – |
| `infoleiste` | `{ "groesse", "farbe", "textfarbe", "einheitenfarbe", "schrift", "gewicht" }`, oder `{ "aus": true }` für eine leere Leiste | an, Größe 26, schwarz |

**Farben** schreibst du als `"#rrggbb"`, als `"#rrggbbaa"` (die letzten zwei Stellen sind die Deckkraft) oder als Namen aus `farben`.

### Texte: `"zeigt": …`

| `zeigt` | zeigt |
|---|---|
| `tempo` | Geschwindigkeit |
| `einheit` | km/h oder mph |
| `gang` | P, R, N, D3, S3, M3 … (wird beim Schaltpunkt rot, abschaltbar mit `"rot_beim_schalten": false`) |
| `drehzahl` | Drehzahl (U/min) |
| `fahrmodus` | COMFORT, SPORT, SPORT PLUS, ECO PRO … |
| `uhrzeit`, `reichweite`, `aussentemperatur` | wie in der Infoleiste |
| `oeltemperatur`, `kuehlwasser`, `ladedruck`, `tank`, `schnitt`, `leistung` | Öl, Wasser, Ladedruck, Tank in %, Durchschnittstempo, Leistung in % |
| `text` | fester Text: `"text": "HALLO"` |

Jeder Text braucht `x`, `y` und `groesse` (Schriftgröße in px). Optional sind diese Felder:

- `ausrichtung`: `links`, `mitte` oder `rechts`. Gemeint ist, worauf sich `x` bezieht.
- `farbe` sowie `farbe_unten` (macht einen Verlauf von oben nach unten).
- `schrift`, `gewicht` und `abstand` (Buchstabenabstand in px).
- `vorne` / `hinten`: fester Text davor oder danach, z. B. `"vorne": "ÖL "`.
- `breite`: die Box wird sonst passend berechnet.

`y` ist die **Oberkante** des Texts.

### Balken: `"zeigt": "balken"`

`"wert"` ist einer von `drehzahl`, `tempo`, `tank`, `ladedruck`, `oeltemperatur` oder `kuehlwasser`. Dazu gehören immer `x`, `y`, `breite` und `hoehe`. Optional:

- `farbe`, `farbe_warnung` (die letzten Segmente, beim Tank die ersten) und `farbe_leer`.
- `segmente` und `luecke` (in px).
- `"senkrecht": true`.
- `min` und `max`, falls die Standardbereiche nicht passen, etwa `"max": 8000` für die Drehzahl.

### Zusätzliche Bilder: `"zeigt": "bild"`

Zum Beispiel ein Logo über dem Hintergrund: `{ "zeigt": "bild", "datei": "logo.png", "x": 860, "y": 40, "deckkraft": 0.9 }`. Das PNG muss im Ordner liegen und wird in Originalgröße gezeigt.

### Schriften

Eingebaut sind (alle SIL Open Font License):

- **Outfit**: `Thin`, `ExtraLight`, `Light`, `Regular`, `Medium`, `SemiBold`, `Bold`, `ExtraBold`, `Black`
- **Orbitron**: `Regular` bis `Black`
- **Barlow**
- **Barlow Condensed**: `SemiBold`, `Bold`
- **Barlow Semi Condensed**: `Medium`, `SemiBold`
- **Michroma**
- **DSEG7** (Siebensegment)

**Eigene Schrift:** Leg die `.ttf`- oder `.otf`-Datei in den Ordner und schreib `"schrift": "MeineSchrift.ttf"`. Achte darauf, dass du sie weitergeben darfst, denn sie landet in deinem öffentlichen Repo.

## 5. Für Fortgeschrittene: ganzes Layout

Steht in `design.json` statt `elemente` ein `"widgets": [ … ]`, wird es als komplettes Layout der App genommen (schemaVersion 2, alle Widget-Typen aus `shared/hud.js`: `arc`, `meter`, `revarc`, `gmeter`, `box` …). Dazu kommen drei Erleichterungen:

- Ein Widget `"type": "bild", "bild": "datei.png"` zeigt ein PNG aus dem Ordner (optional `"quelle": [x, y, w, h]` als Ausschnitt und `"deckkraft"`).
- Bei Texten erzeugt `"schrift": { "familie": "Outfit", "groesse": 120, "gewicht": "Bold" }` die passende Schrift.
- Farben dürfen als `"#rrggbb"` geschrieben werden.

Um die Infoleiste unten kümmerst du dich dann selbst.

## 6. Noch nicht drin

- **Waze-Karte** in eigenen Designs: Die Karte bleibt in eigenen Designs aus (die eingebauten Themes können sie weiter).
- **Animationen:** Die Anzeigen sind live, das Bild selbst bewegt sich nicht.
- **Getestet** ist das bisher am Prüfstand des Repos, nicht im Auto. Bilder gehen als ETC2-Textur an cluster-render (ab 0.5.9). Ein älteres cluster-render bekommt sie automatisch in halber Auflösung.

## 7. Am eigenen Rechner (optional)

```bash
pip install pillow numpy etcpak
python3 tools/eigene_designs.py --pruefen   # nur prüfen
python3 tools/eigene_designs.py             # bauen (macht sonst GitHub)
node bench/server.js cluster_themes         # Prüfstand: http://localhost:8078, dort das Design wählen
```

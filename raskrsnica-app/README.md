# Raskrsnica Lab

A web app (also works as an Android app via PWA) for road designers, built so that even a beginner in traffic engineering can use it. The work goes through 4 steps:

1. **Location** – circle the intersection with your finger (or mouse). Approaches, lane counts, pavement arrows (`turn:lanes`), speed limits, existing control and **pedestrian crossings** are loaded from **OpenStreetMap**.
2. **Data** – hourly traffic:
   - **count import from Excel/CSV** (hourly or 15-minute intervals, with heavy vehicles and pedestrians); the **Excel template** button creates a ready-made table for your intersection;
   - **daily profile** (24 h) – one bar per hour; drag to pick the analysed hour; dark bars are counted hours;
   - **TomTom speeds** as an estimate when no counts exist;
   - manual editing of each approach (flow, % left/through/right, heavy vehicles, pedestrians).
3. **Design – you draw it yourself.** The proposal starts as a copy of the existing layout (grey in the background). The map has a component palette:

   | Component | How to use it |
   |---|---|
   | **Select** | tap a street or the centre to open its settings (lanes, arrows per lane, turn lane length, speed, flow, sign, crossing) |
   | **Eraser** | tap to delete a street, signal, roundabout or signs; **Clear all** deletes the whole intersection |
   | **Street** | drag outward from the intersection; a street drawn over a deleted existing one takes over its traffic |
   | **Lane +** / **Lane −** | tap the inbound or outbound side of a street to add or remove a lane |
   | **Left turn** / **Right turn** | adds a turn bay of 60 / 50 m; tapping again cycles the length 30–60–90–120 m; the length also appears in the street settings |
   | **Arrows** | tap a lane to change its arrows (←, ↑, →, ←↑, ↑→, ←↑→…) |
   | **Speed** | tap a street to change its limit 30–80 km/h |
   | **Roundabout** | draw a circle with your finger; circle size = diameter; 1 or 2 circulating lanes |
   | **Signal** | tap the centre; phases, cycle, protected left phase, pedestrian phase, manual green |
   | **Green arrow** | tap a signalised street to add a supplementary right-turn arrow |
   | **Signs** | menu with 116 signs by group (priority, warning, prohibitory, mandatory, information); pick a sign, then tap a street; tapping again with the same sign removes it |
   | **Presets** | menu of ready-made designs (roundabout 1/2 lanes, fixed/adaptive signal, STOP, yield, all-way STOP) |
   | **Crossing** | tap a street to add or remove a pedestrian crossing |

   Signs marked with an orange dot in the menu affect the simulation: STOP and yield, priority road, speed limits (change the street speed), no left/right turn and mandatory directions (change the allowed movements; those vehicles are counted as prohibited movements), no entry (closes entry into the street), pedestrian crossing signs (add a crossing). Other signs are drawn on the map and saved in the project, but do not affect the calculation.
   In this step the right panel shows only what was picked with the **Select** tool; otherwise it collapses to the Simulate button.

   A short turn bay behaves realistically in the simulation: when it fills up, turning vehicles wait in the adjacent lane and block it.

   Intersection control is derived from what you draw (signal → signalised, circle → roundabout, signs → priority, STOP everywhere → all-way STOP). **Presets** and **expert notes** (MUTCD, HCM 7, FHWA) exist only as secondary, collapsible help.
   Limitation: the model simulates a single intersection, so every new street connects to its centre.
4. **Results** – visual: level of service before/after on an A–F scale, % change in delay, savings €/year, bar tiles for each indicator, an interactive intersection diagram (arm = street, thickness = flow, colour = level of service; choice of indicator and Existing/Proposed), charts with hover descriptions (per approach, queue over time, per movement, pedestrians, across the day). Tables are in a collapsible section. Also: delay and level of service (LOS A–F), travel time, capacity, queues, stops, CO₂, fuel, annual savings in €, **hourly table**, **pedestrian LOS**, v/c per approach, signal plan, animation, export to CSV/project/PDF.

On first launch a **video tutorial** (about 30 s) plays; later it is opened with the **Video tutorial** button in the Location step. The app has no other explanations, only component names. The **?** button opens a glossary.

**Example:** `examples/counts-example.csv` – a 15-minute count 06–20 h for the demo intersection. Open "Try an example", then "Import counts".

**Screenshots:** the `slike/v6/` folder next to the app folder (desktop) and `slike/v6/telefon/` (mobile).

**Look:** the map fills the whole screen and the controls float above it as frosted-glass panels in deep green; orange marks the selected item, primary buttons and newly drawn elements. On phones the panel becomes a bottom sheet. Count files with the older Serbian headers and direction letters (S/J/I/Z) still import.

---

## Running

The app has no build step – it is plain HTML/JS files. They only need to be served from a local server (not opened by double-clicking `index.html`, because the browser then blocks modules).

**Option A – Python (simplest):**
```bash
cd raskrsnica-app
python -m http.server 8080
```
Then open **http://localhost:8080**

**Option B – Node.js:**
```bash
cd raskrsnica-app
npm start
```

Without internet the **Try an example** button works (simulation, animation, report). The live map, OSM data and TomTom need internet.

## Android

**PWA (recommended, no tools to install):**
1. Put the folder on any HTTPS host (e.g. GitHub Pages, Netlify, Cloudflare Pages – just drag the folder in).
2. Open the address in Chrome on your phone → menu ⋮ → **"Add to Home screen" / "Install app"**.
3. The app opens full screen like a regular app; the panel is a bottom sheet you can drag.

**Native .apk (optional):** the same code can be packaged with [Capacitor](https://capacitorjs.com):
```bash
npm i @capacitor/core @capacitor/cli @capacitor/android
npx cap init "Raskrsnica Lab" rs.raskrsnica.lab --web-dir .
npx cap add android
npx cap open android   # in Android Studio: Build → Build APK
```

## API keys – where they go

| Service | Used for | Key | Where |
|---|---|---|---|
| **TomTom Traffic** | real speeds / congestion per approach | required (free 2,500 requests/day) | `js/config.js` → `TOMTOM_API_KEY` **or** in the app Settings |
| OpenStreetMap Overpass | street geometry, lanes, signals | not required | `js/config.js` → `overpassUrls` |
| Nominatim | address search | not required | `js/config.js` → `geocodeUrl` |
| OSM / Esri tiles | map and satellite imagery | not required | `js/app.js` |

TomTom key: register at https://developer.tomtom.com/user/register → Dashboard → **Keys** → copy the key.

> **Why not Google Maps?** Google's terms of service forbid scraping maps, and there is no public API that returns traffic per road section. TomTom (and HERE) offer this legally. If you need a Google basemap, it can be added through the official Maps JavaScript API with a key.

## How the simulation works (briefly, for designers)

- **Microscopic model**, 0.5 s time step. Every vehicle is a separate agent.
- **Arrivals**: a Poisson process from the flow per approach, with a heavy-vehicle share; split into left/through/right by the entered percentages.
- **Driving on the approach**: *Intelligent Driver Model* (IDM) – realistic acceleration, braking and following distance; saturation flow emerges on its own (~1,800 veh/h/lane).
- **Entry into the intersection** is decided by the **intersection controller** (`js/controllers.js`) – a shared `IntersectionController` template with implementations:
  - `SignalController` – fixed plan (Webster: C₀ = (1.5L+5)/(1−Y)) or adaptive (detectors 30 m before the stop line, min/max green, phase skipping), permitted left with gap acceptance, "sneakers" at the end of the phase;
  - `PriorityController` – STOP/yield, movement hierarchy and critical headways per HCM 7 (major left 4.1 s; minor right 6.2 s, through 6.5 s, left 7.1 s);
  - `AllWayStopController` – first to stop, first to go;
  - `RoundaboutController` – gap acceptance at the roundabout (1 lane: tc 5.0 s / tf 2.6 s; 2 lanes: 4.4 / 2.55 s – calibrated to the HCM 7 capacity formulas).

  A new control type is added as a new class registered in `CONTROLLER_TYPES`.
- **Conflicts** between movements are computed geometrically (crossing paths through the intersection and merging into the same exit) – works for 3, 4, 5+ approaches and skewed angles.
- **Indicators**: control delay = actual time − free-flow time (with realistic deceleration for turns); vehicles still waiting at the end are included in the average (no "beautifying" of congested designs). LOS per HCM (signal: 10/20/35/55/80 s; others: 10/15/25/35/50 s). Fuel/CO₂ from a model based on speed and acceleration (idling, rolling resistance, acceleration).
- **Warm-up** 10 min, then measurement over 15/30/60 min; multiple **runs** with different random seeds and a confidence interval.
- **v/c (HCM)** in the table is an independent analytical check (Webster/Siegloch/HCM capacity formulas).

- **Pedestrians**: speed 1.2 m/s; a vehicle stops only if a pedestrian is in its lane (or entering it). At a signal, pedestrians get green in the phase where vehicles do not cross the crosswalk; minimum green = 5 s + crossing length / 1.2 m/s. Pedestrian LOS per HCM 7.
- **Permitted left** at a signal: when computing the cycle, left-turners are converted to equivalent vehicles (E_L per HCM, from the opposing flow); right E_R = 1.18.

### Data sources and accuracy – important

| Data | Source | Accuracy |
|---|---|---|
| Geometry, lanes, arrows, crossings | OpenStreetMap | good in cities; **check lane counts and arrows** – OSM sometimes lacks markings |
| Vehicle flow | **your counts** (Excel/CSV) | most accurate; the app always uses them first |
| Hours without counts | nearest counted hour × daily profile | good estimate; labelled "count × profile" |
| Flow without any counts | TomTom speeds (inverse BPR) or road type | **rough estimate only** – TomTom measures speeds, not vehicle numbers |

Every approach in the report is labelled with its source, and the report rates the **reliability of the input data** (high / medium / low). For a project you submit, always import counts.

**Model check against HCM 7** (`npm test`, results in `tests/validation-results.json`):

| Case | Simulation | HCM 7 | Difference |
|---|---|---|---|
| Roundabout 1 lane, circulating 0 / 600 / 1,200 veh/h | 1,440 / 692 / 374 | 1,380 / 748 / 406 | +4 / −8 / −8 % |
| Roundabout 2 lanes, 300 / 800 veh/h | 1,046 / 677 | 1,100 / 719 | −5 / −6 % |
| Demo roundabout, entries N / E / S / W | 1,020 / 734 / 1,010 / 674 | 933 / 651 / 944 / 618 | +9 / **+13** / +7 / +9 % |
| Signal saturation flow (veh/h/lane) | 1,757 | 1,850 | −5 % |
| Minor-street STOP, major flow 0 / 400 / 800 / 1,200 | 900 / 537 / 329 / 217 | 900 / 546 / 331 / 201 | 0 / −2 / −1 / +8 % |

A difference of up to ±10 % is normal between microsimulation and analytical formulas. The largest difference (entry E of the demo roundabout, +13 %) means that entry's capacity is probably slightly overestimated.

**Limitations (honestly):** the TomTom key could not be verified live in this environment; public transport and cyclists are not modelled; the result does not replace an official calculation under applicable regulations, it is a tool for quickly comparing alternatives.

## Tests
```bash
npm test
```
They check all intersection types, the comparison with HCM 7, detection from OSM (lanes, arrows, crossings) and the newer features: STOP/yield signs per street, pedestrians at signals and zebra crossings, exclusive pedestrian phase, arrows and prohibited movements, supplementary arrow, new street, manual green, daily profile and count import (`tests/counts.test.mjs`).

## Structure
```
index.html              UI (4 steps)
css/style.css           styles, mobile bottom sheet, print
js/app.js               map, finger circling, steps, animation, export
js/config.js            API keys and settings
js/osm.js               Overpass query + intersection and approach detection
js/traffic.js           TomTom Traffic Flow + flow estimation
js/simulation.js        microsimulation (IDM, paths, metrics)
js/controllers.js       Intersection controller template + signal/priority/roundabout
js/visual.js            drawing the intersection, signals, queues and vehicles on the map
js/report.js            LOS, comparison indicators, charts, CSV
js/counts.js            count import (Excel/CSV), template
js/advice.js            design tips, glossary
js/worker.js            simulation in the background (UI does not freeze)
sw.js, manifest.webmanifest, icons/   PWA (Android install, offline use)
lib/                    Leaflet 1.9.4, Chart.js 4.4.6, SheetJS, IBM Plex Sans (local, no CDN)
examples/               sample count file
tests/                  automated tests
```

## Next steps (proposal)
- Public transport (stops, signal priority) and cyclists.
- HERE Traffic as a second source and historical TomTom data (Traffic Stats) for a typical peak hour.
- Coordination of several neighbouring signals (green wave).

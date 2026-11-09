# Raskrsnica Lab

A tool for road designers to quickly compare an existing intersection with a proposed redesign. Circle the intersection that is not working well on the map, draw your own design (lanes, traffic signal, roundabout, signs), and the app simulates both versions on real traffic data and shows the results side by side.

It runs in the browser and as an Android app (PWA), with no installation and no build step.

<p align="center">
  <img src="slike/v6/06-results.png" alt="Results: existing vs. proposed" width="800">
</p>

<p align="center">
  <img src="slike/v6/03-design.png" alt="Design step on desktop" width="612">
  <img src="slike/v6/telefon/03-design.png" alt="Design step on a phone" width="177">
</p>

## How to use it

1. **Location** – circle the intersection with your finger or mouse. Approaches, lane counts, turn arrows, speed limits, existing control and pedestrian crossings are loaded from OpenStreetMap.
2. **Data** – hourly traffic: import counts from an Excel/CSV file (hourly or 15-minute), a 24-hour daily profile, TomTom speeds as an estimate when no counts exist, and manual editing of every approach.
3. **Design** – the proposal starts as a copy of the existing layout. Component palette: street, lanes, turn lanes, arrows, speed, roundabout, traffic signal, supplementary green arrow, 116 traffic signs, pedestrian crossing and preset designs.
4. **Results** – level of service (LOS A–F) before and after, delay, queues, stops, capacity, v/c per approach, pedestrian LOS, fuel, CO₂ and annual savings in €. Plus an interactive intersection diagram, charts, vehicle animation and export to CSV, PDF and a project file.

## Simulation

- Microscopic model with a 0.5 s time step; every vehicle is a separate agent.
- Arrivals follow a Poisson process from the measured flow, with a heavy-vehicle share and a left/through/right split.
- Driving follows the *Intelligent Driver Model* (IDM), so a saturation flow of about 1,800 veh/h/lane emerges on its own.
- Entry into the intersection is decided by a shared `IntersectionController` template with implementations for traffic signals (Webster fixed-time and adaptive), STOP/yield per HCM 7, all-way STOP and roundabouts.
- Movement conflicts are computed geometrically, for 3, 4 or more approaches and skewed angles.
- 10 min warm-up, 15/30/60 min measurement, multiple runs and a confidence interval.

The model is checked against HCM 7 (roundabouts, signal saturation flow, minor-street STOP). Differences are mostly within ±10 %; the full table is in [raskrsnica-app/README.md](raskrsnica-app/README.md).

## Data sources

| Data | Source |
|---|---|
| Geometry, lanes, arrows, crossings | OpenStreetMap (Overpass) |
| Traffic volumes | your own counts (Excel/CSV), the most accurate |
| Estimate without counts | TomTom Traffic Flow (speeds) |
| Address search | Nominatim |

The TomTom key goes into `raskrsnica-app/js/config.js` or the app settings. The other services need no key.

## Running

```bash
cd raskrsnica-app
python -m http.server 8080
```

Then open http://localhost:8080. Alternatively use `npm start` (Node.js). The **Try an example** button also works offline.

**Android:** host the `raskrsnica-app` folder on any HTTPS host (GitHub Pages, Netlify), open the address in Chrome on your phone and choose "Add to Home screen". A real `.apk` can be built with Capacitor; see the app README.

## Tests

```bash
cd raskrsnica-app
npm test
```

The tests cover all intersection types, comparison with HCM 7, intersection detection from OSM and editor features (signs, pedestrians, arrows, new streets, daily profile) and count import from Excel/CSV, including old Serbian-language count files.

## Repository layout

```
raskrsnica-app/   the app (HTML/JS, PWA, tests, sample count file)
slike/v1–v6/      screenshots across versions; v6 is current (desktop and mobile)
```

## Limitations

Public transport and cyclists are not modelled yet, and the model covers a single intersection. The results are meant for quickly comparing alternatives and do not replace an official design calculation under applicable regulations.

## Next steps

- Public transport (stops, signal priority) and cyclists.
- HERE Traffic as a second source and historical TomTom data for a typical peak hour.
- Coordination of neighbouring signals (green wave).

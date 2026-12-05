# Elk Map (V1)

A personal, offline-first hunting map that runs as a web app (PWA) on any phone.
No build step: plain HTML, CSS and JavaScript, with MapLibre GL and fflate kept in `vendor/`.

## V1 features

- **Base maps:** USGS topo; satellite, which switches to full-resolution NAIP (30–60 cm) from zoom 14 up; and hybrid (satellite + contours + roads).
- **Roads:** USGS roads (highway, county, 4WD), plus the USFS Motor Vehicle Use Map overlay showing Forest Service roads and trails open to vehicles.
- **Hunt units:** Colorado big game GMU boundaries from CPW, with labels, your current unit in the position readout, and tap-for-unit info. They're stored on the phone after the first load (refreshed every 30 days). Add other states in `SOURCES` in `js/units.js`.
- **Waypoint icons and colors:** 24 icons in a picker, plus a 12-color palette or the icon's own color, with a default icon and color in Settings.
- **Rivers and lakes:** USGS NHD streams, rivers and lakes drawn sharp, with names; downloadable for offline.
- **One-handed use:** every control sits in the bottom of the screen within thumb reach, including the map buttons, sheets and SOS. There's a left/right-handed switch in Menu.
- **Sharp maps:** imagery, contours and roads load at 2x resolution for phone screens. Failed tiles retry and reload on their own, and Menu → Map layer status shows per-layer results.
- **Tracks:** record, pause and stop tracks with names. Stats include distance, climb and descent, total and moving time, average speed, and high and low points. Tracks can be shown, hidden or shared as GPX.
- **Grid search:** records like a track but paints a swath on the map (default 30 yd, adjustable) so you can see where you've looked and what you've missed. It also shows the area covered.
- **State lines:** US Census boundaries, built into the app so they work offline everywhere.
- **Public land overlay:** BLM Surface Management Agency layer (BLM, USFS, state, etc.). It has detail to zoom 14.
- **Colorado parcels and owners:** free Colorado OIT public parcel composite. It only covers counties that share their parcels publicly. Tap a parcel to see owner, mailing address, acres and parcel ID.
- **Offline downloads:** download the box on screen (topo, satellite, hybrid, public land, CO parcels) to the phone. Saved areas can be viewed and deleted.
- **Waypoints:** one-tap Mark at your GPS position (long-press the map to mark any spot), with types, notes, search and distance sorting.
- **Navigate to a waypoint:** big arrow, distance, bearing, climb and time estimate, plus one-tap Truck and Camp buttons.
- **Share:** share one waypoint (text and GPX file) or share all as GPX.
- **Import from onX:** GPX, KML, KMZ or GeoJSON. Points are imported; lines and areas are skipped. Duplicates are ignored.
- **Map orientation:** North up, Heading up (compass) and Course up (GPS direction of travel). Panning frees the map; the target button re-centers it.
- **Position readout:** lat/long, altitude and GPS accuracy. Tap to cycle DD, DDM, DMS and UTM; each tap also copies the coordinates.
- **SOS:** an always-visible red button opens the emergency screen. You must slide all the way and then hold 3 seconds. It texts your emergency contacts with coordinates through Messages, and there is a Call 911 button. A `providers` hook in `js/panic.js` is where Garmin and satellite messaging go later.

## Data sources

| Layer | Source | Cost |
|---|---|---|
| Topo / Satellite overview | USGS The National Map (`basemap.nationalmap.gov`) | Free, public domain |
| Satellite HD | USGS NAIP Plus image service (`imagery.nationalmap.gov`) | Free, public domain |
| Contours, roads | USGS (`carto.nationalmap.gov`) | Free |
| Forest Service roads | USFS MVUM (`apps.fs.usda.gov`) | Free |
| MT parcels & owners | Montana State Library cadastral (`gisservice.mt.gov`) | Free |
| WI parcels & owners | Wisconsin statewide parcels V12 | Free |
| NC parcels & owners | NC OneMap parcels | Free |
| AR parcels & owners | Arkansas GIS Office cadastre | Free |
| CO hunt units (GMU) | CPW `CPWAdminData` FeatureServer layer 6 | Free |
| Rivers & lakes | USGS NHD (`hydro.nationalmap.gov`) | Free |
| State lines | US Census via us-atlas, `data/states.geojson` | Free |
| Public land | BLM SMA cached map service (`gis.blm.gov`) | Free |
| CO parcels | Colorado OIT `Colorado_Public_Parcels` (`gis.colorado.gov`) | Free (public counties only) |

## Run locally

```
python3 -m http.server 8080
```

GPS and the compass need HTTPS (or `localhost`) to work on a phone.

## Files

- `js/main.js` connects the screens and the map.
- `js/tiles.js` holds the layer URLs, the offline tile cache and area downloads.
- `js/parcels.js` queries Colorado parcels.
- `js/importers.js` handles GPX/KML/KMZ import and GPX export.
- `js/sensors.js` handles GPS and the compass.
- `js/panic.js` handles SOS.
- `sw.js` caches the app shell. Bump `VERSION` when shipping changes.

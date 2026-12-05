# Durham Invasion

Fly an alien saucer over a 3D model of Durham, UK and blast it to rubble.

Every building is a real footprint from OpenStreetMap, sitting on Esri satellite imagery. Rendering is three.js, sound is synthesised with WebAudio, and there's no build step.

## Play locally

```
npm start
```

Then open http://localhost:5173.

## Controls

- WASD: fly
- Q / E: rotate the view
- R / F or scroll: change altitude
- Shift: boost
- Hold left click: death ray
- Right click or Space: plasma bomb
- Esc: pause
- M: mute

## Data

`data/buildings.json` and `data/tiles.json` come from `npm run fetch-data`. Satellite tiles stream from Esri at runtime.

Imagery © Esri, Maxar, Earthstar Geographics. Building data © OpenStreetMap contributors (ODbL).

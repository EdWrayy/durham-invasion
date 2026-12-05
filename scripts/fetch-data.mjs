// One-off: downloads OSM buildings, streets + satellite tile ranges for Durham into ./data
// usage: node scripts/fetch-data.mjs [--tiles] [--roads-only]
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DATA = path.join(ROOT, 'data');

// play area: Durham city centre (cathedral roughly in the middle)
export const ORIGIN = { lat: 54.7735, lon: -1.5762 };
const BBOX = { s: 54.7595, w: -1.6000, n: 54.7875, e: -1.5520 };
// a wider, lower-res ring of imagery so the edges aren't a void
const OUTER = { s: 54.7300, w: -1.6650, n: 54.8150, e: -1.4900 };

const UA = 'durham-invasion-local-game/0.1';
const sleep = ms => new Promise(r => setTimeout(r, ms));

const M_PER_DEG_LAT = 110540;
const M_PER_DEG_LON = 111320 * Math.cos(ORIGIN.lat * Math.PI / 180);
const toLocal = (lat, lon) => [
  +((lon - ORIGIN.lon) * M_PER_DEG_LON).toFixed(2),
  +(-(lat - ORIGIN.lat) * M_PER_DEG_LAT).toFixed(2),
];

// ---------- buildings ----------
async function fetchBuildings() {
  const b = `${BBOX.s},${BBOX.w},${BBOX.n},${BBOX.e}`;
  return overpass(`[out:json][timeout:120];
(
  way["building"](${b});
  relation["building"]["type"="multipolygon"](${b});
);
out geom;`);
}

async function overpass(q) {
  const mirrors = [
    'https://overpass-api.de/api/interpreter',
    'https://overpass.kumi.systems/api/interpreter',
  ];
  for (const url of mirrors) {
    try {
      console.log('overpass:', url);
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'User-Agent': UA, 'Content-Type': 'application/x-www-form-urlencoded' },
        body: 'data=' + encodeURIComponent(q),
      });
      if (!res.ok) throw new Error(res.status + ' ' + (await res.text()).slice(0, 200));
      return await res.json();
    } catch (e) {
      console.warn('  failed:', e.message);
    }
  }
  throw new Error('all overpass mirrors failed');
}

// join way segments into closed rings (for multipolygon relations)
function joinRings(segs) {
  segs = segs.map(s => s.slice());
  const rings = [];
  const key = p => p.lat.toFixed(7) + ',' + p.lon.toFixed(7);
  while (segs.length) {
    let ring = segs.shift();
    let guard = 0;
    while (key(ring[0]) !== key(ring[ring.length - 1]) && guard++ < 1000) {
      const end = key(ring[ring.length - 1]);
      const i = segs.findIndex(s => key(s[0]) === end || key(s[s.length - 1]) === end);
      if (i < 0) break;
      let s = segs.splice(i, 1)[0];
      if (key(s[0]) !== end) s = s.reverse();
      ring = ring.concat(s.slice(1));
    }
    if (ring.length >= 4) rings.push(ring);
  }
  return rings;
}

function heightOf(tags) {
  const num = v => {
    const m = v && String(v).match(/[\d.]+/);
    return m ? parseFloat(m[0]) : NaN;
  };
  let h = num(tags.height);
  if (isNaN(h)) {
    const lv = num(tags['building:levels']);
    if (!isNaN(lv)) h = lv * 3.2 + 1.5;
  }
  if (isNaN(h)) {
    const t = tags.building;
    h = ({
      cathedral: 30, church: 14, chapel: 9, castle: 20, university: 16, college: 14,
      apartments: 13, commercial: 12, retail: 9, office: 13, hospital: 15, school: 9,
      garage: 3, garages: 3, shed: 2.5, hut: 2.5, roof: 4, industrial: 9, warehouse: 9,
      house: 7, terrace: 8, detached: 7, semidetached_house: 7, residential: 8,
    })[t] ?? 7.5;
  }
  return Math.max(2, Math.min(h, 120));
}

function ringToLocal(ring) {
  const pts = [];
  for (const p of ring) {
    const [x, z] = toLocal(p.lat, p.lon);
    pts.push(x, z);
  }
  // drop closing duplicate
  if (pts.length >= 4 && pts[0] === pts[pts.length - 2] && pts[1] === pts[pts.length - 1]) pts.length -= 2;
  return pts;
}

async function buildBuildings() {
  const osm = await fetchBuildings();
  const out = [];
  for (const el of osm.elements) {
    const tags = el.tags || {};
    let outers = [], inners = [];
    if (el.type === 'way' && el.geometry) {
      outers = [el.geometry];
    } else if (el.type === 'relation' && el.members) {
      const o = el.members.filter(m => m.role !== 'inner' && m.geometry).map(m => m.geometry);
      const i = el.members.filter(m => m.role === 'inner' && m.geometry).map(m => m.geometry);
      outers = joinRings(o);
      inners = joinRings(i);
    }
    const h = heightOf(tags);
    const name = tags.name || null;
    for (const ring of outers) {
      const pts = ringToLocal(ring);
      if (pts.length < 6) continue;
      out.push({
        id: el.type[0] + el.id,
        name,
        type: tags.building,
        h: +h.toFixed(1),
        // inner rings only attached to the first outer, good enough
        outer: pts,
        holes: out.length && outers.length > 1 ? [] : inners.map(ringToLocal).filter(r => r.length >= 6),
      });
    }
  }
  await fs.mkdir(DATA, { recursive: true });
  await fs.writeFile(path.join(DATA, 'buildings.json'), JSON.stringify({ origin: ORIGIN, buildings: out }));
  console.log(`buildings: ${out.length}`);
  const named = out.filter(b => b.name).map(b => `${b.name} (${b.type}, ${b.h}m)`);
  console.log('named:', named.length, named.slice(0, 60).join('; '));
}

// ---------- streets + footpaths (where civilians walk) ----------
// output: pts = flat [x,z,...] per graph node, adj = neighbour indices, kind = 1 for roads with pavements, 0 for paths
async function buildRoads() {
  const b = `${BBOX.s},${BBOX.w},${BBOX.n},${BBOX.e}`;
  const osm = await overpass(`[out:json][timeout:120];
way["highway"]["highway"!~"^(motorway|motorway_link|trunk|trunk_link|construction|proposed|raceway|bus_guideway|elevator|corridor)$"]["area"!="yes"](${b});
out geom;`);
  const index = new Map(), pts = [], adj = [], kind = [];
  const ROAD = /^(primary|secondary|tertiary|unclassified|residential|living_street|service|primary_link|secondary_link|tertiary_link)$/;
  const node = (id, g) => {
    if (!index.has(id)) {
      const [x, z] = toLocal(g.lat, g.lon);
      index.set(id, pts.length / 2);
      pts.push(+x.toFixed(1), +z.toFixed(1));
      adj.push([]); kind.push(0);
    }
    return index.get(id);
  };
  let ways = 0;
  for (const el of osm.elements) {
    if (el.type !== 'way' || !el.geometry || !el.nodes) continue;
    if (el.tags?.access === 'private' || el.tags?.highway === 'steps' && el.tags?.tunnel) continue;
    const isRoad = ROAD.test(el.tags?.highway || '');
    let prev = -1;
    el.nodes.forEach((id, i) => {
      const g = el.geometry[i];
      if (!g) return;
      const n = node(id, g);
      if (isRoad) kind[n] = 1;
      if (prev >= 0 && prev !== n && !adj[n].includes(prev)) { adj[n].push(prev); adj[prev].push(n); }
      prev = n;
    });
    ways++;
  }
  await fs.writeFile(path.join(DATA, 'roads.json'), JSON.stringify({ pts, adj, kind }));
  console.log(`roads: ${ways} ways, ${pts.length / 2} nodes`);
}

// ---------- satellite tiles (Esri World Imagery) ----------
const lon2x = (lon, z) => Math.floor((lon + 180) / 360 * 2 ** z);
const lat2y = (lat, z) => {
  const r = lat * Math.PI / 180;
  return Math.floor((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2 * 2 ** z);
};

async function fetchTiles(box, z, download = process.argv.includes('--tiles')) {
  const x0 = lon2x(box.w, z), x1 = lon2x(box.e, z);
  const y0 = lat2y(box.n, z), y1 = lat2y(box.s, z);
  const list = [];
  for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) list.push([x, y]);
  console.log(`z${z}: ${list.length} tiles`);
  // the game streams tiles from Esri at runtime; only grab local copies if asked
  if (!download) return { z, x0, x1, y0, y1 };
  const dir = path.join(DATA, 'tiles', String(z));
  await fs.mkdir(dir, { recursive: true });
  let done = 0;
  const worker = async () => {
    while (list.length) {
      const [x, y] = list.shift();
      const file = path.join(dir, `${x}_${y}.jpg`);
      try { await fs.access(file); done++; continue; } catch {}
      const url = `https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/${z}/${y}/${x}`;
      for (let attempt = 0; attempt < 3; attempt++) {
        try {
          const res = await fetch(url, { headers: { 'User-Agent': UA } });
          if (!res.ok) throw new Error(res.status);
          await fs.writeFile(file, Buffer.from(await res.arrayBuffer()));
          break;
        } catch (e) {
          if (attempt === 2) console.warn('tile failed', z, x, y, e.message);
          await sleep(500);
        }
      }
      done++;
    }
  };
  await Promise.all(Array.from({ length: 4 }, worker));
  return { z, x0, x1, y0, y1 };
}

async function main() {
  await fs.mkdir(DATA, { recursive: true });
  if (process.argv.includes('--roads-only')) return buildRoads();
  await buildBuildings();
  await buildRoads();
  const inner = await fetchTiles(BBOX, 17);
  const outer = await fetchTiles(OUTER, 14);
  await fs.writeFile(path.join(DATA, 'tiles.json'), JSON.stringify({ origin: ORIGIN, levels: [outer, inner] }));
  console.log('done');
}

main().catch(e => { console.error(e); process.exit(1); });

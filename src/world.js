import * as THREE from 'three';

const CHUNK = 160;      // buildings are merged into one mesh per 160m square
const GRID = 40;        // spatial hash for radius queries
const CHAR = new THREE.Color(0x15110e);

const WALLS = {
  brick: [0x8a5a44, 0x9c6b52, 0x7d5040, 0xa47a5e, 0x8f6650],
  stone: [0xb9a684, 0xa89676, 0xc2b08f, 0x9f8e70],
  render: [0xd8d2c4, 0xcfc8b8, 0xbdb6a8],
  modern: [0xa09a90, 0x8f969b, 0xb0aca4],
};
const ROOFS = {
  slate: [0x4a4f55, 0x555a60, 0x3e4247, 0x5d5a58],
  tile: [0x7a4a3a, 0x6e4234, 0x84523f],
  flat: [0x77746e, 0x6a6864, 0x86827a],
};

export const LANDMARKS = [
  { re: /^Durham Cathedral$/, bonus: 5000, title: 'DURHAM CATHEDRAL' },
  { re: /^Durham Cathedral .*Tower/, bonus: 1500 },
  { re: /^Durham Castle$/, bonus: 4000, title: 'DURHAM CASTLE' },
  { re: /^Bill Bryson Library$/, bonus: 1500 },
  { re: /^County Hall$/, bonus: 1500 },
  { re: /^Gala Theatre$/, bonus: 1000 },
  { re: /^Durham Town Hall$/, bonus: 1000 },
  { re: /^Dunelm House/, bonus: 1000 },
  { re: /^Palace Green Library$/, bonus: 1000 },
  { re: /^(St Oswald's Church|St Margaret of Antioch|St Cuthbert's Catholic Church)$/, bonus: 800 },
];

const rect = (cx, cz, w, d) => [cx - w / 2, cz - d / 2, cx + w / 2, cz - d / 2, cx + w / 2, cz + d / 2, cx - w / 2, cz + d / 2];

// OSM only has the cathedral as one 30m block; give it its real towers
const EXTRAS = [
  { name: 'Durham Cathedral Central Tower', type: 'tower', h: 66, outer: rect(3, -10.5, 14, 14), hp: 900 },
  { name: 'Durham Cathedral North-West Tower', type: 'tower', h: 44, outer: rect(-75, -19.5, 9, 9), hp: 350 },
  { name: 'Durham Cathedral South-West Tower', type: 'tower', h: 44, outer: rect(-75, -1.5, 9, 9), hp: 350 },
];

function hash(n) {
  n = (n ^ 61) ^ (n >>> 16); n = n + (n << 3); n = n ^ (n >>> 4);
  n = Math.imul(n, 0x27d4eb2d); n = n ^ (n >>> 15);
  return (n >>> 0) / 4294967296;
}
const pick = (arr, r) => arr[Math.floor(r * arr.length) % arr.length];

function signedArea(p) {
  let a = 0; const n = p.length / 2;
  for (let i = 0; i < n; i++) { const j = (i + 1) % n; a += p[2 * i] * p[2 * j + 1] - p[2 * j] * p[2 * i + 1]; }
  return a / 2;
}

const TYPE_NAMES = {
  yes: 'Building', house: 'House', semidetached_house: 'Semi-detached House', detached: 'Detached House',
  terrace: 'Terraced Houses', residential: 'Residential Block', apartments: 'Flats', garage: 'Garage', garages: 'Garages',
  university: 'University Building', college: 'College', retail: 'Shop', commercial: 'Commercial Building',
  office: 'Offices', church: 'Church', chapel: 'Chapel', school: 'School', shed: 'Shed', bungalow: 'Bungalow',
  industrial: 'Industrial Unit', warehouse: 'Warehouse', dormitory: 'Student Halls', tower: 'Tower',
};
export const buildingLabel = b => b.name || TYPE_NAMES[b.type] || (b.type ? b.type.replace(/_/g, ' ').replace(/^./, c => c.toUpperCase()) : 'Building');

export class World {
  constructor(scene) {
    this.scene = scene;
    this.buildings = [];
    this.meshes = [];
    this.grid = new Map();
    this.active = new Set();   // burning / collapsing / smouldering
    this.dirty = new Set();    // need colour rewrite
    this.splash = [];          // delayed knock-on damage from collapses
    this.destroyed = 0;
    this.onDestroyed = null;
    this.uTime = { value: 0 };

    this.mat = new THREE.MeshLambertMaterial({ vertexColors: true });
    this.mat.onBeforeCompile = sh => {
      sh.uniforms.uTime = this.uTime;
      sh.vertexShader = 'attribute float aHeat;\nvarying float vHeat;\nvarying vec3 vHPos;\n' +
        sh.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\nvHeat = aHeat; vHPos = position;');
      sh.fragmentShader = 'uniform float uTime;\nvarying float vHeat;\nvarying vec3 vHPos;\n' +
        sh.fragmentShader.replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
          float fl = 0.7 + 0.3 * sin(uTime * 6.0 + (vHPos.x + vHPos.z) * 0.08) * sin(uTime * 3.7 + vHPos.x * 0.05);
          float low = 1.0 - 0.6 * smoothstep(0.0, 12.0, vHPos.y);
          // patchy embers rather than a uniform glow
          float n = sin(vHPos.x * 0.55 + uTime * 0.6) * sin(vHPos.z * 0.62 - uTime * 0.45)
                  + 0.7 * sin(vHPos.x * 0.19 - vHPos.z * 0.31 + vHPos.y * 0.5 + uTime * 0.9)
                  + 0.5 * sin(vHPos.z * 0.13 + vHPos.x * 0.07 - uTime * 0.3);
          float emb = mix(0.06, 1.0, smoothstep(0.5, 1.4, n));
          totalEmissiveRadiance += vec3(1.0, 0.28, 0.04) * vHeat * vHeat * fl * low * emb * 1.8;`);
    };
  }

  async load(maxAniso, onProgress) {
    const [bd, td] = await Promise.all([
      fetch('data/buildings.json').then(r => r.json()),
      fetch('data/tiles.json').then(r => r.json()),
    ]);
    this.origin = bd.origin;
    this.mLat = 110540;
    this.mLon = 111320 * Math.cos(this.origin.lat * Math.PI / 180);
    this.loadTiles(td, maxAniso, onProgress);
    this.buildBuildings(bd.buildings);
  }

  // ---------- satellite ground ----------
  tileBounds(z, x, y) {
    const n = 2 ** z, o = this.origin;
    const lat = yy => Math.atan(Math.sinh(Math.PI * (1 - 2 * yy / n))) * 180 / Math.PI;
    const lonW = x / n * 360 - 180, lonE = (x + 1) / n * 360 - 180;
    return {
      x0: (lonW - o.lon) * this.mLon, x1: (lonE - o.lon) * this.mLon,
      zN: -(lat(y) - o.lat) * this.mLat, zS: -(lat(y + 1) - o.lat) * this.mLat,
    };
  }

  loadTiles(td, maxAniso, onProgress) {
    const loader = new THREE.TextureLoader();
    let total = 0, done = 0;
    td.levels.forEach((L, li) => {
      const inner = li === td.levels.length - 1;
      const y = inner ? 0 : -0.6;
      for (let x = L.x0; x <= L.x1; x++) {
        for (let ty = L.y0; ty <= L.y1; ty++) {
          total++;
          const b = this.tileBounds(L.z, x, ty);
          const tex = loader.load(`https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/${L.z}/${ty}/${x}`, () => { done++; onProgress?.(done, total); },
            undefined, () => { done++; onProgress?.(done, total); });
          tex.colorSpace = THREE.SRGBColorSpace;
          tex.anisotropy = maxAniso;
          const g = new THREE.PlaneGeometry(b.x1 - b.x0, b.zS - b.zN);
          g.rotateX(-Math.PI / 2);
          const m = new THREE.Mesh(g, new THREE.MeshLambertMaterial({ map: tex }));
          m.position.set((b.x0 + b.x1) / 2, y, (b.zN + b.zS) / 2);
          m.receiveShadow = inner;
          m.matrixAutoUpdate = false; m.updateMatrix();
          this.scene.add(m);
          if (inner) {
            const B = this.bounds ||= { minX: Infinity, maxX: -Infinity, minZ: Infinity, maxZ: -Infinity };
            B.minX = Math.min(B.minX, b.x0); B.maxX = Math.max(B.maxX, b.x1);
            B.minZ = Math.min(B.minZ, b.zN); B.maxZ = Math.max(B.maxZ, b.zS);
          }
        }
      }
    });
    this.tileTotal = total;
  }

  // ---------- buildings ----------
  buildBuildings(list) {
    const chunks = new Map();
    for (const raw of [...list, ...EXTRAS]) {
      const p = raw.outer, n = p.length / 2;
      if (n < 3) continue;
      const area = Math.abs(signedArea(p));
      if (area < 3) continue;
      let cx = 0, cz = 0;
      for (let i = 0; i < n; i++) { cx += p[2 * i]; cz += p[2 * i + 1]; }
      cx /= n; cz /= n;
      let r = 0;
      for (let i = 0; i < n; i++) r = Math.max(r, Math.hypot(p[2 * i] - cx, p[2 * i + 1] - cz));
      let h = raw.h;
      if (raw.name === 'Durham Castle') h = 21;
      const landmark = raw.name ? LANDMARKS.find(l => l.re.test(raw.name)) || null : null;
      const maxHp = raw.hp ?? (raw.name === 'Durham Cathedral' ? 1800 : Math.min(2000, 15 + area * h / 60));
      const b = {
        i: this.buildings.length, name: raw.name, type: raw.type, h, cx, cz, r, area,
        outer: p, holes: raw.holes || [], landmark, maxHp, hp: maxHp,
        state: 0, heat: 0, t: 0, emitT: Math.random(),
      };
      this.buildings.push(b);
      const key = Math.floor(cx / CHUNK) + ',' + Math.floor(cz / CHUNK);
      if (!chunks.has(key)) chunks.set(key, []);
      chunks.get(key).push(b);

      const c0 = Math.floor((cx - r) / GRID), c1 = Math.floor((cx + r) / GRID);
      const r0 = Math.floor((cz - r) / GRID), r1 = Math.floor((cz + r) / GRID);
      for (let gx = c0; gx <= c1; gx++) for (let gz = r0; gz <= r1; gz++) {
        const k = gx + ',' + gz;
        if (!this.grid.has(k)) this.grid.set(k, []);
        this.grid.get(k).push(b);
      }
    }
    for (const bl of chunks.values()) this.buildChunk(bl);
    this.total = this.buildings.length;
  }

  buildChunk(blist) {
    const P = [], N = [], C = [], owner = [];
    let cur;
    const tri = (ax, ay, az, bx, by, bz, qx, qy, qz, nx, ny, nz, ca, cb, cc) => {
      const ux = bx - ax, uy = by - ay, uz = bz - az, vx = qx - ax, vy = qy - ay, vz = qz - az;
      const gx = uy * vz - uz * vy, gy = uz * vx - ux * vz, gz = ux * vy - uy * vx;
      if (gx * nx + gy * ny + gz * nz < 0) {
        [bx, by, bz, qx, qy, qz] = [qx, qy, qz, bx, by, bz];
        [cb, cc] = [cc, cb];
      }
      P.push(ax, ay, az, bx, by, bz, qx, qy, qz);
      N.push(nx, ny, nz, nx, ny, nz, nx, ny, nz);
      C.push(ca.r, ca.g, ca.b, cb.r, cb.g, cb.b, cc.r, cc.g, cc.b);
      owner.push(cur.i);
    };

    for (const b of blist) {
      cur = b;
      b.start = P.length / 3;
      const r1 = hash(b.i * 7 + 1), r2 = hash(b.i * 13 + 5), r3 = hash(b.i * 31 + 9);
      const t = b.type || '';
      let wallSet;
      if (/cathedral|church|chapel|castle|tower|university|college/.test(t) || b.landmark) wallSet = WALLS.stone;
      else if (/commercial|retail|office|industrial|warehouse|school|hospital/.test(t)) wallSet = r1 < 0.5 ? WALLS.modern : WALLS.brick;
      else wallSet = r1 < 0.6 ? WALLS.brick : r1 < 0.85 ? WALLS.render : WALLS.stone;
      const roofSet = b.area > 600 || /commercial|retail|industrial|warehouse|garage/.test(t) ? ROOFS.flat : (r3 < 0.7 ? ROOFS.slate : ROOFS.tile);
      let wc = new THREE.Color(pick(wallSet, r2)), rc = new THREE.Color(pick(roofSet, r3));
      if (/^Durham Cathedral/.test(b.name || '')) { wc = new THREE.Color(0xa8946e); rc = new THREE.Color(0x5e5b55); }
      const wcb = wc.clone().multiplyScalar(0.5);
      const h = b.h;

      // walls
      const rings = [[b.outer, false], ...b.holes.map(hl => [hl, true])];
      for (const [p, isHole] of rings) {
        const n = p.length / 2;
        const ccw = signedArea(p) > 0;
        for (let i = 0; i < n; i++) {
          const j = (i + 1) % n;
          const ax = p[2 * i], az = p[2 * i + 1], bx = p[2 * j], bz = p[2 * j + 1];
          const dx = bx - ax, dz = bz - az, len = Math.hypot(dx, dz);
          if (len < 0.01) continue;
          let nx = dz / len, nz = -dx / len;
          if (!ccw) { nx = -nx; nz = -nz; }
          if (isHole) { nx = -nx; nz = -nz; }
          tri(ax, 0, az, bx, 0, bz, bx, h, bz, nx, 0, nz, wcb, wcb, wc);
          tri(ax, 0, az, bx, h, bz, ax, h, az, nx, 0, nz, wcb, wc, wc);
        }
      }
      // roof
      const v2 = p => { const a = []; for (let i = 0; i < p.length; i += 2) a.push(new THREE.Vector2(p[i], p[i + 1])); return a; };
      const contour = v2(b.outer), holes = b.holes.map(v2);
      const flat = contour.concat(...holes);
      let faces = [];
      try { faces = THREE.ShapeUtils.triangulateShape(contour, holes); } catch { faces = []; }
      for (const [a, bb, c] of faces) {
        const A = flat[a], B = flat[bb], Cc = flat[c];
        if (!A || !B || !Cc) continue;
        tri(A.x, h, A.y, B.x, h, B.y, Cc.x, h, Cc.y, 0, 1, 0, rc, rc, rc);
      }
      b.count = P.length / 3 - b.start;
    }

    const g = new THREE.BufferGeometry();
    const pos = new THREE.Float32BufferAttribute(P, 3); pos.setUsage(THREE.DynamicDrawUsage);
    const col = new THREE.Float32BufferAttribute(C, 3); col.setUsage(THREE.DynamicDrawUsage);
    const heat = new THREE.Float32BufferAttribute(new Float32Array(P.length / 3), 1); heat.setUsage(THREE.DynamicDrawUsage);
    g.setAttribute('position', pos);
    g.setAttribute('normal', new THREE.Float32BufferAttribute(N, 3));
    g.setAttribute('color', col);
    g.setAttribute('aHeat', heat);
    g.computeBoundingSphere();
    const mesh = new THREE.Mesh(g, this.mat);
    mesh.castShadow = mesh.receiveShadow = true;
    mesh.matrixAutoUpdate = false;
    const chunk = { mesh, g, orig: Float32Array.from(P), origCol: Float32Array.from(C), owner: Int32Array.from(owner) };
    mesh.userData.chunk = chunk;
    for (const b of blist) b.chunk = chunk;
    this.meshes.push(mesh);
    this.scene.add(mesh);
  }

  // ---------- queries ----------
  query(x, z, r) {
    const out = new Set();
    const c0 = Math.floor((x - r) / GRID), c1 = Math.floor((x + r) / GRID);
    const r0 = Math.floor((z - r) / GRID), r1 = Math.floor((z + r) / GRID);
    for (let gx = c0; gx <= c1; gx++) for (let gz = r0; gz <= r1; gz++) {
      const cell = this.grid.get(gx + ',' + gz);
      if (cell) for (const b of cell) out.add(b);
    }
    return out;
  }

  isFree(x, z, pad = 4) {
    for (const b of this.query(x, z, pad + 30)) {
      if (b.state < 2 && Math.hypot(b.cx - x, b.cz - z) < b.r + pad) return false;
    }
    return true;
  }

  // exact point-in-footprint test (standing buildings only)
  insideBuilding(x, z) {
    const cell = this.grid.get(Math.floor(x / GRID) + ',' + Math.floor(z / GRID));
    if (!cell) return false;
    for (const b of cell) {
      if (b.state >= 2) continue;
      const dx = x - b.cx, dz = z - b.cz;
      if (dx * dx + dz * dz > b.r * b.r) continue;
      const p = b.outer, n = p.length / 2;
      let inside = false;
      for (let i = 0, j = n - 1; i < n; j = i++) {
        const xi = p[2 * i], zi = p[2 * i + 1], xj = p[2 * j], zj = p[2 * j + 1];
        if ((zi > z) !== (zj > z) && x < (xj - xi) * (z - zi) / (zj - zi) + xi) inside = !inside;
      }
      if (inside) return true;
    }
    return false;
  }

  raycast(raycaster, maxDist = 3000) {
    raycaster.far = maxDist;
    const hits = raycaster.intersectObjects(this.meshes, false);
    let best = null;
    if (hits.length) {
      const h = hits[0];
      const b = this.buildings[h.object.userData.chunk.owner[h.faceIndex]];
      best = { point: h.point, dist: h.distance, building: b.state < 2 ? b : null };
    }
    const ray = raycaster.ray;
    if (ray.direction.y < -1e-4) {
      const t = -ray.origin.y / ray.direction.y;
      if (t > 0 && t < maxDist && (!best || t < best.dist)) best = { point: ray.at(t, new THREE.Vector3()), dist: t, building: null, ground: true };
    }
    return best;
  }

  // ---------- damage ----------
  damage(b, amt) {
    if (!b || b.state >= 2) return;
    b.hp -= amt;
    this.dirty.add(b);
    if (b.hp <= 0) this.collapse(b);
    else if (b.state === 0 && b.hp < b.maxHp * 0.45) { b.state = 1; this.active.add(b); }
  }

  areaDamage(x, z, radius, dmg) {
    for (const b of this.query(x, z, radius + 60)) {
      if (b.state >= 2) continue;
      const d = Math.max(0, Math.hypot(b.cx - x, b.cz - z) - b.r * 0.6);
      if (d < radius) this.damage(b, dmg * (1 - d / radius));
    }
  }

  collapse(b) {
    b.state = 2; b.t = 0; b.hp = 0;
    b.dur = 1.3 + Math.min(b.h / 18, 2.6);
    b.rubble = Math.min(1.6, b.h * 0.2);
    this.active.add(b);
    this.dirty.add(b);
    this.destroyed++;
    this.onDestroyed?.(b);
    // knock-on damage to neighbours, delayed so chains ripple outward
    for (const n of this.query(b.cx, b.cz, b.r + 40)) {
      if (n === b || n.state >= 2) continue;
      const d = Math.hypot(n.cx - b.cx, n.cz - b.cz) - n.r - b.r;
      if (d < 3 && Math.random() < 0.5) this.splash.push({ b: n, dmg: n.maxHp * (0.15 + Math.random() * 0.25), t: 0.4 + Math.random() * 0.8 });
    }
  }

  writeColors(b) {
    const ch = b.chunk, col = ch.g.attributes.color, heat = ch.g.attributes.aHeat;
    const dmg = b.state >= 2 ? 1 : 1 - Math.max(0, b.hp) / b.maxHp;
    const k = b.state >= 2 ? 0.9 : dmg * 0.8;
    const hv = b.state === 3 ? b.heat * 0.7 : b.state === 2 ? 0.75 : Math.min(0.5, dmg * 0.8);
    const ca = col.array, oc = ch.origCol, ha = heat.array;
    for (let v = b.start, e = b.start + b.count; v < e; v++) {
      ca[3 * v] = oc[3 * v] * (1 - k) + CHAR.r * k;
      ca[3 * v + 1] = oc[3 * v + 1] * (1 - k) + CHAR.g * k;
      ca[3 * v + 2] = oc[3 * v + 2] * (1 - k) + CHAR.b * k;
      ha[v] = hv;
    }
    col.needsUpdate = true; heat.needsUpdate = true;
  }

  applyCollapse(b, f) {
    const e = f * f;
    const shake = (1 - f) * 0.9;
    const jx = (Math.random() - 0.5) * shake, jz = (Math.random() - 0.5) * shake;
    const ch = b.chunk, pos = ch.g.attributes.position, pa = pos.array, o = ch.orig;
    for (let v = b.start, end = b.start + b.count; v < end; v++) {
      const oy = o[3 * v + 1];
      pa[3 * v] = o[3 * v] + jx;
      pa[3 * v + 2] = o[3 * v + 2] + jz;
      pa[3 * v + 1] = oy > 0.01 ? oy + (b.rubble - oy) * e : 0;
    }
    pos.needsUpdate = true;
  }

  roofPoint(b, out) {
    const n = b.outer.length / 2, k = Math.floor(Math.random() * n), t = Math.random() * 0.85;
    out.x = b.cx + (b.outer[2 * k] - b.cx) * t;
    out.z = b.cz + (b.outer[2 * k + 1] - b.cz) * t;
    return out;
  }

  update(dt, fx) {
    this.uTime.value += dt;
    const p = { x: 0, z: 0 };
    const busy = Math.min(1, this.active.size / 120);   // throttle emitters when lots is burning

    for (let i = this.splash.length - 1; i >= 0; i--) {
      const s = this.splash[i];
      s.t -= dt;
      if (s.t <= 0) { this.splash.splice(i, 1); this.damage(s.b, s.dmg); }
    }

    for (const b of this.active) {
      if (b.state === 1) {
        b.hp -= b.maxHp * 0.07 * dt;
        this.dirty.add(b);
        b.emitT -= dt;
        if (b.emitT <= 0) {
          b.emitT = 0.06 + busy * 0.4 + Math.random() * 0.1;
          this.roofPoint(b, p);
          const s = 1 + Math.sqrt(b.area) / 25;
          fx.fire.spawn(p.x, b.h + 0.5, p.z, (Math.random() - 0.5) * 2, 4 + Math.random() * 4, (Math.random() - 0.5) * 2,
            0.6 + Math.random() * 0.5, 2.5 * s, 5 * s, 2.6, 0.9, 0.25);
          if (Math.random() < 0.6) fx.smoke.spawn(p.x, b.h + 2, p.z, 0, 5 + Math.random() * 3, 0,
            5 + Math.random() * 3, 4 * s, 18 * s, 0.16, 0.15, 0.14, 0.7);
        }
        if (b.hp <= 0) this.collapse(b);
      } else if (b.state === 2) {
        b.t += dt;
        const f = Math.min(1, b.t / b.dur);
        this.applyCollapse(b, f);
        if (Math.random() < 0.5 - busy * 0.3) {
          this.roofPoint(b, p);
          const s = 1 + Math.sqrt(b.area) / 20;
          fx.smoke.spawn(p.x, 1 + Math.random() * 3, p.z, (Math.random() - 0.5) * 10, 2 + Math.random() * 3, (Math.random() - 0.5) * 10,
            3 + Math.random() * 2, 5 * s, 16 * s, 0.42, 0.38, 0.32, 0.55);
        }
        if (f >= 1) { b.state = 3; b.heat = 1; this.dirty.add(b); }
      } else if (b.state === 3) {
        b.heat -= dt / 40;
        this.dirty.add(b);
        b.emitT -= dt;
        if (b.heat > 0.15 && b.emitT <= 0) {
          b.emitT = 0.5 + busy * 1.5 + Math.random() * 0.6;
          this.roofPoint(b, p);
          const s = 1 + Math.sqrt(b.area) / 30;
          fx.smoke.spawn(p.x, 2, p.z, 0, 4 + Math.random() * 2, 0, 6 + Math.random() * 3, 4 * s, 20 * s, 0.13, 0.12, 0.11, 0.55 * b.heat);
          if (Math.random() < b.heat) fx.fire.spawn(p.x, 1.2, p.z, 0, 2 + Math.random() * 2, 0, 0.5, 2 * s, 3 * s, 2.2, 0.7, 0.15);
        }
        if (b.heat <= 0) { b.heat = 0; this.active.delete(b); }
      } else {
        this.active.delete(b);
      }
    }
    for (const b of this.dirty) this.writeColors(b);
    this.dirty.clear();
  }
}

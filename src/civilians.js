import * as THREE from 'three';

const MAX = 1000;
const SCALE = 1.5;            // a touch bigger than life so they still read from 150m up
const KEEP = 700;             // recycle anyone further than this from the ship
const SHIRTS = [0xd83a34, 0x2f6fd6, 0xf2c230, 0xf4f4f4, 0x2f9e57, 0x262626, 0xee7a2a, 0x7a4bc4, 0xe56fa8, 0x8a8f96, 0x33b5c9, 0x1f3f8a];
const rnd = (a, b) => a + Math.random() * (b - a);

// join non-indexed geometries (position, normal, color only)
function merge(geos) {
  const out = new THREE.BufferGeometry();
  for (const name of ['position', 'normal', 'color']) {
    const parts = geos.map(g => g.attributes[name].array);
    const arr = new Float32Array(parts.reduce((n, a) => n + a.length, 0));
    let o = 0;
    for (const a of parts) { arr.set(a, o); o += a.length; }
    out.setAttribute(name, new THREE.BufferAttribute(arr, 3));
  }
  return out;
}

function paint(geo, hex) {
  const c = new THREE.Color(hex), n = geo.attributes.position.count, arr = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) { arr[3 * i] = c.r; arr[3 * i + 1] = c.g; arr[3 * i + 2] = c.b; }
  geo.setAttribute('color', new THREE.BufferAttribute(arr, 3));
  return geo;
}

export class Civilians {
  constructor(scene, world, fx) {
    this.world = world;
    this.fx = fx;
    this.list = [];
    this.zapped = 0;
    this.onZap = null;
    this.onPanic = null;      // (count newly panicked, x, z)
    this.panicking = [];      // people currently fleeing near the ship, for crowd screams

    // torso takes the per-person shirt colour; legs + head share a second mesh
    const torso = new THREE.BoxGeometry(0.44, 0.68, 0.26).translate(0, 1.18, 0);
    const legs = paint(new THREE.BoxGeometry(0.34, 0.85, 0.22).translate(0, 0.425, 0).toNonIndexed(), 0x2c3340);
    const head = paint(new THREE.SphereGeometry(0.15, 8, 6).translate(0, 1.68, 0).toNonIndexed(), 0xe0b48f);
    const rest = merge([legs, head]);

    this.body = new THREE.InstancedMesh(torso, new THREE.MeshLambertMaterial({ color: 0xffffff }), MAX);
    this.rest = new THREE.InstancedMesh(rest, new THREE.MeshLambertMaterial({ vertexColors: true }), MAX);
    const col = new THREE.Color();
    for (let i = 0; i < MAX; i++) {
      this.body.setColorAt(i, col.set(SHIRTS[i % SHIRTS.length]));
      this.rest.setColorAt(i, col.setScalar(rnd(0.55, 1.05)));   // skin + trouser tone variation
    }
    for (const m of [this.body, this.rest]) {
      m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      m.frustumCulled = false;
      scene.add(m);
    }
    this.dummy = new THREE.Object3D();
    this.dummy.rotation.order = 'YXZ';
    this.scareT = 0;
  }

  async load() {
    const d = await fetch('data/roads.json').then(r => r.json());
    this.pts = d.pts; this.adj = d.adj; this.kind = d.kind;
    this.nodes = d.pts.length / 2;
  }

  populate(center) {
    for (let i = 0; i < MAX; i++) {
      const c = { i, alive: false, respawn: 0, x: 0, z: 0, heading: 0, phase: Math.random() * 6.28, side: Math.random() < 0.5 ? -1 : 1 };
      this.list.push(c);
      this.place(c, center, 0, 600);
    }
  }

  // drop someone onto a random pavement / footpath in a ring around the ship
  place(c, center, rmin, rmax) {
    const P = this.pts;
    for (let tries = 0; tries < 40; tries++) {
      const n = Math.floor(Math.random() * this.nodes);
      if (!this.adj[n].length) continue;
      const d = Math.hypot(P[2 * n] - center.x, P[2 * n + 1] - center.z);
      if (d < rmin || d > rmax) continue;
      c.alive = true;
      c.mode = 0;
      c.panic = 0;
      c.walk = rnd(1.1, 1.7);
      c.run = rnd(4.5, 6.8);
      c.roadOff = rnd(3, 4.2);
      c.pathOff = rnd(0, 0.7);
      c.a = n;
      c.b = this.adj[n][Math.floor(Math.random() * this.adj[n].length)];
      this.startSegment(c);
      c.t = Math.random() * c.len;
      c.snap = true;
      return true;
    }
    c.alive = false; c.respawn = 1;
    return false;
  }

  startSegment(c) {
    const P = this.pts;
    const ax = P[2 * c.a], az = P[2 * c.a + 1], bx = P[2 * c.b], bz = P[2 * c.b + 1];
    c.len = Math.hypot(bx - ax, bz - az);
    c.t = 0;
    c.off = this.kind[c.a] && this.kind[c.b] ? c.roadOff : c.pathOff;
    // narrow medieval lanes: if the pavement offset lands inside a building, walk the centreline
    if (c.len > 0.01 && c.off > 1) {
      const mx = (ax + bx) / 2 - (bz - az) / c.len * c.off * c.side;
      const mz = (az + bz) / 2 + (bx - ax) / c.len * c.off * c.side;
      if (this.world.insideBuilding(mx, mz)) c.off = 0.4;
    }
  }

  nextSegment(c) {
    const opts = this.adj[c.b].filter(n => n !== c.a);
    const next = opts.length ? opts[Math.floor(Math.random() * opts.length)] : c.a;
    c.a = c.b; c.b = next;
    this.startSegment(c);
  }

  // anyone within r runs away from (x, z)
  scare(x, z, r) {
    const r2 = r * r;
    let fresh = 0;
    for (const c of this.list) {
      if (!c.alive) continue;
      const dx = c.x - x, dz = c.z - z, d2 = dx * dx + dz * dz;
      if (d2 > r2) continue;
      const d = Math.sqrt(d2) || 1;
      if (c.mode !== 1) fresh++;
      c.mode = 1;
      c.panic = Math.max(c.panic, rnd(5, 9));
      c.dir = d2 > 0.01 ? Math.atan2(dx / d, dz / d) : Math.random() * 6.28;
    }
    if (fresh) this.onPanic?.(fresh, x, z);
    return fresh;
  }

  // vaporise anyone within r of (x, z); returns how many
  zap(x, z, r) {
    const r2 = r * r;
    let n = 0;
    for (const c of this.list) {
      if (!c.alive) continue;
      const dx = c.x - x, dz = c.z - z;
      if (dx * dx + dz * dz > r2) continue;
      c.alive = false;
      c.respawn = rnd(4, 9);
      n++;
      if (n <= 12) {
        const f = this.fx;
        f.fire.spawn(c.x, 1.2, c.z, 0, 3, 0, 0.35, 2.5, 5, 0.8, 3.2, 1.6);
        for (let k = 0; k < 4; k++) f.sparks.spawn(c.x, 1, c.z, rnd(-6, 6), rnd(4, 12), rnd(-6, 6), rnd(0.3, 0.6), 0.6, 0.3, 1, 3.5, 1.8);
        f.smoke.spawn(c.x, 1.5, c.z, 0, 2, 0, 2.5, 1.5, 5, 0.2, 0.22, 0.2, 0.5);
      }
    }
    if (n) { this.zapped += n; this.onZap?.(n, x, z); }
    return n;
  }

  // free movement (panicking or dazed) with simple wall-sliding around buildings
  freeMove(c, speed, dt) {
    const step = speed * dt;
    for (const turn of [0, 0.7, -0.7, 1.4, -1.4, 2.2, -2.2]) {
      const ang = c.dir + turn * c.side;
      const nx = c.x + Math.sin(ang) * step, nz = c.z + Math.cos(ang) * step;
      if (!this.world.insideBuilding(nx, nz)) {
        c.x = nx; c.z = nz;
        if (turn) c.dir = ang;
        c.heading = ang;
        return;
      }
    }
    c.dir += Math.PI * 0.75;    // boxed in: turn around
  }

  update(dt, ship, time) {
    if (!this.pts) return;
    const P = this.pts, B = this.world.bounds;

    // a low saucer overhead sends people running
    this.scareT -= dt;
    if (this.scareT <= 0 && ship.alive) {
      this.scareT = 0.3;
      const alt = ship.pos.y;
      if (alt < 200) this.scare(ship.pos.x, ship.pos.z, 20 + (200 - alt) * 0.35);
    }

    const dm = this.dummy;
    this.panicking.length = 0;
    for (const c of this.list) {
      if (!c.alive) {
        c.respawn -= dt;
        if (c.respawn <= 0) this.place(c, ship.pos, 250, 600);
        this.body.setMatrixAt(c.i, dm.matrix.makeScale(0, 0, 0));
        this.rest.setMatrixAt(c.i, dm.matrix);
        continue;
      }
      let speed;
      if (c.mode === 0) {
        speed = c.walk;
        c.t += speed * dt;
        let guard = 0;
        while (c.t >= c.len && guard++ < 4) { const over = c.t - c.len; this.nextSegment(c); c.t = over; }
        const ax = P[2 * c.a], az = P[2 * c.a + 1], bx = P[2 * c.b], bz = P[2 * c.b + 1];
        const L = c.len || 1, u = Math.min(1, c.t / L);
        const px = -(bz - az) / L, pz = (bx - ax) / L;
        const tx = ax + (bx - ax) * u + px * c.off * c.side, tz = az + (bz - az) * u + pz * c.off * c.side;
        // ease toward the target so corners and offset changes don't teleport
        const k = c.snap ? 1 : 1 - Math.exp(-dt * 6);
        c.snap = false;
        c.x += (tx - c.x) * k; c.z += (tz - c.z) * k;
        if (c.len > 0.01) c.heading = Math.atan2(bx - ax, bz - az);
      } else {
        c.panic -= dt;
        if (c.mode === 1 && c.panic <= 0) { c.mode = 2; }
        speed = c.mode === 1 ? c.run : c.walk * 0.8;
        if (c.mode === 1) c.dir += Math.sin(time * 3 + c.phase) * dt * 0.8;
        else c.dir += (Math.random() - 0.5) * dt * 1.5;
        if (B && (c.x < B.minX + 20 || c.x > B.maxX - 20 || c.z < B.minZ + 20 || c.z > B.maxZ - 20)) c.dir += Math.PI;
        this.freeMove(c, speed, dt);
      }

      const dShip = Math.hypot(c.x - ship.pos.x, c.z - ship.pos.z);
      if (dShip > KEEP) { this.place(c, ship.pos, 300, 600); continue; }
      if (c.mode === 1 && dShip < 350) this.panicking.push(c);

      c.phase += dt * speed * 3.4;
      const running = speed > 3;
      dm.position.set(c.x, Math.abs(Math.sin(c.phase)) * (running ? 0.22 : 0.07) * SCALE, c.z);
      dm.rotation.set(running ? 0.28 : 0.04, c.heading, Math.sin(c.phase) * (running ? 0.12 : 0.04));
      dm.scale.setScalar(SCALE);
      dm.updateMatrix();
      this.body.setMatrixAt(c.i, dm.matrix);
      this.rest.setMatrixAt(c.i, dm.matrix);
    }
    this.body.instanceMatrix.needsUpdate = true;
    this.rest.instanceMatrix.needsUpdate = true;
  }
}

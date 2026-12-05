import * as THREE from 'three';

const rnd = (a, b) => a + Math.random() * (b - a);
const OLIVE = new THREE.MeshLambertMaterial({ color: 0x4b5320 });
const DARK = new THREE.MeshLambertMaterial({ color: 0x23271a });
const HELI = new THREE.MeshLambertMaterial({ color: 0x38452a });
const RED = new THREE.MeshBasicMaterial({ color: new THREE.Color(4, 0.3, 0.2) });

function shadows(g) { g.traverse(o => { if (o.isMesh) o.castShadow = true; }); return g; }

function makeTurret() {
  const g = new THREE.Group();
  const base = new THREE.Mesh(new THREE.BoxGeometry(7, 2, 9), OLIVE); base.position.y = 1.4;
  const t1 = new THREE.Mesh(new THREE.BoxGeometry(1.6, 1.8, 9.6), DARK); t1.position.set(3.6, 0.9, 0);
  const t2 = t1.clone(); t2.position.x = -3.6;
  const head = new THREE.Group(); head.position.y = 3.2;
  head.add(new THREE.Mesh(new THREE.BoxGeometry(4.6, 1.8, 4.6), OLIVE));
  const gun = new THREE.Group(); gun.position.y = 0.3; head.add(gun);
  const bg = new THREE.CylinderGeometry(0.28, 0.28, 6.5, 8); bg.rotateX(Math.PI / 2); bg.translate(0, 0, 3.2);
  for (const x of [-0.9, 0.9]) { const b = new THREE.Mesh(bg, DARK); b.position.x = x; gun.add(b); }
  const lamp = new THREE.Mesh(new THREE.SphereGeometry(1.1, 10, 8), RED); lamp.position.set(0, 1.6, -1.5); head.add(lamp);
  g.add(base, t1, t2, head);
  return { g: shadows(g), head, gun, lamp };
}

function makeHeli() {
  const g = new THREE.Group();
  const body = new THREE.Mesh(new THREE.SphereGeometry(2.2, 16, 12), HELI); body.scale.set(1, 0.9, 2.1);
  const boomG = new THREE.CylinderGeometry(0.3, 0.65, 8, 8); boomG.rotateX(Math.PI / 2);
  const boom = new THREE.Mesh(boomG, HELI); boom.position.set(0, 0.4, -7.5);
  const fin = new THREE.Mesh(new THREE.BoxGeometry(0.25, 2.4, 1.4), HELI); fin.position.set(0, 1.4, -11.2);
  const rotor = new THREE.Group(); rotor.position.y = 2.3;
  rotor.add(new THREE.Mesh(new THREE.BoxGeometry(16, 0.12, 0.6), DARK), new THREE.Mesh(new THREE.BoxGeometry(0.6, 0.12, 16), DARK));
  const tail = new THREE.Mesh(new THREE.BoxGeometry(0.12, 3, 0.35), DARK); tail.position.set(0.4, 1.3, -11.2);
  const sk1 = new THREE.Mesh(new THREE.BoxGeometry(0.25, 0.25, 6), DARK); sk1.position.set(1.6, -2.2, 0);
  const sk2 = sk1.clone(); sk2.position.x = -1.6;
  const pods = new THREE.Mesh(new THREE.BoxGeometry(6.4, 0.6, 1.6), DARK); pods.position.y = -0.6;
  const lamp = new THREE.Mesh(new THREE.SphereGeometry(1.0, 10, 8), RED); lamp.position.set(0, -1.6, 0.8);
  g.add(body, boom, fin, rotor, tail, sk1, sk2, pods, lamp);
  return { g: shadows(g), rotor, tail, lamp };
}

export class Enemies {
  constructor(scene, world, fx, sfx) {
    Object.assign(this, { scene, world, fx, sfx });
    this.list = [];
    this.shells = [];
    this.missiles = [];
    this.onKill = null;
    this.threat = 0;
    this.shellGeo = new THREE.SphereGeometry(0.9, 8, 6);
    this.shellMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(4, 1.6, 0.4) });
    const mg = new THREE.CylinderGeometry(0.35, 0.35, 3.2, 8); mg.rotateX(Math.PI / 2);
    this.missileGeo = mg;
    this.missileMat = new THREE.MeshLambertMaterial({ color: 0xdddddd });
    this.sphere = new THREE.Sphere();
    this.tmp = new THREE.Vector3();
  }

  get count() { return this.list.length; }

  spawn(kind, ship) {
    const B = this.world.bounds;
    for (let tries = 0; tries < 25; tries++) {
      const a = Math.random() * Math.PI * 2;
      const d = kind === 'turret' ? rnd(220, 480) : rnd(550, 700);
      const x = ship.pos.x + Math.cos(a) * d, z = ship.pos.z + Math.sin(a) * d;
      if (kind === 'turret') {
        if (x < B.minX + 60 || x > B.maxX - 60 || z < B.minZ + 60 || z > B.maxZ - 60) continue;
        if (!this.world.isFree(x, z, 6)) continue;
      }
      let e;
      if (kind === 'turret') {
        const m = makeTurret();
        m.g.position.set(x, 0, z);
        m.g.rotation.y = Math.random() * 6.28;
        e = { kind, ...m, hp: 45, maxHp: 45, r: 6, fireT: rnd(1.5, 3), burst: 0, burstT: 0, name: 'AA Battery', score: 250 };
      } else {
        const m = makeHeli();
        m.g.position.set(x, Math.max(60, ship.pos.y - 10), z);
        e = { kind, ...m, hp: 35, maxHp: 35, r: 8, fireT: rnd(3, 5), orbit: a + Math.PI, dir: Math.random() < 0.5 ? 1 : -1,
          vel: new THREE.Vector3(), name: 'Attack Helicopter', score: 400 };
      }
      e.pos = e.g.position;
      this.scene.add(e.g);
      this.list.push(e);
      return e;
    }
    return null;
  }

  fireShell(from, ship, speed, spread) {
    const d = from.distanceTo(ship.pos);
    const t = d / speed;
    const aim = this.tmp.copy(ship.pos).addScaledVector(ship.vel, t * rnd(0.6, 1.1));
    const dir = aim.sub(from).normalize();
    dir.x += rnd(-spread, spread); dir.y += rnd(-spread, spread); dir.z += rnd(-spread, spread);
    dir.normalize();
    const m = new THREE.Mesh(this.shellGeo, this.shellMat);
    m.position.copy(from);
    this.scene.add(m);
    this.shells.push({ m, vel: dir.clone().multiplyScalar(speed), life: 5 });
  }

  fireMissile(from, ship) {
    const m = new THREE.Mesh(this.missileGeo, this.missileMat);
    m.position.copy(from);
    const dir = new THREE.Vector3().subVectors(ship.pos, from).normalize();
    dir.y += 0.25; dir.normalize();
    m.lookAt(this.tmp.copy(from).add(dir));
    this.scene.add(m);
    this.missiles.push({ m, dir, speed: 75, life: 8, hp: 1, r: 3.5, isMissile: true, pos: m.position });
  }

  update(dt, ship, t) {
    const sp = ship.pos;
    const thr = this.threat;
    for (const e of this.list) {
      const dx = sp.x - e.pos.x, dy = sp.y - e.pos.y, dz = sp.z - e.pos.z;
      const hd = Math.hypot(dx, dz), dist = Math.hypot(hd, dy);
      e.lamp.visible = Math.sin(t * 8 + e.pos.x) > 0;
      if (e.kind === 'turret') {
        const yaw = Math.atan2(dx, dz) - e.g.rotation.y;
        e.head.rotation.y = yaw;
        e.gun.rotation.x = -Math.atan2(dy, hd);
        if (!ship.alive) continue;
        e.fireT -= dt;
        if (e.fireT <= 0 && dist < 650) { e.burst = 4; e.burstT = 0; e.fireT = rnd(2.2, 3.4) - thr * 0.25; }
        if (e.burst > 0) {
          e.burstT -= dt;
          if (e.burstT <= 0) {
            e.burst--; e.burstT = 0.11;
            const muzzle = this.tmp.set(0, 0.3, 6.5).applyEuler(new THREE.Euler(e.gun.rotation.x, e.head.rotation.y + e.g.rotation.y, 0, 'YXZ')).add(e.pos).setY(e.pos.y + 3.5);
            const from = muzzle.clone();
            this.fireShell(from, ship, 170, 0.025);
            this.fx.sparks.spawn(from.x, from.y, from.z, 0, 4, 0, 0.15, 5, 2, 4, 2.5, 0.8);
            this.sfx.shot(dist);
          }
        }
      } else {
        e.orbit += dt * 0.32 * e.dir;
        const goal = this.tmp.set(sp.x + Math.cos(e.orbit) * 170, Math.max(40, sp.y - 25), sp.z + Math.sin(e.orbit) * 170);
        const steer = goal.sub(e.pos).multiplyScalar(0.9);
        e.vel.lerp(steer, 1 - Math.exp(-dt * 1.5));
        if (e.vel.length() > 65) e.vel.setLength(65);
        e.pos.addScaledVector(e.vel, dt);
        e.g.rotation.order = 'YXZ';
        e.g.rotation.y = Math.atan2(dx, dz);
        e.g.rotation.x = Math.min(0.3, e.vel.length() * 0.005);
        e.rotor.rotation.y += dt * 28;
        e.tail.rotation.x += dt * 40;
        if (!ship.alive) continue;
        e.fireT -= dt;
        if (e.fireT <= 0 && dist < 520) {
          e.fireT = rnd(3.8, 5.2) - thr * 0.3;
          this.fireMissile(e.pos.clone().setY(e.pos.y - 1), ship);
          this.sfx.missile(dist);
        }
      }
    }

    // shells
    for (let i = this.shells.length - 1; i >= 0; i--) {
      const s = this.shells[i];
      s.life -= dt;
      s.m.position.addScaledVector(s.vel, dt);
      let dead = s.life <= 0 || s.m.position.y < 0;
      if (!dead && ship.alive && s.m.position.distanceTo(sp) < 9) {
        ship.damage(5);
        this.onHitShip?.(5);
        this.fx.explosion(s.m.position, 0.35);
        dead = true;
      }
      if (dead) { this.scene.remove(s.m); this.shells.splice(i, 1); }
    }

    // homing missiles
    for (let i = this.missiles.length - 1; i >= 0; i--) {
      const m = this.missiles[i];
      m.life -= dt;
      const want = this.tmp.subVectors(sp, m.m.position).normalize();
      m.dir.lerp(want, Math.min(1, 1.5 * dt)).normalize();
      m.speed = Math.min(110, m.speed + 20 * dt);
      m.m.position.addScaledVector(m.dir, m.speed * dt);
      m.m.lookAt(this.tmp.copy(m.m.position).add(m.dir));
      const p = m.m.position;
      this.fx.smoke.spawn(p.x, p.y, p.z, 0, 0, 0, 1.8, 1.5, 6, 0.7, 0.7, 0.7, 0.5);
      this.fx.fire.spawn(p.x - m.dir.x * 2, p.y - m.dir.y * 2, p.z - m.dir.z * 2, 0, 0, 0, 0.08, 2.5, 1, 3, 1.8, 0.6);
      let dead = m.life <= 0 || m.hp <= 0 || p.y < 0;
      if (!dead && ship.alive && p.distanceTo(sp) < 9) {
        ship.damage(14);
        this.onHitShip?.(14);
        dead = true;
      }
      if (dead) {
        this.fx.explosion(p, 0.7);
        this.scene.remove(m.m); this.missiles.splice(i, 1);
      }
    }
  }

  // nearest enemy or missile along a ray
  raycast(ray, maxDist) {
    let best = null;
    const test = (obj, center, r) => {
      this.sphere.set(center, r);
      const hit = ray.intersectSphere(this.sphere, new THREE.Vector3());
      if (!hit) return;
      const d = hit.distanceTo(ray.origin);
      if (d < maxDist && (!best || d < best.dist)) best = { dist: d, point: hit, target: obj };
    };
    for (const e of this.list) test(e, this.tmp.copy(e.pos).setY(e.pos.y + (e.kind === 'turret' ? 2.5 : 0)), e.r);
    for (const m of this.missiles) test(m, m.m.position, m.r);
    return best;
  }

  damage(e, amt) {
    if (e.isMissile) { e.hp = 0; return; }
    e.hp -= amt;
    if (e.hp <= 0 && !e.dead) this.kill(e);
  }

  kill(e) {
    e.dead = true;
    this.fx.explosion(e.pos.clone().setY(e.pos.y + 2), e.kind === 'heli' ? 2 : 1.6);
    this.fx.debrisBurst(e.pos, 10, 25, 1.4);
    if (e.kind === 'turret') this.fx.scorch(e.pos.x, e.pos.z, 12);
    this.scene.remove(e.g);
    this.list.splice(this.list.indexOf(e), 1);
    this.onKill?.(e);
  }

  areaDamage(p, r, dmg) {
    for (const e of [...this.list]) {
      const d = e.pos.distanceTo(p);
      if (d < r + e.r) this.damage(e, dmg * (1 - Math.max(0, d - e.r) / r));
    }
    for (const m of this.missiles) if (m.m.position.distanceTo(p) < r) m.hp = 0;
  }
}

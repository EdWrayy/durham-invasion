import * as THREE from 'three';

const VS = `
attribute float size;
attribute float alpha;
attribute vec3 pcolor;
uniform float uScale;
varying vec3 vColor;
varying float vAlpha;
void main() {
  vColor = pcolor; vAlpha = alpha;
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  gl_PointSize = size * uScale / max(1.0, -mv.z);
  gl_Position = projectionMatrix * mv;
}`;
const FS_GLOW = `
varying vec3 vColor;
varying float vAlpha;
void main() {
  float d = length(gl_PointCoord - 0.5) * 2.0;
  if (d > 1.0) discard;
  gl_FragColor = vec4(vColor, pow(1.0 - d, 1.6) * vAlpha);
}`;
const FS_SMOKE = `
varying vec3 vColor;
varying float vAlpha;
void main() {
  float d = length(gl_PointCoord - 0.5) * 2.0;
  if (d > 1.0) discard;
  gl_FragColor = vec4(vColor, smoothstep(1.0, 0.15, d) * vAlpha);
}`;

class Particles {
  constructor(scene, max, fs, blending, { drag = 1, grav = 0, wind = 0, fadeIn = false, order = 0 } = {}) {
    Object.assign(this, { max, drag, grav, wind, fadeIn });
    this.p = new Float32Array(max * 3); this.v = new Float32Array(max * 3); this.c = new Float32Array(max * 3);
    this.s = new Float32Array(max); this.a = new Float32Array(max);
    this.life = new Float32Array(max); this.ml = new Float32Array(max);
    this.s0 = new Float32Array(max); this.s1 = new Float32Array(max); this.a0 = new Float32Array(max);
    this.idx = 0;
    const g = new THREE.BufferGeometry();
    const attr = (name, arr, n) => { const a = new THREE.BufferAttribute(arr, n); a.setUsage(THREE.DynamicDrawUsage); g.setAttribute(name, a); return a; };
    this.attrs = [attr('position', this.p, 3), attr('pcolor', this.c, 3), attr('size', this.s, 1), attr('alpha', this.a, 1)];
    this.mat = new THREE.ShaderMaterial({
      uniforms: { uScale: { value: 500 } }, vertexShader: VS, fragmentShader: fs,
      transparent: true, depthWrite: false, blending,
    });
    this.points = new THREE.Points(g, this.mat);
    this.points.frustumCulled = false;
    this.points.renderOrder = order;
    scene.add(this.points);
  }
  spawn(x, y, z, vx, vy, vz, life, s0, s1, r, g, b, a0 = 1) {
    const i = this.idx; this.idx = (i + 1) % this.max;
    const j = i * 3;
    this.p[j] = x; this.p[j + 1] = y; this.p[j + 2] = z;
    this.v[j] = vx; this.v[j + 1] = vy; this.v[j + 2] = vz;
    this.c[j] = r; this.c[j + 1] = g; this.c[j + 2] = b;
    this.life[i] = this.ml[i] = life;
    this.s0[i] = s0; this.s1[i] = s1; this.a0[i] = a0;
    this.s[i] = s0; this.a[i] = this.fadeIn ? 0 : a0;
  }
  update(dt) {
    const k = Math.exp(-this.drag * dt), gdt = this.grav * dt, wx = this.wind * 3 * dt, wz = -this.wind * 1.5 * dt;
    const { p, v, life, ml, s, a, s0, s1, a0 } = this;
    for (let i = 0; i < this.max; i++) {
      if (life[i] <= 0) continue;
      life[i] -= dt;
      if (life[i] <= 0) { a[i] = 0; s[i] = 0; continue; }
      const j = i * 3;
      v[j] = v[j] * k + wx; v[j + 1] = v[j + 1] * k + gdt; v[j + 2] = v[j + 2] * k + wz;
      p[j] += v[j] * dt; p[j + 1] += v[j + 1] * dt; p[j + 2] += v[j + 2] * dt;
      if (p[j + 1] < 0.3) { p[j + 1] = 0.3; v[j + 1] = Math.abs(v[j + 1]) * 0.3; }
      const t = 1 - life[i] / ml[i];
      s[i] = s0[i] + (s1[i] - s0[i]) * t;
      a[i] = a0[i] * (this.fadeIn ? Math.min(1, t * 5) * (1 - t) : Math.pow(1 - t, 1.3));
    }
    for (const at of this.attrs) at.needsUpdate = true;
  }
}

function radialTexture(stops) {
  const c = document.createElement('canvas'); c.width = c.height = 128;
  const x = c.getContext('2d');
  const g = x.createRadialGradient(64, 64, 0, 64, 64, 64);
  for (const [o, col] of stops) g.addColorStop(o, col);
  x.fillStyle = g; x.fillRect(0, 0, 128, 128);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

const rnd = (a, b) => a + Math.random() * (b - a);
const _v = new THREE.Vector3();

export class FX {
  constructor(scene) {
    this.scene = scene;
    this.smoke = new Particles(scene, 4000, FS_SMOKE, THREE.NormalBlending, { drag: 0.6, grav: 0.8, wind: 1, fadeIn: true, order: 1 });
    this.fire = new Particles(scene, 5000, FS_GLOW, THREE.AdditiveBlending, { drag: 1.8, grav: 6, order: 2 });
    this.sparks = new Particles(scene, 2500, FS_GLOW, THREE.AdditiveBlending, { drag: 0.4, grav: -35, order: 3 });
    this.shake = 0;

    // pooled point lights (fixed count so shaders never recompile)
    this.lights = [];
    for (let i = 0; i < 4; i++) {
      const l = new THREE.PointLight(0xffaa55, 0, 150, 2);
      l.userData = { life: 0, ml: 1, peak: 0 };
      scene.add(l); this.lights.push(l);
    }
    this.lightIdx = 0;

    // flash spheres
    const flashGeo = new THREE.SphereGeometry(1, 20, 14);
    this.flashes = [];
    for (let i = 0; i < 14; i++) {
      const m = new THREE.Mesh(flashGeo, new THREE.MeshBasicMaterial({ transparent: true, blending: THREE.AdditiveBlending, depthWrite: false }));
      m.visible = false; m.userData = { life: 0 }; m.renderOrder = 4;
      scene.add(m); this.flashes.push(m);
    }
    // ground shockwaves
    const ringGeo = new THREE.RingGeometry(0.85, 1, 64); ringGeo.rotateX(-Math.PI / 2);
    this.rings = [];
    for (let i = 0; i < 10; i++) {
      const m = new THREE.Mesh(ringGeo, new THREE.MeshBasicMaterial({ transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide }));
      m.visible = false; m.userData = { life: 0 }; m.renderOrder = 4;
      scene.add(m); this.rings.push(m);
    }
    // scorch decals
    const scorchMat = new THREE.MeshBasicMaterial({
      map: radialTexture([[0, 'rgba(8,6,4,0.92)'], [0.55, 'rgba(15,12,8,0.7)'], [1, 'rgba(20,16,10,0)']]),
      transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
    });
    const scorchGeo = new THREE.PlaneGeometry(2, 2); scorchGeo.rotateX(-Math.PI / 2);
    this.scorches = [];
    for (let i = 0; i < 160; i++) {
      const m = new THREE.Mesh(scorchGeo, scorchMat); m.visible = false; m.renderOrder = -1;
      scene.add(m); this.scorches.push(m);
    }
    this.scorchIdx = 0;

    // debris
    this.debrisMax = 500;
    this.debris = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshLambertMaterial({ color: 0xffffff }), this.debrisMax);
    this.debris.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.debris.frustumCulled = false;
    this.dd = Array.from({ length: this.debrisMax }, () => ({ life: 0, p: new THREE.Vector3(), v: new THREE.Vector3(), q: new THREE.Quaternion(), w: new THREE.Vector3(), s: 1 }));
    const zero = new THREE.Matrix4().makeScale(0, 0, 0);
    const dcol = new THREE.Color();
    for (let i = 0; i < this.debrisMax; i++) {
      this.debris.setMatrixAt(i, zero);
      this.debris.setColorAt(i, dcol.setHSL(0.07, 0.25, rnd(0.12, 0.35)));
    }
    this.debrisIdx = 0;
    scene.add(this.debris);

    // laser beam
    const bg = new THREE.CylinderGeometry(1, 1, 1, 12, 1, true);
    bg.translate(0, 0.5, 0); bg.rotateX(Math.PI / 2);
    this.beamCore = new THREE.Mesh(bg, new THREE.MeshBasicMaterial({ color: new THREE.Color(3.2, 4, 3.4), transparent: true, blending: THREE.AdditiveBlending, depthWrite: false }));
    this.beamGlow = new THREE.Mesh(bg, new THREE.MeshBasicMaterial({ color: new THREE.Color(0.15, 1.4, 0.5), transparent: true, opacity: 0.55, blending: THREE.AdditiveBlending, depthWrite: false }));
    this.beamCore.renderOrder = this.beamGlow.renderOrder = 5;
    this.beamCore.visible = this.beamGlow.visible = false;
    this.beamLight = new THREE.PointLight(0x66ffaa, 0, 90, 2);
    scene.add(this.beamCore, this.beamGlow, this.beamLight);
  }

  setScale(px) { for (const s of [this.smoke, this.fire, this.sparks]) s.mat.uniforms.uScale.value = px; }

  light(pos, color, peak, life, dist = 150) {
    const l = this.lights[this.lightIdx]; this.lightIdx = (this.lightIdx + 1) % this.lights.length;
    l.position.copy(pos); l.color.set(color); l.distance = dist;
    l.userData.life = l.userData.ml = life; l.userData.peak = peak; l.intensity = peak;
  }

  flash(pos, radius, color, life) {
    const m = this.flashes.find(f => !f.visible) || this.flashes[0];
    m.visible = true; m.position.copy(pos);
    m.userData = { life, ml: life, r: radius };
    m.material.color.copy(color);
    m.scale.setScalar(radius * 0.3);
  }

  ring(x, z, radius, color, life = 0.7) {
    const m = this.rings.find(f => !f.visible) || this.rings[0];
    m.visible = true; m.position.set(x, 0.6, z);
    m.userData = { life, ml: life, r: radius };
    m.material.color.copy(color);
  }

  scorch(x, z, radius) {
    const m = this.scorches[this.scorchIdx]; this.scorchIdx = (this.scorchIdx + 1) % this.scorches.length;
    m.visible = true; m.position.set(x, 0.08, z); m.rotation.y = Math.random() * 6.28;
    m.scale.set(radius, 1, radius * rnd(0.8, 1.1));
  }

  debrisBurst(pos, n, speed, size) {
    for (let i = 0; i < n; i++) {
      const d = this.dd[this.debrisIdx]; this.debrisIdx = (this.debrisIdx + 1) % this.debrisMax;
      d.life = rnd(2.5, 4.5);
      d.p.copy(pos);
      const a = Math.random() * 6.28, up = rnd(0.4, 1);
      d.v.set(Math.cos(a) * (1 - up * 0.5), up, Math.sin(a) * (1 - up * 0.5)).multiplyScalar(speed * rnd(0.4, 1));
      d.w.set(rnd(-6, 6), rnd(-6, 6), rnd(-6, 6));
      d.q.identity();
      d.s = size * rnd(0.4, 1.2);
    }
  }

  explosion(pos, size = 1, plasma = false) {
    const s = size, sq = Math.sqrt(s);
    const hot = plasma ? new THREE.Color(1.5, 4, 2.5) : new THREE.Color(4, 2.4, 1.0);
    this.flash(pos, 7 * s, hot, 0.25 + 0.08 * s);
    this.light(_v.copy(pos).setY(pos.y + 5), plasma ? 0x88ffbb : 0xffaa55, 6000 * s * s, 0.45 + 0.2 * s, 60 * s + 60);
    const nf = Math.floor(20 + 22 * s);
    for (let i = 0; i < nf; i++) {
      const a = Math.random() * 6.28, u = rnd(-0.2, 1), sp = rnd(6, 22) * sq;
      const r = Math.sqrt(1 - u * u);
      const g = plasma && i < nf / 2;
      this.fire.spawn(pos.x, pos.y, pos.z, Math.cos(a) * r * sp, u * sp + 4, Math.sin(a) * r * sp,
        rnd(0.5, 1.2), 3 * s, rnd(7, 11) * s,
        g ? 0.6 : 2.8, g ? 2.6 : rnd(0.9, 1.4), g ? 1.2 : 0.25);
    }
    for (let i = 0; i < 12 * s; i++) {
      const a = Math.random() * 6.28, sp = rnd(25, 60) * sq;
      this.sparks.spawn(pos.x, pos.y, pos.z, Math.cos(a) * sp * 0.6, rnd(10, 45) * sq, Math.sin(a) * sp * 0.6,
        rnd(0.8, 1.8), 1.2, 0.6, 4, 2.4, 0.8);
    }
    for (let i = 0; i < 10 * s; i++) {
      this.smoke.spawn(pos.x + rnd(-3, 3) * s, pos.y + rnd(0, 4) * s, pos.z + rnd(-3, 3) * s,
        rnd(-6, 6) * sq, rnd(4, 12) * sq, rnd(-6, 6) * sq,
        rnd(3, 6) + s, 6 * s, rnd(18, 28) * s, 0.12, 0.11, 0.1, 0.75);
    }
    this.debrisBurst(pos, Math.floor(5 * s), 22 * sq, 0.8 + 0.4 * s);
    if (pos.y < 25) this.ring(pos.x, pos.z, 28 * s, plasma ? new THREE.Color(0.6, 2.4, 1.2) : new THREE.Color(2.2, 1.4, 0.7), 0.6 + 0.15 * s);
    this.shake = Math.min(3, this.shake + 0.35 * s);
  }

  beam(from, to, dt) {
    const flick = 0.85 + Math.random() * 0.3;
    const len = from.distanceTo(to);
    for (const [m, w] of [[this.beamCore, 0.35], [this.beamGlow, 1.4]]) {
      m.visible = true;
      m.position.copy(from);
      m.lookAt(to);
      m.scale.set(w * flick, w * flick, len);
    }
    this.beamLight.position.copy(to).setY(to.y + 3);
    this.beamLight.intensity = 2500 * flick;
    // impact sparks + glow
    for (let i = 0; i < 2; i++) {
      this.sparks.spawn(to.x, to.y + 0.5, to.z, rnd(-14, 14), rnd(6, 22), rnd(-14, 14), rnd(0.3, 0.7), 1, 0.4, 1.5, 4, 2);
    }
    this.fire.spawn(to.x, to.y + 0.5, to.z, 0, 3, 0, 0.18, 6, 2, 1.2, 3.5, 1.8);
    if (Math.random() < dt * 4) this.smoke.spawn(to.x, to.y + 1, to.z, 0, 4, 0, 3, 2, 9, 0.15, 0.14, 0.13, 0.5);
  }

  beamOff() {
    this.beamCore.visible = this.beamGlow.visible = false;
    this.beamLight.intensity = 0;
  }

  update(dt) {
    this.smoke.update(dt); this.fire.update(dt); this.sparks.update(dt);
    for (const l of this.lights) {
      const u = l.userData;
      if (u.life <= 0) { l.intensity = 0; continue; }
      u.life -= dt;
      l.intensity = u.peak * Math.max(0, u.life / u.ml) ** 2;
    }
    for (const m of this.flashes) {
      if (!m.visible) continue;
      const u = m.userData; u.life -= dt;
      if (u.life <= 0) { m.visible = false; continue; }
      const t = 1 - u.life / u.ml;
      m.scale.setScalar(u.r * (0.3 + 0.7 * Math.sqrt(t)));
      m.material.opacity = (1 - t) ** 1.5;
    }
    for (const m of this.rings) {
      if (!m.visible) continue;
      const u = m.userData; u.life -= dt;
      if (u.life <= 0) { m.visible = false; continue; }
      const t = 1 - u.life / u.ml;
      m.scale.setScalar(u.r * (0.1 + 0.9 * Math.sqrt(t)));
      m.material.opacity = (1 - t) ** 2;
    }
    const M = new THREE.Matrix4(), S = new THREE.Vector3(), dq = new THREE.Quaternion(), e = new THREE.Euler();
    let any = false;
    for (let i = 0; i < this.debrisMax; i++) {
      const d = this.dd[i];
      if (d.life <= 0) continue;
      any = true;
      d.life -= dt;
      if (d.life <= 0) { this.debris.setMatrixAt(i, M.makeScale(0, 0, 0)); continue; }
      d.v.y -= 30 * dt;
      d.p.addScaledVector(d.v, dt);
      if (d.p.y < d.s * 0.5) { d.p.y = d.s * 0.5; d.v.y = Math.abs(d.v.y) * 0.3; d.v.x *= 0.6; d.v.z *= 0.6; d.w.multiplyScalar(0.6); }
      dq.setFromEuler(e.set(d.w.x * dt, d.w.y * dt, d.w.z * dt)); d.q.multiply(dq);
      const sc = d.s * Math.min(1, d.life * 2);
      this.debris.setMatrixAt(i, M.compose(d.p, d.q, S.set(sc, sc, sc)));
    }
    if (any) this.debris.instanceMatrix.needsUpdate = true;
    this.shake *= Math.exp(-dt * 5);
  }
}

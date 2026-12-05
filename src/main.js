import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { World, buildingLabel } from './world.js';
import { Ship } from './ship.js';
import { FX } from './fx.js';
import { Enemies } from './enemies.js';
import { Sfx } from './audio.js';
import { Hud } from './hud.js';
import { Civilians } from './civilians.js';

// ---------- renderer / scene ----------
const canvas = document.getElementById('c');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(devicePixelRatio, 1.5));
renderer.setSize(innerWidth, innerHeight);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.toneMapping = THREE.NeutralToneMapping;

const scene = new THREE.Scene();
const SKY = new THREE.Color(0xa7b6c4);
scene.background = SKY;
scene.fog = new THREE.Fog(SKY, 900, 3800);

const camera = new THREE.PerspectiveCamera(55, innerWidth / innerHeight, 2, 7000);

const pmrem = new THREE.PMREMGenerator(renderer);
const envMap = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;

scene.add(new THREE.HemisphereLight(0xf0f4ff, 0x6b6656, 1.9));
const sun = new THREE.DirectionalLight(0xfff0dc, 1.9);
const SUN_DIR = new THREE.Vector3(-0.4, 0.8, 0.45).normalize();
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
Object.assign(sun.shadow.camera, { left: -320, right: 320, top: 320, bottom: -320, near: 10, far: 1600 });
sun.shadow.bias = -0.0004;
sun.shadow.normalBias = 0.6;
scene.add(sun, sun.target);

const composer = new EffectComposer(renderer);
composer.addPass(new RenderPass(scene, camera));
const bloom = new UnrealBloomPass(new THREE.Vector2(innerWidth, innerHeight), 0.75, 0.5, 0.95);
composer.addPass(bloom);
composer.addPass(new OutputPass());

// ---------- game objects ----------
const hud = new Hud();
const sfx = new Sfx();
const fx = new FX(scene);
const world = new World(scene);
const ship = new Ship(scene, envMap);
const enemies = new Enemies(scene, world, fx, sfx);
const civilians = new Civilians(scene, world, fx);

const state = {
  started: false, paused: false, over: false,
  score: 0, kills: 0, threat: 0, spawnT: 3,
  energy: 100, overheated: false, bombCd: 0, bombCdMax: 1.1,
  camYaw: 0, camYawT: 0, time: 0, bloom: true,
};

const THREATS = [
  0, 12, 70, 180, 350, 600,
];
const THREAT_MSG = [
  '',
  ['THE ARMY HAS BEEN MOBILISED', 'Anti-aircraft batteries deploying'],
  ['ATTACK HELICOPTERS INBOUND', 'They want their city back'],
  ['THREAT LEVEL 3', 'Durham is fighting back'],
  ['THREAT LEVEL 4', 'Full military response'],
  ['THREAT LEVEL 5', 'Everything they have left'],
];

// ---------- input ----------
const keys = new Set();
const mouse = { x: innerWidth / 2, y: innerHeight / 2, ndc: new THREE.Vector2(), fire: false, bomb: false };
addEventListener('keydown', e => {
  keys.add(e.code);
  if (e.code === 'Space') { mouse.bomb = true; e.preventDefault(); }
  if (e.code === 'KeyM') hud.feed(sfx.toggleMute() ? 'Sound off' : 'Sound on');
  if (e.code === 'KeyB') { state.bloom = !state.bloom; hud.feed('Bloom ' + (state.bloom ? 'on' : 'off')); }
  if ((e.code === 'Escape' || e.code === 'KeyP') && state.started && !state.over) togglePause();
  if (e.code === 'KeyR' && state.over) location.reload();
});
addEventListener('keyup', e => keys.delete(e.code));
addEventListener('blur', () => { keys.clear(); mouse.fire = false; });
addEventListener('mousemove', e => { mouse.x = e.clientX; mouse.y = e.clientY; });
canvas.addEventListener('mousedown', e => {
  if (e.button === 0) mouse.fire = true;
  if (e.button === 2) mouse.bomb = true;
});
addEventListener('mouseup', e => { if (e.button === 0) mouse.fire = false; });
canvas.addEventListener('contextmenu', e => e.preventDefault());
canvas.addEventListener('wheel', e => {
  ship.targetAlt = THREE.MathUtils.clamp(ship.targetAlt * (1 + Math.sign(e.deltaY) * 0.1), 45, 450);
  e.preventDefault();
}, { passive: false });

function togglePause() {
  state.paused = !state.paused;
  document.getElementById('pause').classList.toggle('show', state.paused);
  if (state.paused) { sfx.laser(false); mouse.fire = false; }
}

function resize() {
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(innerWidth, innerHeight);
  composer.setSize(innerWidth, innerHeight);
  fx.setScale(renderer.domElement.height / (2 * Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2)));
  const mm = document.getElementById('minimap');
  const css = mm.getBoundingClientRect().width || 180;
  mm.width = mm.height = Math.round(css * Math.min(devicePixelRatio, 2));
}
addEventListener('resize', resize);
resize();

// ---------- events ----------
const tmp = new THREE.Vector3();
world.onDestroyed = b => {
  const mass = Math.sqrt(b.area * b.h);
  const pts = Math.round(10 + mass * 1.5) + (b.landmark ? b.landmark.bonus : 0);
  state.score += pts;
  const size = Math.min(3.4, 0.6 + mass / 55);
  fx.explosion(tmp.set(b.cx, b.h * 0.6, b.cz), size);
  if (b.area > 150) fx.debrisBurst(tmp.set(b.cx, b.h * 0.8, b.cz), Math.min(25, Math.floor(b.area / 60)), 18, 1.6);
  sfx.explosion(size, tmp.distanceTo(ship.pos));
  civilians.zap(b.cx, b.cz, b.r * 0.6);
  civilians.scare(b.cx, b.cz, 70 + b.r * 1.5);
  if (b.landmark?.title) {
    hud.banner(`${b.landmark.title} DESTROYED`, `+${pts.toLocaleString()}`, 'gold');
    sfx.fanfare();
    fx.shake = 3;
  } else if (b.landmark) {
    hud.feed(`★ ${b.name} destroyed  +${pts.toLocaleString()}`, 'gold');
  } else if (b.name) {
    hud.feed(`${b.name} destroyed  +${pts}`);
  }
};
enemies.onKill = e => {
  state.score += e.score; state.kills++;
  hud.feed(`${e.name} destroyed  +${e.score}`, 'red');
  sfx.explosion(2, e.pos.distanceTo(ship.pos));
  civilians.scare(e.pos.x, e.pos.z, 90);
};
civilians.onZap = (n, x, z) => {
  state.score += n * 10;
  screamAt(x, z, { short: true });
};
// a group starting to run: a few overlapping screams from around that spot
let lastBurst = 0;
civilians.onPanic = (n, x, z) => {
  if (!state.started || state.time - lastBurst < 0.4) return;
  lastBurst = state.time;
  const count = Math.min(4, 1 + Math.floor(n / 5));
  for (let i = 0; i < count; i++) {
    screamAt(x + (Math.random() - 0.5) * 30, z + (Math.random() - 0.5) * 30, { delay: i * 0.12 + Math.random() * 0.2 });
  }
};
const toSound = new THREE.Vector3(), camRight = new THREE.Vector3();
function screamAt(x, z, opts = {}) {
  toSound.set(x, 1, z).sub(camera.position);
  const dist = toSound.length() || 1;
  camRight.setFromMatrixColumn(camera.matrixWorld, 0);
  sfx.scream({ ...opts, dist, pan: toSound.dot(camRight) / dist });
}
// background screaming while people near the ship are still fleeing
let crowdT = 1;
function updateCrowd(dt) {
  crowdT -= dt;
  if (crowdT > 0) return;
  const p = civilians.panicking;
  if (!p.length) { crowdT = 0.3; return; }
  const c = p[Math.floor(Math.random() * p.length)];
  screamAt(c.x, c.z);
  crowdT = 0.2 + Math.random() * Math.min(1.5, 1.4 / Math.sqrt(p.length));
}
enemies.onHitShip = d => {
  hud.hurt(); sfx.hit();
  fx.shake = Math.min(3, fx.shake + d * 0.08);
  if (!ship.alive) gameOver();
};

function gameOver() {
  state.over = true;
  fx.explosion(ship.pos.clone(), 4, true);
  fx.explosion(ship.pos.clone().add(new THREE.Vector3(5, -3, 2)), 3);
  sfx.explosion(4, 0);
  sfx.laser(false);
  ship.group.visible = false;
  setTimeout(() => {
    document.getElementById('go-score').textContent = Math.floor(state.score).toLocaleString();
    document.getElementById('go-buildings').textContent = world.destroyed.toLocaleString();
    document.getElementById('go-pct').textContent = (100 * world.destroyed / world.total).toFixed(1) + '%';
    document.getElementById('go-kills').textContent = state.kills;
    document.getElementById('go-humans').textContent = civilians.zapped.toLocaleString();
    const lm = world.buildings.filter(b => b.landmark?.title && b.state >= 2).map(b => b.landmark.title);
    document.getElementById('go-landmarks').textContent = lm.length ? 'Landmarks razed: ' + lm.join(', ') : 'The cathedral still stands...';
    document.getElementById('gameover').classList.add('show');
  }, 1800);
}

// ---------- bombs ----------
const bombs = [];
const bombGeo = new THREE.SphereGeometry(2.2, 16, 12);
const bombMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(1.5, 4, 2.6) });
function dropBomb(from, to) {
  const m = new THREE.Mesh(bombGeo, bombMat);
  m.position.copy(from);
  scene.add(m);
  const dist = from.distanceTo(to);
  bombs.push({ m, from: from.clone(), to: to.clone(), t: 0, T: THREE.MathUtils.clamp(dist / 220, 0.3, 2), arc: Math.min(40, dist * 0.12) });
  sfx.bomb();
}
function updateBombs(dt) {
  for (let i = bombs.length - 1; i >= 0; i--) {
    const b = bombs[i];
    b.t += dt;
    const s = Math.min(1, b.t / b.T);
    b.m.position.lerpVectors(b.from, b.to, s);
    b.m.position.y += Math.sin(Math.PI * s) * b.arc;
    const p = b.m.position;
    fx.fire.spawn(p.x, p.y, p.z, 0, 0, 0, 0.35, 4, 1, 0.5, 2.5, 1.2);
    if (s >= 1) {
      scene.remove(b.m); bombs.splice(i, 1);
      const at = b.to;
      world.areaDamage(at.x, at.z, 40, 450);
      enemies.areaDamage(at, 40, 120);
      fx.explosion(at.clone().setY(Math.max(at.y, 1) + 2), 2.8, true);
      fx.scorch(at.x, at.z, 26);
      civilians.zap(at.x, at.z, 30);
      civilians.scare(at.x, at.z, 170);
      sfx.explosion(2.8, at.distanceTo(ship.pos));
    }
  }
}

// ---------- per-frame ----------
const raycaster = new THREE.Raycaster();
const beamCaster = new THREE.Raycaster();
const muzzle = new THREE.Vector3(), aim = new THREE.Vector3(), dir = new THREE.Vector3();
const camLook = new THREE.Vector3(0, 0, 300);
let target = null;
const DPS = 75;

function pickAim() {
  mouse.ndc.set(mouse.x / innerWidth * 2 - 1, -(mouse.y / innerHeight) * 2 + 1);
  raycaster.setFromCamera(mouse.ndc, camera);
  const w = world.raycast(raycaster, 3000);
  const e = enemies.raycast(raycaster.ray, 3000);
  if (e && (!w || e.dist < w.dist)) { aim.copy(e.point); return { kind: 'enemy', ref: e.target }; }
  if (w) { aim.copy(w.point); return w.building ? { kind: 'building', ref: w.building } : { kind: 'ground' }; }
  raycaster.ray.at(1500, aim);
  return null;
}

function fireLaser(dt) {
  ship.muzzle(muzzle);
  dir.subVectors(aim, muzzle);
  const len = Math.min(dir.length(), 1100);
  dir.normalize();
  beamCaster.set(muzzle, dir);
  // the beam stops at whatever it hits first, which might not be what's under the cursor
  const w = world.raycast(beamCaster, len + 1);
  const e = enemies.raycast(beamCaster.ray, len + 1);
  let end, hit = null;
  if (e && (!w || e.dist < w.dist)) { end = e.point; hit = { kind: 'enemy', ref: e.target }; }
  else if (w) { end = w.point; hit = w.building ? { kind: 'building', ref: w.building } : null; }
  else end = tmp.copy(muzzle).addScaledVector(dir, len);
  fx.beam(muzzle, end, dt);
  if (hit?.kind === 'building') world.damage(hit.ref, DPS * dt);
  else if (hit?.kind === 'enemy') enemies.damage(hit.ref, DPS * dt);
  else if (end.y < 1 && Math.random() < dt * 6) fx.scorch(end.x, end.z, 3 + Math.random() * 2);
  if (end.y < 3) civilians.zap(end.x, end.z, 2.8);
  civilians.scare(end.x, end.z, 45);
}

function updateThreat(dt) {
  let lvl = 0;
  while (lvl < 5 && world.destroyed >= THREATS[lvl + 1]) lvl++;
  if (lvl > state.threat) {
    state.threat = lvl;
    enemies.threat = lvl;
    hud.banner(...THREAT_MSG[lvl], 'red');
    sfx.alarm();
    state.spawnT = Math.min(state.spawnT, 2);
  }
  if (!state.threat || !ship.alive) return;
  state.spawnT -= dt;
  if (state.spawnT <= 0 && enemies.count < 1 + state.threat * 2) {
    const heli = state.threat >= 2 && Math.random() < 0.25 + 0.08 * state.threat;
    enemies.spawn(heli ? 'heli' : 'turret', ship);
    state.spawnT = Math.max(2.5, 9 - state.threat * 1.3) * (0.7 + Math.random() * 0.6);
  }
}

function updateCamera(dt) {
  if (keys.has('KeyQ')) state.camYawT += 1.7 * dt;
  if (keys.has('KeyE')) state.camYawT -= 1.7 * dt;
  state.camYaw += (state.camYawT - state.camYaw) * (1 - Math.exp(-dt * 8));
  const yaw = state.camYaw, alt = ship.pos.y;
  const D = 60 + alt * 1.05, pitch = 0.92;
  const goal = tmp.set(Math.sin(yaw) * D * Math.cos(pitch), D * Math.sin(pitch), Math.cos(yaw) * D * Math.cos(pitch)).add(ship.pos);
  const k = 1 - Math.exp(-dt * 6);
  camera.position.lerp(goal, k);
  const look = new THREE.Vector3(-Math.sin(yaw) * alt * 0.3, -alt * 0.35, -Math.cos(yaw) * alt * 0.3).add(ship.pos);
  camLook.lerp(look, k);
  camera.lookAt(camLook);
  if (fx.shake > 0.01) {
    camera.position.x += (Math.random() - 0.5) * fx.shake * 2;
    camera.position.y += (Math.random() - 0.5) * fx.shake * 2;
    camera.position.z += (Math.random() - 0.5) * fx.shake * 2;
  }
  // keep the shadow frustum centred on the action, snapped to texels to stop shimmering
  const texel = 640 / 2048;
  const cx = Math.round(ship.pos.x / texel) * texel, cz = Math.round(ship.pos.z / texel) * texel;
  sun.target.position.set(cx, 0, cz);
  sun.position.set(cx, 0, cz).addScaledVector(SUN_DIR, 700);
}

const clock = new THREE.Clock();
function frame() {
  requestAnimationFrame(frame);
  const dt = Math.min(clock.getDelta(), 0.05);
  if (state.paused) { composer.render(); return; }
  state.time += dt;

  if (state.started && !state.over) {
    const input = {
      fwd: +(keys.has('KeyW') || keys.has('ArrowUp')), back: +(keys.has('KeyS') || keys.has('ArrowDown')),
      left: +(keys.has('KeyA') || keys.has('ArrowLeft')), right: +(keys.has('KeyD') || keys.has('ArrowRight')),
      up: +(keys.has('KeyR') || keys.has('PageUp')), down: +(keys.has('KeyF') || keys.has('PageDown')),
      boost: keys.has('ShiftLeft') || keys.has('ShiftRight'),
    };
    ship.update(dt, input, state.camYaw, world.bounds);
    sfx.engine(Math.hypot(ship.vel.x, ship.vel.z));
  } else if (!state.started) {
    // attract mode: slow orbit around the cathedral
    state.camYawT += dt * 0.08;
    ship.update(dt, { fwd: 0, back: 0, left: 0, right: 0, up: 0, down: 0 }, state.camYaw, world.bounds);
    ship.pos.x = Math.sin(state.camYaw) * 420; ship.pos.z = Math.cos(state.camYaw) * 420;
  }
  updateCamera(dt);

  target = pickAim();
  hud.crosshair(mouse.x, mouse.y, !!(target && target.kind !== 'ground'));

  if (state.started && !state.over) {
    state.bombCd = Math.max(0, state.bombCd - dt);
    const wantFire = mouse.fire && !state.overheated;
    if (wantFire) {
      state.energy -= 18 * dt;
      if (state.energy <= 0) { state.energy = 0; state.overheated = true; }
      fireLaser(dt);
      sfx.laser(true);
    } else {
      fx.beamOff();
      sfx.laser(false);
      state.energy = Math.min(100, state.energy + 17 * dt);
      if (state.overheated && state.energy > 35) state.overheated = false;
    }
    if (mouse.bomb && state.bombCd <= 0) {
      state.bombCd = state.bombCdMax;
      ship.muzzle(muzzle);
      dropBomb(muzzle, target ? aim : aim.setY(0));
    }
    mouse.bomb = false;
    updateThreat(dt);
  }

  world.update(dt, fx);
  enemies.update(dt, ship, state.time);
  civilians.update(dt, ship, state.time);
  if (state.started && !state.over) updateCrowd(dt);
  updateBombs(dt);
  fx.update(dt);
  if (state.started) hud.update(state, ship, world, enemies, target, civilians);

  if (state.bloom) composer.render(); else renderer.render(scene, camera);
}

// ---------- boot ----------
hud.loading('Downloading Durham…');
await world.load(renderer.capabilities.getMaxAnisotropy(), (done, total) => {
  hud.loading(done < total ? `Loading satellite imagery ${done}/${total}` : `${world.total.toLocaleString()} buildings ready`);
});
await civilians.load();
civilians.populate(ship.pos);
hud.loading(`${world.total.toLocaleString()} buildings ready`);
hud.el.startBtn.disabled = false;
camera.position.set(0, 400, 900);
frame();

hud.el.startBtn.addEventListener('click', () => {
  sfx.init();
  state.started = true;
  ship.pos.set(0, 140, 520);
  ship.vel.set(0, 0, 0);
  ship.targetAlt = 140;
  state.camYaw = state.camYawT = 0;
  document.getElementById('start').classList.add('hide');
  hud.el.hud.classList.remove('hidden');
  hud.banner('DURHAM', 'Population: about to drop', 'green');
});
document.getElementById('resume-btn').addEventListener('click', togglePause);
document.getElementById('restart-btn').addEventListener('click', () => location.reload());

// handy for poking at things from the browser console
window.game = { ship, world, enemies, civilians, fx, state, camera, sfx };

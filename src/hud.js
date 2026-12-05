import { buildingLabel } from './world.js';

const $ = id => document.getElementById(id);

export class Hud {
  constructor() {
    this.el = {
      hud: $('hud'), score: $('score'), destroyed: $('destroyed'), pct: $('pct'), threat: $('threat'), humans: $('humans'),
      shield: $('bar-shield'), hull: $('bar-hull'), laser: $('bar-laser'), bomb: $('bar-bomb'),
      laserLabel: $('laser-label'), target: $('target'), targetName: $('target-name'), targetHp: $('target-hp'),
      feed: $('feed'), banner: $('banner'), bannerTitle: $('banner-title'), bannerSub: $('banner-sub'),
      cross: $('crosshair'), dmg: $('damage-flash'), loading: $('loading'), startBtn: $('start-btn'),
    };
    this.mini = $('minimap');
    this.mctx = this.mini.getContext('2d');
    this.frame = 0;
    this.bannerT = 0;
  }

  loading(text) { this.el.loading.textContent = text; }

  feed(text, cls = '') {
    const d = document.createElement('div');
    d.className = 'feed-item ' + cls;
    d.textContent = text;
    this.el.feed.prepend(d);
    while (this.el.feed.children.length > 6) this.el.feed.lastChild.remove();
    setTimeout(() => d.classList.add('fade'), 3500);
    setTimeout(() => d.remove(), 4500);
  }

  banner(title, sub = '', cls = '') {
    this.el.bannerTitle.textContent = title;
    this.el.bannerSub.textContent = sub;
    this.el.banner.className = 'show ' + cls;
    clearTimeout(this.bannerTimer);
    this.bannerTimer = setTimeout(() => { this.el.banner.className = cls; }, 3200);
  }

  hurt() {
    this.el.dmg.classList.remove('on');
    void this.el.dmg.offsetWidth;
    this.el.dmg.classList.add('on');
  }

  crosshair(x, y, hot) {
    this.el.cross.style.transform = `translate(${x}px, ${y}px)`;
    this.el.cross.classList.toggle('hot', hot);
  }

  update(state, ship, world, enemies, target, civilians) {
    this.frame++;
    const e = this.el;
    if (this.frame % 3 === 0) {
      e.score.textContent = String(Math.floor(state.score)).padStart(7, '0');
      e.destroyed.textContent = `${world.destroyed.toLocaleString()} / ${world.total.toLocaleString()}`;
      e.pct.textContent = (100 * world.destroyed / world.total).toFixed(1) + '%';
      if (civilians) e.humans.textContent = civilians.zapped.toLocaleString();
      e.threat.innerHTML = Array.from({ length: 5 }, (_, i) => `<span class="${i < state.threat ? 'on' : ''}"></span>`).join('');
      e.shield.style.transform = `scaleX(${ship.shield / 100})`;
      e.hull.style.transform = `scaleX(${ship.hull / 100})`;
      e.hull.parentElement.classList.toggle('critical', ship.hull < 30);
      e.laser.style.transform = `scaleX(${state.energy / 100})`;
      e.laser.parentElement.classList.toggle('overheat', state.overheated);
      e.laserLabel.textContent = state.overheated ? 'OVERHEATED' : 'LASER';
      e.bomb.style.transform = `scaleX(${1 - state.bombCd / state.bombCdMax})`;

      if (target && target.kind === 'building' && target.ref.state < 2) {
        const b = target.ref;
        e.target.classList.add('show');
        e.targetName.textContent = buildingLabel(b) + (b.landmark ? '  ★' : '');
        e.targetHp.style.transform = `scaleX(${Math.max(0, b.hp / b.maxHp)})`;
      } else if (target && target.kind === 'enemy' && !target.ref.isMissile) {
        e.target.classList.add('show');
        e.targetName.textContent = target.ref.name;
        e.targetHp.style.transform = `scaleX(${Math.max(0, target.ref.hp / target.ref.maxHp)})`;
      } else {
        e.target.classList.remove('show');
      }
    }
    if (this.frame % 2 === 0) this.drawMinimap(state.camYaw, ship, world, enemies);
  }

  drawMinimap(yaw, ship, world, enemies) {
    const c = this.mctx, W = this.mini.width, R = W / 2, range = 650, k = (R - 4) / range;
    const cos = Math.cos(yaw), sin = Math.sin(yaw);
    const sx = ship.pos.x, sz = ship.pos.z;
    const map = (x, z) => {
      const dx = x - sx, dz = z - sz;
      return [R + (dx * cos - dz * sin) * k, R + (dx * sin + dz * cos) * k];
    };
    c.clearRect(0, 0, W, W);
    c.save();
    c.beginPath(); c.arc(R, R, R - 2, 0, Math.PI * 2); c.clip();
    c.fillStyle = 'rgba(4, 18, 10, 0.78)'; c.fillRect(0, 0, W, W);
    c.strokeStyle = 'rgba(120, 255, 170, 0.12)'; c.lineWidth = 1;
    for (const r of [0.33, 0.66]) { c.beginPath(); c.arc(R, R, (R - 4) * r, 0, Math.PI * 2); c.stroke(); }

    const px = Math.max(1.5, W / 110);
    for (const b of world.buildings) {
      const dx = b.cx - sx, dz = b.cz - sz;
      if (dx > range || dx < -range || dz > range || dz < -range) continue;
      const [x, y] = map(b.cx, b.cz);
      c.fillStyle = b.state >= 2 ? 'rgba(255, 70, 40, 0.55)' : b.state === 1 ? '#ffa13d' : 'rgba(150, 230, 180, 0.55)';
      c.fillRect(x - px / 2, y - px / 2, px, px);
    }
    // landmarks: stars, pinned to the edge when out of range
    for (const b of world.buildings) {
      if (!b.landmark || b.landmark.bonus < 4000 || b.state >= 2) continue;
      let [x, y] = map(b.cx, b.cz);
      const d = Math.hypot(x - R, y - R), max = R - 10;
      if (d > max) { x = R + (x - R) / d * max; y = R + (y - R) / d * max; }
      c.fillStyle = '#fff3b0';
      c.font = `${Math.round(W / 14)}px sans-serif`; c.textAlign = 'center'; c.textBaseline = 'middle';
      c.fillText('★', x, y);
    }
    for (const e of enemies.list) {
      const [x, y] = map(e.pos.x, e.pos.z);
      c.fillStyle = '#ff3b3b';
      c.beginPath(); c.arc(x, y, e.kind === 'heli' ? px * 2.2 : px * 1.8, 0, Math.PI * 2); c.fill();
    }
    for (const m of enemies.missiles) {
      const [x, y] = map(m.pos.x, m.pos.z);
      c.fillStyle = '#ffd23b'; c.fillRect(x - px / 2, y - px / 2, px, px);
    }
    // view cone + ship
    c.fillStyle = 'rgba(120, 255, 170, 0.08)';
    c.beginPath(); c.moveTo(R, R); c.arc(R, R, R, -Math.PI / 2 - 0.5, -Math.PI / 2 + 0.5); c.fill();
    c.fillStyle = '#7dffb0';
    c.beginPath(); c.arc(R, R, px * 2, 0, Math.PI * 2); c.fill();
    c.restore();
    c.strokeStyle = 'rgba(125, 255, 176, 0.6)'; c.lineWidth = 2;
    c.beginPath(); c.arc(R, R, R - 2, 0, Math.PI * 2); c.stroke();
  }
}

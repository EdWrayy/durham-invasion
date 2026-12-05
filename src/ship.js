import * as THREE from 'three';

export class Ship {
  constructor(scene, envMap) {
    this.group = new THREE.Group();
    this.body = new THREE.Group();     // spins
    this.group.add(this.body);

    const metal = new THREE.MeshStandardMaterial({ color: 0xa7b0ba, metalness: 0.85, roughness: 0.28, envMap, envMapIntensity: 1.2 });
    const darkMetal = new THREE.MeshStandardMaterial({ color: 0x3c434b, metalness: 0.8, roughness: 0.4, envMap });
    const prof = [[0, -2.4], [2.5, -2.3], [5, -1.7], [8, -0.6], [9.6, 0], [9.4, 0.4], [7.5, 1.0], [4.5, 1.6], [0, 1.9]]
      .map(([x, y]) => new THREE.Vector2(x, y));
    const hull = new THREE.Mesh(new THREE.LatheGeometry(prof, 64), metal);
    hull.castShadow = true;
    this.body.add(hull);

    const band = new THREE.Mesh(new THREE.TorusGeometry(9.5, 0.28, 8, 64), darkMetal);
    band.rotation.x = Math.PI / 2;
    this.body.add(band);

    const dome = new THREE.Mesh(
      new THREE.SphereGeometry(4.2, 32, 16, 0, Math.PI * 2, 0, Math.PI / 2),
      new THREE.MeshStandardMaterial({ color: 0x3dffa0, emissive: 0x0b8a4a, emissiveIntensity: 1.2, metalness: 0.1, roughness: 0.05, transparent: true, opacity: 0.8, envMap })
    );
    dome.position.y = 1.5;
    this.group.add(dome);

    // pilot silhouette inside the dome
    const pilot = new THREE.Mesh(new THREE.SphereGeometry(1.2, 16, 12), new THREE.MeshBasicMaterial({ color: 0x0a2a18 }));
    pilot.scale.set(1, 1.3, 1); pilot.position.y = 2.6;
    this.group.add(pilot);

    // rim lights
    this.rimLights = [];
    const lg = new THREE.SphereGeometry(0.42, 10, 8);
    for (let i = 0; i < 18; i++) {
      const a = i / 18 * Math.PI * 2;
      const m = new THREE.Mesh(lg, new THREE.MeshBasicMaterial({ color: new THREE.Color(0.3, 3, 1.4) }));
      m.position.set(Math.cos(a) * 9.1, 0.2, Math.sin(a) * 9.1);
      this.body.add(m); this.rimLights.push(m);
    }

    // glowing underside ring + engine core
    const under = new THREE.Mesh(new THREE.TorusGeometry(3.2, 0.55, 10, 48), new THREE.MeshBasicMaterial({ color: new THREE.Color(0.5, 4, 2.2) }));
    under.rotation.x = Math.PI / 2; under.position.y = -2.3;
    this.group.add(under);
    this.core = new THREE.Mesh(new THREE.CircleGeometry(2.4, 32), new THREE.MeshBasicMaterial({ color: new THREE.Color(1.5, 4, 3), side: THREE.DoubleSide }));
    this.core.rotation.x = Math.PI / 2; this.core.position.y = -2.35;
    this.group.add(this.core);

    // faint tractor cone + spotlight on the ground beneath
    const coneGeo = new THREE.CylinderGeometry(2.6, 40, 1, 32, 1, true); coneGeo.translate(0, -0.5, 0);
    this.cone = new THREE.Mesh(coneGeo, new THREE.MeshBasicMaterial({
      color: new THREE.Color(0.2, 1, 0.55), transparent: true, opacity: 0.05, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide,
    }));
    this.cone.position.y = -2.4;
    this.group.add(this.cone);

    this.spot = new THREE.SpotLight(0x66ffaa, 0, 0, 0.32, 0.7, 2);
    this.spot.position.set(0, -2.5, 0);
    this.group.add(this.spot, this.spot.target);

    scene.add(this.group);

    this.pos = this.group.position;
    this.pos.set(0, 140, 520);
    this.vel = new THREE.Vector3();
    this.targetAlt = 140;
    this.shield = 100; this.hull = 100;
    this.lastHit = -10;
    this.alive = true;
    this.t = 0;
  }

  update(dt, input, camYaw, bounds) {
    this.t += dt;
    if (!this.alive) return;
    const boost = input.boost ? 2.1 : 1;
    const fx = -Math.sin(camYaw), fz = -Math.cos(camYaw);      // screen-forward on the ground
    const rx = Math.cos(camYaw), rz = -Math.sin(camYaw);       // screen-right
    let ix = input.right - input.left, iy = input.fwd - input.back;
    const l = Math.hypot(ix, iy); if (l > 1) { ix /= l; iy /= l; }
    const acc = 150 * boost;
    this.vel.x += (fx * iy + rx * ix) * acc * dt;
    this.vel.z += (fz * iy + rz * ix) * acc * dt;
    const drag = Math.exp(-dt * 1.9);
    this.vel.x *= drag; this.vel.z *= drag;

    this.targetAlt = THREE.MathUtils.clamp(this.targetAlt + (input.up - input.down) * 90 * dt, 45, 450);
    this.vel.y = (this.targetAlt - this.pos.y) * 2.5;
    this.pos.addScaledVector(this.vel, dt);

    // soft walls at the edge of the satellite imagery
    if (bounds) {
      const m = 150;
      const push = (v, lo, hi) => v < lo + m ? (lo + m - v) : v > hi - m ? (hi - m - v) : 0;
      this.vel.x += push(this.pos.x, bounds.minX, bounds.maxX) * 4 * dt;
      this.vel.z += push(this.pos.z, bounds.minZ, bounds.maxZ) * 4 * dt;
    }

    // tilt into the direction of travel
    const sp = Math.hypot(this.vel.x, this.vel.z);
    const ang = Math.min(0.38, sp * 0.0045);
    if (sp > 0.1) {
      const ax = new THREE.Vector3(this.vel.z, 0, -this.vel.x).normalize();
      this.group.quaternion.slerp(new THREE.Quaternion().setFromAxisAngle(ax, ang), 1 - Math.exp(-dt * 4));
    } else {
      this.group.quaternion.slerp(new THREE.Quaternion(), 1 - Math.exp(-dt * 4));
    }
    this.body.rotation.y += dt * (1.2 + sp * 0.02);
    this.bob = Math.sin(this.t * 2.1) * 0.6;
    this.group.children.forEach(c => { if (c !== this.spot && c !== this.spot.target) c.position.y = (c.userData.baseY ??= c.position.y) + this.bob; });

    // rim lights chase
    this.rimLights.forEach((m, i) => {
      const k = 0.5 + 0.5 * Math.sin(this.t * 6 - i * 0.9);
      m.material.color.setRGB(0.3 + k * 1.5, 1 + k * 3, 0.8 + k * 1.5);
    });

    // tractor cone reaches the ground; spotlight scaled with altitude
    const h = this.pos.y;
    this.cone.scale.set(1, h, 1);
    this.spot.intensity = 0.45 * Math.PI * h * h * (0.85 + 0.15 * Math.sin(this.t * 3));
    this.spot.target.position.set(0, -h, 0);

    // shield regen after a short break from being hit
    if (this.t - this.lastHit > 3) this.shield = Math.min(100, this.shield + 14 * dt);
    this.hull = Math.min(100, this.hull + 0.6 * dt);
  }

  damage(d) {
    if (!this.alive) return;
    this.lastHit = this.t;
    const s = Math.min(this.shield, d);
    this.shield -= s;
    this.hull -= (d - s);
    if (this.hull <= 0) { this.hull = 0; this.alive = false; }
  }

  muzzle(out) {
    return out.set(0, -2.6 + (this.bob || 0), 0).applyQuaternion(this.group.quaternion).add(this.pos);
  }
}

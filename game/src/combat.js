// combat.js — tracers, missiles, bandit pilots, the ace SNOWBLIND and the
// RIMEFANG's return fire. All shooting is two-way: bandits, the ace and the
// ship's turrets all fire back, so a sortie is a fight, not target practice.
import { buildBandit, buildAce } from "./aircraft.js";
import { makeRng, clamp } from "./rng.js";

const THREE = globalThis.THREE;
const V3 = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);

// --- tracers: pooled glowing bolts -----------------------------------------
export class TracerPool {
  constructor(scene, count = 70) {
    this.pool = [];
    this.geo = new THREE.CylinderGeometry(0.45, 0.45, 1, 6, 1, true);
    this.geo.rotateX(Math.PI / 2); // length along z
    for (let i = 0; i < count; i++) {
      const mat = new THREE.MeshBasicMaterial({ color: 0xffd27a, transparent: true, opacity: 0.95 });
      const m = new THREE.Mesh(this.geo, mat);
      m.visible = false;
      scene.add(m);
      this.pool.push({ mesh: m, vel: V3(), life: 0, fromPlayer: true, damage: 8 });
    }
    this.cursor = 0;
  }
  fire(from, dir, speed, life, fromPlayer, color, damage) {
    const t = this.pool[this.cursor];
    this.cursor = (this.cursor + 1) % this.pool.length;
    t.mesh.visible = true;
    t.mesh.material.color.setHex(color);
    t.mesh.position.copy(from);
    t.vel.copy(dir).multiplyScalar(speed);
    t.mesh.lookAt(from.clone().add(dir));
    t.mesh.scale.set(1, 1, 20);
    t.life = life;
    t.fromPlayer = fromPlayer;
    t.damage = damage;
  }
  update(dt, onHit) {
    for (const t of this.pool) {
      if (!t.mesh.visible) continue;
      t.life -= dt;
      t.mesh.position.addScaledVector(t.vel, dt);
      if (t.life <= 0) { t.mesh.visible = false; continue; }
      if (onHit) onHit(t);
    }
  }
  clear() { for (const t of this.pool) t.mesh.visible = false; }
}

// --- missiles: lock-on, homing, contrail ------------------------------------
export class MissileRack {
  constructor(scene) {
    this.scene = scene;
    this.active = [];
    this.geo = new THREE.ConeGeometry(0.9, 5, 8);
    this.geo.rotateX(-Math.PI / 2);
  }
  launch(from, target, fromPlayer) {
    const mesh = new THREE.Mesh(this.geo, new THREE.MeshStandardMaterial({ color: 0xd8dde6, roughness: 0.4, metalness: 0.6 }));
    mesh.position.copy(from);
    this.scene.add(mesh);
    const trail = [];
    const trailMat = new THREE.LineBasicMaterial({ color: 0xcfd8e2, transparent: true, opacity: 0.7 });
    const trailGeo = new THREE.BufferGeometry();
    const trailLine = new THREE.Line(trailGeo, trailMat);
    this.scene.add(trailLine);
    this.active.push({
      mesh, trail, trailLine, target, fromPlayer,
      vel: V3(0, 0, -1).multiplyScalar(60), life: 9, turn: 2.4,
    });
  }
  update(dt, onHit) {
    for (let i = this.active.length - 1; i >= 0; i--) {
      const m = this.active[i];
      m.life -= dt;
      const targetPos = m.target && m.target.alive !== false ? m.target.position() : null;
      if (targetPos) {
        const want = targetPos.clone().sub(m.mesh.position).normalize();
        const cur = m.vel.clone().normalize();
        const next = cur.lerp(want, clamp(m.turn * dt, 0, 1)).normalize();
        m.vel.copy(next).multiplyScalar(340);
      }
      m.mesh.position.addScaledVector(m.vel, dt);
      m.mesh.lookAt(m.mesh.position.clone().add(m.vel));
      m.trail.push(m.mesh.position.clone());
      if (m.trail.length > 26) m.trail.shift();
      m.trailLine.geometry.setFromPoints(m.trail);
      let dead = m.life <= 0;
      if (onHit && onHit(m)) dead = true;
      if (dead) {
        this.scene.remove(m.mesh, m.trailLine);
        m.trailLine.geometry.dispose();
        this.active.splice(i, 1);
      }
    }
  }
  clear() {
    for (const m of this.active) {
      this.scene.remove(m.mesh, m.trailLine);
      m.trailLine.geometry.dispose();
    }
    this.active.length = 0;
  }
}

// --- bandit pilots -----------------------------------------------------------
export class BanditSquadron {
  constructor(scene, rng) {
    this.scene = scene;
    this.rng = rng;
    this.bandits = [];
  }
  spawn(spawns, hp = 34) {
    this.clear();
    for (const s of spawns) {
      const mesh = buildBandit(0x6a3a1e);
      mesh.scale.setScalar(1.35); // bandits read bigger at dogfight range
      mesh.position.set(s.x, s.y, s.z);
      mesh.rotation.y = Math.PI;
      this.scene.add(mesh);
      this.bandits.push({
        mesh, hp, maxHp: hp, alive: true,
        phase: this.rng.next() * Math.PI * 2,
        speed: 95 + this.rng.next() * 30,
        fireTimer: 2 + this.rng.next() * 3,
        evade: 0,
      });
    }
    return this.bandits;
  }
  aliveCount() { return this.bandits.filter((b) => b.alive).length; }
  position() { return null; }
  update(dt, t, playerPos, tracers, onPlayerHit) {
    for (const b of this.bandits) {
      if (!b.alive) continue;
      b.phase += dt;
      // Orbit the player at a slant, weaving; evade when recently hit.
      const toPlayer = playerPos.clone().sub(b.mesh.position);
      const dist = toPlayer.length();
      const dir = toPlayer.normalize();
      const tangent = V3(-dir.z, 0, dir.x);
      const weave = Math.sin(b.phase * 1.3) * 0.5;
      const want = tangent.multiplyScalar(0.8 + weave).add(dir.clone().multiplyScalar(dist > 700 ? 0.7 : -0.5));
      want.y = clamp((playerPos.y + 40 - b.mesh.position.y) * 0.004, -0.35, 0.35);
      want.normalize();
      const cur = V3(0, 0, -1).applyQuaternion(b.mesh.quaternion);
      const next = cur.lerp(want, clamp(1.1 * dt, 0, 1)).normalize();
      b.mesh.position.addScaledVector(next, b.speed * dt);
      b.mesh.lookAt(b.mesh.position.clone().add(next));
      b.mesh.rotateZ(Math.sin(b.phase * 1.3) * 0.5);
      b.mesh.userData.props.forEach((p) => { p.rotation.z += dt * 42; });
      // Return fire: short bursts when roughly facing the player.
      b.fireTimer -= dt;
      if (b.fireTimer <= 0 && dist < 900) {
        b.fireTimer = 1.6 + this.rng.next() * 1.8;
        const aim = playerPos.clone().sub(b.mesh.position).normalize();
        aim.x += (this.rng.next() - 0.5) * 0.09;
        aim.y += (this.rng.next() - 0.5) * 0.09;
        aim.z += (this.rng.next() - 0.5) * 0.09;
        for (let k = 0; k < 3; k++) {
          const from = b.mesh.position.clone().addScaledVector(aim, 8).add(V3((k - 1) * 2, 0, 0));
          tracers.fire(from, aim, 620, 1.6, false, 0xff5a3c, 3);
        }
      }
    }
  }
  damage(index, amount) {
    const b = this.bandits[index];
    if (!b || !b.alive) return false;
    b.hp -= amount;
    b.evade = 1;
    if (b.hp <= 0) {
      b.alive = false;
      this.scene.remove(b.mesh);
      return true;
    }
    return false;
  }
  clear() {
    for (const b of this.bandits) this.scene.remove(b.mesh);
    this.bandits.length = 0;
  }
}

// --- the ace: SNOWBLIND, three phases ---------------------------------------
export const ACE_NAME = "SNOWBLIND";
export class Ace {
  constructor(scene, rng) {
    this.scene = scene;
    this.rng = rng;
    this.mesh = null;
    this.hp = 100;
    this.maxHp = 100;
    this.phase = 1;
    this.alive = false;
    this.fireTimer = 1.2;
    this.missileTimer = 8;
    this.joustTimer = 0;
    this.mode = "joust";
  }
  spawn(pos) {
    this.clear();
    this.mesh = buildAce();
    this.mesh.scale.setScalar(1.6); // the ace must read big in a joust, not a speck
    this.mesh.position.copy(pos);
    this.mesh.rotation.y = Math.PI;
    this.scene.add(this.mesh);
    this.hp = this.maxHp;
    this.phase = 1;
    this.alive = true;
    this.mode = "joust";
    return this.mesh;
  }
  position() { return this.mesh ? this.mesh.position : null; }
  damage(amount) {
    if (!this.alive) return false;
    this.hp -= amount;
    const newPhase = this.hp > 66 ? 1 : this.hp > 33 ? 2 : 3;
    if (newPhase !== this.phase) {
      this.phase = newPhase;
      this.mode = newPhase === 2 ? "turn" : newPhase === 3 ? "low" : "joust";
    }
    if (this.hp <= 0) {
      this.alive = false;
      this.scene.remove(this.mesh);
      this.mesh = null;
      return true;
    }
    return false;
  }
  update(dt, t, playerPos, tracers, missiles, onPlayerHit) {
    if (!this.alive || !this.mesh) return;
    const m = this.mesh;
    const toPlayer = playerPos.clone().sub(m.position);
    const dist = toPlayer.length();
    const dir = toPlayer.normalize();
    const speed = this.phase === 1 ? 175 : this.phase === 2 ? 155 : 195;
    let want;
    if (this.mode === "joust") {
      // Head-on passes: fly straight at the player, then break away.
      this.joustTimer += dt;
      want = dir.clone();
      if (this.joustTimer > 5) {
        this.joustTimer = 0;
        this.mode = "break";
      }
    } else if (this.mode === "break") {
      want = V3(-dir.z, 0.35, dir.x).normalize();
      this.joustTimer += dt;
      if (this.joustTimer > 2.2) { this.joustTimer = 0; this.mode = "joust"; }
    } else if (this.mode === "turn") {
      // Tight turning fight: stay on the player's tail side.
      const tangent = V3(-dir.z, 0, dir.x);
      want = tangent.multiplyScalar(0.9).add(dir.clone().multiplyScalar(0.35));
      want.y = clamp((playerPos.y - m.position.y) * 0.005, -0.3, 0.3);
      want.normalize();
    } else {
      // Phase 3: low over the ice, fast slashing passes.
      want = dir.clone();
      want.y = clamp((70 - m.position.y) * 0.006, -0.4, 0.4);
      want.normalize();
    }
    const cur = V3(0, 0, -1).applyQuaternion(m.quaternion);
    const turnRate = this.phase === 2 ? 1.7 : 1.1;
    const next = cur.lerp(want, clamp(turnRate * dt, 0, 1)).normalize();
    m.position.addScaledVector(next, speed * dt);
    m.lookAt(m.position.clone().add(next));
    m.rotateZ(this.phase === 2 ? Math.sin(t * 2.2) * 0.6 : 0.15);
    m.userData.props.forEach((p) => { p.rotation.z += dt * 55; });
    // Guns: accurate bursts, more often in later phases.
    this.fireTimer -= dt;
    if (this.fireTimer <= 0 && dist < 850) {
      this.fireTimer = this.phase === 3 ? 1.1 : 1.7;
      const aim = playerPos.clone().sub(m.position).normalize();
      aim.x += (this.rng.next() - 0.5) * 0.05;
      aim.y += (this.rng.next() - 0.5) * 0.05;
      for (let k = 0; k < 4; k++) {
        tracers.fire(m.position.clone().addScaledVector(aim, 9), aim, 680, 1.5, false, 0xff2a6a, 4);
      }
    }
    // Phase 2+: a locked missile every so often.
    this.missileTimer -= dt;
    if (this.phase >= 2 && this.missileTimer <= 0 && dist < 1000) {
      this.missileTimer = 11;
      missiles.launch(m.position.clone(), { position: () => playerPos, alive: true }, false);
      if (onPlayerHit) onPlayerHit("lock");
    }
  }
  clear() {
    if (this.mesh) this.scene.remove(this.mesh);
    this.mesh = null;
    this.alive = false;
  }
}

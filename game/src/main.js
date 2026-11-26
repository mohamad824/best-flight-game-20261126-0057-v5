// main.js — DANGER ZONE: ARCTIC AURORA. The orchestrator: renderer, flight
// model, state machine (title / takeoff / fly / results / pause), combat
// wiring, aircraft swapping, and the __DZ hooks the play-test driver uses.
// All game code here is written fresh for v5; the world, aircraft, combat,
// missions, HUD and audio live in their own modules.
import { buildWorld } from "./world.js";
import { AIRCRAFT, aircraftByIndex, buildAircraft } from "./aircraft.js";
import { MAPS } from "./maps.js";
import { TracerPool, MissileRack, BanditSquadron, Ace, ACE_NAME } from "./combat.js";
import { MISSIONS, missionByIndex, gradeFor } from "./missions.js";
import { buildHud } from "./hud.js";
import { buildAudio } from "./audio.js";
import { makeRng, clamp, fmtTime } from "./rng.js";

const THREE = globalThis.THREE;
const VERSION = "arctic-aurora-v5";
const $ = (id) => document.getElementById(id);

// ---------------------------------------------------------------------------
// Renderer / scene
// ---------------------------------------------------------------------------
const app = $("app");
const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
renderer.setSize(window.innerWidth, window.innerHeight);
app.appendChild(renderer.domElement);

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x0a1230);
scene.fog = new THREE.Fog(0x0a1230, 700, 5200);
const hemi = new THREE.HemisphereLight(0x8aa8d8, 0x16223a, 0.85);
scene.add(hemi);
const moonLight = new THREE.DirectionalLight(0xbfd4ff, 0.7);
moonLight.position.set(-1400, 2200, -1800);
scene.add(moonLight);
const camera = new THREE.PerspectiveCamera(62, window.innerWidth / window.innerHeight, 0.5, 12000);
camera.position.set(0, 400, 2600);

window.addEventListener("resize", () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
});

// ---------------------------------------------------------------------------
// State
// ---------------------------------------------------------------------------
const hud = buildHud();
const audio = buildAudio();
const rng = makeRng(20261126);

let mapIndex = 0;
let craftIndex = 0;
let missionIndex = 0;
let world = buildWorld(mapIndex);
scene.add(world.group);

const player = {
  mesh: null,
  pos: new THREE.Vector3(0, 60, 2350),
  heading: Math.PI, // facing south (-z is north; PI faces the carrier behind? see below)
  pitch: 0,
  bank: 0,
  speed: 0,
  throttle: 0,
  wep: false,
  gearDown: true,
  fuel: 100,
  hull: 100,
  gForce: 1,
  missiles: 4,
  shotsFired: 0,
  shotsHit: 0,
};

const game = {
  screen: "title", // title | takeoff | fly | results | paused
  paused: false,
  elapsed: 0,
  score: 0,
  chain: 1,
  bestChain: 1,
  chainTimer: 0,
  ringsPassed: 0,
  banditsDown: 0,
  carrierHp: 100,
  shipHp: 100,
  shipAlive: true,
  shipState: "afloat",
  shipSinkT: 0,
  shipPatrolT: 0,
  lockTarget: null,
  lockTimer: 0,
  lockWarn: false,
  incomingMissile: null,
  view: "chase", // chase | close | cockpit
  showMinimap: true,
  result: null, // { won, headline, grade }
  coverPin: false,
  titleT: 0,
};

const tracers = new TracerPool(scene, 70);
const missiles = new MissileRack(scene);
const bandits = new BanditSquadron(scene, rng);
const ace = new Ace(scene, rng);
let gunCooldown = 0;
let shipFireTimer = 0.8;
let carrierShellTimer = 0;

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------
function def() { return aircraftByIndex(craftIndex); }
function mission() { return missionByIndex(missionIndex); }
function mapDef() { return MAPS[mapIndex]; }

function forwardVec() {
  const h = player.heading, p = player.pitch;
  return new THREE.Vector3(Math.sin(h) * Math.cos(p), Math.sin(p), -Math.cos(h) * Math.cos(p));
}
function headingDeg() {
  // 0 = north (-z), 90 = east.
  return ((player.heading * 180 / Math.PI) % 360 + 360) % 360;
}
function addScore(base, label) {
  const pts = base * game.chain;
  game.score += pts;
  game.chain = Math.min(9, game.chain + 1);
  game.bestChain = Math.max(game.bestChain, game.chain);
  game.chainTimer = 12;
  return pts;
}
function takeDamage(amount, cause) {
  if (game.screen !== "fly") return;
  player.hull -= amount;
  hud.flashDamage();
  audio.warn();
  game.chain = 1;
  if (player.hull <= 0) {
    player.hull = 0;
    endMission(false, "SHOT DOWN — " + cause);
  }
}
function missionObjectiveText() {
  const m = mission();
  if (m.id === 0) return `RINGS ${game.ringsPassed} / ${m.rings} · BANDITS DOWN ${game.banditsDown} / ${m.bandits}`;
  if (m.id === 1) return `BANDITS DOWN ${game.banditsDown} / ${m.bandits} · RIMEFANG ${game.shipAlive ? "AFLOAT" : "SUNK"}`;
  return `${ACE_NAME} — PHASE ${ace.phase} / 3`;
}

// ---------------------------------------------------------------------------
// Aircraft swapping
// ---------------------------------------------------------------------------
function mountAircraft() {
  if (player.mesh) scene.remove(player.mesh);
  const d = def();
  player.mesh = buildAircraft(d, 77 + craftIndex * 3);
  // The player aircraft is scaled up 1.45x so it fills much more of the
  // frame in chase view and in screenshots; collision radii are unchanged
  // (visual scale only).
  player.mesh.scale.setScalar(1.45);
  player.mesh.position.copy(player.pos);
  scene.add(player.mesh);
  player.missiles = d.missiles;
  player.mesh.userData.props.forEach((p) => { p.rotation.z = 0; });
}
function swapAircraft(i) {
  craftIndex = ((i % AIRCRAFT.length) + AIRCRAFT.length) % AIRCRAFT.length;
  mountAircraft();
  refreshTitlePickers();
  if (game.screen === "fly" || game.screen === "takeoff") {
    hud.showBanner("NOW FLYING — " + def().name, 2);
  }
}

// ---------------------------------------------------------------------------
// Title screen
// ---------------------------------------------------------------------------
function buildTitlePickers() {
  const mp = $("map-picker");
  mp.innerHTML = "";
  MAPS.forEach((m, i) => {
    const card = document.createElement("div");
    card.className = "map-card" + (i === mapIndex ? " selected" : "");
    card.dataset.map = i;
    card.innerHTML = `<h3>${i + 1} · ${m.name}</h3><p>${m.desc}</p><div class="map-tag">${m.tagline}</div>`;
    card.addEventListener("click", () => { audio.ensure(); audio.click(); selectMap(i); });
    mp.appendChild(card);
  });
  const cp = $("craft-picker");
  cp.innerHTML = "";
  AIRCRAFT.forEach((a, i) => {
    const card = document.createElement("div");
    card.className = "craft-card" + (i === craftIndex ? " selected" : "");
    card.dataset.craft = i;
    card.style.borderTop = `4px solid #${a.color.toString(16).padStart(6, "0")}`;
    card.innerHTML = `<h3>${a.key} · ${a.name}</h3><div class="craft-role">${a.role}</div><div class="craft-stats">SPD ${a.spd} · AGI ${a.agi} · HULL ${a.hull}</div>`;
    card.addEventListener("click", () => { audio.ensure(); audio.click(); selectCraft(i); });
    cp.appendChild(card);
  });
  document.querySelectorAll(".mission-row").forEach((row) => {
    row.classList.toggle("selected", Number(row.dataset.mission) === missionIndex);
    row.addEventListener("click", () => {
      audio.ensure(); audio.click();
      missionIndex = Number(row.dataset.mission);
      refreshTitlePickers();
    });
  });
  $("fly-btn").addEventListener("click", () => { audio.ensure(); startMission(missionIndex); });
  $("next-sortie-btn").addEventListener("click", () => {
    const next = game.result && game.result.won && missionIndex < 2 ? missionIndex + 1 : 0;
    missionIndex = next;
    showTitle();
    startMission(missionIndex);
  });
  $("fly-again-btn").addEventListener("click", () => { showTitle(); startMission(missionIndex); });
}
function refreshTitlePickers() {
  document.querySelectorAll(".map-card").forEach((c) => c.classList.toggle("selected", Number(c.dataset.map) === mapIndex));
  document.querySelectorAll(".craft-card").forEach((c) => c.classList.toggle("selected", Number(c.dataset.craft) === craftIndex));
  document.querySelectorAll(".mission-row").forEach((r) => r.classList.toggle("selected", Number(r.dataset.mission) === missionIndex));
  $("craft-desc").textContent = def().desc;
  $("title-map-name").textContent = mapDef().name + " · ARCTIC AURORA";
}
function selectMap(i) {
  mapIndex = ((i % MAPS.length) + MAPS.length) % MAPS.length;
  scene.remove(world.group);
  world = buildWorld(mapIndex);
  scene.add(world.group);
  refreshTitlePickers();
}
function selectCraft(i) {
  craftIndex = ((i % AIRCRAFT.length) + AIRCRAFT.length) % AIRCRAFT.length;
  refreshTitlePickers();
}
function showTitle() {
  game.screen = "title";
  game.paused = false;
  $("title-screen").classList.remove("hidden");
  $("hud").classList.add("hidden");
  $("results-screen").classList.add("hidden");
  $("pause-screen").classList.add("hidden");
  tracers.clear();
  missiles.clear();
  bandits.clear();
  ace.clear();
  if (player.mesh) { scene.remove(player.mesh); player.mesh = null; }
  refreshTitlePickers();
}

// ---------------------------------------------------------------------------
// Mission flow
// ---------------------------------------------------------------------------
function startMission(n) {
  missionIndex = ((n % 3) + 3) % 3;
  const m = mission();
  const d = def();
  // Reset the sortie.
  game.elapsed = 0;
  game.score = 0;
  game.chain = 1;
  game.bestChain = 1;
  game.chainTimer = 0;
  game.ringsPassed = 0;
  game.banditsDown = 0;
  game.carrierHp = 100;
  game.shipHp = 100;
  game.shipAlive = true;
  game.shipState = "afloat";
  game.shipSinkT = 0;
  game.shipPatrolT = 0;
  game.lockTarget = null;
  game.lockTimer = 0;
  game.lockWarn = false;
  game.result = null;
  game.coverPin = false;
  player.fuel = 100;
  player.hull = 100;
  player.shotsFired = 0;
  player.shotsHit = 0;
  player.throttle = 0;
  player.wep = false;
  player.gearDown = true;
  player.pitch = 0;
  player.bank = 0;
  player.speed = 0;
  world.resetRings();
  tracers.clear();
  missiles.clear();
  bandits.clear();
  ace.clear();

  // Park on the carrier deck, nose pointing off the bow (north, -z).
  // y 17.0: the 1.45x-scaled gear sits on the deck top (14.25) instead of
  // sinking into it.
  const c = mapDef().carrier;
  player.pos.set(c.x, 17, c.z + 60);
  player.heading = 0;
  mountAircraft();
  player.mesh.position.copy(player.pos);
  player.mesh.rotation.set(0, player.heading, 0);

  // Spawn the mission's enemies.
  if (m.id === 1) {
    bandits.spawn(mapDef().banditSpawns, 34);
  } else if (m.id === 2) {
    const a = mapDef().banditSpawns[0];
    ace.spawn(new THREE.Vector3(a.x, 320, a.z - 400));
  }

  $("title-screen").classList.add("hidden");
  $("results-screen").classList.add("hidden");
  $("pause-screen").classList.add("hidden");
  $("hud").classList.remove("hidden");
  hud.setMission(m, mapDef().name);
  hud.setObjective(missionObjectiveText());
  hud.setCarrierHp(game.carrierHp);
  hud.showBanner(`CATAPULT READY — ${m.name}`, 3);
  game.screen = "takeoff";
}

function endMission(won, headline) {
  if (game.screen === "results") return;
  game.screen = "results";
  $("hud").classList.add("hidden");
  const grade = gradeFor(game.score, won);
  game.result = { won, headline, grade };
  const acc = player.shotsFired > 0 ? Math.round(player.shotsHit / player.shotsFired * 100) : 0;
  $("results-headline").textContent = headline;
  $("results-headline").classList.toggle("win", won);
  $("results-grade").textContent = grade;
  $("stat-score").textContent = game.score.toLocaleString("en-US");
  $("stat-grade").textContent = grade;
  $("stat-bandits").textContent = String(game.banditsDown);
  $("stat-chain").textContent = "×" + game.bestChain;
  $("stat-acc").textContent = `${acc}% (${player.shotsHit}/${player.shotsFired})`;
  $("stat-msl").textContent = String(def().missiles - player.missiles);
  $("stat-hull").textContent = Math.round(player.hull) + "%";
  $("stat-fuel").textContent = Math.round(player.fuel) + "%";
  $("stat-carrier").textContent = Math.round(game.carrierHp) + "%";
  $("stat-craft").textContent = def().name;
  $("stat-time").textContent = fmtTime(game.elapsed);
  const nextBtn = $("next-sortie-btn");
  if (won && missionIndex < 2) {
    nextBtn.textContent = "▶ NEXT SORTIE — " + MISSIONS[missionIndex + 1].name;
    nextBtn.classList.remove("hidden");
  } else if (won) {
    nextBtn.textContent = "▶ BACK TO TITLE";
    nextBtn.classList.remove("hidden");
  } else {
    nextBtn.classList.add("hidden");
  }
  $("results-screen").classList.remove("hidden");
  audio.explosion(won);
}

function checkWin() {
  const m = mission();
  if (m.id === 0 && game.ringsPassed >= m.rings && game.banditsDown >= m.bandits) {
    endMission(true, "FJORD RUN COMPLETE");
  } else if (m.id === 1 && game.banditsDown >= m.bandits && !game.shipAlive) {
    endMission(true, "RIMEFANG SUNK — FJORD OURS");
  } else if (m.id === 2 && !ace.alive && ace.hp <= 0) {
    endMission(true, "SNOWBLIND DOWN — ACE FALLEN");
  }
}

// ---------------------------------------------------------------------------
// Combat resolution
// ---------------------------------------------------------------------------
function gunFire() {
  const d = def();
  const fwd = forwardVec();
  const right = new THREE.Vector3(Math.cos(player.heading), 0, Math.sin(player.heading));
  const gunCount = d.guns;
  for (let k = 0; k < gunCount; k++) {
    const side = gunCount === 1 ? 0 : (k % 2 === 0 ? -1 : 1);
    const from = player.pos.clone()
      .addScaledVector(fwd, 8)
      .addScaledVector(right, side * (d.kind === "bomber" ? 6 : 3.4))
      .add(new THREE.Vector3(0, 0.2, 0));
    const dir = fwd.clone();
    dir.x += (rng.next() - 0.5) * 0.012;
    dir.y += (rng.next() - 0.5) * 0.012;
    dir.normalize();
    tracers.fire(from, dir, 720, 1.3, true, 0xffd27a, 8);
  }
  player.shotsFired += gunCount;
  audio.gun();
}

function pickLockTarget() {
  // Nearest bandit / ace / ship inside the forward cone.
  const fwd = forwardVec();
  let best = null;
  let bestScore = 1e9;
  const consider = (pos, range, kind, ref) => {
    const to = pos.clone().sub(player.pos);
    const dist = to.length();
    if (dist > range) return;
    const angle = to.normalize().angleTo(fwd);
    if (angle > 0.45) return;
    const score = dist + angle * 400;
    if (score < bestScore) { bestScore = score; best = { pos, kind, ref }; }
  };
  bandits.bandits.forEach((b, i) => { if (b.alive) consider(b.mesh.position, 1200, "bandit", i); });
  if (ace.alive && ace.mesh) consider(ace.mesh.position, 1200, "ace", null);
  if (game.shipAlive) consider(world.enemyShip.position.clone().setY(10), 1400, "ship", null);
  return best;
}

function fireMissile() {
  if (player.missiles <= 0) { audio.warn(); return; }
  const target = game.lockTarget;
  if (!target) { audio.warn(); hud.showBanner("NO LOCK — POINT AT A TARGET", 1.4); return; }
  player.missiles -= 1;
  audio.missile();
  const ref = target.kind === "bandit"
    ? { position: () => bandits.bandits[target.ref].mesh.position, alive: bandits.bandits[target.ref].alive }
    : target.kind === "ace"
      ? { position: () => ace.mesh.position, alive: ace.alive }
      : { position: () => world.enemyShip.position.clone().setY(10), alive: game.shipAlive };
  missiles.launch(player.pos.clone().addScaledVector(forwardVec(), 6), ref, true);
}

function resolveTracerHits(t) {
  if (!t.fromPlayer) {
    // Enemy fire vs the player.
    if (t.mesh.position.distanceTo(player.pos) < 11) {
      t.life = 0;
      t.mesh.visible = false;
      takeDamage(t.damage, "ENEMY FIRE");
    }
    return;
  }
  // Player fire vs bandits.
  for (let i = 0; i < bandits.bandits.length; i++) {
    const b = bandits.bandits[i];
    if (!b.alive) continue;
    if (t.mesh.position.distanceTo(b.mesh.position) < 17) {
      t.life = 0; t.mesh.visible = false;
      player.shotsHit += 1;
      if (bandits.damage(i, t.damage)) {
        game.banditsDown += 1;
        const pts = addScore(mission().scoreBandit, "bandit");
        hud.showBanner(`BANDIT DOWN +${pts}`, 1.6);
        audio.explosion(false);
        hud.setObjective(missionObjectiveText());
        checkWin();
      }
      return;
    }
  }
  // Player fire vs the ace.
  if (ace.alive && ace.mesh && t.mesh.position.distanceTo(ace.mesh.position) < 19) {
    t.life = 0; t.mesh.visible = false;
    player.shotsHit += 1;
    if (ace.damage(t.damage)) {
      const pts = addScore(mission().scoreAce, "ace");
      hud.showBanner(`SNOWBLIND DOWN +${pts}`, 2.2);
      audio.explosion(true);
      checkWin();
    } else {
      hud.setObjective(missionObjectiveText());
    }
    return;
  }
  // Player fire vs the RIMEFANG: ellipsoid around the hull.
  if (game.shipAlive) {
    const sp = world.enemyShip.position;
    const dx = (t.mesh.position.x - sp.x) / 20;
    const dy = (t.mesh.position.y - 8) / 16;
    const dz = (t.mesh.position.z - sp.z) / 82;
    if (dx * dx + dy * dy + dz * dz < 1) {
      t.life = 0; t.mesh.visible = false;
      player.shotsHit += 1;
      damageShip(t.damage);
      return;
    }
  }
}

function damageShip(amount) {
  if (!game.shipAlive) return;
  game.shipHp -= amount;
  if (game.shipHp <= 0) {
    game.shipHp = 0;
    game.shipState = "sinking";
    game.shipSinkT = 0;
    const pts = addScore(mission().scoreShip || 800, "ship");
    hud.showBanner(`RIMEFANG SINKING +${pts}`, 2.4);
    audio.explosion(true);
    hud.setObjective(missionObjectiveText());
  }
}

function resolveMissileHits(m) {
  const tp = m.target.position();
  if (!tp) return false;
  const d = m.mesh.position.distanceTo(tp);
  if (d < 26) {
    // Splash: what did it hit?
    if (m.target.alive === false) return true;
    if (m.fromPlayer) {
      // Find which target this missile was chasing.
      for (let i = 0; i < bandits.bandits.length; i++) {
        const b = bandits.bandits[i];
        if (b.alive && m.mesh.position.distanceTo(b.mesh.position) < 40) {
          if (bandits.damage(i, 35)) {
            game.banditsDown += 1;
            addScore(mission().scoreBandit, "bandit");
            hud.setObjective(missionObjectiveText());
            checkWin();
          }
          audio.explosion(false);
          return true;
        }
      }
      if (ace.alive && ace.mesh && m.mesh.position.distanceTo(ace.mesh.position) < 40) {
        if (ace.damage(35)) {
          addScore(mission().scoreAce, "ace");
          audio.explosion(true);
          checkWin();
        } else hud.setObjective(missionObjectiveText());
        return true;
      }
      if (game.shipAlive && m.mesh.position.distanceTo(world.enemyShip.position.clone().setY(10)) < 90) {
        damageShip(35);
        audio.explosion(true);
        checkWin();
        return true;
      }
    } else {
      // Enemy missile vs the player.
      takeDamage(18, "MISSILE HIT");
      return true;
    }
  }
  return false;
}

// ---------------------------------------------------------------------------
// Ship patrol + AA
// ---------------------------------------------------------------------------
function updateShip(dt, t) {
  const defMap = mapDef();
  if (game.shipState === "sinking") {
    game.shipSinkT += dt;
    const k = Math.min(1, game.shipSinkT / 6);
    world.enemyShip.rotation.z = k * 0.55;
    world.enemyShip.position.y = -k * 20;
    if (game.shipSinkT > 1 && Math.random() < dt * 4) {
      const p = world.enemyShip.position;
      world.smoke.puff(p.x + (Math.random() - 0.5) * 30, 12, p.z + (Math.random() - 0.5) * 120, 5, 4);
    }
    if (game.shipSinkT >= 6) {
      game.shipAlive = false;
      game.shipState = "sunk";
      world.enemyShip.visible = false;
      checkWin();
    }
    return;
  }
  if (!game.shipAlive) return;
  // Patrol between the two patrol points.
  game.shipPatrolT += dt * 0.06;
  const s = (Math.sin(game.shipPatrolT * Math.PI * 2) + 1) / 2;
  const a = defMap.shipPatrol.a, b = defMap.shipPatrol.b;
  world.enemyShip.position.x = a.x + (b.x - a.x) * s;
  world.enemyShip.position.z = a.z + (b.z - a.z) * s;
  world.enemyShip.rotation.y = Math.atan2(b.x - a.x, b.z - a.z) * (s > 0.5 ? 1 : 1);
  // Turrets track the player and fire when in range.
  const distToPlayer = world.enemyShip.position.distanceTo(player.pos);
  for (const turret of world.turrets) {
    const local = world.enemyShip.worldToLocal(player.pos.clone());
    turret.rotation.y = Math.atan2(local.x, -local.z);
  }
  if ((game.screen === "fly") && distToPlayer < 850) {
    shipFireTimer -= dt;
    if (shipFireTimer <= 0) {
      shipFireTimer = 1.3;
      const from = world.enemyShip.position.clone().setY(14);
      const aim = player.pos.clone().sub(from).normalize();
      for (let k = 0; k < 3; k++) {
        const jitter = new THREE.Vector3((rng.next() - 0.5) * 0.045, (rng.next() - 0.5) * 0.045, (rng.next() - 0.5) * 0.045);
        tracers.fire(from, aim.clone().add(jitter), 520, 2.2, false, 0xff5a3c, 2);
      }
    }
  }
  // In mission 2 the RIMEFANG shells the carrier while it lives.
  if (mission().id === 1 && game.screen === "fly") {
    carrierShellTimer += dt;
    if (carrierShellTimer > 1) {
      carrierShellTimer = 0;
      game.carrierHp -= 0.4;
      hud.setCarrierHp(game.carrierHp);
      if (game.carrierHp <= 0) {
        game.carrierHp = 0;
        endMission(false, "CARRIER LOST — USS AURORA SUNK");
      }
    }
  }
}

// ---------------------------------------------------------------------------
// Flight model
// ---------------------------------------------------------------------------
const keys = {};
let mouseDown = false;

function stepFlight(dt) {
  const d = def();
  // Throttle: W/S, SHIFT = war emergency power.
  if (keys["KeyW"]) player.throttle = clamp(player.throttle + dt * 0.55, 0, 1);
  if (keys["KeyS"]) player.throttle = clamp(player.throttle - dt * 0.55, 0, 1);
  player.wep = !!keys["ShiftLeft"] || !!keys["ShiftRight"];
  // Bank / pitch — held at the staged pose while the cover is pinned, so
  // the render loop never decays the banked three-quarter pose back to
  // level (and the bank never steers the heading off the staged line).
  if (!game.coverPin) {
    const rollIn = (keys["ArrowRight"] ? 1 : 0) - (keys["ArrowLeft"] ? 1 : 0);
    const pitchIn = (keys["ArrowUp"] ? 1 : 0) - (keys["ArrowDown"] ? 1 : 0);
    const maxBank = 0.95 * (0.7 + d.agi * 0.12);
    const bankTarget = rollIn * maxBank;
    player.bank += (bankTarget - player.bank) * Math.min(1, dt * 3.2);
    const maxPitch = 0.55;
    const pitchTarget = pitchIn * maxPitch;
    player.pitch += (pitchTarget - player.pitch) * Math.min(1, dt * 2.6);
    // Turn: bank drives heading; authority grows with speed.
    const speed01 = clamp(player.speed / d.maxSpeed, 0, 1);
    const turnRate = d.turn * (0.35 + 0.65 * speed01);
    player.heading += player.bank * turnRate * dt * 0.9;
  }
  // Speed: throttle target, WEP overboost, gear drag.
  let targetSpeed = player.throttle * d.maxSpeed * (player.wep ? 1.28 : 1);
  if (player.gearDown) targetSpeed *= 0.82;
  const accel = d.accel * (targetSpeed > player.speed ? 1 : 1.6);
  player.speed += clamp(targetSpeed - player.speed, -accel * dt, accel * dt);
  if (game.coverPin) player.speed = Math.max(player.speed, 148);
  // G force from bank + pitch.
  player.gForce = clamp(1 + Math.abs(player.bank) * 1.9 + Math.abs(player.pitch) * 1.1, 1, 6.5);
  // Move — unless the composition is pinned for a staged shot, in which case
  // the plane holds its pose and only the speed readout stays live.
  const fwd = forwardVec();
  if (!game.coverPin) {
    player.pos.addScaledVector(fwd, player.speed * dt);
  }
  // Stall: too slow and nose-heavy means a gentle sink.
  if (player.speed < 45 && game.screen === "fly") {
    player.pos.y -= (45 - player.speed) * 0.25 * dt;
  }
  // Fuel burn.
  if (game.screen === "fly") {
    player.fuel -= dt * (0.16 + player.throttle * 0.34 + (player.wep ? 0.3 : 0));
    if (player.fuel <= 0) {
      player.fuel = 0;
      player.throttle = 0;
      if (player.speed < 40) endMission(false, "FUEL OUT — DOWN IN THE FJORD");
    }
  }
  // Terrain / water collision.
  const ground = world.groundHeightAt(player.pos.x, player.pos.z);
  const overLake = mapDef().frozenLake &&
    Math.hypot(player.pos.x - mapDef().frozenLake.x, player.pos.z - mapDef().frozenLake.z) < mapDef().frozenLake.r;
  if (player.pos.y < ground + 7) {
    if (game.screen === "takeoff") {
      // Still on the deck run: the deck is above the water.
      if (player.pos.y < 4) player.pos.y = 4;
    } else if (d.kind === "float" && player.speed < 42 && player.pos.y < 3 && !overLake) {
      // The flying boat settles on the water and can take off again.
      player.pos.y = 1.5;
      player.speed = Math.max(0, player.speed - 30 * dt);
    } else {
      endMission(false, ground > 2 ? "INTO THE ICE — TERRAIN STRIKE" : "DITCHED IN THE FJORD");
      return;
    }
  }
  if (player.pos.y > 1400) player.pos.y = 1400;
  // World bounds: turn the player back gently.
  if (Math.abs(player.pos.x) > 2950 || Math.abs(player.pos.z) > 2950) {
    hud.showBanner("TURN BACK — EDGE OF THE CHART", 1.2);
    player.heading += Math.PI * dt * 0.25;
  }
  // Apply to the mesh.
  player.mesh.position.copy(player.pos);
  player.mesh.rotation.set(0, 0, 0);
  player.mesh.rotateY(player.heading);
  player.mesh.rotateX(-player.pitch);
  player.mesh.rotateZ(-player.bank);
  // Propellers spin with throttle; smoke puffs at high power.
  const propSpeed = dt * (18 + player.throttle * 46);
  player.mesh.userData.props.forEach((p) => { p.rotation.z += propSpeed; });
  if (player.wep && Math.random() < dt * 8) {
    const back = player.pos.clone().addScaledVector(fwd, -6);
    world.smoke.puff(back.x, back.y, back.z, 1.2, 1.6);
  }
  // Guns.
  gunCooldown -= dt;
  if ((keys["Space"] || mouseDown) && gunCooldown <= 0 && game.screen === "fly") {
    gunCooldown = 0.11;
    gunFire();
  }
  // Missile lock.
  const target = pickLockTarget();
  if (target) {
    game.lockTimer += dt;
    if (game.lockTimer > 0.9) {
      if (!game.lockTarget) audio.lock();
      game.lockTarget = target;
    }
  } else {
    game.lockTimer = 0;
    game.lockTarget = null;
  }
  // Chain decay.
  if (game.chainTimer > 0) {
    game.chainTimer -= dt;
    if (game.chainTimer <= 0) game.chain = 1;
  }
}

function stepTakeoff(dt) {
  // On the carrier deck: W builds speed, SHIFT is the catapult boost.
  stepFlight(dt);
  const c = mapDef().carrier;
  const deckEnd = c.z - 100;
  if (player.pos.z < deckEnd) {
    if (player.speed >= 62) {
      game.screen = "fly";
      player.gearDown = false;
      hud.showBanner(`AIRBORNE — ${mission().title}`, 2.6);
      audio.ring();
      // Mission 1 ambush: bandits appear after the first ring, so spawn
      // them now but hold them far off until the player flies in.
      if (mission().id === 0) {
        bandits.spawn(mapDef().banditSpawns.slice(0, 2), 30);
      }
    } else {
      endMission(false, "DITCHED OFF THE DECK — TOO SLOW");
    }
  }
  // Keep the plane on the deck centreline while rolling.
  if (game.screen === "takeoff") {
    player.pos.x += (c.x - player.pos.x) * Math.min(1, dt * 2);
    player.pos.y = 17;
    player.pitch = 0;
  }
}

// ---------------------------------------------------------------------------
// Rings
// ---------------------------------------------------------------------------
function checkRings() {
  if (mission().id !== 0) return;
  const rings = world.map.rings;
  for (let i = 0; i < rings.length; i++) {
    const r = rings[i];
    if (world.ringMeshes[i].done) continue;
    const d = Math.hypot(player.pos.x - r.x, player.pos.y - r.y, player.pos.z - r.z);
    if (d < r.r) {
      world.setRingDone(i);
      game.ringsPassed += 1;
      const pts = addScore(mission().scoreRing, "ring");
      hud.showBanner(`RING ${game.ringsPassed} / ${mission().rings} +${pts}`, 1.5);
      audio.ring();
      hud.setObjective(missionObjectiveText());
      checkWin();
    }
  }
}

// ---------------------------------------------------------------------------
// Camera
// ---------------------------------------------------------------------------
// Staged cover framing: the chase camera sits 34 back and 30 to the side
// (so the 1.45x player plane fills the left third three-quarter instead
// of sitting dead-centre over the ships) and looks up the fjord so the
// southern aurora band hangs in the upper sky above the RIMEFANG and the
// carrier beyond it.
function snapCoverCamera() {
  const fwd = forwardVec();
  const right = new THREE.Vector3(Math.cos(player.heading), 0, Math.sin(player.heading));
  camera.position.copy(player.pos).addScaledVector(fwd, -34).addScaledVector(right, 30).add(new THREE.Vector3(0, 10, 0));
  camera.lookAt(player.pos.clone().addScaledVector(fwd, 70).add(new THREE.Vector3(0, 10, 0)));
}

const camTarget = new THREE.Vector3();
function updateCamera(dt) {
  if (game.screen === "title") {
    game.titleT += dt;
    const c = mapDef().carrier;
    const a = game.titleT * 0.04;
    // Drift slowly south of the carrier, looking north up the fjord: the
    // carrier rides at the bottom of the frame, the aurora over the peaks.
    camera.position.set(
      c.x + Math.sin(a) * 260,
      300 + Math.sin(game.titleT * 0.11) * 40,
      c.z + 520 + Math.cos(a) * 80,
    );
    camera.lookAt(c.x * 0.3, 620, -1300);
    return;
  }
  if (game.coverPin && player.mesh) {
    // Hold the staged cover framing every frame: the loop must never lerp
    // the camera back to the plain chase view before the shot is taken.
    snapCoverCamera();
    return;
  }
  if (!player.mesh) return;
  const fwd = forwardVec();
  if (game.view === "cockpit") {
    // Camera 9.5 ahead of the centre: past the 1.45x-scaled nose tip
    // (-9.4) and prop disc (-8.6), so the cockpit looks over the nose
    // instead of through the spinning prop.
    camTarget.copy(player.pos).addScaledVector(fwd, 9.5).add(new THREE.Vector3(0, 1.6, 0));
    camera.position.lerp(camTarget, Math.min(1, dt * 14));
    camera.lookAt(player.pos.clone().addScaledVector(fwd, 120).add(new THREE.Vector3(0, 1, 0)));
  } else {
    // Closer chase: 30 back / 9 up (was 40/12) so the 1.45x plane reads
    // big in play without covering the HUD, rings or flight path.
    const dist = game.view === "close" ? 19 : 30;
    const height = game.view === "close" ? 7 : 9;
    camTarget.copy(player.pos).addScaledVector(fwd, -dist).add(new THREE.Vector3(0, height, 0));
    camera.position.lerp(camTarget, Math.min(1, dt * 5));
    camera.lookAt(player.pos.clone().addScaledVector(fwd, 70).add(new THREE.Vector3(0, 10, 0)));
  }
}

// ---------------------------------------------------------------------------
// HUD snapshot
// ---------------------------------------------------------------------------
function hudSnapshot(dt) {
  return {
    dt,
    score: game.score,
    chain: game.chain,
    craftName: def().name + (game.lockTarget ? " · ◉ LOCK" : ""),
    elapsed: game.elapsed,
    altFt: player.pos.y * 3.28,
    speedKts: player.speed * 1.9,
    headingDeg: headingDeg(),
    headingRad: player.heading,
    gearDown: player.gearDown,
    fuel: player.fuel,
    hull: player.hull,
    gForce: player.gForce,
    throttle: player.throttle,
    missiles: player.missiles,
    lockWarn: game.lockWarn,
    showAce: mission().id === 2 && ace.alive,
    aceHp: ace.hp,
    acePhase: ace.phase,
    showShip: game.shipAlive && (mission().id === 1 || player.pos.distanceTo(world.enemyShip.position) < 1200),
    shipHp: game.shipHp,
    view: game.view,
    centreX: (z) => world.centreXAt(z),
    village: mapDef().village,
    rings: world.map.rings.map((r, i) => ({ ...r, done: world.ringMeshes[i].done })),
    carrier: mapDef().carrier,
    shipPos: world.enemyShip.position,
    shipAlive: game.shipAlive,
    bandits: bandits.bandits.filter((b) => b.alive).map((b) => ({ x: b.mesh.position.x, z: b.mesh.position.z })),
    acePos: ace.alive && ace.mesh ? { x: ace.mesh.position.x, z: ace.mesh.position.z } : null,
    playerPos: player.pos,
  };
}

// ---------------------------------------------------------------------------
// Main loop
// ---------------------------------------------------------------------------
let lastT = performance.now();
function loop(now) {
  requestAnimationFrame(loop);
  let dt = Math.min(0.05, (now - lastT) / 1000);
  lastT = now;
  const t = now / 1000;
  world.update(t, dt);
  if (game.screen === "takeoff" && !game.paused) {
    game.elapsed += dt;
    stepTakeoff(dt);
  } else if (game.screen === "fly" && !game.paused) {
    game.elapsed += dt;
    stepFlight(dt);
    checkRings();
    bandits.update(dt, t, player.pos, tracers, null);
    ace.update(dt, t, player.pos, tracers, missiles, (kind) => {
      if (kind === "lock") { game.lockWarn = true; setTimeout(() => { game.lockWarn = false; }, 2500); }
    });
    updateShip(dt, t);
    // Incoming enemy missile warning.
    game.lockWarn = missiles.active.some((m) => !m.fromPlayer) || game.lockWarn;
  }
  tracers.update(dt, resolveTracerHits);
  missiles.update(dt, resolveMissileHits);
  updateCamera(dt);
  if (game.screen === "fly" || game.screen === "takeoff") {
    hud.update(hudSnapshot(dt));
    audio.setEngine(player.throttle, clamp(player.speed / def().maxSpeed, 0, 1), game.screen === "fly");
  } else if (game.screen === "title") {
    audio.setEngine(0, 0, false);
  }
  renderer.render(scene, camera);
}

// ---------------------------------------------------------------------------
// Input
// ---------------------------------------------------------------------------
window.addEventListener("keydown", (e) => {
  audio.ensure();
  if (e.repeat) return;
  keys[e.code] = true;
  if (e.code === "Space") e.preventDefault();
  if (game.screen === "title") {
    if (e.code === "ArrowLeft") selectMap(mapIndex - 1);
    if (e.code === "ArrowRight") selectMap(mapIndex + 1);
    if (e.code.startsWith("Digit")) {
      const n = Number(e.code.slice(5));
      if (n >= 1 && n <= 6) selectCraft(n - 1);
    }
    if (e.code === "Enter") startMission(missionIndex);
    return;
  }
  if (e.code === "KeyP" && (game.screen === "fly" || game.screen === "takeoff" || game.screen === "paused")) {
    if (game.screen === "paused") {
      game.screen = game.pausedFrom || "fly";
      game.paused = false;
      $("pause-screen").classList.add("hidden");
    } else {
      game.pausedFrom = game.screen;
      game.screen = "paused";
      game.paused = true;
      $("pause-screen").classList.remove("hidden");
    }
    return;
  }
  if (game.screen === "paused") {
    if (e.code === "KeyR") { $("pause-screen").classList.add("hidden"); startMission(missionIndex); }
    if (e.code === "KeyT") { $("pause-screen").classList.add("hidden"); showTitle(); }
    return;
  }
  if (game.screen === "results") {
    if (e.code === "Enter") {
      if (game.result && game.result.won && missionIndex < 2) {
        missionIndex += 1;
        showTitle();
        startMission(missionIndex);
      } else {
        showTitle();
      }
    }
    if (e.code === "KeyR") { showTitle(); startMission(missionIndex); }
    return;
  }
  if (game.screen !== "fly" && game.screen !== "takeoff") return;
  if (e.code === "KeyF") fireMissile();
  if (e.code === "KeyG") { player.gearDown = !player.gearDown; hud.showBanner(player.gearDown ? "GEAR DOWN" : "GEAR UP", 1.2); }
  if (e.code === "KeyC") {
    game.view = game.view === "chase" ? "close" : game.view === "close" ? "cockpit" : "chase";
    hud.showBanner("VIEW — " + game.view.toUpperCase(), 1.2);
  }
  if (e.code === "KeyN") {
    game.showMinimap = !game.showMinimap;
    document.querySelector(".minimap-wrap").classList.toggle("hidden", !game.showMinimap);
  }
  if (e.code === "KeyM") { const m = audio.toggleMute(); hud.showBanner(m ? "SOUND OFF" : "SOUND ON", 1.2); }
  if (e.code.startsWith("Digit")) {
    const n = Number(e.code.slice(5));
    if (n >= 1 && n <= 6) swapAircraft(n - 1);
  }
});
window.addEventListener("keyup", (e) => { keys[e.code] = false; });
renderer.domElement.addEventListener("mousedown", () => { mouseDown = true; audio.ensure(); });
window.addEventListener("mouseup", () => { mouseDown = false; });

// ---------------------------------------------------------------------------
// __DZ test hooks (used by the play-test driver; not part of the game UI)
// ---------------------------------------------------------------------------
function dzState() {
  return {
    version: VERSION,
    screen: game.screen,
    paused: game.paused,
    mission: missionIndex,
    missionName: mission().name,
    map: mapIndex,
    mapName: mapDef().name,
    craft: craftIndex,
    craftName: def().name,
    score: game.score,
    chain: game.chain,
    elapsed: Math.round(game.elapsed),
    fuel: Math.round(player.fuel),
    hull: Math.round(player.hull),
    speed: Math.round(player.speed),
    altFt: Math.round(player.pos.y * 3.28),
    throttle: Math.round(player.throttle * 100),
    ringsPassed: game.ringsPassed,
    banditsDown: game.banditsDown,
    banditsAlive: bandits.aliveCount(),
    aceHp: Math.round(ace.hp),
    acePhase: ace.phase,
    aceAlive: ace.alive,
    acePos: ace.alive && ace.mesh ? { x: Math.round(ace.mesh.position.x), y: Math.round(ace.mesh.position.y), z: Math.round(ace.mesh.position.z) } : null,
    banditPos: (() => {
      const b = bandits.bandits.find((bb) => bb.alive);
      return b ? { x: Math.round(b.mesh.position.x), y: Math.round(b.mesh.position.y), z: Math.round(b.mesh.position.z) } : null;
    })(),
    shipPos: { x: Math.round(world.enemyShip.position.x), y: Math.round(world.enemyShip.position.y), z: Math.round(world.enemyShip.position.z) },
    shipHp: Math.round(game.shipHp),
    shipAlive: game.shipAlive,
    shipState: game.shipState,
    carrierHp: Math.round(game.carrierHp),
    missiles: player.missiles,
    pos: { x: Math.round(player.pos.x), y: Math.round(player.pos.y), z: Math.round(player.pos.z) },
    headline: game.result ? game.result.headline : null,
    grade: game.result ? game.result.grade : null,
    enemyTracersActive: tracers.pool.filter((t) => t.mesh.visible && !t.fromPlayer).length,
  };
}

window.__DZ = {
  version: VERSION,
  get state() { return dzState(); },
  stageScene(kind) {
    if (kind === "title") { showTitle(); return; }
    if (kind === "takeoff") { startMission(missionIndex); return; }
    if (kind === "cover") {
      // A staged dogfight frame: mission 2 over the fjord, carrier and
      // RIMEFANG ahead, bandits and the ace in the sky, aurora above.
      // Re-staged for the bigger-plane brief: the player sits near the
      // channel centre at (-60, 185, 1500), heading 3.071 rad, and the
      // cover camera sits 38 back / 30 to the side, so the 1.45x plane
      // fills the left third three-quarter while the RIMEFANG (~700 out,
      // screen x ~580) and the carrier (~870 out, screen x ~800) read
      // clear of the wingtip instead of hiding behind it — the old
      // sightline put the RIMEFANG behind a mid-channel berg. The ace
      // jousts from (-40, 230, 1680), ~220 out, low enough to sit inside
      // the frame, not clipped by the top. The carrier is also yawed
      // +0.55 rad in this staged shot only, so its long axis reads
      // diagonal instead of dead end-on, and the "88" island face turns
      // toward the camera.
      selectMap(0);
      startMission(1);
      player.pos.set(-60, 185, 1500);
      player.heading = 3.071; // south-west, toward the carrier
      player.pitch = -0.02;
      player.bank = 0.24;
      player.speed = 150;
      player.throttle = 0.8;
      player.gearDown = false;
      player.hull = 100;
      player.fuel = 100;
      game.elapsed = 93;
      game.screen = "fly";
      game.coverPin = true;
      hud.hideBanner();
      world.carrier.rotation.y = mapDef().carrier.heading + 0.55;
      // Park the RIMEFANG at the far end of its patrol (s = 1.0:
      // x ~ 200, z ~ 2100), ~6° right of the carrier's bearing so the two
      // hulls sit ~200 px apart in the frame instead of overlapping.
      game.shipPatrolT = 0.25;
      // The ace jousts from just beyond the player, close enough that
      // his 1.6x black-and-crimson machine reads as a plane, not a speck.
      ace.spawn(new THREE.Vector3(-40, 230, 1680));
      // Hold all autonomous fire from the start of staging (not just at
      // coverPin time): the ace fires at t=1.2 s and the bandits at 2–5 s,
      // and their long-lived tracers would otherwise cross the frame as
      // flat red bars before the first coverPin ever runs.
      ace.fireTimer = 99;
      shipFireTimer = 99;
      bandits.bandits.forEach((b) => { b.fireTimer = 99; });
      return;
    }
  },
  coverPin() {
    player.pos.set(-60, 185, 1500);
    player.heading = 3.071;
    player.pitch = -0.02;
    player.bank = 0.24;
    player.speed = 150;
    player.throttle = 0.8;
    player.gearDown = false;
    player.hull = 100;
    player.fuel = 100;
    game.coverPin = true;
    // Re-pin the RIMEFANG too: the patrol advances every frame, so without
    // this it drifts down-channel between staging calls.
    game.shipPatrolT = 0.25;
    // Re-pin the ace as well: at joust speed he would otherwise fly out of
    // the frame during staging, and the shot needs him in it, big.
    // Stage him banked side-on (flying east across the frame) rather than
    // nose-on: head-on he is only a prop disc wide, side-on his full
    // 1.6x silhouette reads. The last coverPin runs just before the shot,
    // so the joust steering only partly re-aims him before capture.
    if (ace.alive && ace.mesh) {
      ace.mesh.position.set(-40, 230, 1680);
      ace.mesh.rotation.set(0, -Math.PI / 2, 0);
      ace.mesh.rotateZ(0.45);
      // Hold the ace's autonomous fire during staging: his bursts (life
      // 1.5 s, aimed at the player) otherwise cross the whole frame as
      // long flat red bars. The staged return fire still gives the shot
      // its red streaks, near the ace where they belong.
      ace.fireTimer = 99;
    }
    // Same for the RIMEFANG's AA: hold its return fire while staging.
    shipFireTimer = 99;
    // And the bandits': hold their bursts too, for the same reason.
    bandits.bandits.forEach((b) => { b.fireTimer = 99; });
    if (player.mesh) {
      player.mesh.position.copy(player.pos);
      player.mesh.rotation.set(0, 0, 0);
      player.mesh.rotateY(player.heading);
      player.mesh.rotateX(-player.pitch);
      player.mesh.rotateZ(-player.bank);
    }
    // Snap the staged camera into place at once: at headless frame rates
    // the lerp would still be travelling when the shot is taken.
    snapCoverCamera();
  },
  coverBurst() {
    // A volley downrange: start well ahead of the plane so the streaks
    // read mid-field instead of filling the camera.
    for (let k = 0; k < 7; k++) {
      const fwd = forwardVec();
      const from = player.pos.clone().addScaledVector(fwd, 110 + k * 22);
      tracers.fire(from, fwd, 720, 0.25, true, 0xffd27a, 8);
    }
  },
  coverReturnFire() {
    // Enemy tracers from the ace's position, fanning past the player.
    // Spawned in a tight cluster right at the ace (offsets of ~18 units,
    // not ~50–100): at headless frame rates almost no sim time passes
    // between this call and the screenshot, so spread-out spawns freeze
    // as long red bars scattered across the frame, while a tight cluster
    // reads as one burst leaving the ace's guns. Aimed 60 units to the
    // side of the plane so they streak past it, never through the lens.
    for (let k = 0; k < 3; k++) {
      const from = new THREE.Vector3(-40 + (k - 1) * 18, 230 + (k % 2) * 12, 1680 - k * 12);
      const aim = player.pos.clone().add(new THREE.Vector3(60, 25, 0)).sub(from).normalize();
      tracers.fire(from, aim, 620, 0.12, false, 0xff5a3c, 3);
    }
  },
  coverShipFire() {
    const from = world.enemyShip.position.clone().setY(16);
    const aim = new THREE.Vector3(0, 0.4, -1).normalize();
    for (let k = 0; k < 3; k++) {
      tracers.fire(from.clone().add(new THREE.Vector3(k * 8 - 12, k * 3, 0)), aim, 520, 0.15, false, 0xff5a3c, 2);
    }
  },
  startMission(n) { startMission(n); },
  setPos(x, y, z) { player.pos.set(x, y, z); if (player.mesh) player.mesh.position.copy(player.pos); },
  setAttitude(heading, pitch) { player.heading = heading; player.pitch = pitch || 0; },
  setFuel(v) { player.fuel = v; },
  setSpeed(v) { player.speed = v; },
  setHull(v) { player.hull = v; },
  setThrottle(v) { player.throttle = v; },
  setCarrierHp(v) { game.carrierHp = v; },
  snapCamera() {
    // Snap the chase camera behind the player at once (headless lerp is slow).
    if (!player.mesh) return;
    const fwd = forwardVec();
    camera.position.copy(player.pos).addScaledVector(fwd, -30).add(new THREE.Vector3(0, 9, 0));
    camera.lookAt(player.pos.clone().addScaledVector(fwd, 70).add(new THREE.Vector3(0, 10, 0)));
  },
  hideBanner() { hud.hideBanner(); },
  killBandits() {
    for (let i = 0; i < bandits.bandits.length; i++) {
      if (bandits.bandits[i].alive) {
        bandits.bandits[i].alive = false;
        scene.remove(bandits.bandits[i].mesh);
        game.banditsDown += 1;
      }
    }
    hud.setObjective(missionObjectiveText());
    checkWin();
  },
  sinkShip() {
    if (game.shipAlive) {
      game.shipHp = 0;
      damageShip(1);
      // Test affordance: jump the sinking animation to its last moments so
      // the win path completes within a few frames instead of 6 sim seconds.
      game.shipSinkT = 5.9;
    }
  },
  killAce() {
    if (ace.alive) { ace.hp = 0; ace.damage(1); hud.setObjective(missionObjectiveText()); checkWin(); }
  },
};

// ---------------------------------------------------------------------------
// Boot
// ---------------------------------------------------------------------------
buildTitlePickers();
refreshTitlePickers();
showTitle();
requestAnimationFrame(loop);
window.__errors = [];
window.addEventListener("error", (e) => window.__errors.push(String(e.message || e.error)));

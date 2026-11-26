// world.js — the 3D arctic place: heightfield fjord terrain with snow and
// rock strata, aurora sky, iceberg field, snow pines, a lit village, the
// carrier USS AURORA, the hostile icebreaker RIMEFANG, a lighthouse, buoys,
// gulls and mist. Everything is real geometry, built from the map's seed.
import { buildMap } from "./maps.js";
import { makeRng, clamp, lerp } from "./rng.js";
import { buildAircraft, aircraftByIndex } from "./aircraft.js";

const THREE = globalThis.THREE;

// --- small helpers ---------------------------------------------------------
function std(color, rough = 0.8, metal = 0.05) {
  return new THREE.MeshStandardMaterial({ color, roughness: rough, metalness: metal });
}
function box(w, h, d, mat, x = 0, y = 0, z = 0) {
  const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
  m.position.set(x, y, z);
  return m;
}
function emissive(color, intensity = 1) {
  return new THREE.MeshBasicMaterial({ color, transparent: true, opacity: intensity });
}

// A canvas texture with big white numerals for the carrier island.
function numberPlate(text, w = 256, h = 128, fg = "#f4f6f8") {
  const c = document.createElement("canvas");
  c.width = w; c.height = h;
  const g = c.getContext("2d");
  g.fillStyle = "rgba(0,0,0,0)"; g.clearRect(0, 0, w, h);
  g.fillStyle = fg; g.font = "900 102px Arial"; g.textAlign = "center"; g.textBaseline = "middle";
  g.fillText(text, w / 2, h / 2 + 4);
  return new THREE.CanvasTexture(c);
}

// --- smoke -----------------------------------------------------------------
class SmokePool {
  constructor(scene, count, color, maxSize) {
    this.items = [];
    this.mat = new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.32, depthWrite: false });
    this.geo = new THREE.SphereGeometry(1, 8, 6);
    for (let i = 0; i < count; i++) {
      const m = new THREE.Mesh(this.geo, this.mat);
      m.visible = false;
      scene.add(m);
      this.items.push({ mesh: m, life: 0, max: 1, x: 0, y: 0, z: 0, size: 1 });
    }
    this.cursor = 0;
    this.maxSize = maxSize;
  }
  puff(x, y, z, size, life) {
    const it = this.items[this.cursor];
    this.cursor = (this.cursor + 1) % this.items.length;
    it.mesh.visible = true;
    it.x = x; it.y = y; it.z = z; it.size = size; it.life = life; it.max = life;
    it.mesh.position.set(x, y, z);
    it.mesh.scale.setScalar(size);
  }
  update(dt) {
    for (const it of this.items) {
      if (!it.mesh.visible) continue;
      it.life -= dt;
      if (it.life <= 0) { it.mesh.visible = false; continue; }
      const t = 1 - it.life / it.max;
      it.y += dt * 6;
      it.x += dt * 2.5;
      it.mesh.position.set(it.x, it.y, it.z);
      it.mesh.scale.setScalar(it.size * (1 + t * 2.2));
      it.mesh.material = it.mesh.material; // shared material; opacity is global
    }
  }
}

// --- aurora ----------------------------------------------------------------
function makeAuroraRibbon(seed, hueA, hueB, baseY, length, arc) {
  const SEG_X = 48, SEG_Y = 6;
  const geo = new THREE.PlaneGeometry(length, 220, SEG_X, SEG_Y);
  const pos = geo.attributes.position;
  const colors = new Float32Array(pos.count * 3);
  const cA = new THREE.Color(hueA);
  const cB = new THREE.Color(hueB);
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), y = pos.getY(i);
    const t = (x / length + 0.5);
    const v = (y / 220 + 0.5);
    const c = cA.clone().lerp(cB, t);
    // Fade the ribbon at its top and bottom edges and at both ends.
    const fade = Math.sin(Math.PI * clamp(v, 0, 1)) * Math.sin(Math.PI * clamp(t, 0, 1));
    colors[i * 3] = c.r * fade; colors[i * 3 + 1] = c.g * fade; colors[i * 3 + 2] = c.b * fade;
    // Bend the ribbon into a sky arc.
    pos.setZ(i, -Math.abs(x) * arc);
  }
  geo.setAttribute("color", new THREE.BufferAttribute(colors, 3));
  const mat = new THREE.MeshBasicMaterial({
    vertexColors: true, transparent: true, opacity: 0.55,
    blending: THREE.AdditiveBlending, side: THREE.DoubleSide, depthWrite: false,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.position.set(0, baseY, -1400);
  mesh.userData.basePositions = pos.array.slice();
  mesh.userData.seed = seed;
  return mesh;
}

// --- the world --------------------------------------------------------------
export function buildWorld(mapIndex) {
  const map = buildMap(mapIndex);
  const def = map.def;
  const rand = makeRng(def.seed * 13 + 7);
  const group = new THREE.Group();
  const updaters = [];
  const dynamic = {};

  // ---- terrain: heightfield with snow / rock strata vertex colours ----
  const SEG = 150;
  const SIZE = 6000;
  const terraGeo = new THREE.PlaneGeometry(SIZE, SIZE, SEG, SEG);
  terraGeo.rotateX(-Math.PI / 2);
  const tp = terraGeo.attributes.position;
  const colors = new Float32Array(tp.count * 3);
  const snow = new THREE.Color(0xeef4fa);
  const snowShade = new THREE.Color(0xc9d9ee);
  const rock = new THREE.Color(0x5a5148);
  const rockDark = new THREE.Color(0x3a352f);
  const ice = new THREE.Color(0xbfe0f2);
  const tmp = new THREE.Color();
  for (let i = 0; i < tp.count; i++) {
    const x = tp.getX(i), z = tp.getZ(i);
    const h = map.groundHeight(x, z);
    tp.setY(i, h);
    // Strata bands: alternate rock tones with height, snow above the line.
    const band = Math.sin(h * 0.045) > 0 ? rock : rockDark;
    if (h > def.snowline) tmp.copy(snow).lerp(snowShade, clamp((h - def.snowline) / 300, 0, 0.6));
    else if (h < 4) tmp.copy(ice);
    else tmp.copy(band).lerp(snow, clamp((h - 40) / 160, 0, 0.55));
    colors[i * 3] = tmp.r; colors[i * 3 + 1] = tmp.g; colors[i * 3 + 2] = tmp.b;
  }
  terraGeo.setAttribute("color", new THREE.BufferAttribute(colors, 3));
  terraGeo.computeVertexNormals();
  const terrain = new THREE.Mesh(terraGeo, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95, metalness: 0 }));
  group.add(terrain);

  // ---- water: dark fjord channel ----
  const water = new THREE.Mesh(
    new THREE.PlaneGeometry(SIZE, SIZE),
    new THREE.MeshStandardMaterial({ color: 0x0a2438, roughness: 0.18, metalness: 0.55 }),
  );
  water.rotation.x = -Math.PI / 2;
  water.position.y = 0;
  group.add(water);

  // ---- frozen lake ice sheet ----
  if (def.frozenLake) {
    const fl = def.frozenLake;
    const sheet = new THREE.Mesh(
      new THREE.CircleGeometry(fl.r, 40),
      new THREE.MeshStandardMaterial({ color: 0xd6ecf7, roughness: 0.35, metalness: 0.1 }),
    );
    sheet.rotation.x = -Math.PI / 2;
    sheet.position.set(fl.x, 0.8, fl.z);
    group.add(sheet);
    // Ice cracks: thin dark lines across the sheet.
    for (let i = 0; i < 12; i++) {
      const crack = box(fl.r * (0.5 + rand.next() * 0.8), 0.3, 1.6, std(0x7fa8c4, 0.6),
        fl.x + (rand.next() - 0.5) * fl.r, 1.0, fl.z + (rand.next() - 0.5) * fl.r);
      crack.rotation.y = rand.next() * Math.PI;
      group.add(crack);
    }
  }

  // ---- sky: stars + moon ----
  const starGeo = new THREE.BufferGeometry();
  const starPos = new Float32Array(700 * 3);
  for (let i = 0; i < 700; i++) {
    const a = rand.next() * Math.PI * 2;
    const e = rand.next() * Math.PI * 0.45 + 0.08;
    const r = 5200;
    starPos[i * 3] = Math.cos(a) * Math.cos(e) * r;
    starPos[i * 3 + 1] = Math.sin(e) * r;
    starPos[i * 3 + 2] = Math.sin(a) * Math.cos(e) * r;
  }
  starGeo.setAttribute("position", new THREE.BufferAttribute(starPos, 3));
  const stars = new THREE.Points(starGeo, new THREE.PointsMaterial({ color: 0xdfeaff, size: 3.2, sizeAttenuation: false }));
  group.add(stars);
  const moon = new THREE.Mesh(new THREE.CircleGeometry(150, 32), emissive(0xf4f1de, 0.95));
  moon.position.set(-2600, 1900, -4200);
  moon.lookAt(0, 0, 0);
  group.add(moon);
  const moonHalo = new THREE.Mesh(new THREE.CircleGeometry(260, 32),
    new THREE.MeshBasicMaterial({ color: 0xaab8d8, transparent: true, opacity: 0.18, depthWrite: false }));
  moonHalo.position.copy(moon.position).multiplyScalar(1.001);
  moonHalo.lookAt(0, 0, 0);
  group.add(moonHalo);

  // ---- aurora ribbons: six layers so the sky reads rich from any heading ----
  const auroras = [
    makeAuroraRibbon(11, 0x2aff7a, 0x7a2aff, 600, 5200, 0.12),
    makeAuroraRibbon(23, 0x37ff9a, 0x2a7aff, 700, 4600, 0.16),
    makeAuroraRibbon(37, 0x9a5cff, 0x2affc9, 550, 5800, 0.09),
    // A southern ribbon so the aurora fills the sky when flying south too.
    makeAuroraRibbon(51, 0x2aff7a, 0x2a7aff, 650, 5000, 0.14),
    // Two extra veils: a high faint curtain and a low bright band over the
    // channel mouth, so the upper sky is never an empty dark slab.
    makeAuroraRibbon(67, 0x2affc9, 0x9a5cff, 850, 6000, 0.07),
    makeAuroraRibbon(83, 0x37ff9a, 0x2aff7a, 480, 4200, 0.2),
  ];
  auroras[1].position.z = -900; auroras[1].rotation.y = 0.5;
  auroras[2].position.z = -2200; auroras[2].rotation.y = -0.4;
  auroras[3].position.z = 2100; auroras[3].rotation.y = Math.PI + 0.3;
  auroras[4].position.z = -1600; auroras[4].rotation.y = 0.2;
  auroras[5].position.z = 2400; auroras[5].rotation.y = Math.PI - 0.5;
  auroras.forEach((a) => group.add(a));
  updaters.push((t) => {
    for (const rib of auroras) {
      const pos = rib.geometry.attributes.position;
      const base = rib.userData.basePositions;
      for (let i = 0; i < pos.count; i++) {
        const x = base[i * 3];
        const y = base[i * 3 + 1];
        pos.setY(i, y + Math.sin(x * 0.0016 + t * 0.55 + rib.userData.seed) * 26);
      }
      pos.needsUpdate = true;
    }
  });

  // ---- clouds: layered, aurora-lit puffs — 26 high clouds filling the
  // upper sky plus 6 low scud clouds drifting over the fjord ----
  const cloudMatA = std(0xd9cfe8, 1, 0);
  const cloudMatB = std(0xb9c8e8, 1, 0);
  const cloudMatC = std(0x9fe8c0, 1, 0);
  // A faint emissive lift so the clouds read aurora-lit, not black blobs,
  // against the night sky.
  cloudMatA.emissive = new THREE.Color(0x3a3550);
  cloudMatB.emissive = new THREE.Color(0x2e3850);
  cloudMatC.emissive = new THREE.Color(0x2a4a3a);
  const clouds = [];
  for (let i = 0; i < 26; i++) {
    const cloud = new THREE.Group();
    const puffs = 5 + Math.floor(rand.next() * 5);
    const mat = [cloudMatA, cloudMatB, cloudMatC][i % 3];
    for (let p = 0; p < puffs; p++) {
      const s = new THREE.Mesh(new THREE.SphereGeometry(34 + rand.next() * 46, 10, 8), mat);
      s.scale.y = 0.42;
      s.position.set((rand.next() - 0.5) * 190, (rand.next() - 0.5) * 24, (rand.next() - 0.5) * 90);
      cloud.add(s);
    }
    const z = -2800 + rand.next() * 5600;
    cloud.position.set((rand.next() - 0.5) * 5200, 480 + rand.next() * 420, z);
    group.add(cloud);
    clouds.push(cloud);
  }
  for (let i = 0; i < 6; i++) {
    const cloud = new THREE.Group();
    for (let p = 0; p < 4; p++) {
      const s = new THREE.Mesh(new THREE.SphereGeometry(26 + rand.next() * 30, 10, 8), cloudMatB);
      s.scale.y = 0.4;
      s.position.set((rand.next() - 0.5) * 130, (rand.next() - 0.5) * 14, (rand.next() - 0.5) * 60);
      cloud.add(s);
    }
    const z = -2200 + i * 850 + rand.next() * 200;
    cloud.position.set(map.centreX(z) + (rand.next() - 0.5) * 500, 300 + rand.next() * 90, z);
    group.add(cloud);
    clouds.push(cloud);
  }
  updaters.push((t, dt) => {
    for (let i = 0; i < clouds.length; i++) {
      clouds[i].position.x += dt * (2 + (i % 3));
      if (clouds[i].position.x > 2900) clouds[i].position.x = -2900;
    }
  });

  // ---- icebergs: varied faceted shapes with blue shadows ----
  const bergWhite = std(0xe8f2fa, 0.55, 0.05);
  bergWhite.flatShading = true;
  const bergBlue = std(0x7fb8dd, 0.5, 0.05);
  bergBlue.flatShading = true;
  const bergsGroup = new THREE.Group();
  for (const b of map.bergs) {
    const berg = new THREE.Group();
    const top = new THREE.Mesh(new THREE.IcosahedronGeometry(b.r, 0), bergWhite);
    top.scale.set(1, b.h / b.r, 0.8 + (b.variant % 2) * 0.25);
    top.position.y = b.h * 0.28;
    top.rotation.y = b.rot;
    const base = new THREE.Mesh(new THREE.IcosahedronGeometry(b.r * 0.92, 0), bergBlue);
    base.scale.set(1, 0.5, 0.85);
    base.position.y = -2;
    base.rotation.y = b.rot + 0.6;
    berg.add(top, base);
    if (b.variant === 1) {
      const spike = new THREE.Mesh(new THREE.ConeGeometry(b.r * 0.32, b.h * 1.1, 6), bergWhite);
      spike.position.set(b.r * 0.3, b.h * 0.6, -b.r * 0.2);
      berg.add(spike);
    } else if (b.variant === 2) {
      const slab = box(b.r * 1.4, b.h * 0.5, b.r * 0.7, bergWhite, -b.r * 0.2, b.h * 0.25, b.r * 0.3);
      slab.rotation.y = b.rot;
      berg.add(slab);
    } else {
      // Variant 0: a leaning shard + a blue shadowed face slab, so no berg
      // is a bare two-piece lump.
      const shard = new THREE.Mesh(new THREE.ConeGeometry(b.r * 0.24, b.h * 0.9, 5), bergBlue);
      shard.position.set(-b.r * 0.35, b.h * 0.5, b.r * 0.25);
      shard.rotation.z = 0.35;
      const face = box(b.r * 0.9, b.h * 0.45, b.r * 0.3, bergBlue, b.r * 0.15, b.h * 0.2, -b.r * 0.45);
      face.rotation.y = b.rot + 0.3;
      berg.add(shard, face);
    }
    berg.position.set(b.x, 0, b.z);
    bergsGroup.add(berg);
  }
  group.add(bergsGroup);

  // ---- ice floes: flat scattered discs ----
  const floeGeo = new THREE.CylinderGeometry(1, 1, 1.2, 9);
  const floeMat = std(0xe2eef8, 0.5, 0.05);
  const floesMesh = new THREE.InstancedMesh(floeGeo, floeMat, map.floes.length);
  const dummy = new THREE.Object3D();
  map.floes.forEach((f, i) => {
    dummy.position.set(f.x, 0.4, f.z);
    dummy.rotation.y = f.rot;
    dummy.scale.set(f.r, 1, f.r * (0.7 + rand.next() * 0.5));
    dummy.updateMatrix();
    floesMesh.setMatrixAt(i, dummy.matrix);
  });
  group.add(floesMesh);

  // ---- snow pines: instanced trunks, two foliage tiers, snow caps ----
  // Each pine now has a lower wide tier + an upper tier + a snow cap, so
  // the trees read as snow-laden instead of single green spikes.
  const pineSpots = [];
  let guard = 0;
  while (pineSpots.length < def.pines && guard++ < def.pines * 30) {
    const x = (rand.next() * 2 - 1) * 2900;
    const z = (rand.next() * 2 - 1) * 2900;
    const h = map.groundHeight(x, z);
    const cx = map.centreX(z);
    if (h < def.snowline * 0.55 || h > 480) continue;
    if (Math.abs(x - cx) < map.halfWidth(z) + 60) continue;
    if (def.village && Math.hypot(x - def.village.x, z - def.village.z) < 260) continue;
    pineSpots.push({ x, z, h, s: 0.8 + rand.next() * 1.1 });
  }
  const trunkGeo = new THREE.CylinderGeometry(0.7, 1.1, 6, 6);
  const trunkMat = std(0x4a3826, 0.9, 0);
  const coneGeo = new THREE.ConeGeometry(5.2, 13, 8);
  const pineMat = std(0x1e4a30, 0.9, 0);
  const coneLowGeo = new THREE.ConeGeometry(6.8, 11, 8);
  const snowCapGeo = new THREE.ConeGeometry(3.4, 6.5, 8);
  const snowMat = std(0xeef4fa, 0.9, 0);
  const trunks = new THREE.InstancedMesh(trunkGeo, trunkMat, pineSpots.length);
  const cones = new THREE.InstancedMesh(coneGeo, pineMat, pineSpots.length);
  const conesLow = new THREE.InstancedMesh(coneLowGeo, pineMat, pineSpots.length);
  const caps = new THREE.InstancedMesh(snowCapGeo, snowMat, pineSpots.length);
  pineSpots.forEach((p, i) => {
    dummy.position.set(p.x, p.h + 3 * p.s, p.z);
    dummy.rotation.set(0, 0, 0);
    dummy.scale.setScalar(p.s);
    dummy.updateMatrix();
    trunks.setMatrixAt(i, dummy.matrix);
    dummy.position.set(p.x, p.h + 6.5 * p.s, p.z);
    dummy.updateMatrix();
    conesLow.setMatrixAt(i, dummy.matrix);
    dummy.position.set(p.x, p.h + 10 * p.s, p.z);
    dummy.updateMatrix();
    cones.setMatrixAt(i, dummy.matrix);
    dummy.position.set(p.x, p.h + 14.5 * p.s, p.z);
    dummy.scale.set(p.s * 0.66, p.s * 0.66, p.s * 0.66);
    dummy.updateMatrix();
    caps.setMatrixAt(i, dummy.matrix);
  });
  group.add(trunks, cones, conesLow, caps);

  // ---- village: snowy-roofed houses, lit windows, smoking chimneys ----
  const smoke = new SmokePool(group, 90, 0xbfc8d4, 14);
  const village = new THREE.Group();
  const wallColors = [0x8a6a4a, 0x7a5a3e, 0x9a7a5a, 0x6a5a6a, 0x5a6a7a];
  const chimneyTops = [];
  for (let i = 0; i < def.village.houses; i++) {
    const a = (i / def.village.houses) * Math.PI * 2;
    const r = 60 + (i % 3) * 55;
    const hx = def.village.x + Math.cos(a) * r * 1.4;
    const hz = def.village.z + Math.sin(a) * r;
    const hy = map.groundHeight(hx, hz);
    const w = 16 + rand.next() * 8, d = 13 + rand.next() * 6, hh = 9 + rand.next() * 4;
    const house = new THREE.Group();
    const walls = box(w, hh, d, std(wallColors[i % wallColors.length], 0.85), 0, hh / 2, 0);
    house.add(walls);
    // Sloped snowy roof: a 4-sided pyramid, squashed, with a white cap.
    const roof = new THREE.Mesh(new THREE.ConeGeometry(Math.max(w, d) * 0.78, 6.5, 4), std(0x7a4a3a, 0.9));
    roof.position.y = hh + 3.2;
    roof.rotation.y = Math.PI / 4;
    roof.scale.set(1, 1, d / w);
    const roofSnow = new THREE.Mesh(new THREE.ConeGeometry(Math.max(w, d) * 0.8, 2.2, 4), snowMat);
    roofSnow.position.y = hh + 5.4;
    roofSnow.rotation.y = Math.PI / 4;
    roofSnow.scale.set(1, 1, d / w);
    house.add(roof, roofSnow);
    // Lit windows: warm emissive panes on two faces, two rows on tall houses.
    for (let k = 0; k < 3; k++) {
      const win = new THREE.Mesh(new THREE.PlaneGeometry(2.6, 3.2), emissive(0xffc76a, 0.95));
      win.position.set(-w / 2 + 3 + k * (w / 2 - 1), hh * 0.55, d / 2 + 0.06);
      house.add(win);
      if (hh > 11) {
        const win2 = new THREE.Mesh(new THREE.PlaneGeometry(2.2, 2.4), emissive(0xffc76a, 0.9));
        win2.position.set(-w / 2 + 4 + k * (w / 2 - 1.5), hh * 0.9, d / 2 + 0.06);
        house.add(win2);
      }
    }
    // Snow drift piled against the house base.
    const drift = new THREE.Mesh(new THREE.SphereGeometry(5.5, 10, 6), snowMat);
    drift.scale.set(1.6, 0.45, 1.1);
    drift.position.set(-w / 2 - 2, 0.4, d / 2 - 1);
    house.add(drift);
    const door = box(3.2, 5.4, 0.3, std(0x2e2118, 0.9), w / 2 - 4, 2.7, d / 2 + 0.05);
    house.add(door);
    // Chimney with a smoke source.
    const ch = box(2.2, 6, 2.2, std(0x5a4a3a, 0.9), w / 4, hh + 5, -d / 4);
    house.add(ch);
    chimneyTops.push({ x: hx + w / 4, y: hy + hh + 8, z: hz - d / 4 });
    // Fence rails to the next house.
    const fence = box(14, 1.1, 0.5, std(0x6a5232, 0.9), w / 2 + 7, 0.6, 0);
    house.add(fence);
    house.position.set(hx, hy, hz);
    house.rotation.y = def.village.rot + (rand.next() - 0.5) * 0.5;
    village.add(house);
    // Street lamp beside every second house.
    if (i % 2 === 0) {
      const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.25, 0.3, 9, 6), std(0x222222, 0.6, 0.4));
      pole.position.set(hx + w, hy + 4.5, hz + d);
      const lamp = new THREE.Mesh(new THREE.SphereGeometry(0.9, 8, 6), emissive(0xffe9a8, 1));
      lamp.position.set(hx + w, hy + 9.4, hz + d);
      village.add(pole, lamp);
    }
  }
  // Footpaths: flat dark strips between the houses.
  const path = box(220, 0.4, 10, std(0x3a3a44, 0.95), def.village.x, map.groundHeight(def.village.x, def.village.z) + 0.5, def.village.z);
  village.add(path);
  group.add(village);
  let smokeTimer = 0;
  updaters.push((t, dt) => {
    smokeTimer -= dt;
    if (smokeTimer <= 0) {
      smokeTimer = 0.5;
      const c = chimneyTops[Math.floor(rand.next() * chimneyTops.length)];
      smoke.puff(c.x, c.y, c.z, 2.2, 4.5);
    }
    smoke.update(dt);
  });

  // ---- ships ---------------------------------------------------------------
  function parkedPlane(x, z, rotY, paintColor) {
    const p = new THREE.Group();
    const paint = std(paintColor, 0.5, 0.4);
    const fus = new THREE.Mesh(new THREE.CylinderGeometry(0.7, 0.45, 6.4, 10), paint);
    fus.rotation.x = Math.PI / 2;
    const wing = box(9.5, 0.18, 2.0, paint, 0, -0.1, -0.4);
    const tail = box(3.4, 0.14, 1.2, paint, 0, 0.1, 2.8);
    const fin = box(0.16, 1.3, 1.5, std(0x2e4a7a, 0.5, 0.4), 0, 0.7, 2.9);
    const disc = new THREE.Mesh(new THREE.CircleGeometry(1.7, 20),
      new THREE.MeshBasicMaterial({ color: 0xdfe8f2, transparent: true, opacity: 0.2, side: THREE.DoubleSide }));
    disc.position.z = -3.4;
    const canopy = new THREE.Mesh(new THREE.SphereGeometry(0.7, 10, 8), std(0x9fd8ff, 0.15, 0.8));
    canopy.scale.set(0.8, 0.5, 1.3); canopy.position.set(0, 0.55, -0.9);
    p.add(fus, wing, tail, fin, disc, canopy);
    p.position.set(x, 1.2, z);
    p.rotation.y = rotY;
    return p;
  }

  // USS AURORA — carrier with a detailed island, deck lights, parked props.
  const carrier = new THREE.Group();
  const hullMat = std(0x3a4150, 0.6, 0.4);
  const deckMat = std(0x4a5262, 0.7, 0.3);
  const hull = box(52, 16, 210, hullMat, 0, 4, 0);
  const bow = new THREE.Mesh(new THREE.ConeGeometry(26, 34, 4), hullMat);
  bow.rotation.x = -Math.PI / 2; bow.rotation.y = Math.PI / 4;
  bow.scale.set(1, 1, 0.62);
  bow.position.set(0, 4, -120);
  const deck = box(58, 2.5, 216, deckMat, 0, 13, 0);
  carrier.add(hull, bow, deck);
  // Deck markings: centre line + landing stripe + a giant "88" on the
  // deck aft, readable from the air behind the ship.
  const stripeMat = emissive(0xffd27a, 0.8);
  const centreLine = box(1.2, 0.3, 200, stripeMat, 0, 14.4, 0);
  carrier.add(centreLine);
  const deck88 = new THREE.Mesh(new THREE.PlaneGeometry(34, 17),
    new THREE.MeshBasicMaterial({ map: numberPlate("88"), transparent: true }));
  deck88.rotation.x = -Math.PI / 2;
  deck88.rotation.z = Math.PI;
  deck88.position.set(0, 14.45, 82);
  carrier.add(deck88);
  // Bow spray: white foam bursting at the bow waterline.
  const bowSpray = new THREE.Mesh(new THREE.ConeGeometry(10, 26, 8),
    new THREE.MeshBasicMaterial({ color: 0xeef6fc, transparent: true, opacity: 0.75, depthWrite: false }));
  bowSpray.rotation.x = -Math.PI / 2 - 0.5;
  bowSpray.position.set(0, 2, -138);
  carrier.add(bowSpray);
  // Deck edge lights.
  for (let i = 0; i < 12; i++) {
    const z = -95 + i * 17;
    const l = new THREE.Mesh(new THREE.SphereGeometry(0.7, 6, 5), emissive(i % 2 ? 0x58e07a : 0xffc23a, 1));
    l.position.set(-28.5, 14.6, z);
    const r = l.clone(); r.position.x = 28.5;
    carrier.add(l, r);
  }
  // Island: stacked decks, lit windows, radar, antennas, funnel, "88".
  const island = new THREE.Group();
  const islBase = box(12, 14, 26, std(0x5a6272, 0.6, 0.4), 0, 21, 10);
  const islMid = box(10, 9, 20, std(0x6a7282, 0.6, 0.4), 0, 32, 8);
  const islTop = box(8, 6, 14, std(0x7a8292, 0.6, 0.4), 0, 39, 6);
  island.add(islBase, islMid, islTop);
  for (let row = 0; row < 3; row++) {
    for (let k = 0; k < 5; k++) {
      const win = new THREE.Mesh(new THREE.PlaneGeometry(1.6, 1.1), emissive(0xffd27a, 0.95));
      win.position.set(-6.1, 18 + row * 4, 0 + k * 5);
      win.rotation.y = -Math.PI / 2;
      island.add(win);
    }
  }
  // "88" on the island side — large, so it reads from the air.
  const plate88 = new THREE.Mesh(new THREE.PlaneGeometry(19, 9.5),
    new THREE.MeshBasicMaterial({ map: numberPlate("88"), transparent: true }));
  plate88.position.set(-6.2, 32, 8);
  plate88.rotation.y = -Math.PI / 2;
  island.add(plate88);
  // Rotating radar bar + antennas.
  const radar = box(10, 0.7, 1.2, std(0xd8dde6, 0.4, 0.6), 0, 43.5, 6);
  const radarMast = new THREE.Mesh(new THREE.CylinderGeometry(0.5, 0.7, 4, 8), std(0x3a4150, 0.6, 0.4));
  radarMast.position.set(0, 41.5, 6);
  island.add(radar, radarMast);
  // Second radar (smaller, aft) + a searchlight dome on the island top.
  const radar2 = box(6, 0.5, 0.9, std(0xd8dde6, 0.4, 0.6), 0, 44.5, -8);
  const radar2Mast = new THREE.Mesh(new THREE.CylinderGeometry(0.4, 0.6, 3, 8), std(0x3a4150, 0.6, 0.4));
  radar2Mast.position.set(0, 43, -8);
  const searchlight = new THREE.Mesh(new THREE.SphereGeometry(1.4, 10, 8), emissive(0xfff2b0, 1));
  searchlight.position.set(4, 42.5, 12);
  island.add(radar2, radar2Mast, searchlight);
  for (const [ax, az] of [[-4, -2], [4, 14], [0, 18]]) {
    const ant = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.3, 12, 6), std(0x222830, 0.5, 0.5));
    ant.position.set(ax, 46, az);
    island.add(ant);
  }
  // Funnel with smoke.
  const funnel = box(6, 10, 8, std(0x8a2e22, 0.6, 0.3), 0, 30, -6);
  island.add(funnel);
  island.position.set(20, 0, 0);
  carrier.add(island);
  // Parked prop planes on deck + tiny crew figures.
  carrier.add(parkedPlane(-14, -60, 0.3, 0xe87a2e));
  carrier.add(parkedPlane(-14, -20, -0.2, 0x2e8e6a));
  carrier.add(parkedPlane(12, 50, Math.PI * 0.9, 0x4a90b8));
  carrier.add(parkedPlane(14, -38, 0.15, 0xd8d8e8));
  // Orange lifeboats slung along both deck edges.
  const boatMat = std(0xe86a1e, 0.7, 0.1);
  for (const [bx, bz] of [[-27, -70], [-27, 10], [27, -30], [27, 70]]) {
    const boat = box(3.2, 2.2, 9, boatMat, bx, 15.5, bz);
    carrier.add(boat);
  }
  const crewMat = std(0xff8a2e, 0.8, 0);
  const crewMat2 = std(0xf4f6f8, 0.8, 0);
  for (let i = 0; i < 8; i++) {
    const crew = new THREE.Group();
    const body = new THREE.Mesh(new THREE.CylinderGeometry(0.7, 0.8, 2.6, 8), i % 2 ? crewMat : crewMat2);
    body.position.y = 1.3;
    const head = new THREE.Mesh(new THREE.SphereGeometry(0.55, 8, 6), std(0xd8a878, 0.8, 0));
    head.position.y = 3.0;
    crew.add(body, head);
    crew.position.set(-20 + (i % 4) * 6, 14.3, -40 + Math.floor(i / 4) * 60);
    carrier.add(crew);
  }
  carrier.position.set(def.carrier.x, 0, def.carrier.z);
  carrier.rotation.y = def.carrier.heading;
  group.add(carrier);
  const funnelWorld = new THREE.Vector3();
  let funnelTimer = 0;
  updaters.push((t, dt) => {
    radar.rotation.y = t * 1.4;
    funnelTimer -= dt;
    if (funnelTimer <= 0) {
      funnelTimer = 0.4;
      funnel.getWorldPosition(funnelWorld);
      smoke.puff(funnelWorld.x, funnelWorld.y + 5, funnelWorld.z, 3, 5);
    }
    carrier.position.y = Math.sin(t * 0.5) * 0.7;
    carrier.rotation.z = Math.sin(t * 0.4) * 0.006;
  });

  // RIMEFANG — hostile icebreaker destroyer: red-lit, twin turrets, rust.
  const enemyShip = new THREE.Group();
  const eHullMat = std(0x2e333e, 0.6, 0.45);
  const eHull = box(30, 12, 150, eHullMat, 0, 3, 0);
  const eBow = new THREE.Mesh(new THREE.ConeGeometry(15, 26, 4), eHullMat);
  eBow.rotation.x = -Math.PI / 2; eBow.rotation.y = Math.PI / 4;
  eBow.scale.set(1, 1, 0.6);
  eBow.position.set(0, 3, -86);
  const eDeck = box(32, 2, 148, std(0x3e4452, 0.7, 0.3), 0, 9.5, 0);
  enemyShip.add(eHull, eBow, eDeck);
  // Red waterline stripe.
  const eStripe = box(30.5, 1.6, 150, std(0xb81e2e, 0.6, 0.2), 0, 0.5, 0);
  enemyShip.add(eStripe);
  // Rust patches.
  for (let i = 0; i < 6; i++) {
    const rust = box(4 + rand.next() * 4, 2.5, 0.4, std(0x6a3a22, 0.9, 0),
      (rand.next() - 0.5) * 26, 5 + rand.next() * 3, (rand.next() < 0.5 ? -1 : 1) * 15.2);
    enemyShip.add(rust);
  }
  // Turrets that track the player.
  const turrets = [];
  for (const tz of [-52, 52]) {
    const turret = new THREE.Group();
    const base = new THREE.Mesh(new THREE.CylinderGeometry(4.2, 5, 3.4, 12), std(0x3a404e, 0.6, 0.4));
    base.position.y = 1.7;
    const barrel = box(1.4, 1.4, 11, std(0x22262e, 0.5, 0.5), 0, 2.6, -5);
    const barrel2 = box(1.4, 1.4, 11, std(0x22262e, 0.5, 0.5), 0, 2.6, -5);
    barrel.position.x = -1.6; barrel2.position.x = 1.6;
    turret.add(base, barrel, barrel2);
    turret.position.set(0, 10.5, tz);
    enemyShip.add(turret);
    turrets.push(turret);
  }
  // Bridge + funnel with dark smoke.
  const eBridge = box(14, 10, 16, std(0x4a515e, 0.6, 0.4), 0, 16, 18);
  const eFunnel = box(6, 12, 7, std(0x1e222a, 0.6, 0.4), 0, 20, -8);
  enemyShip.add(eBridge, eFunnel);
  // Helipad circle aft + deck crates + a second mast with a red beacon.
  const helipad = new THREE.Mesh(new THREE.CircleGeometry(11, 24),
    new THREE.MeshBasicMaterial({ color: 0x22262e }));
  helipad.rotation.x = -Math.PI / 2;
  helipad.position.set(0, 10.6, 58);
  const helipadRing = new THREE.Mesh(new THREE.TorusGeometry(11, 0.5, 6, 32),
    new THREE.MeshBasicMaterial({ color: 0xf4f6f8 }));
  helipadRing.rotation.x = -Math.PI / 2;
  helipadRing.position.set(0, 10.6, 58);
  enemyShip.add(helipad, helipadRing);
  for (const [cx, cz] of [[-9, 38], [8, 44], [-8, -34]]) {
    enemyShip.add(box(4, 3, 4, std(0x6a5a3a, 0.9, 0), cx, 12, cz));
  }
  const eMast = new THREE.Mesh(new THREE.CylinderGeometry(0.4, 0.6, 16, 8), std(0x22262e, 0.5, 0.5));
  eMast.position.set(0, 28, 30);
  const eBeacon = new THREE.Mesh(new THREE.SphereGeometry(1.0, 8, 6), emissive(0xff2a1a, 1));
  eBeacon.position.set(0, 36.5, 30);
  enemyShip.add(eMast, eBeacon);
  // Bow spray + a wider wake.
  const eSpray = new THREE.Mesh(new THREE.ConeGeometry(7, 18, 8),
    new THREE.MeshBasicMaterial({ color: 0xeef6fc, transparent: true, opacity: 0.7, depthWrite: false }));
  eSpray.rotation.x = -Math.PI / 2 - 0.5;
  eSpray.position.set(0, 2, -100);
  enemyShip.add(eSpray);
  for (let row = 0; row < 2; row++) {
    for (let k = 0; k < 4; k++) {
      const win = new THREE.Mesh(new THREE.PlaneGeometry(1.5, 1.0), emissive(0xff5a3c, 0.9));
      win.position.set(-7.1, 14 + row * 3.5, 12 + k * 4);
      win.rotation.y = -Math.PI / 2;
      enemyShip.add(win);
    }
  }
  // Red nav lights.
  for (const [lx, lz] of [[-15, -70], [15, -70], [0, 74]]) {
    const lamp = new THREE.Mesh(new THREE.SphereGeometry(0.9, 8, 6), emissive(0xff2a1a, 1));
    lamp.position.set(lx, 12, lz);
    enemyShip.add(lamp);
  }
  // Wake: a fading white trail behind the hull.
  const wake = new THREE.Mesh(new THREE.PlaneGeometry(52, 140),
    new THREE.MeshBasicMaterial({ color: 0xdfeef8, transparent: true, opacity: 0.34, depthWrite: false }));
  wake.rotation.x = -Math.PI / 2;
  wake.position.set(0, 0.6, 130);
  enemyShip.add(wake);
  enemyShip.position.set(def.shipPatrol.a.x, 0, def.shipPatrol.a.z);
  group.add(enemyShip);
  const eFunnelWorld = new THREE.Vector3();
  let eSmokeTimer = 0;
  updaters.push((t, dt) => {
    eSmokeTimer -= dt;
    if (eSmokeTimer <= 0) {
      eSmokeTimer = 0.55;
      eFunnel.getWorldPosition(eFunnelWorld);
      smoke.puff(eFunnelWorld.x, eFunnelWorld.y + 6, eFunnelWorld.z, 3.4, 5.5);
    }
    enemyShip.position.y = Math.sin(t * 0.6 + 2) * 0.6;
  });

  // ---- lighthouse at the fjord mouth ----
  const lighthouse = new THREE.Group();
  const lhBase = new THREE.Mesh(new THREE.CylinderGeometry(9, 11, 6, 12), std(0x8a8a92, 0.9, 0));
  lhBase.position.y = 3;
  const lhWhite = new THREE.Mesh(new THREE.CylinderGeometry(6.5, 7.5, 26, 12), std(0xf4f6f8, 0.8, 0));
  lhWhite.position.y = 19;
  const lhRed = new THREE.Mesh(new THREE.CylinderGeometry(6.9, 7.1, 6, 12), std(0xb81e2e, 0.8, 0));
  lhRed.position.y = 26;
  const lhGallery = new THREE.Mesh(new THREE.CylinderGeometry(8, 8, 2, 12), std(0x22262e, 0.6, 0.4));
  lhGallery.position.y = 33;
  const lhLamp = new THREE.Mesh(new THREE.SphereGeometry(3.4, 12, 10), emissive(0xfff2b0, 1));
  lhLamp.position.y = 36;
  lighthouse.add(lhBase, lhWhite, lhRed, lhGallery, lhLamp);
  const lhGround = map.groundHeight(def.lighthouse.x, def.lighthouse.z);
  lighthouse.position.set(def.lighthouse.x, Math.max(2, lhGround), def.lighthouse.z);
  group.add(lighthouse);
  // Rotating beam: a long translucent cone.
  const beam = new THREE.Mesh(
    new THREE.ConeGeometry(16, 340, 12, 1, true),
    new THREE.MeshBasicMaterial({ color: 0xfff2b0, transparent: true, opacity: 0.14, side: THREE.DoubleSide, depthWrite: false, blending: THREE.AdditiveBlending }),
  );
  beam.rotation.z = Math.PI / 2;
  beam.position.set(170, 0, 0);
  const beamPivot = new THREE.Group();
  beamPivot.add(beam);
  beamPivot.position.set(def.lighthouse.x, Math.max(2, lhGround) + 36, def.lighthouse.z);
  group.add(beamPivot);
  updaters.push((t) => { beamPivot.rotation.y = t * 0.7; });

  // ---- buoys bobbing in the channel ----
  const buoys = [];
  for (let i = 0; i < 8; i++) {
    const z = -2400 + i * 650 + rand.next() * 200;
    const cx = map.centreX(z);
    const buoy = new THREE.Group();
    const body = new THREE.Mesh(new THREE.ConeGeometry(3.2, 6, 8), std(i % 2 ? 0x2aff66 : 0xff2a1a, 0.6, 0.2));
    body.position.y = 3;
    const light = new THREE.Mesh(new THREE.SphereGeometry(0.9, 8, 6), emissive(i % 2 ? 0x2aff66 : 0xff2a1a, 1));
    light.position.y = 6.4;
    buoy.add(body, light);
    buoy.position.set(cx + (i % 2 ? 120 : -120), 0, z);
    group.add(buoy);
    buoys.push(buoy);
  }
  updaters.push((t) => {
    buoys.forEach((b, i) => { b.position.y = Math.sin(t * 0.9 + i * 1.7) * 0.8; b.rotation.z = Math.sin(t * 0.6 + i) * 0.08; });
  });

  // ---- gulls circling over the water: two flocks, twelve birds ----
  const gulls = [];
  const gullMat = new THREE.MeshBasicMaterial({ color: 0xf4f6f8, side: THREE.DoubleSide });
  for (let i = 0; i < 12; i++) {
    const gull = new THREE.Group();
    const wingL = new THREE.Mesh(new THREE.PlaneGeometry(3.4, 1.1), gullMat);
    wingL.position.x = -1.7;
    const wingR = wingL.clone(); wingR.position.x = 1.7;
    gull.add(wingL, wingR);
    group.add(gull);
    const flock = i < 7 ? 0 : 1;
    gulls.push({
      gull, r: 180 + (i % 7) * 60, h: 120 + (i % 7) * 40,
      speed: 0.12 + (i % 7) * 0.02, phase: i * 1.1,
      cx: flock === 0 ? map.centreX(600) : def.village.x, cz: flock === 0 ? 600 : def.village.z,
    });
  }
  updaters.push((t) => {
    for (const gu of gulls) {
      const a = t * gu.speed + gu.phase;
      gu.gull.position.set(gu.cx + Math.cos(a) * gu.r, gu.h + Math.sin(t * 0.7 + gu.phase) * 8, gu.cz + Math.sin(a) * gu.r);
      gu.gull.rotation.y = -a;
      gu.gull.rotation.z = 0.25;
    }
  });

  // ---- mist sheets over the water ----
  const mists = [];
  const mistMat = new THREE.MeshBasicMaterial({ color: 0xcfd8e8, transparent: true, opacity: 0.1, depthWrite: false });
  for (let i = 0; i < 8; i++) {
    const z = -2400 + i * 650;
    const mist = new THREE.Mesh(new THREE.PlaneGeometry(420, 130), mistMat);
    mist.rotation.x = -Math.PI / 2;
    mist.position.set(map.centreX(z), 3 + (i % 3), z);
    group.add(mist);
    mists.push(mist);
  }
  updaters.push((t, dt) => {
    mists.forEach((m, i) => { m.position.x += Math.sin(t * 0.05 + i) * dt * 2; });
  });

  // ---- mission rings ----
  const ringMat = new THREE.MeshBasicMaterial({ color: 0xff9d2e, transparent: true, opacity: 0.92, side: THREE.DoubleSide });
  const ringMatDone = new THREE.MeshBasicMaterial({ color: 0x58e07a, transparent: true, opacity: 0.85, side: THREE.DoubleSide });
  const ringMeshes = map.rings.map((r) => {
    const ring = new THREE.Mesh(new THREE.TorusGeometry(r.r, 2.6, 10, 40), ringMat);
    ring.position.set(r.x, r.y, r.z);
    const beacon = new THREE.Mesh(new THREE.SphereGeometry(3.2, 8, 6), emissive(0xffc23a, 1));
    beacon.position.set(r.x, r.y + r.r + 4, r.z);
    group.add(ring, beacon);
    return { ring, beacon, data: r, done: false };
  });

  function setRingDone(i) {
    const rm = ringMeshes[i];
    if (!rm || rm.done) return;
    rm.done = true;
    rm.ring.material = ringMatDone;
    rm.beacon.material = emissive(0x58e07a, 1);
  }
  function resetRings() {
    ringMeshes.forEach((rm) => {
      rm.done = false;
      rm.ring.material = ringMat;
      rm.beacon.material = emissive(0xffc23a, 1);
    });
  }

  function update(t, dt) {
    for (const u of updaters) u(t, dt);
  }

  return {
    map, group, carrier, enemyShip, turrets, ringMeshes, setRingDone, resetRings,
    update, smoke,
    groundHeightAt: (x, z) => map.groundHeight(x, z),
    centreXAt: (z) => map.centreX(z),
    halfWidthAt: (z) => map.halfWidth(z),
    // Expose the aircraft builder so main.js can swap planes in flight.
    buildAircraft,
    aircraftByIndex,
  };
}

// aircraft.js — the six propeller aircraft of ARCTIC AURORA. No jets anywhere:
// every flyable, bandit and ace machine is propeller-driven, with blades,
// a blur disc and a spinner that visibly spin. Each aircraft is built from
// primitives with panel lines, rivets, a helmeted pilot, nav lights, gear
// and livery numbers, so it reads as a built machine up close.
// three.min.js is loaded by index.html as a classic script, so THREE lives
// on the global object; the modules below read it from there.
const THREE = globalThis.THREE;

// --- roster ---------------------------------------------------------------
export const AIRCRAFT = [
  {
    key: "1", name: "DAWNHALK", role: "INTERCEPTOR", color: 0xe87a2e, accent: 0x2e4a7a,
    spd: 3, agi: 3, hull: 3, desc: "Balanced arctic interceptor — no weakness, no specialty.",
    maxSpeed: 165, turn: 1.15, accel: 42, guns: 2, missiles: 4, kind: "single",
  },
  {
    key: "2", name: "TUNDRAFOX", role: "BUSH PLANE · RUGGED", color: 0x7a6a3e, accent: 0x3e2f1e,
    spd: 2, agi: 4, hull: 4, desc: "Twin-prop bush hauler — slow, tough, turns on a coin over the ice.",
    maxSpeed: 128, turn: 1.45, accel: 34, guns: 2, missiles: 4, kind: "twin",
  },
  {
    key: "3", name: "FROSTWING", role: "FLYING BOAT", color: 0x4a90b8, accent: 0xe8e8e8,
    spd: 2, agi: 3, hull: 4, desc: "Seaplane with a boat hull — lands on the fjord itself when the ice breaks.",
    maxSpeed: 122, turn: 1.05, accel: 32, guns: 2, missiles: 4, kind: "float",
  },
  {
    key: "4", name: "AURORAHOUND", role: "FAST FIGHTER", color: 0x2e8e6a, accent: 0xf2c14e,
    spd: 5, agi: 3, hull: 2, desc: "The fastest prop in the squadron — a thin skin and a green-gold flash.",
    maxSpeed: 198, turn: 1.1, accel: 52, guns: 2, missiles: 4, kind: "single",
  },
  {
    key: "5", name: "ICEBEAR", role: "HEAVY BOMBER", color: 0x5a5f6e, accent: 0xb83a2e,
    spd: 1, agi: 1, hull: 5, desc: "Four-engine heavy — slow, armoured, carries twice the missiles.",
    maxSpeed: 104, turn: 0.72, accel: 26, guns: 4, missiles: 8, kind: "bomber",
  },
  {
    key: "6", name: "STORMPETREL", role: "LIGHT SCOUT", color: 0xd8d8e8, accent: 0x2e4a7a,
    spd: 4, agi: 5, hull: 1, desc: "Feather-light scout — the sharpest turn in the sky, and the thinnest hull.",
    maxSpeed: 178, turn: 1.7, accel: 48, guns: 2, missiles: 2, kind: "single",
  },
];

export function aircraftByIndex(i) { return AIRCRAFT[((i % AIRCRAFT.length) + AIRCRAFT.length) % AIRCRAFT.length]; }

// --- shared materials -----------------------------------------------------
const MAT = {
  metal: new THREE.MeshStandardMaterial({ color: 0x9aa2b0, roughness: 0.55, metalness: 0.55 }),
  dark: new THREE.MeshStandardMaterial({ color: 0x1c2230, roughness: 0.7, metalness: 0.3 }),
  glass: new THREE.MeshStandardMaterial({ color: 0x9fd8ff, roughness: 0.12, metalness: 0.9 }),
  white: new THREE.MeshStandardMaterial({ color: 0xeef2f6, roughness: 0.5, metalness: 0.2 }),
  propBlur: new THREE.MeshBasicMaterial({ color: 0xdfe8f2, transparent: true, opacity: 0.11, side: THREE.DoubleSide, depthWrite: false }),
  redLight: new THREE.MeshBasicMaterial({ color: 0xff2a1a }),
  greenLight: new THREE.MeshBasicMaterial({ color: 0x2aff66 }),
  amberLight: new THREE.MeshBasicMaterial({ color: 0xffc23a }),
  exhaust: new THREE.MeshBasicMaterial({ color: 0xcfd8e2, transparent: true, opacity: 0.35 }),
};

// Livery number plate: a small canvas texture with the aircraft's number.
function numberTexture(def, num) {
  const c = document.createElement("canvas");
  c.width = 128; c.height = 64;
  const g = c.getContext("2d");
  g.fillStyle = "#f4f6f8"; g.fillRect(0, 0, 128, 64);
  g.fillStyle = "#1c2230"; g.font = "bold 40px Arial"; g.textAlign = "center"; g.textBaseline = "middle";
  g.fillText(String(num), 64, 34);
  const t = new THREE.CanvasTexture(c);
  return t;
}

// Squadron code plate: "VF-77" style text on a dark band, for the fin.
function codeTexture(text, fg = "#f4f6f8") {
  const c = document.createElement("canvas");
  c.width = 256; c.height = 64;
  const g = c.getContext("2d");
  g.fillStyle = "rgba(20,26,38,0.92)"; g.fillRect(0, 0, 256, 64);
  g.fillStyle = fg; g.font = "bold 38px Arial"; g.textAlign = "center"; g.textBaseline = "middle";
  g.fillText(text, 128, 34);
  return new THREE.CanvasTexture(c);
}

function box(w, h, d, mat, x = 0, y = 0, z = 0) {
  const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
  m.position.set(x, y, z);
  return m;
}

function panelLine(parent, w, h, d, x, y, z) {
  // A thin dark strip laid on the skin — reads as a panel seam up close.
  const line = box(w, h, d, MAT.dark, x, y, z);
  line.scale.set(1, 1, 1);
  parent.add(line);
  return line;
}

function rivetRow(parent, count, spacing, x0, y, z, side) {
  for (let i = 0; i < count; i++) {
    const r = new THREE.Mesh(new THREE.SphereGeometry(0.09, 6, 5), MAT.dark);
    r.position.set(x0 + i * spacing, y, z * side);
    parent.add(r);
  }
}

// A spinning propeller: hub spinner + blades with accent tips + a
// translucent blur disc with a bright rim ring, so the disc reads even
// when the blades blur out at speed.
function makeProp(parent, x, y, z, radius, bladeCount = 3, accentMat = null) {
  const group = new THREE.Group();
  group.position.set(x, y, z);
  const spinner = new THREE.Mesh(new THREE.ConeGeometry(radius * 0.16, radius * 0.5, 12), MAT.white);
  spinner.rotation.x = Math.PI / 2;
  spinner.position.z = radius * 0.2;
  group.add(spinner);
  // Spinner band + hub ring: a coloured ring at the spinner base.
  const band = new THREE.Mesh(new THREE.CylinderGeometry(radius * 0.17, radius * 0.17, 0.22, 12),
    accentMat || MAT.dark);
  band.rotation.x = Math.PI / 2;
  band.position.z = radius * 0.02;
  group.add(band);
  for (let i = 0; i < bladeCount; i++) {
    const blade = box(radius * 0.11, radius, 0.09, MAT.dark, 0, 0, 0);
    blade.position.y = radius * 0.5;
    // Accent tip on each blade: a bright cap at the outer end.
    const tip = box(radius * 0.12, radius * 0.16, 0.1, accentMat || MAT.white, 0, radius * 0.42, 0);
    blade.add(tip);
    const holder = new THREE.Group();
    holder.rotation.z = (i / bladeCount) * Math.PI * 2;
    holder.add(blade);
    group.add(holder);
  }
  const disc = new THREE.Mesh(new THREE.CircleGeometry(radius, 28), MAT.propBlur);
  group.add(disc);
  // Faint second disc, slightly larger, for a layered blur.
  const disc2 = new THREE.Mesh(new THREE.CircleGeometry(radius * 1.02, 28),
    new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.05, side: THREE.DoubleSide, depthWrite: false }));
  disc2.position.z = -0.08;
  group.add(disc2);
  const rim = new THREE.Mesh(new THREE.TorusGeometry(radius * 0.99, 0.045, 6, 40),
    new THREE.MeshBasicMaterial({ color: 0xe8eef6, transparent: true, opacity: 0.4 }));
  group.add(rim);
  parent.add(group);
  return group;
}

function navLights(parent, span) {
  const left = new THREE.Mesh(new THREE.SphereGeometry(0.22, 8, 6), MAT.redLight);
  left.position.set(-span, 0.1, -0.4);
  const right = new THREE.Mesh(new THREE.SphereGeometry(0.22, 8, 6), MAT.greenLight);
  right.position.set(span, 0.1, -0.4);
  const tail = new THREE.Mesh(new THREE.SphereGeometry(0.18, 8, 6), MAT.amberLight);
  tail.position.set(0, 0.25, -4.4);
  parent.add(left, right, tail);
  return { left, right, tail };
}

function cockpitWithPilot(parent, y, z, canopyColor = 0x9fd8ff) {
  const canopy = new THREE.Mesh(
    new THREE.SphereGeometry(0.85, 14, 10, 0, Math.PI * 2, 0, Math.PI / 2),
    new THREE.MeshStandardMaterial({ color: canopyColor, roughness: 0.1, metalness: 0.85 }),
  );
  canopy.scale.set(0.85, 0.62, 1.5);
  canopy.position.set(0, y, z);
  parent.add(canopy);
  // Canopy frame: dark ribs across the glass so the cockpit reads as framed.
  for (const fz of [-0.5, 0.4]) {
    const rib = new THREE.Mesh(new THREE.TorusGeometry(0.72, 0.06, 6, 14, Math.PI), MAT.dark);
    rib.position.set(0, y + 0.05, z + fz);
    rib.rotation.y = Math.PI / 2;
    rib.scale.set(1, 1, 1.35);
    parent.add(rib);
  }
  // Instrument glint: a bright panel face inside the canopy, ahead of the pilot.
  const panel = box(0.7, 0.28, 0.08,
    new THREE.MeshBasicMaterial({ color: 0xbfe8ff }), 0, y + 0.28, z - 0.75);
  panel.rotation.x = -0.35;
  parent.add(panel);
  // Headrest behind the pilot.
  const headrest = box(0.42, 0.5, 0.14, MAT.dark, 0, y + 0.32, z + 0.62);
  parent.add(headrest);
  // Helmeted pilot: dark helmet dome + pale face slit, visible through the glass.
  const helmet = new THREE.Mesh(new THREE.SphereGeometry(0.34, 10, 8), MAT.dark);
  helmet.position.set(0, y + 0.18, z + 0.15);
  const visor = box(0.42, 0.12, 0.1, MAT.glass, 0, y + 0.2, z + 0.45);
  parent.add(helmet, visor);
  return canopy;
}

function landingGear(parent, wide) {
  const legL = box(0.14, 1.1, 0.14, MAT.dark, -wide, -0.9, 0.6);
  const legR = box(0.14, 1.1, 0.14, MAT.dark, wide, -0.9, 0.6);
  const wheelL = new THREE.Mesh(new THREE.CylinderGeometry(0.34, 0.34, 0.22, 12), MAT.dark);
  wheelL.rotation.z = Math.PI / 2; wheelL.position.set(-wide, -1.45, 0.6);
  const wheelR = wheelL.clone(); wheelR.position.x = wide;
  const tailWheel = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.2, 0.16, 10), MAT.dark);
  tailWheel.rotation.z = Math.PI / 2; tailWheel.position.set(0, -0.7, -3.6);
  parent.add(legL, legR, wheelL, wheelR, tailWheel);
  // Gear doors: pale fairings behind each leg + a strut brace each side.
  const doorL = box(0.1, 0.9, 0.7, MAT.white, -wide - 0.12, -0.85, 0.6);
  const doorR = box(0.1, 0.9, 0.7, MAT.white, wide + 0.12, -0.85, 0.6);
  const braceL = box(0.1, 0.7, 0.1, MAT.dark, -wide * 0.6, -0.75, 0.6);
  braceL.rotation.z = 0.5;
  const braceR = box(0.1, 0.7, 0.1, MAT.dark, wide * 0.6, -0.75, 0.6);
  braceR.rotation.z = -0.5;
  parent.add(doorL, doorR, braceL, braceR);
  return [legL, legR, wheelL, wheelR, tailWheel, doorL, doorR, braceL, braceR];
}

// --- the builders ---------------------------------------------------------
// Every aircraft faces -z (forward). Scale ~9 units long so it reads at
// chase distance and still shows detail up close.
export function buildAircraft(def, num = 77) {
  const paint = new THREE.MeshStandardMaterial({ color: def.color, roughness: 0.5, metalness: 0.45 });
  const accent = new THREE.MeshStandardMaterial({ color: def.accent, roughness: 0.5, metalness: 0.45 });
  const g = new THREE.Group();
  g.userData.props = [];
  g.userData.paint = paint;

  const fuselage = new THREE.Mesh(new THREE.CylinderGeometry(0.85, 0.55, 7.6, 12), paint);
  fuselage.rotation.x = Math.PI / 2;
  fuselage.position.z = -0.4;
  g.add(fuselage);
  const nose = new THREE.Mesh(new THREE.ConeGeometry(0.85, 1.6, 12), accent);
  nose.rotation.x = -Math.PI / 2;
  nose.position.z = -4.9;
  g.add(nose);

  // Panel seams + rivet rows along the fuselage.
  panelLine(g, 0.06, 0.06, 7.2, 0.86, 0.1, -0.4);
  panelLine(g, 0.06, 0.06, 7.2, -0.86, 0.1, -0.4);
  rivetRow(g, 9, 0.75, -3.2, 0.55, 0.86, 1);
  rivetRow(g, 9, 0.75, -3.2, 0.55, -0.86, -1);

  // Livery number plates on both fuselage sides.
  const plate = new THREE.Mesh(
    new THREE.PlaneGeometry(1.5, 0.75),
    new THREE.MeshBasicMaterial({ map: numberTexture(def, num) }),
  );
  plate.position.set(0.88, 0.05, 0.6); plate.rotation.y = Math.PI / 2;
  const plate2 = plate.clone(); plate2.position.x = -0.88; plate2.rotation.y = -Math.PI / 2;
  g.add(plate, plate2);

  // Nose band: an accent ring around the fuselage just behind the spinner.
  const noseBand = new THREE.Mesh(new THREE.CylinderGeometry(0.88, 0.88, 0.5, 12), accent);
  noseBand.rotation.x = Math.PI / 2;
  noseBand.position.z = -4.05;
  g.add(noseBand);
  // Weathering: dark oil streaks running back from the exhausts, plus a
  // soot stain under the belly behind the engine.
  const streakMat = new THREE.MeshBasicMaterial({ color: 0x14181f, transparent: true, opacity: 0.4, depthWrite: false });
  for (const sx of [-0.7, 0.7]) {
    const streak = new THREE.Mesh(new THREE.PlaneGeometry(0.35, 2.6), streakMat);
    streak.position.set(sx, -0.55, -2.2);
    streak.rotation.x = Math.PI / 2 - 0.12;
    streak.rotation.z = 0;
    g.add(streak);
  }
  const soot = new THREE.Mesh(new THREE.PlaneGeometry(1.6, 2.2),
    new THREE.MeshBasicMaterial({ color: 0x14181f, transparent: true, opacity: 0.32, depthWrite: false }));
  soot.position.set(0, -0.86, -2.4);
  soot.rotation.x = Math.PI / 2;
  g.add(soot);

  // Wings: main low wing + tailplane + fin, with accent tips.
  const wing = box(11.5, 0.22, 2.4, paint, 0, -0.15, -0.6);
  const wingTipL = box(0.5, 0.24, 2.4, accent, -5.75, -0.15, -0.6);
  const wingTipR = box(0.5, 0.24, 2.4, accent, 5.75, -0.15, -0.6);
  const tailplane = box(4.2, 0.18, 1.5, paint, 0, 0.15, 3.4);
  const fin = box(0.2, 1.7, 1.9, accent, 0, 0.9, 3.5);
  g.add(wing, wingTipL, wingTipR, tailplane, fin);
  // Wing panel seams: chord lines across the top of the wing + a walkway
  // strip at each wing root.
  for (const wx of [-3.4, -1.2, 1.2, 3.4]) {
    panelLine(g, 0.07, 0.06, 2.3, wx, -0.02, -0.6);
  }
  const walkL = box(0.9, 0.05, 2.2, MAT.dark, -1.5, -0.02, -0.6);
  const walkR = box(0.9, 0.05, 2.2, MAT.dark, 1.5, -0.02, -0.6);
  g.add(walkL, walkR);
  // Squadron roundels on the upper wings: accent ring + white centre.
  for (const rx of [-3.6, 3.6]) {
    const ring = new THREE.Mesh(new THREE.CircleGeometry(0.85, 20), accent);
    ring.rotation.x = -Math.PI / 2;
    ring.position.set(rx, -0.03, -0.6);
    const dot = new THREE.Mesh(new THREE.CircleGeometry(0.38, 16),
      new THREE.MeshBasicMaterial({ color: 0xf4f6f8 }));
    dot.rotation.x = -Math.PI / 2;
    dot.position.set(rx, -0.02, -0.6);
    g.add(ring, dot);
  }
  // "VF-77" squadron code plates on both sides of the fin.
  const codeMat = new THREE.MeshBasicMaterial({ map: codeTexture("VF-77"), transparent: true });
  const code = new THREE.Mesh(new THREE.PlaneGeometry(1.7, 0.42), codeMat);
  code.position.set(0.12, 1.05, 3.5); code.rotation.y = Math.PI / 2;
  const code2 = code.clone(); code2.position.x = -0.12; code2.rotation.y = -Math.PI / 2;
  g.add(code, code2);

  cockpitWithPilot(g, 0.62, -1.1);
  navLights(g, 5.7);
  g.userData.gear = landingGear(g, 1.5);

  // Exhaust stubs + a thin smoke trail emitter point.
  const exL = box(0.3, 0.3, 0.7, MAT.dark, -0.95, 0.3, -2.6);
  const exR = box(0.3, 0.3, 0.7, MAT.dark, 0.95, 0.3, -2.6);
  g.add(exL, exR);
  const smoke = new THREE.Mesh(new THREE.SphereGeometry(0.5, 8, 6), MAT.exhaust);
  smoke.position.set(0, 0.2, -3.2);
  smoke.visible = false;
  g.add(smoke);
  g.userData.smoke = smoke;

  if (def.kind === "twin") {
    // Twin engines on the wings, each with its own prop.
    for (const sx of [-2.6, 2.6]) {
      const nacelle = new THREE.Mesh(new THREE.CylinderGeometry(0.55, 0.45, 3.4, 10), paint);
      nacelle.rotation.x = Math.PI / 2; nacelle.position.set(sx, -0.1, -1.4);
      g.add(nacelle);
      g.userData.props.push(makeProp(g, sx, -0.1, -3.3, 1.7, 3, accent));
    }
  } else if (def.kind === "float") {
    // Boat hull belly + two wing floats.
    const hull = box(1.5, 0.9, 6.4, accent, 0, -0.95, -0.4);
    const floatL = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.22, 3.2, 8), paint);
    floatL.rotation.x = Math.PI / 2; floatL.position.set(-4.2, -1.15, -0.6);
    const floatR = floatL.clone(); floatR.position.x = 4.2;
    const strutL = box(0.12, 1.0, 0.12, MAT.dark, -4.2, -0.65, -0.6);
    const strutR = box(0.12, 1.0, 0.12, MAT.dark, 4.2, -0.65, -0.6);
    g.add(hull, floatL, floatR, strutL, strutR);
    g.userData.props.push(makeProp(g, 0, 0.1, -5.9, 2.0, 3, accent));
    g.userData.gear.forEach((m) => { m.visible = false; });
  } else if (def.kind === "bomber") {
    // Four engines across a broad wing; big payload bay doors.
    wing.scale.x = 1.45;
    wingTipL.position.x = -8.3; wingTipR.position.x = 8.3;
    for (const sx of [-6.4, -3.2, 3.2, 6.4]) {
      const nacelle = new THREE.Mesh(new THREE.CylinderGeometry(0.5, 0.42, 3.0, 10), paint);
      nacelle.rotation.x = Math.PI / 2; nacelle.position.set(sx, -0.1, -1.2);
      g.add(nacelle);
      g.userData.props.push(makeProp(g, sx, -0.1, -2.9, 1.5, 3, accent));
    }
    const bay = box(1.6, 0.2, 3.4, MAT.dark, 0, -0.85, 0.4);
    g.add(bay);
    const turret = new THREE.Mesh(new THREE.SphereGeometry(0.5, 10, 8), accent);
    turret.position.set(0, 1.0, 1.6);
    g.add(turret);
  } else {
    // Single nose prop.
    g.userData.props.push(makeProp(g, 0, 0.1, -5.9, 2.1, 3, accent));
  }

  return g;
}

// A cheaper bandit machine: same silhouette language, fewer details.
export function buildBandit(colorHex) {
  const paint = new THREE.MeshStandardMaterial({ color: colorHex, roughness: 0.55, metalness: 0.4 });
  const g = new THREE.Group();
  const fuselage = new THREE.Mesh(new THREE.CylinderGeometry(0.8, 0.5, 7.2, 10), paint);
  fuselage.rotation.x = Math.PI / 2;
  g.add(fuselage);
  const nose = new THREE.Mesh(new THREE.ConeGeometry(0.8, 1.4, 10), MAT.dark);
  nose.rotation.x = -Math.PI / 2; nose.position.z = -4.4;
  g.add(nose);
  const wing = box(10.5, 0.2, 2.2, paint, 0, -0.1, -0.5);
  const tailplane = box(3.8, 0.16, 1.4, paint, 0, 0.1, 3.2);
  const fin = box(0.18, 1.5, 1.7, MAT.dark, 0, 0.8, 3.3);
  g.add(wing, tailplane, fin);
  // Panel seams + a dark soot stain behind the engine, so bandits read as
  // built machines rather than bare shapes at range.
  panelLine(g, 0.06, 0.06, 6.8, 0.82, 0.1, -0.2);
  panelLine(g, 0.06, 0.06, 6.8, -0.82, 0.1, -0.2);
  const soot = new THREE.Mesh(new THREE.PlaneGeometry(1.4, 1.8),
    new THREE.MeshBasicMaterial({ color: 0x14181f, transparent: true, opacity: 0.35, depthWrite: false }));
  soot.position.set(0, -0.82, -2.2);
  soot.rotation.x = Math.PI / 2;
  g.add(soot);
  const banditStripe = box(10.6, 0.22, 0.45, MAT.dark, 0, -0.1, -1.3);
  g.add(banditStripe);
  cockpitWithPilot(g, 0.55, -1.0, 0x6a1a1a);
  navLights(g, 5.2);
  g.userData.props = [makeProp(g, 0, 0.05, -5.4, 1.9)];
  return g;
}

// The ace SNOWBLIND: black-and-crimson prop fighter, white skull roundel.
export function buildAce() {
  const g = buildBandit(0x1a1a22);
  const crimson = new THREE.MeshStandardMaterial({ color: 0xb81e2e, roughness: 0.45, metalness: 0.5 });
  const stripe = box(0.1, 0.1, 7.0, crimson, 0.82, 0.2, -0.4);
  const stripe2 = box(0.1, 0.1, 7.0, crimson, -0.82, 0.2, -0.4);
  const wingStripe = box(10.6, 0.22, 0.5, crimson, 0, -0.1, -1.4);
  g.add(stripe, stripe2, wingStripe);
  // White skull roundel on the fin.
  const skull = new THREE.Mesh(new THREE.CircleGeometry(0.55, 20),
    new THREE.MeshBasicMaterial({ color: 0xf4f6f8, side: THREE.DoubleSide }));
  skull.position.set(0.12, 0.9, 3.5); skull.rotation.y = Math.PI / 2;
  const skull2 = skull.clone(); skull2.position.x = -0.12; skull2.rotation.y = -Math.PI / 2;
  g.add(skull, skull2);
  return g;
}

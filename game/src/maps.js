// maps.js — the three arctic maps. Each map is a genuinely different fjord:
// a different centreline bend, channel width, village and carrier placement,
// iceberg field, ring line and enemy patrol — never just a palette swap.
// World axes: x east, z south (north is -z), y up. Water sits at y = 0.
import { mulberry32, valueNoise1D } from "./rng.js";

export const WORLD_HALF = 3000; // world spans -3000..+3000 on x and z

function centreline(seed, amp, freq, phase) {
  const n = valueNoise1D(seed);
  return (z) => amp * n(z * freq + phase) + 0.35 * amp * Math.sin(z * 0.0006 + phase);
}

function ringLine(rand, centreX, zs, yLo, yHi) {
  return zs.map((z, i) => ({
    x: centreX(z) + (rand() - 0.5) * 120,
    y: yLo + rand() * (yHi - yLo),
    z,
    r: 46,
    index: i,
  }));
}

export const MAPS = [
  {
    id: 0,
    name: "FJORD RUN",
    short: "Fjord Run",
    tagline: "NARROW WINDING FJORD · VILLAGE MIDWAY",
    desc: "A tight, winding fjord between snow walls. Thread six rings low down the channel, past the lit village, and out to the carrier at the mouth.",
    seed: 5101,
    wallH: 520,
    widthBase: 300,
    widthVar: 90,
    bendAmp: 640,
    bendFreq: 0.0011,
    bendPhase: 0.7,
    snowline: 170,
    carrier: { x: 0, z: 2350, heading: 0.1 },
    village: { x: 560, z: -1350, houses: 22, rot: 0.35 },
    lighthouse: { x: -640, z: 2750 },
    bergs: { count: 26, zMin: -2600, zMax: 2600, rMin: 26, rMax: 90 },
    floes: 90,
    pines: 340,
    frozenLake: null,
    shipPatrol: { a: { x: -160, z: 1500 }, b: { x: 200, z: 2100 } },
    banditSpawns: [
      { x: -300, y: 300, z: -900 }, { x: 420, y: 340, z: -500 },
      { x: -200, y: 260, z: 400 }, { x: 500, y: 380, z: 900 },
      { x: -420, y: 300, z: 1400 }, { x: 260, y: 330, z: 1900 },
    ],
    ringZs: [-2250, -1600, -950, -300, 400, 1150],
    ringY: [150, 240],
  },
  {
    id: 1,
    name: "ICE SHELF",
    short: "Ice Shelf",
    tagline: "OPEN FROZEN BAY · ICEBERG MAZE · FROZEN LAKE",
    desc: "A wide frozen bay choked with drifting bergs. Weave the rings through the iceberg maze, skim the frozen lake to the north, and mind the lighthouse point.",
    seed: 7703,
    wallH: 430,
    widthBase: 780,
    widthVar: 160,
    bendAmp: 380,
    bendFreq: 0.0008,
    bendPhase: 2.1,
    snowline: 140,
    carrier: { x: -260, z: 2400, heading: -0.25 },
    village: { x: -900, z: 900, houses: 16, rot: -0.5 },
    lighthouse: { x: 980, z: 1900 },
    bergs: { count: 64, zMin: -2200, zMax: 2200, rMin: 30, rMax: 130 },
    floes: 150,
    pines: 260,
    frozenLake: { x: -200, z: -2500, r: 720 },
    shipPatrol: { a: { x: 300, z: 300 }, b: { x: -350, z: 1200 } },
    banditSpawns: [
      { x: -700, y: 320, z: -1400 }, { x: 600, y: 300, z: -800 },
      { x: 200, y: 360, z: -100 }, { x: -500, y: 280, z: 600 },
      { x: 700, y: 340, z: 1100 }, { x: -100, y: 300, z: 1800 },
    ],
    ringZs: [-2100, -1450, -700, 100, 800, 1500],
    ringY: [170, 280],
  },
  {
    id: 2,
    name: "FROZEN HARBOUR",
    short: "Frozen Harbour",
    tagline: "HARBOUR BASIN · DOCKS · CHANNEL PATROL",
    desc: "A sheltered harbour basin ringed by the village and its docks. The carrier rides at anchor inside; the RIMEFANG patrols the channel out to sea. Rings circle the basin, then run the channel.",
    seed: 3309,
    wallH: 460,
    widthBase: 520,
    widthVar: 260,
    bendAmp: 300,
    bendFreq: 0.0009,
    bendPhase: 4.4,
    snowline: 150,
    carrier: { x: 120, z: 1750, heading: 0.5 },
    village: { x: -760, z: 1500, houses: 26, rot: 0.9 },
    lighthouse: { x: 820, z: 2650 },
    bergs: { count: 34, zMin: -2600, zMax: 2400, rMin: 24, rMax: 80 },
    floes: 120,
    pines: 280,
    frozenLake: { x: 500, z: -2200, r: 520 },
    shipPatrol: { a: { x: 100, z: 500 }, b: { x: -80, z: 1500 } },
    banditSpawns: [
      { x: -400, y: 300, z: -1200 }, { x: 500, y: 330, z: -600 },
      { x: -250, y: 280, z: 200 }, { x: 450, y: 350, z: 800 },
      { x: -500, y: 300, z: 1300 }, { x: 200, y: 320, z: 2000 },
    ],
    ringZs: [-1900, -1200, -450, 300, 1000, 1700],
    ringY: [150, 250],
  },
];

// Build the concrete, play-ready form of a map: centreline function, ring
// positions, iceberg placements and the height function used by the terrain.
export function buildMap(index) {
  const def = MAPS[index % MAPS.length];
  const centreX = centreline(def.seed, def.bendAmp, def.bendFreq, def.bendPhase);
  const rand = mulberry32(def.seed * 7 + 11);
  const widthNoise = valueNoise1D(def.seed + 5);

  function halfWidth(z) {
    // Harbour map widens into a basin near the carrier.
    let w = def.widthBase + def.widthVar * widthNoise(z * 0.0016 + 2.0);
    if (def.id === 2) {
      const d = Math.abs(z - 1750);
      w += 420 * Math.max(0, 1 - d / 900);
    }
    return Math.max(190, w);
  }

  function groundHeight(x, z) {
    const cx = centreX(z);
    const d = Math.abs(x - cx);
    const hw = halfWidth(z);
    // Channel floor sits below the water; walls rise with strata steps.
    const wallT = Math.max(0, (d - hw) / 950);
    let h = -26 + def.wallH * (wallT * wallT * (3 - 2 * wallT));
    // Strata steps: terrace the slope so the rock bands read clearly.
    h += 26 * Math.sin(h * 0.055) * wallT;
    h += 14 * valueNoise1D(def.seed + 31)(x * 0.004 + z * 0.003) * wallT;
    // Frozen lake: flatten a disc of ice to the north.
    if (def.frozenLake) {
      const fl = def.frozenLake;
      const dl = Math.hypot(x - fl.x, z - fl.z);
      if (dl < fl.r) h = -2 + (h + 2) * Math.max(0, (dl - fl.r * 0.55) / (fl.r * 0.45));
    }
    return h;
  }

  const rings = ringLine(rand, centreX, def.ringZs, def.ringY[0], def.ringY[1]);

  // Icebergs: keep them inside the channel and off the ring line.
  const bergs = [];
  for (let i = 0; i < def.bergs.count; i++) {
    const z = def.bergs.zMin + rand() * (def.bergs.zMax - def.bergs.zMin);
    const cx = centreX(z);
    const hw = halfWidth(z);
    const x = cx + (rand() * 2 - 1) * hw * 0.72;
    const r = def.bergs.rMin + rand() * (def.bergs.rMax - def.bergs.rMin);
    if (Math.abs(z - def.carrier.z) < 160 && Math.abs(x - def.carrier.x) < 220) continue;
    bergs.push({ x, z, r, h: r * (0.55 + rand() * 0.5), rot: rand() * Math.PI * 2, variant: Math.floor(rand() * 3) });
  }
  const floes = [];
  for (let i = 0; i < def.floes; i++) {
    const z = -2800 + rand() * 5600;
    const cx = centreX(z);
    const hw = halfWidth(z);
    floes.push({ x: cx + (rand() * 2 - 1) * hw * 0.85, z, r: 6 + rand() * 22, rot: rand() * Math.PI * 2 });
  }

  return { def, centreX, halfWidth, groundHeight, rings, bergs, floes, rand };
}

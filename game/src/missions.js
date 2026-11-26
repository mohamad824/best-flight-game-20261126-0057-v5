// missions.js — the three arctic sorties. Each mission states its own win
// and lose lines (shown on the HUD, always on one line), its objective text,
// and how many bandits it fields. The game logic lives in main.js; this file
// owns the mission data and the scoring rules.
import { ACE_NAME } from "./combat.js";

export const MISSIONS = [
  {
    id: 0,
    name: "FJORD RING RUN",
    title: "MISSION 1 — FJORD RING RUN",
    brief: "Fly the rings low down the fjord, past the lit village, then splash the bandits that jump you over the ice.",
    win: "WIN: Rings + bandits · LOSE: Fuel/hull out",
    rings: 6,
    bandits: 2,
    shipNeeded: false,
    ace: false,
    scoreRing: 150,
    scoreBandit: 250,
  },
  {
    id: 1,
    name: "ICEBREAKER INTERCEPT",
    title: "MISSION 2 — ICEBREAKER INTERCEPT",
    brief: "Six bandits guard the channel and the RIMEFANG is shelling the fjord. Splash them all — then sink the icebreaker.",
    win: "WIN: Bandits + ship down · LOSE: Fuel/hull out",
    rings: 0,
    bandits: 6,
    shipNeeded: true,
    ace: false,
    scoreRing: 0,
    scoreBandit: 300,
    scoreShip: 800,
  },
  {
    id: 2,
    name: "ACE DUEL",
    title: "MISSION 3 — ACE DUEL",
    brief: `${ACE_NAME} is here, between the bergs. Three phases. Put him in the ice.`,
    win: `WIN: ${ACE_NAME} down · LOSE: Fuel/hull out`,
    rings: 0,
    bandits: 0,
    shipNeeded: false,
    ace: true,
    scoreRing: 0,
    scoreBandit: 0,
    scoreAce: 1500,
  },
];

export function missionByIndex(i) { return MISSIONS[((i % 3) + 3) % 3]; }

// Grade bands for the after-action report.
export function gradeFor(score, won) {
  if (!won) return "—";
  if (score >= 4200) return "S";
  if (score >= 3200) return "A";
  if (score >= 2300) return "B";
  if (score >= 1400) return "C";
  return "D";
}

// Score for a kill, multiplied by the current chain.
export function chainScore(base, chain) { return base * chain; }

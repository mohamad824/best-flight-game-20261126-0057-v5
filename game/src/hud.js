// hud.js — the flight HUD: gauges, bars, mission panel, ship and ace bars,
// the live minimap, banners and the damage flash. Everything here is DOM and
// a 2D canvas; the 3D world never carries text.
import { fmtTime, clamp } from "./rng.js";

const $ = (id) => document.getElementById(id);

export function buildHud() {
  const el = {
    missionTitle: $("mission-title"), missionBrief: $("mission-brief"),
    missionObj: $("mission-obj"), carrierHp: $("carrier-hp"),
    scoreVal: $("score-val"), chainVal: $("chain-val"), craftName: $("craft-name"),
    timeVal: $("time-val"), winLose: $("win-lose"),
    aceBar: $("ace-bar"), aceFill: $("ace-fill"), acePhase: $("ace-phase"),
    shipBar: $("ship-bar"), shipFill: $("ship-fill"),
    altVal: $("alt-val"), altFill: $("alt-fill"),
    spdVal: $("spd-val"), spdFill: $("spd-fill"),
    hdgVal: $("hdg-val"), hdgFill: $("hdg-fill"),
    gearVal: $("gear-val"), gearFill: $("gear-fill"),
    fuelFill: $("fuel-fill"), fuelVal: $("fuel-val"),
    hullFill: $("hull-fill"), hullVal: $("hull-val"),
    gFill: $("g-fill"), gVal: $("g-val"),
    thrFill: $("thr-fill"), thrVal: $("thr-val"),
    mslVal: $("msl-val"), lockWarn: $("lock-warn"),
    banner: $("banner"), damageFlash: $("damage-flash"),
    mapLabel: $("map-label"), minimap: $("minimap"),
    cockpitPanel: $("cockpit-panel"),
    cockAlt: $("cock-alt"), cockSpd: $("cock-spd"), cockHdg: $("cock-hdg"), cockFuel: $("cock-fuel"),
  };
  const mm = el.minimap.getContext("2d");
  let bannerTimer = 0;

  function showBanner(text, seconds = 2.6) {
    el.banner.textContent = text;
    el.banner.classList.remove("hidden");
    bannerTimer = seconds;
  }
  function hideBanner() { el.banner.classList.add("hidden"); }

  function setMission(mission, mapName) {
    el.missionTitle.textContent = mission.title;
    el.missionBrief.textContent = mission.brief;
    el.winLose.textContent = mission.win;
    el.mapLabel.textContent = "MAP — " + mapName;
  }
  function setObjective(text) { el.missionObj.textContent = text; }
  function setCarrierHp(pct) { el.carrierHp.textContent = "CARRIER " + Math.max(0, Math.round(pct)) + "%"; }

  function update(s) {
    el.scoreVal.textContent = s.score.toLocaleString("en-US");
    el.chainVal.textContent = "CHAIN ×" + s.chain;
    el.craftName.textContent = "➤ " + s.craftName;
    el.timeVal.textContent = fmtTime(s.elapsed);
    el.altVal.textContent = String(Math.max(0, Math.round(s.altFt)));
    el.altFill.style.width = clamp(s.altFt / 3000 * 100, 0, 100) + "%";
    el.spdVal.textContent = String(Math.round(s.speedKts));
    el.spdFill.style.width = clamp(s.speedKts / 420 * 100, 0, 100) + "%";
    const hdg = ((Math.round(s.headingDeg) % 360) + 360) % 360;
    el.hdgVal.textContent = String(hdg).padStart(3, "0") + "°";
    el.hdgFill.style.width = (hdg / 360 * 100) + "%";
    el.gearVal.textContent = s.gearDown ? "DOWN" : "UP";
    el.gearFill.style.width = s.gearDown ? "100%" : "0%";
    el.fuelFill.style.width = clamp(s.fuel, 0, 100) + "%";
    el.fuelVal.textContent = Math.round(s.fuel) + "%";
    el.hullFill.style.width = clamp(s.hull, 0, 100) + "%";
    el.hullVal.textContent = Math.round(s.hull) + "%";
    el.gFill.style.width = clamp(s.gForce / 6 * 100, 0, 100) + "%";
    el.gVal.textContent = s.gForce.toFixed(1) + " G";
    el.thrFill.style.width = clamp(s.throttle * 100, 0, 100) + "%";
    el.thrVal.textContent = Math.round(s.throttle * 100) + "%";
    el.mslVal.textContent = String(s.missiles);
    el.lockWarn.classList.toggle("hidden", !s.lockWarn);
    el.aceBar.classList.toggle("hidden", !s.showAce);
    if (s.showAce) {
      el.aceFill.style.width = clamp(s.aceHp, 0, 100) + "%";
      el.acePhase.textContent = "PHASE " + s.acePhase + " / 3";
    }
    el.shipBar.classList.toggle("hidden", !s.showShip);
    if (s.showShip) el.shipFill.style.width = clamp(s.shipHp, 0, 100) + "%";
    el.cockpitPanel.classList.toggle("hidden", s.view !== "cockpit");
    if (s.view === "cockpit") {
      el.cockAlt.textContent = String(Math.max(0, Math.round(s.altFt)));
      el.cockSpd.textContent = String(Math.round(s.speedKts));
      el.cockHdg.textContent = el.hdgVal.textContent;
      el.cockFuel.textContent = Math.round(s.fuel) + "%";
    }
    if (bannerTimer > 0) {
      bannerTimer -= s.dt;
      if (bannerTimer <= 0) hideBanner();
    }
    drawMinimap(s);
  }

  // Live minimap: fjord outline, carrier, enemy ship, bandits, ace, rings.
  function drawMinimap(s) {
    const W = 200, H = 200;
    const toMap = (x, z) => [100 + (x / 3000) * 96, 100 + (z / 3000) * 96];
    mm.fillStyle = "#0a1030";
    mm.fillRect(0, 0, W, H);
    // Fjord channel: a winding band down the map.
    mm.strokeStyle = "#1d4a6a";
    mm.lineWidth = 13;
    mm.beginPath();
    for (let z = -3000; z <= 3000; z += 300) {
      const [mx, mz] = toMap(s.centreX(z), z);
      if (z === -3000) mm.moveTo(mx, mz); else mm.lineTo(mx, mz);
    }
    mm.stroke();
    mm.strokeStyle = "#2a6a94";
    mm.lineWidth = 7;
    mm.stroke();
    // Village dot.
    const [vx, vz] = toMap(s.village.x, s.village.z);
    mm.fillStyle = "#ffd27a";
    mm.fillRect(vx - 3, vz - 3, 6, 6);
    // Rings.
    for (const r of s.rings) {
      const [rx, rz] = toMap(r.x, r.z);
      mm.strokeStyle = r.done ? "#58e07a" : "#ff9d2e";
      mm.lineWidth = 2;
      mm.beginPath(); mm.arc(rx, rz, 4, 0, Math.PI * 2); mm.stroke();
    }
    // Carrier (blue square) and enemy ship (red diamond).
    const [cx, cz] = toMap(s.carrier.x, s.carrier.z);
    mm.fillStyle = "#7fb8ff";
    mm.fillRect(cx - 4, cz - 4, 8, 8);
    if (s.shipAlive) {
      const [sx, sz] = toMap(s.shipPos.x, s.shipPos.z);
      mm.fillStyle = "#ff5a3c";
      mm.beginPath();
      mm.moveTo(sx, sz - 5); mm.lineTo(sx + 5, sz); mm.lineTo(sx, sz + 5); mm.lineTo(sx - 5, sz);
      mm.closePath(); mm.fill();
    }
    // Bandits (orange dots) and ace (purple star).
    for (const b of s.bandits) {
      const [bx, bz] = toMap(b.x, b.z);
      mm.fillStyle = "#ff8a2e";
      mm.beginPath(); mm.arc(bx, bz, 3, 0, Math.PI * 2); mm.fill();
    }
    if (s.acePos) {
      const [ax, az] = toMap(s.acePos.x, s.acePos.z);
      mm.fillStyle = "#c9a7ff";
      mm.beginPath(); mm.arc(ax, az, 4.5, 0, Math.PI * 2); mm.fill();
    }
    // Player: white triangle pointing along the heading.
    const [px, pz] = toMap(s.playerPos.x, s.playerPos.z);
    const a = s.headingRad;
    mm.fillStyle = "#ffffff";
    mm.beginPath();
    mm.moveTo(px + Math.sin(a) * 7, pz - Math.cos(a) * 7);
    mm.lineTo(px + Math.sin(a + 2.5) * 5, pz - Math.cos(a + 2.5) * 5);
    mm.lineTo(px + Math.sin(a - 2.5) * 5, pz - Math.cos(a - 2.5) * 5);
    mm.closePath(); mm.fill();
    // North marker.
    mm.fillStyle = "#9fb6dd";
    mm.font = "bold 10px Arial";
    mm.fillText("N", 186, 14);
  }

  function flashDamage() {
    el.damageFlash.style.boxShadow = "inset 0 0 120px rgba(255,40,20,0.55)";
    setTimeout(() => { el.damageFlash.style.boxShadow = "inset 0 0 120px rgba(255,40,20,0)"; }, 140);
  }

  return { setMission, setObjective, setCarrierHp, update, showBanner, hideBanner, flashDamage };
}

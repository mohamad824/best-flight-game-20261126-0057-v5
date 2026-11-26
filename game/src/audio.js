// audio.js — procedural sound, no audio files: a propeller engine drone
// whose pitch follows throttle and prop RPM, gun pops, missile whooshes,
// explosions, lock beeps and the ring chime. Starts on the first keypress.
export function buildAudio() {
  let ctx = null;
  let master = null;
  let engineOsc = null;
  let engineOsc2 = null;
  let engineGain = null;
  let muted = false;
  let started = false;

  function ensure() {
    if (ctx) return;
    try {
      const AC = window.AudioContext || window.webkitAudioContext;
      ctx = new AC();
      master = ctx.createGain();
      master.gain.value = 0.5;
      master.connect(ctx.destination);
      // Engine: two detuned saws through a lowpass — a prop drone, not a jet.
      engineOsc = ctx.createOscillator();
      engineOsc.type = "sawtooth";
      engineOsc.frequency.value = 55;
      engineOsc2 = ctx.createOscillator();
      engineOsc2.type = "square";
      engineOsc2.frequency.value = 28;
      const filter = ctx.createBiquadFilter();
      filter.type = "lowpass";
      filter.frequency.value = 320;
      engineGain = ctx.createGain();
      engineGain.gain.value = 0;
      engineOsc.connect(filter);
      engineOsc2.connect(filter);
      filter.connect(engineGain);
      engineGain.connect(master);
      engineOsc.start();
      engineOsc2.start();
      started = true;
    } catch (e) {
      ctx = null;
    }
  }

  function setEngine(throttle, speed01, airborne) {
    if (!ctx || muted) return;
    const t = ctx.currentTime;
    const rpm = 40 + throttle * 55 + speed01 * 25;
    engineOsc.frequency.setTargetAtTime(rpm, t, 0.1);
    engineOsc2.frequency.setTargetAtTime(rpm * 0.5 + 3, t, 0.1);
    engineGain.gain.setTargetAtTime(airborne ? 0.05 + throttle * 0.075 : 0.03 + throttle * 0.05, t, 0.15);
  }

  function blip(freq, dur, type, vol, slideTo) {
    if (!ctx || muted) return;
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.type = type || "sine";
    o.frequency.value = freq;
    if (slideTo) o.frequency.exponentialRampToValueAtTime(slideTo, ctx.currentTime + dur);
    g.gain.setValueAtTime(vol || 0.2, ctx.currentTime);
    g.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + dur);
    o.connect(g); g.connect(master);
    o.start(); o.stop(ctx.currentTime + dur + 0.02);
  }

  function noiseBurst(dur, vol, lowpass) {
    if (!ctx || muted) return;
    const len = Math.floor(ctx.sampleRate * dur);
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < len; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / len);
    const src = ctx.createBufferSource();
    src.buffer = buf;
    const f = ctx.createBiquadFilter();
    f.type = "lowpass";
    f.frequency.value = lowpass || 1200;
    const g = ctx.createGain();
    g.gain.value = vol || 0.3;
    src.connect(f); f.connect(g); g.connect(master);
    src.start();
  }

  return {
    ensure,
    get started() { return started; },
    setEngine,
    gun() { noiseBurst(0.09, 0.16, 2400); },
    missile() { noiseBurst(0.5, 0.2, 900); blip(300, 0.5, "sawtooth", 0.08, 900); },
    explosion(big) { noiseBurst(big ? 0.9 : 0.5, big ? 0.5 : 0.3, 500); blip(90, big ? 0.8 : 0.4, "sine", 0.35, 30); },
    ring() { blip(880, 0.18, "sine", 0.25); setTimeout(() => blip(1320, 0.3, "sine", 0.22), 90); },
    lock() { blip(1200, 0.09, "square", 0.12); },
    warn() { blip(440, 0.25, "square", 0.14, 330); },
    click() { blip(660, 0.06, "sine", 0.12); },
    toggleMute() {
      muted = !muted;
      if (master) master.gain.value = muted ? 0 : 0.5;
      return muted;
    },
  };
}

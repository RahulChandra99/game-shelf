// Plastic game-case sounds, synthesized live with Web Audio (no audio files).
// window.sfx.pick() / flip() / play() / land(), plus sfx.enabled (saved per machine).
(() => {
  const KEY = 'gameShelf.sounds';
  let ctx = null, master = null, noise = null;

  let enabled = true;
  try { enabled = localStorage.getItem(KEY) !== 'off'; } catch { /* ignore */ }

  function init() {
    if (ctx) return ctx.state === 'suspended' ? ctx.resume().then(() => true) : true;
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return false;
    ctx = new AC();
    master = ctx.createGain();
    master.gain.value = 0.7;
    // gentle compression so stacked clicks never clip
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -14; comp.ratio.value = 4;
    master.connect(comp).connect(ctx.destination);
    noise = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
    const d = noise.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    return true;
  }

  const rand = (a, b) => a + Math.random() * (b - a);

  // Filtered noise with a fast attack and exponential decay.
  function burst(t, { dur, type = 'bandpass', freq, freqEnd, q = 1, gain, attack = 0.002, out }) {
    const src = ctx.createBufferSource();
    src.buffer = noise;
    const f = ctx.createBiquadFilter();
    f.type = type; f.Q.value = q;
    f.frequency.setValueAtTime(freq, t);
    if (freqEnd) f.frequency.exponentialRampToValueAtTime(freqEnd, t + dur);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(gain, t + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    src.connect(f).connect(g).connect(out || master);
    src.start(t, Math.random() * 0.5, dur + 0.05);
  }

  // A short resonant "tock" from the plastic body.
  function tone(t, { freq, dur, gain, type = 'sine', freqEnd, out, attack = 0.002 }) {
    const o = ctx.createOscillator();
    o.type = type;
    o.frequency.setValueAtTime(freq, t);
    if (freqEnd) o.frequency.exponentialRampToValueAtTime(freqEnd, t + dur);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(gain, t + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g).connect(out || master);
    o.start(t); o.stop(t + dur + 0.02);
  }

  // One plastic click: bright tick + a little body resonance.
  function click(t, gain = 0.5, bright = 3200) {
    burst(t, { dur: rand(0.006, 0.014), type: 'highpass', freq: bright * rand(0.8, 1.3), q: 0.7, gain });
    tone(t, { freq: rand(900, 1500), dur: rand(0.02, 0.035), gain: gain * 0.25, type: 'triangle' });
  }

  // Many tiny random clicks: the creak of a flexing case.
  function crackle(t, dur, count, gain) {
    for (let i = 0; i < count; i++) {
      const at = t + Math.pow(Math.random(), 0.8) * dur;
      burst(at, { dur: rand(0.003, 0.009), type: 'bandpass', freq: rand(2200, 7000), q: rand(2, 6), gain: gain * rand(0.3, 1) });
    }
  }

  // A stereo output placed left/right (-1 … 1), feeding the master bus.
  function panned(pan = 0) {
    const out = ctx.createGain();
    if (ctx.createStereoPanner) {
      const p = ctx.createStereoPanner();
      p.pan.value = Math.max(-0.7, Math.min(0.7, pan * 0.7));
      out.connect(p).connect(master);
    } else {
      out.connect(master);
    }
    return out;
  }

  let lastHover = 0;

  const sounds = {
    // ASMR-style lift: a close, soft fingertip tap on the case, a warm low "thock" from the
    // plastic body, a gentle micro-crinkle and an airy slide, placed in stereo where the game sits.
    // pan: -1 (left of screen) … 1 (right).
    hover(pan = 0) {
      const now = ctx.currentTime;
      if (now - lastHover < 0.07) return; // sweeping across a shelf shouldn't machine-gun
      lastHover = now;
      const t = now + 0.005;
      const pitch = rand(0.9, 1.12);
      const out = panned(pan);

      // soft tap: rounded, mid-range rather than a bright tick
      burst(t, { dur: 0.022, type: 'bandpass', freq: 2300 * pitch, q: 1.1, gain: 0.26, attack: 0.0015, out });
      // warm body "thock"
      tone(t, { freq: 520 * pitch, freqEnd: 360 * pitch, dur: 0.075, gain: 0.11, out });
      tone(t, { freq: 1040 * pitch, freqEnd: 900 * pitch, dur: 0.035, gain: 0.03, type: 'triangle', out });
      // micro-crinkle, like a fingertip over textured plastic
      for (let i = 0; i < 5; i++) {
        burst(t + 0.012 + Math.random() * 0.07, {
          dur: rand(0.004, 0.008), type: 'bandpass', freq: rand(3000, 6500), q: rand(3, 6), gain: rand(0.035, 0.075), out,
        });
      }
      // airy slide as it lifts
      burst(t + 0.01, { dur: 0.14, type: 'bandpass', freq: 900 * pitch, freqEnd: 1900 * pitch, q: 1.3, gain: 0.07, attack: 0.035, out });
    },
    // Welcome screen, timed to its animation: three cases set down (0.1 / 0.22 / 0.34 s), the
    // shelf light flickers on (~0.85 s), then a warm chord chime over a soft room swell (~1 s).
    welcome() {
      const t0 = ctx.currentTime + 0.05;
      burst(t0, { dur: 2.2, type: 'lowpass', freq: 160, freqEnd: 1000, q: 0.5, gain: 0.05, attack: 0.7 });
      [[0.1, -0.35], [0.22, 0], [0.34, 0.35]].forEach(([at, pan]) => {
        const out = panned(pan), t = t0 + at, p = rand(0.95, 1.08);
        tone(t + 0.12, { freq: 240 * p, freqEnd: 150 * p, dur: 0.08, gain: 0.07, out });
        burst(t + 0.12, { dur: 0.016, type: 'bandpass', freq: 2300 * p, q: 1.2, gain: 0.1, out });
      });
      // shelf light: a couple of tiny electric ticks and a soft hum that fades
      const led = t0 + 0.85;
      [0, 0.06, 0.11].forEach((dt) => burst(led + dt, { dur: 0.006, type: 'highpass', freq: 5000, gain: 0.05 }));
      tone(led, { freq: 120, dur: 0.9, gain: 0.018, attack: 0.08 });
      tone(led, { freq: 240, dur: 0.7, gain: 0.008, attack: 0.08 });
      // warm chime: E major arpeggio, bell-like, spread across the stereo field, over a low pad
      const chime = t0 + 1.0;
      [[659.25, -0.4], [830.61, -0.13], [987.77, 0.13], [1318.51, 0.4]].forEach(([f, pan], i) => {
        const out = panned(pan), t = chime + i * 0.09;
        tone(t, { freq: f, dur: 1.5, gain: 0.055, attack: 0.006, out });
        tone(t, { freq: f * 2.01, dur: 0.5, gain: 0.012, type: 'triangle', attack: 0.004, out });
      });
      tone(chime - 0.1, { freq: 164.81, dur: 2.3, gain: 0.035, attack: 0.5 });
      tone(chime - 0.1, { freq: 247.2, dur: 2.1, gain: 0.025, attack: 0.55 });
    },
    // The shelves filling: every case landing on the board as it drops in.
    // drops: [{ delay (seconds from now), pan (-1 … 1) }], one per case.
    shelfIn(drops = []) {
      const t0 = ctx.currentTime + 0.05;
      for (const d of drops.slice(0, 60)) {
        const t = t0 + d.delay;
        const out = panned(d.pan);
        const pitch = rand(0.88, 1.15);
        tone(t, { freq: 230 * pitch, freqEnd: 140 * pitch, dur: 0.08, gain: 0.08, out });      // soft thud on the wood
        burst(t, { dur: 0.016, type: 'bandpass', freq: 2200 * pitch, q: 1.2, gain: rand(0.08, 0.13), out }); // plastic clack
        burst(t + rand(0.025, 0.04), { dur: 0.008, type: 'bandpass', freq: 3200 * pitch, q: 2, gain: 0.03, out }); // tiny settle
      }
    },
    // Sliding the case out from between its neighbours and gripping it.
    pick() {
      const t = ctx.currentTime + 0.01;
      click(t, 0.45, 2600);
      burst(t, { dur: 0.2, type: 'bandpass', freq: 700, freqEnd: 2600, q: 1.4, gain: 0.12, attack: 0.03 });
      crackle(t + 0.03, 0.26, 10, 0.32);
    },
    // Turning the case over: air movement + the case flexing in the hand.
    flip() {
      const t = ctx.currentTime + 0.01;
      burst(t, { dur: 0.42, type: 'lowpass', freq: 300, freqEnd: 1600, q: 0.6, gain: 0.1, attack: 0.12 });
      crackle(t + 0.04, 0.36, 15, 0.28);
      click(t + 0.44, 0.22, 3600);
    },
    // Case snapping open, then the disc popping off the hub.
    play() {
      const t = ctx.currentTime + 0.01;
      click(t, 0.75, 2200);
      click(t + 0.018, 0.45, 3000);
      tone(t, { freq: 420, freqEnd: 260, dur: 0.07, gain: 0.18 });
      crackle(t + 0.03, 0.12, 6, 0.25);
      const pop = t + 0.28;
      click(pop, 0.55, 5200);
      tone(pop, { freq: 2900, freqEnd: 2500, dur: 0.09, gain: 0.08 });
      burst(pop + 0.01, { dur: 0.05, type: 'bandpass', freq: 5200, q: 3, gain: 0.12 });
    },
    // Setting the case back down on the shelf.
    land() {
      const t = ctx.currentTime + 0.01;
      tone(t, { freq: 150, freqEnd: 90, dur: 0.09, gain: 0.3 });
      click(t, 0.35, 1800);
      click(t + 0.028, 0.18, 2400);
    },
  };

  const played = {};
  window.sfx = {
    get state() { return ctx ? ctx.state : 'idle'; },
    get played() { return { ...played }; }, // how many times each sound ran (for the self-test)
    get enabled() { return enabled; },
    set enabled(v) {
      enabled = !!v;
      try { localStorage.setItem(KEY, enabled ? 'on' : 'off'); } catch { /* ignore */ }
    },
  };
  for (const [name, fn] of Object.entries(sounds)) {
    window.sfx[name] = (...args) => {
      if (!enabled) return;
      try {
        const run = () => { fn(...args); played[name] = (played[name] || 0) + 1; };
        const ok = init();
        if (ok instanceof Promise) ok.then(run).catch(() => {});
        else if (ok) run();
      } catch { /* audio is a nice-to-have */ }
    };
  }
})();

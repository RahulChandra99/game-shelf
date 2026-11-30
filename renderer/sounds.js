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
  let hoverStyle = 'shelf';

  // Hover sound styles (right-click the shelf → Hover sound).
  const HOVER = {
    // the case-on-wood clack from the shelf filling at start-up, a little louder
    shelf: (t, pan) => landing(t, pan, 1.35),
    // exactly the start-up clack
    'shelf-quiet': (t, pan) => landing(t, pan, 1),
    // soft fingertip tap, warm plastic "thock", micro-crinkle and an airy slide
    asmr: (t, pan) => {
      const pitch = rand(0.9, 1.12), out = panned(pan);
      burst(t, { dur: 0.022, type: 'bandpass', freq: 2300 * pitch, q: 1.1, gain: 0.26, attack: 0.0015, out });
      tone(t, { freq: 520 * pitch, freqEnd: 360 * pitch, dur: 0.075, gain: 0.11, out });
      tone(t, { freq: 1040 * pitch, freqEnd: 900 * pitch, dur: 0.035, gain: 0.03, type: 'triangle', out });
      for (let i = 0; i < 5; i++) {
        burst(t + 0.012 + Math.random() * 0.07, { dur: rand(0.004, 0.008), type: 'bandpass', freq: rand(3000, 6500), q: rand(3, 6), gain: rand(0.035, 0.075), out });
      }
      burst(t + 0.01, { dur: 0.14, type: 'bandpass', freq: 900 * pitch, freqEnd: 1900 * pitch, q: 1.3, gain: 0.07, attack: 0.035, out });
    },
    // console menu tick: a tiny, precise UI blip, the same every time
    tick: (t, pan) => {
      const out = panned(pan);
      tone(t, { freq: 1850, dur: 0.03, gain: 0.07, attack: 0.001, out });
      burst(t, { dur: 0.005, type: 'highpass', freq: 6500, q: 0.7, gain: 0.05, out });
    },
    // dashboard focus: a soft airy lift with a muted tone, like moving between tiles
    focus: (t, pan) => {
      const out = panned(pan);
      burst(t, { dur: 0.1, type: 'bandpass', freq: 1300, freqEnd: 3000, q: 0.9, gain: 0.05, attack: 0.025, out });
      tone(t, { freq: 880, freqEnd: 1320, dur: 0.075, gain: 0.03, attack: 0.012, out });
      tone(t, { freq: 220, dur: 0.05, gain: 0.035, out });
    },
    // haptic thump: a tight, deep tap, like a controller rumble pulse
    haptic: (t, pan) => {
      const out = panned(pan);
      tone(t, { freq: 98, freqEnd: 55, dur: 0.09, gain: 0.26, out });
      tone(t, { freq: 196, freqEnd: 120, dur: 0.04, gain: 0.05, type: 'triangle', out });
      burst(t, { dur: 0.018, type: 'lowpass', freq: 450, q: 0.7, gain: 0.08, out });
    },
    // glass ping: a clean, high, short tone with a faint echo
    glass: (t, pan) => {
      const out = panned(pan);
      tone(t, { freq: 2093, dur: 0.16, gain: 0.034, attack: 0.002, out });
      tone(t, { freq: 3136, dur: 0.07, gain: 0.01, attack: 0.002, out });
      tone(t + 0.065, { freq: 2093, dur: 0.12, gain: 0.011, attack: 0.002, out });
    },
    // cinematic swish: a short rising air movement over a low sub
    swish: (t, pan) => {
      const out = panned(pan);
      burst(t, { dur: 0.17, type: 'bandpass', freq: 500, freqEnd: 4200, q: 0.8, gain: 0.06, attack: 0.06, out });
      tone(t, { freq: 62, dur: 0.13, gain: 0.05, attack: 0.02, out });
    },
    off: () => {},
  };

  // One case landing on the wooden shelf: a soft thud, a plastic clack and a tiny settle.
  function landing(t, pan, boost = 1) {
    const out = panned(pan);
    const pitch = rand(0.88, 1.15);
    tone(t, { freq: 230 * pitch, freqEnd: 140 * pitch, dur: 0.08, gain: 0.08 * boost, out });
    burst(t, { dur: 0.016, type: 'bandpass', freq: 2200 * pitch, q: 1.2, gain: rand(0.08, 0.13) * boost, out });
    burst(t + rand(0.025, 0.04), { dur: 0.008, type: 'bandpass', freq: 3200 * pitch, q: 2, gain: 0.03 * boost, out });
  }

  const sounds = {
    // Hover: the same case-on-wood clack as the shelf filling up at start-up, placed in stereo
    // where the game sits. pan: -1 (left of screen) … 1 (right).
    hover(pan = 0) {
      const now = ctx.currentTime;
      if (now - lastHover < 0.07) return; // sweeping across a shelf shouldn't machine-gun
      lastHover = now;
      (HOVER[hoverStyle] || HOVER.shelf)(now + 0.005, pan);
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
    // 90s Game Store start-up: a quiet street at night, then the lightbox sign's tubes tick and hum on
    // (timed to the .sh-sign animation: ~0.45 s, 0.62 s, on for good at ~0.85 s).
    shopFront() {
      const t0 = ctx.currentTime + 0.05;
      burst(t0, { dur: 3.2, type: 'lowpass', freq: 220, q: 0.4, gain: 0.05, attack: 0.6 }); // distant traffic
      [[0.45, 0.1], [0.62, 0.08], [0.85, 1.9]].forEach(([at, dur]) => {
        const t = t0 + at;
        burst(t, { dur: 0.008, type: 'highpass', freq: 4500, gain: 0.09 });
        tone(t, { freq: 100, dur, gain: 0.02, type: 'sawtooth', attack: 0.004 });
        tone(t, { freq: 200, dur, gain: 0.008, type: 'square', attack: 0.004 });
      });
    },
    // The padlock comes off, then the steel shutter rattles up into its box and clunks at the top.
    shutter() {
      const t = ctx.currentTime + 0.02;
      click(t, 0.5, 3800);
      tone(t, { freq: 2350, dur: 0.12, gain: 0.05, type: 'triangle' });
      click(t + 0.13, 0.4, 3200);
      burst(t + 0.15, { dur: 0.2, type: 'bandpass', freq: 1800, q: 2, gain: 0.06 }); // chain off
      const up = t + 0.38, len = 1.7;
      burst(up, { dur: 0.16, type: 'lowpass', freq: 420, gain: 0.28 }); // the first heave
      tone(up, { freq: 75, freqEnd: 55, dur: 0.18, gain: 0.16 });
      burst(up, { dur: len, type: 'lowpass', freq: 260, freqEnd: 180, q: 0.6, gain: 0.13, attack: 0.15 }); // rumble
      // each slat clacking over the roller: slow at first, quick in the middle, easing at the top
      for (let x = 0.03; x < 1; x += 0.0) {
        const at = up + x * len;
        burst(at, { dur: 0.028, type: 'bandpass', freq: rand(1700, 3200), q: 3, gain: rand(0.04, 0.07) });
        tone(at, { freq: rand(150, 210), dur: 0.035, gain: 0.03 });
        x += 0.012 + 0.03 * Math.abs(x - 0.45);
      }
      tone(up + len, { freq: 62, freqEnd: 44, dur: 0.32, gain: 0.2 }); // clunk into the box
      burst(up + len, { dur: 0.22, type: 'lowpass', freq: 320, gain: 0.22 });
    },
    // Closing up: the shutter pulled down, slats clacking faster, a bang on the ground, then the padlock.
    shutterDown() {
      const t = ctx.currentTime + 0.02, len = 1.3;
      burst(t, { dur: 0.14, type: 'lowpass', freq: 380, gain: 0.2 }); // the tug
      burst(t, { dur: len, type: 'lowpass', freq: 200, freqEnd: 280, q: 0.6, gain: 0.12, attack: 0.1 }); // rumble
      for (let x = 0.03; x < 1; x += 0.0) {
        const at = t + x * len;
        burst(at, { dur: 0.026, type: 'bandpass', freq: rand(1700, 3200), q: 3, gain: rand(0.04, 0.07) });
        tone(at, { freq: rand(150, 210), dur: 0.035, gain: 0.03 });
        x += 0.012 + 0.035 * (1 - x) * (1 - x);
      }
      const hit = t + len;
      tone(hit, { freq: 70, freqEnd: 40, dur: 0.38, gain: 0.26 }); // the bottom bar hits the ground
      burst(hit, { dur: 0.3, type: 'lowpass', freq: 520, gain: 0.3 });
      burst(hit + 0.02, { dur: 0.5, type: 'bandpass', freq: 1400, q: 4, gain: 0.04, attack: 0.01 }); // steel ringing
      click(hit + 0.42, 0.45, 3000); // padlock on
      click(hit + 0.5, 0.55, 3800);
    },
    // The shelves filling: every case landing on the board as it drops in.
    // drops: [{ delay (seconds from now), pan (-1 … 1) }], one per case.
    shelfIn(drops = []) {
      const t0 = ctx.currentTime + 0.05;
      for (const d of drops.slice(0, 60)) landing(t0 + d.delay, d.pan);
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
    // The disc spinning up in the drive: a rising, airy whir.
    spin() {
      const t = ctx.currentTime + 0.01;
      burst(t, { dur: 2.3, type: 'bandpass', freq: 260, freqEnd: 1400, q: 1.1, gain: 0.045, attack: 0.5 });
      tone(t, { freq: 70, freqEnd: 190, dur: 2.2, gain: 0.025, attack: 0.4 });
      tone(t + 0.2, { freq: 140, freqEnd: 380, dur: 1.9, gain: 0.008, type: 'triangle', attack: 0.4 });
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
    get hoverStyle() { return hoverStyle; },
    set hoverStyle(v) { hoverStyle = HOVER[v] ? v : 'shelf'; },
    // play the current hover sound now (menu preview), ignoring the sweep limiter
    previewHover() { lastHover = 0; window.sfx.hover(0); },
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

'use strict';
// Tanıtım müziği: tamamen kodla sentezlenir (telif sorunu yok). 120 BPM, Re majör, D–A–Bm–G.
// renderMusic(seconds) -> AudioBuffer (48 kHz, stereo). encoder.html içinde çağrılır.
window.renderMusic = async function renderMusic(seconds) {
  const SR = 48000;
  const ctx = new OfflineAudioContext(2, Math.ceil(seconds * SR), SR);
  const BEAT = 0.5, BAR = 2;
  const DRUMS_FROM = 4, END_HIT = 28; // sn
  const hz = (m) => 440 * Math.pow(2, (m - 69) / 12);
  const CHORDS = [
    { pad: [62, 66, 69], bass: 38 }, // D
    { pad: [61, 64, 69], bass: 33 }, // A
    { pad: [62, 66, 71], bass: 35 }, // Bm
    { pad: [62, 67, 71], bass: 31 }  // G
  ];

  // Ana çıkış: hafif sıkıştırma + açılış/kapanış
  const master = ctx.createGain();
  const comp = ctx.createDynamicsCompressor();
  comp.threshold.value = -14; comp.ratio.value = 4; comp.attack.value = 0.005; comp.release.value = 0.15;
  master.connect(comp).connect(ctx.destination);
  master.gain.setValueAtTime(0, 0);
  master.gain.linearRampToValueAtTime(0.85, 0.08);
  master.gain.setValueAtTime(0.85, seconds - 1.5);
  master.gain.linearRampToValueAtTime(0, seconds - 0.02);

  // Yankı (noktalı sekizlik) — arpej için
  const delay = ctx.createDelay(1); delay.delayTime.value = 0.375;
  const fb = ctx.createGain(); fb.gain.value = 0.35;
  const wet = ctx.createGain(); wet.gain.value = 0.3;
  delay.connect(fb).connect(delay); delay.connect(wet).connect(master);

  // Gürültü kaynağı (zil, alkış, yükseliş)
  const nbuf = ctx.createBuffer(1, SR * 2, SR);
  const nd = nbuf.getChannelData(0);
  let seed = 12345;
  for (let i = 0; i < nd.length; i++) { seed = (seed * 1664525 + 1013904223) >>> 0; nd[i] = seed / 2147483648 - 1; }
  const noise = (t, dur, type, freq, gain, pan = 0, q = 1) => {
    const s = ctx.createBufferSource(); s.buffer = nbuf; s.loop = true;
    const f = ctx.createBiquadFilter(); f.type = type; f.frequency.value = freq; f.Q.value = q;
    const g = ctx.createGain(); g.gain.setValueAtTime(gain, t); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    const p = ctx.createStereoPanner(); p.pan.value = pan;
    s.connect(f).connect(g).connect(p).connect(master);
    s.start(t, (t * 0.37) % 1.5); s.stop(t + dur + 0.02);
    return f;
  };
  const tone = (t, dur, type, freq, gain, { attack = 0.005, pan = 0, cutoff = 0, send = 0 } = {}) => {
    const o = ctx.createOscillator(); o.type = type; o.frequency.value = freq;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(gain, t + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    let node = o;
    if (cutoff) { const f = ctx.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = cutoff; node = o.connect(f); }
    const p = ctx.createStereoPanner(); p.pan.value = pan;
    node.connect(g).connect(p).connect(master);
    if (send) { const s = ctx.createGain(); s.gain.value = send; g.connect(s).connect(delay); }
    o.start(t); o.stop(t + dur + 0.02);
  };

  const bars = Math.ceil(END_HIT / BAR);
  for (let b = 0; b < bars; b++) {
    const t0 = b * BAR;
    const ch = CHORDS[b % 4];
    const full = t0 >= DRUMS_FROM;

    // Ped: yumuşak testere dişi üçlü
    ch.pad.forEach((m, i) => {
      for (const det of [-6, 6]) {
        const o = ctx.createOscillator(); o.type = 'sawtooth'; o.frequency.value = hz(m); o.detune.value = det;
        const f = ctx.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = full ? 1500 : 900;
        const g = ctx.createGain();
        g.gain.setValueAtTime(0.0001, t0);
        g.gain.linearRampToValueAtTime(0.028, t0 + 0.25);
        g.gain.setValueAtTime(0.028, t0 + BAR - 0.25);
        g.gain.linearRampToValueAtTime(0.0001, t0 + BAR + 0.05);
        const p = ctx.createStereoPanner(); p.pan.value = (i - 1) * 0.5;
        o.connect(f).connect(g).connect(p).connect(master);
        o.start(t0); o.stop(t0 + BAR + 0.1);
      }
    });

    // Arpej: girişte dörtlük, sonra sekizlik
    const tones = [ch.pad[0], ch.pad[1], ch.pad[2], ch.pad[0] + 12];
    const pat = [0, 2, 1, 2, 3, 2, 1, 2];
    const step = full ? 0.25 : 0.5;
    for (let i = 0; i < BAR / step; i++) {
      const m = tones[pat[i % pat.length]] + 12;
      tone(t0 + i * step, 0.22, 'triangle', hz(m), full ? 0.085 : 0.06, { pan: i % 2 ? 0.35 : -0.35, send: 0.6 });
      tone(t0 + i * step, 0.12, 'square', hz(m), 0.012, { cutoff: 3000 });
    }

    if (!full) continue;

    // Bas: sekizlik kök ses
    for (let i = 0; i < 8; i++) {
      const t = t0 + i * 0.25;
      tone(t, 0.22, 'triangle', hz(ch.bass), 0.3, { cutoff: 500 });
      tone(t, 0.2, 'sine', hz(ch.bass), 0.22);
    }
    for (let beat = 0; beat < 4; beat++) {
      const t = t0 + beat * BEAT;
      // Kick
      const o = ctx.createOscillator(); o.type = 'sine';
      o.frequency.setValueAtTime(160, t); o.frequency.exponentialRampToValueAtTime(45, t + 0.11);
      const g = ctx.createGain(); g.gain.setValueAtTime(0.9, t); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.28);
      o.connect(g).connect(master); o.start(t); o.stop(t + 0.3);
      // Alkış (2 ve 4)
      if (beat % 2 === 1) noise(t, 0.16, 'bandpass', 1700, 0.34, 0, 0.9);
      // Zil: ara vuruşlar
      noise(t + 0.25, 0.05, 'highpass', 8000, 0.11, 0.25);
      if (b % 2 === 1 && beat === 3) noise(t + 0.375, 0.04, 'highpass', 9000, 0.07, -0.25);
    }
  }

  // Yükseliş: davullar girmeden önce
  {
    const f = noise(2.4, 1.6, 'lowpass', 400, 0.0001);
    f.frequency.setValueAtTime(400, 2.4); f.frequency.exponentialRampToValueAtTime(9000, 4);
    const s = ctx.createBufferSource(); s.buffer = nbuf; s.loop = true;
    const g = ctx.createGain(); g.gain.setValueAtTime(0.0001, 2.4); g.gain.exponentialRampToValueAtTime(0.16, 3.95); g.gain.linearRampToValueAtTime(0, 4.02);
    const f2 = ctx.createBiquadFilter(); f2.type = 'bandpass'; f2.Q.value = 0.8;
    f2.frequency.setValueAtTime(500, 2.4); f2.frequency.exponentialRampToValueAtTime(7000, 4);
    s.connect(f2).connect(g).connect(master); s.start(2.4); s.stop(4.05);
  }
  // Davul girişinde ve finalde çarpma
  for (const t of [DRUMS_FROM, END_HIT]) noise(t, 1.4, 'highpass', 5000, 0.16);

  // Final: Re majör akor, uzun sönüm
  [50, 62, 66, 69, 74].forEach((m, i) => {
    tone(END_HIT, seconds - END_HIT, 'sawtooth', hz(m), 0.06, { cutoff: 2200, pan: (i - 2) * 0.3, attack: 0.01 });
    tone(END_HIT, seconds - END_HIT, 'triangle', hz(m + 12), 0.05, { send: 0.5, pan: (2 - i) * 0.3 });
  });
  tone(END_HIT, 0.5, 'sine', hz(38), 0.5);

  return ctx.startRendering();
};

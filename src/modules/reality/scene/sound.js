// Quiet original harmonics and filtered noise. No audio is started before a click.
export function soundscape() {
  const ctx = new AudioContext();
  const master = ctx.createGain(),
    base = ctx.createGain();
  master.gain.value = 0;
  master.connect(ctx.destination);
  base.gain.value = 0.14;
  base.connect(master);
  let enabled = false;
  const now = () => ctx.currentTime;
  const buf = ctx.createBuffer(2, ctx.sampleRate * 6, ctx.sampleRate);
  for (let i = 0; i < 2; i++) {
    const channel = buf.getChannelData(i);
    for (let k = 0; k < channel.length; k++) channel[k] = Math.random() * 2 - 1;
  }
  const waves = ctx.createBufferSource();
  waves.buffer = buf;
  waves.loop = true;
  const band = ctx.createBiquadFilter();
  band.type = "lowpass";
  band.frequency.value = 540;
  waves.connect(band).connect(base);
  waves.start();
  const lfo = ctx.createOscillator(),
    depth = ctx.createGain();
  lfo.frequency.value = 0.086;
  depth.gain.value = 230;
  lfo.connect(depth).connect(band.frequency);
  lfo.start();
  for (const [i, n] of [146.83, 220, 293.66, 440.3].entries()) {
    const tone = ctx.createOscillator(),
      gain = ctx.createGain(),
      mod = ctx.createOscillator(),
      amp = ctx.createGain();
    tone.frequency.value = n;
    gain.gain.value = 0.014 / (1 + 0.4 * i);
    amp.gain.value = gain.gain.value * 0.77;
    mod.frequency.value = 0.056 + 0.011 * i;
    mod.connect(amp).connect(gain.gain);
    tone.connect(gain).connect(master);
    mod.start();
    tone.start();
  }
  function chime(mode) {
    if (!enabled) return;
    const start = now();
    const n = { source: 587.32, woman: 329.63, man: 293.66, orbs: 440, lake: 220 }[mode] || 392;
    for (const i of [1, 1.5, 2, 3]) {
      const osc = ctx.createOscillator(),
        gain = ctx.createGain(),
        t = start + (i - 1) * 0.14;
      osc.frequency.value = n * i;
      gain.gain.setValueAtTime(0, t);
      gain.gain.linearRampToValueAtTime(0.042 / i, t + 0.082);
      gain.gain.exponentialRampToValueAtTime(0.00001, t + 4);
      osc.connect(gain).connect(master);
      osc.start(t);
      osc.stop(t + 4.1);
    }
  }
  let timer;
  const visibility = () => {
    if (document.hidden) ctx.suspend();
    else if (enabled) ctx.resume();
  };
  document.addEventListener("visibilitychange", visibility);
  async function toggle(mode) {
    await ctx.resume();
    if (ctx.state === "closed") return false;
    clearTimeout(timer);
    enabled = !enabled;
    master.gain.cancelScheduledValues(now());
    master.gain.setTargetAtTime(enabled ? 0.8 : 0, now(), 0.15);
    if (enabled) chime(mode);
    else
      timer = setTimeout(() => {
        if (!enabled) ctx.suspend();
      }, 850);
    return enabled;
  }
  function dispose() {
    document.removeEventListener("visibilitychange", visibility);
    clearTimeout(timer);
    enabled = false;
    ctx.close().catch(() => {});
  }
  return { toggle, chime, dispose };
}

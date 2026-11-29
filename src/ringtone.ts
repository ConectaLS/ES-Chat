// Tocar/sonhos de chamada gerados com Web Audio (sem arquivos de áudio).
// - "ringback" (saindo): tom 425 Hz em rajadas, como a operadora.
// - "ringtone" (chamando): bis bis clássico em loop até atender/recusar.

let ctx: AudioContext | null = null;
let timer: ReturnType<typeof setInterval> | null = null;
let mode: "ringback" | "ringtone" | null = null;
const activeOscillators = new Set<OscillatorNode>();

const getCtx = (): AudioContext | null => {
  try {
    if (!ctx) {
      const Ctor =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!Ctor) return null;
      ctx = new Ctor();
    }
    if (ctx.state === "suspended") void ctx.resume();
    return ctx;
  } catch {
    return null;
  }
};

const burst = (freq: number, startInMs: number, durationMs: number, gainValue = 0.07) => {
  const ac = getCtx();
  if (!ac) return;
  const osc = ac.createOscillator();
  const gain = ac.createGain();
  osc.type = "sine";
  osc.frequency.value = freq;
  const t0 = ac.currentTime + startInMs / 1000;
  const t1 = t0 + durationMs / 1000;
  gain.gain.setValueAtTime(0, t0);
  gain.gain.linearRampToValueAtTime(gainValue, t0 + 0.02);
  gain.gain.setValueAtTime(gainValue, t1 - 0.03);
  gain.gain.linearRampToValueAtTime(0, t1);
  osc.connect(gain);
  gain.connect(ac.destination);
  activeOscillators.add(osc);
  osc.onended = () => {
    activeOscillators.delete(osc);
    try {
      gain.disconnect();
    } catch {}
  };
  osc.start(t0);
  osc.stop(t1 + 0.05);
};

const clearTimer = () => {
  if (timer) {
    clearInterval(timer);
    timer = null;
  }
};

export const stopRingtones = () => {
  clearTimer();
  mode = null;
  activeOscillators.forEach((osc) => {
    try {
      osc.stop();
    } catch {}
  });
  activeOscillators.clear();
};

/** Tom de espera enquanto a outra pessoa não atende (chamada saída). */
export const startRingback = () => {
  if (mode === "ringback") return;
  stopRingtones();
  mode = "ringback";
  const tick = () => burst(425, 0, 1000);
  tick();
  timer = setInterval(tick, 3000);
};

/** Tom de chamada recebida (loop até atender, recusar ou falhar). */
export const startRingtone = () => {
  if (mode === "ringtone") return;
  stopRingtones();
  mode = "ringtone";
  const tick = () => {
    // bis bis: 440+480 Hz, duas batidas e pausa
    burst(440, 0, 400);
    burst(480, 0, 400);
    burst(440, 600, 400);
    burst(480, 600, 400);
  };
  tick();
  timer = setInterval(tick, 4000);
};

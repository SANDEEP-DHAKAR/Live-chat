let ctx: AudioContext | null = null;

function getContext(): AudioContext | null {
  try {
    ctx ??= new AudioContext();
    if (ctx.state === "suspended") void ctx.resume();
    return ctx;
  } catch {
    return null;
  }
}

function tone(freq: number, startIn: number, length: number, volume: number) {
  const audio = getContext();
  if (!audio) return;
  const start = audio.currentTime + startIn;
  const osc = audio.createOscillator();
  const gain = audio.createGain();
  osc.frequency.value = freq;
  gain.gain.setValueAtTime(0.0001, start);
  gain.gain.exponentialRampToValueAtTime(volume, start + 0.03);
  gain.gain.setValueAtTime(volume, start + length - 0.08);
  gain.gain.exponentialRampToValueAtTime(0.0001, start + length);
  osc.connect(gain).connect(audio.destination);
  osc.start(start);
  osc.stop(start + length);
}

export function playMessageSound(): void {
  tone(660, 0, 0.12, 0.04);
  tone(880, 0.08, 0.16, 0.04);
}

/** Loops a ringtone until the returned function is called. */
export function startRinging(kind: "incoming" | "outgoing"): () => void {
  const ring = () => {
    if (kind === "incoming") {
      [523, 659, 784, 659].forEach((f, i) => tone(f, i * 0.2, 0.24, 0.09));
      navigator.vibrate?.([300, 150, 300]);
    } else {
      tone(425, 0, 1, 0.03);
    }
  };
  ring();
  const timer = setInterval(ring, kind === "incoming" ? 2200 : 3500);
  return () => {
    clearInterval(timer);
    if (kind === "incoming") navigator.vibrate?.(0);
  };
}

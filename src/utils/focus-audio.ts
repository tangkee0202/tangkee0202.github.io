import type { FocusTimerOptions } from "./focus";

export function createFocusAudio() {
  let context: AudioContext | undefined;
  let source: AudioBufferSourceNode | undefined;
  let volume: GainNode | undefined;
  let activeSound: FocusTimerOptions["ambient"] = "none";
  const buffers = new Map<string, AudioBuffer>();

  async function unlock() {
    try {
      context ??= new AudioContext();
      await context.resume();
    } catch {
      return false;
    }
    return context.state === "running";
  }

  function alarm(options: FocusTimerOptions, repeats = options.alarmRepeats) {
    if (context?.state !== "running" || options.alarmVolume === 0) return;
    const pitch = { soft: 630, bell: 920, pulse: 470 }[options.alarmTone];
    const length = options.alarmTone === "bell" ? 0.44 : 0.21;
    const loudness = 0.19 * options.alarmVolume / 100;
    for (let i = 0; i < repeats; i += 1) {
      const start = context.currentTime + i * 0.68;
      const oscillator = context.createOscillator();
      const envelope = context.createGain();
      oscillator.type = options.alarmTone === "pulse" ? "triangle" : "sine";
      oscillator.frequency.value = pitch;
      envelope.gain.setValueAtTime(0.0001, start);
      envelope.gain.exponentialRampToValueAtTime(Math.max(0.0002, loudness), start + 0.018);
      envelope.gain.exponentialRampToValueAtTime(0.0001, start + length);
      oscillator.connect(envelope).connect(context.destination);
      oscillator.onended = () => { oscillator.disconnect(); envelope.disconnect(); };
      oscillator.start(start);
      oscillator.stop(start + length);
    }
  }

  function stopAmbient() {
    source?.stop();
    source?.disconnect();
    volume?.disconnect();
    source = undefined;
    volume = undefined;
    activeSound = "none";
  }

  function ambient(sound: FocusTimerOptions["ambient"], level: number) {
    if (!context || context.state !== "running" || sound === "none" || level === 0) {
      stopAmbient();
      return;
    }
    if (source && volume && sound === activeSound) {
      volume.gain.setTargetAtTime(level / 100 * 0.25, context.currentTime, 0.035);
      return;
    }
    stopAmbient();
    let buffer = buffers.get(sound);
    if (!buffer) {
      const length = context.sampleRate * 3;
      const overlap = Math.ceil(context.sampleRate * 0.03);
      buffer = context.createBuffer(1, length, context.sampleRate);
      const samples = buffer.getChannelData(0);
      let low = 0;
      for (let i = 0; i < length; i += 1) {
        const noise = Math.random() * 2 - 1;
        low += (noise - low) * (sound === "brown" ? 0.018 : 0.16);
        const edge = Math.min(1, i / overlap, (length - 1 - i) / overlap);
        samples[i] = (sound === "brown" ? low * 2.4 : (noise - low) * 0.26 + low * 0.38) * edge;
      }
      buffers.set(sound, buffer);
    }
    source = context.createBufferSource();
    volume = context.createGain();
    source.buffer = buffer;
    source.loop = true;
    volume.gain.value = level / 100 * 0.25;
    source.connect(volume).connect(context.destination);
    source.start();
    activeSound = sound;
  }

  return {
    unlock, alarm, ambient,
    get ready() { return context?.state === "running"; },
    close() {
      stopAmbient();
      void context?.close().catch(() => {});
    },
  };
}

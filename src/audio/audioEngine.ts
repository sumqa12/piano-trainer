import type { Smplr } from "smplr";

/** 音の開始・停止・音量だけを公開し、音源ライブラリへの依存をこの中に閉じ込める。 */
export interface AudioEngine {
  /** ピアノの音源を用意する。失敗したら、次に呼んだときにやり直す。 */
  load(): Promise<void>;
  /** ブラウザの制約で、クリックや打鍵の中から呼ぶ必要がある。 */
  resume(): Promise<void>;
  start(midi: number, velocity: number, options?: { delay?: number; duration?: number }): void;
  stop(midi: number): void;
  stopAll(): void;
  /** 0〜100 */
  setVolume(volume: number): void;
}

export function createAudioEngine(): AudioEngine {
  let context: AudioContext | null = null;
  let piano: Smplr | null = null;
  let loading: Promise<void> | null = null;
  let volume = 80;

  const ctx = () => {
    context ??= new AudioContext({ latencyHint: "interactive" });
    return context;
  };
  const applyVolume = () => {
    if (piano) piano.output.volume = volume * 1.27; // 音源側は 0〜127
  };

  async function loadPiano() {
    const { CacheStorage, SplendidGrandPiano } = await import("smplr");
    const next = SplendidGrandPiano(ctx(), { storage: CacheStorage("piano-samples") });
    await next.ready;
    if (next.loadProgress.loaded === 0) {
      next.dispose();
      throw new Error("ピアノの音源を取得できませんでした");
    }
    piano = next;
    applyVolume();
  }

  return {
    load() {
      loading ??= loadPiano().catch((error) => {
        loading = null;
        throw error;
      });
      return loading;
    },
    async resume() {
      if (ctx().state !== "running") await ctx().resume();
    },
    start(midi, velocity, { delay = 0, duration } = {}) {
      piano?.start({ note: midi, velocity, time: ctx().currentTime + delay, duration: duration ?? null });
    },
    stop(midi) {
      piano?.stop(midi);
    },
    stopAll() {
      piano?.stop();
    },
    setVolume(next) {
      volume = next;
      applyVolume();
    },
  };
}

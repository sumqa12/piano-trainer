import type { Smplr } from "smplr";
import { ClockSync } from "./clockSync.ts";

/** 予約した音。鳴り始める前なら取り消し、鳴っていれば止める。 */
export type CancelSound = () => void;

/** 聞こえてほしい時刻（performance.now() の時間軸）で音を頼む口。先読み再生と校正が使う。 */
export interface SoundOutput {
  /** 音声時計との対応を取り直す。予約のたびに呼ぶ。 */
  sync(): void;
  /** 今頼んだ音が、最短で何ms後に聞こえるか */
  readonly latencyMs: number;
  playNote(midi: number, velocity: number, atMs: number, durationMs: number): CancelSound;
  playClick(accent: boolean, atMs: number): CancelSound;
  stopAll(): void;
}

/** 音の開始・停止・音量だけを公開し、音源ライブラリへの依存をこの中に閉じ込める。 */
export interface AudioEngine extends SoundOutput {
  /** ピアノの音源を用意する。失敗したら、次に呼んだときにやり直す。 */
  load(): Promise<void>;
  /** ブラウザの制約で、クリックや打鍵の中から呼ぶ必要がある。時計の対応が取れるまで待つ。 */
  resume(): Promise<void>;
  /** すぐに鳴らす。仮想鍵盤用 */
  start(midi: number, velocity: number): void;
  stop(midi: number): void;
  /** 0〜100 */
  setVolume(volume: number): void;
  /** 0〜100 */
  setClickVolume(volume: number): void;
  /** 音をこの分だけ早く出す。セットアップの校正で決める。 */
  setCalibration(ms: number): void;
}

const CLICK_SECONDS = 0.05;
/** 予約が処理に間に合うようにする余裕 */
const MARGIN_MS = 5;
const SYNC_TIMEOUT_MS = 500;
const RESUME_TIMEOUT_MS = 1000;

const wait = (ms: number) => new Promise<void>((done) => setTimeout(done, ms));

export function createAudioEngine(): AudioEngine {
  let context: AudioContext | null = null;
  let clickBus: GainNode | null = null;
  let piano: Smplr | null = null;
  let loading: Promise<void> | null = null;
  let volume = 80;
  let clickVolume = 60;
  let calibration = 0;
  let nextId = 0;
  const clicks = new Set<CancelSound>();
  const clock = new ClockSync();
  const silence: CancelSound = () => {};

  const ctx = () => {
    if (!context) {
      context = new AudioContext({ latencyHint: "interactive" });
      context.addEventListener("statechange", () => clock.reset());
      clickBus = new GainNode(context, { gain: clickVolume / 100 });
      clickBus.connect(context.destination);
    }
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

  function sync() {
    if (!context || !running()) return;
    // 出力機器から今まさに出ている音の位置。出力の遅延はこの値に含まれている
    const { contextTime, performanceTime } = context.getOutputTimestamp();
    if (contextTime && performanceTime) clock.add(contextTime * 1000, performanceTime);
  }

  const running = () => context?.state === "running";

  /** 音声時計の秒。過ぎていれば、すぐ鳴る時刻にする。 */
  const contextSeconds = (atMs: number) =>
    Math.max(clock.toContextMs(atMs - calibration) / 1000, ctx().currentTime);

  return {
    load() {
      loading ??= loadPiano().catch((error) => {
        loading = null;
        throw error;
      });
      return loading;
    },
    async resume() {
      // 出力先がないと resume() が終わらないことがあるので、待ち続けない
      if (!running()) await Promise.race([ctx().resume(), wait(RESUME_TIMEOUT_MS)]);
      if (!running()) throw new Error("音を出せませんでした");
      const deadline = performance.now() + SYNC_TIMEOUT_MS;
      sync();
      while (!clock.ready && performance.now() < deadline) {
        await wait(10);
        sync();
      }
    },
    sync,
    get latencyMs() {
      if (!context || !clock.ready) return 0;
      return context.currentTime * 1000 - clock.toContextMs(performance.now()) + calibration + MARGIN_MS;
    },

    start(midi, velocity) {
      piano?.start({ note: midi, velocity, stopId: `key-${midi}` });
    },
    stop(midi) {
      piano?.stop({ stopId: `key-${midi}` });
    },

    playNote(midi, velocity, atMs, durationMs) {
      if (!piano || !running()) return silence;
      // 同じ高さの別の音まで止めないよう、1音ごとに名前を付ける
      const stopId = `note-${nextId++}`;
      return piano.start({
        note: midi,
        velocity,
        time: contextSeconds(atMs),
        duration: durationMs / 1000,
        stopId,
      });
    },
    playClick(accent, atMs) {
      if (!running()) return silence;
      const at = contextSeconds(atMs);
      const envelope = new GainNode(ctx(), { gain: 0 });
      const tone = new OscillatorNode(ctx(), { frequency: accent ? 1600 : 1000 });
      envelope.gain.setValueAtTime(accent ? 1 : 0.6, at);
      envelope.gain.exponentialRampToValueAtTime(0.001, at + CLICK_SECONDS);
      tone.connect(envelope).connect(clickBus!);
      tone.start(at);
      tone.stop(at + CLICK_SECONDS);
      const cancel = () => {
        clicks.delete(cancel);
        envelope.disconnect();
      };
      clicks.add(cancel);
      tone.onended = cancel;
      return cancel;
    },
    stopAll() {
      piano?.stop();
      for (const cancel of [...clicks]) cancel();
    },

    setVolume(next) {
      volume = next;
      applyVolume();
    },
    setClickVolume(next) {
      clickVolume = next;
      if (clickBus) clickBus.gain.value = next / 100;
    },
    setCalibration(ms) {
      calibration = ms;
    },
  };
}

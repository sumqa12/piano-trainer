import type { SoundOutput } from "../audio/audioEngine.ts";
import type { LoadedScore } from "../score/readScore.ts";
import { Playback } from "./playback.ts";
import { Transport } from "./transport.ts";

const BPM = 100;
const INTERVAL_MS = 60000 / BPM;
/** 慣れるための4回。カウントインとして鳴らし、測らない */
const WARM_UP = 4;
const MEASURED = 12;
/** 測った12回のうち、これだけ叩けていれば使う */
const MIN_TAPS = 8;
const MAX_SPREAD_MS = 60;
const START_LEAD_MS = 200;
const TICK_MS = 25;

export type CalibrationResult = { kind: "ok"; ms: number } | { kind: "few" } | { kind: "scattered" };

/** 4拍ごとに小節が変わるだけの、音のない曲 */
const CLICK_TRACK: LoadedScore = {
  timeline: {
    notes: [],
    tempos: [{ beat: 0, bpm: BPM }],
    measures: [0, 4, 8].map((beat, index) => ({ index, beat, elementId: "" })),
    endBeat: MEASURED,
  },
  chords: [],
  meters: [{ beat: 0, count: 4, unit: 4 }],
};

function quantile(sorted: number[], q: number): number {
  const at = (sorted.length - 1) * q;
  const low = Math.floor(at);
  const from = sorted[low]!;
  return from + ((sorted[low + 1] ?? from) - from) * (at - low);
}

/** クリックの時刻と打鍵の時刻から、音を早める量を決める。遅れて叩くほど、音が遅れて届いている。 */
export function evaluateTaps(clicks: number[], taps: number[]): CalibrationResult {
  const gaps = clicks
    .map((click) => taps.map((tap) => tap - click).sort((a, b) => Math.abs(a) - Math.abs(b))[0])
    .filter((gap) => gap !== undefined && Math.abs(gap) < INTERVAL_MS / 2)
    .sort((a, b) => a! - b!) as number[];
  if (gaps.length < MIN_TAPS) return { kind: "few" };
  if (quantile(gaps, 0.75) - quantile(gaps, 0.25) > MAX_SPREAD_MS) return { kind: "scattered" };
  return { kind: "ok", ms: Math.round(quantile(gaps, 0.5)) };
}

/** 練習と同じ時計と先読み再生で、メトロノームを16回鳴らす。校正値を0にしてから始める。 */
export class CalibrationRun {
  private readonly transport: Transport;
  private readonly timer: ReturnType<typeof setInterval>;
  private readonly taps: number[] = [];
  private readonly now: () => number;

  constructor(
    output: SoundOutput,
    onEnd: (result: CalibrationResult) => void,
    now = () => performance.now(),
  ) {
    this.now = now;
    this.transport = new Transport(CLICK_TRACK.timeline, now);
    const playback = new Playback(this.transport, CLICK_TRACK, output, now);
    this.transport.play({ countIn: WARM_UP, leadMs: output.latencyMs + START_LEAD_MS });
    const { ms: first } = this.transport.anchor;
    this.transport.onChange((change) => {
      if (change !== "state" || this.transport.state !== "stopped") return;
      clearInterval(this.timer);
      onEnd(
        evaluateTaps(
          Array.from({ length: MEASURED }, (_, i) => first + i * INTERVAL_MS),
          this.taps,
        ),
      );
    });
    this.timer = setInterval(() => {
      this.transport.update();
      playback.tick();
    }, TICK_MS);
  }

  tap(atMs: number): void {
    this.taps.push(atMs);
  }

  /** 残りの回数。最後の音のあとは0 */
  get remaining(): number {
    return Math.max(0, MEASURED - 1 - Math.floor(this.transport.beatAt(this.now())));
  }

  cancel(): void {
    clearInterval(this.timer);
    this.transport.pause();
  }
}

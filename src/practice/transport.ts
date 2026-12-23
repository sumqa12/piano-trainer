import { beatToMs, msToBeat } from "../core/clock.ts";
import type { Beat, Timeline } from "../core/types.ts";

export type TransportState = "stopped" | "countIn" | "playing" | "paused";
export interface LoopRange {
  from: Beat;
  to: Beat;
}

export const MIN_SPEED = 0.25;
export const MAX_SPEED = 1.5;
export const SPEED_STEP = 0.05;

/** 曲の終わりぴったりの拍を最後の小節に含めるときなどの、計算誤差の許容 */
const EPSILON = 1e-6;

/**
 * 曲の位置を決める唯一の時計。「この時刻にこの拍」という基準と速度だけを持ち、
 * 経過を足し込まない。止める、飛ぶ、速度を変えるたびに基準を取り直す。
 */
export class Transport {
  private readonly timeline: Timeline;
  private readonly now: () => number;
  private readonly listeners = new Set<() => void>();
  private current: TransportState = "stopped";
  /** anchorMs の時点で anchorBeat にいる。カウントイン中は、anchorMs が演奏を始める時刻 */
  private anchorMs = 0;
  private anchorBeat: Beat = 0;
  private rate = 1;
  private range: LoopRange | null = null;

  constructor(timeline: Timeline, now: () => number = () => performance.now()) {
    this.timeline = timeline;
    this.now = now;
  }

  get state(): TransportState {
    return this.current;
  }
  get speed(): number {
    return this.rate;
  }
  get loop(): LoopRange | null {
    return this.range;
  }
  get moving(): boolean {
    return this.current === "playing" || this.current === "countIn";
  }

  /** 状態、速度、ループ、飛んだ位置が変わったときに呼ばれる。再生で進むだけでは呼ばれない。 */
  onChange(cb: () => void): () => void {
    this.listeners.add(cb);
    return () => void this.listeners.delete(cb);
  }

  /** 任意の時刻での曲の位置。カウントイン中は開始位置より手前の拍を返す。 */
  beatAt(perfMs: number): Beat {
    if (!this.moving) return this.anchorBeat;
    const elapsed = perfMs - this.anchorMs;
    if (this.current === "countIn" && elapsed < 0) {
      return this.anchorBeat + (elapsed * this.bpmAt(this.anchorBeat)) / 60000;
    }
    const beat = msToBeat(this.timeline.tempos, this.songMs(this.anchorBeat) + elapsed, this.rate);
    const { range } = this;
    if (range && beat >= range.to && this.anchorBeat < range.to) {
      const lap = this.songMs(range.to) - this.songMs(range.from);
      const over = (this.songMs(this.anchorBeat) + elapsed - this.songMs(range.to)) % lap;
      return msToBeat(this.timeline.tempos, this.songMs(range.from) + over, this.rate);
    }
    return Math.min(beat, this.timeline.endBeat);
  }

  /** その拍が来る時刻。止まっているときは、今から再生したと仮定した時刻。 */
  perfAt(beat: Beat): number {
    const from = this.moving ? this.anchorMs : this.now();
    if (this.current === "countIn" && beat < this.anchorBeat) {
      return from - ((this.anchorBeat - beat) * 60000) / this.bpmAt(this.anchorBeat);
    }
    return from + this.songMs(beat) - this.songMs(this.anchorBeat);
  }

  /** 1小節のカウントインのあと始める。一時停止からは、直前の小節の頭に戻る。 */
  play(): void {
    if (this.moving) return;
    let start = this.anchorBeat;
    if (start >= this.timeline.endBeat - EPSILON) start = this.range?.from ?? 0;
    if (this.current === "paused") start = this.measureAt(start).beat;
    if (this.range && (start < this.range.from || start >= this.range.to)) start = this.range.from;
    this.anchorBeat = start;
    this.anchorMs = this.now() + (this.countInBeats(start) * 60000) / this.bpmAt(start);
    this.become("countIn");
  }

  pause(): void {
    if (!this.moving) return;
    // カウントインの途中なら、始めるはずだった位置に留まる
    this.anchorBeat = Math.max(this.beatAt(this.now()), this.current === "countIn" ? this.anchorBeat : 0);
    this.become("paused");
  }

  stop(): void {
    this.anchorBeat = this.range?.from ?? 0;
    this.become("stopped");
  }

  /** 再生中なら、その位置からそのまま続ける。 */
  seek(beat: Beat): void {
    this.anchorBeat = Math.min(Math.max(beat, 0), this.timeline.endBeat);
    this.anchorMs = this.now();
    if (this.current === "countIn") this.current = "playing";
    if (this.current === "paused") this.current = "stopped";
    this.emit();
  }

  /** 今の拍を保ったまま、速度だけを変える。5%刻みに丸める。 */
  setSpeed(speed: number): void {
    const steps = Math.round(Math.min(Math.max(speed, MIN_SPEED), MAX_SPEED) / SPEED_STEP);
    const next = Math.round(steps * SPEED_STEP * 100) / 100;
    if (next === this.rate) return;
    const now = this.now();
    if (this.current === "countIn" && now < this.anchorMs) {
      // 残りのカウントの拍数を保つ
      this.anchorMs = now + ((this.anchorMs - now) * this.rate) / next;
    } else if (this.moving) {
      this.anchorBeat = this.beatAt(now);
      this.anchorMs = now;
      this.current = "playing";
    }
    this.rate = next;
    this.emit();
  }

  setLoop(range: LoopRange | null): void {
    if (range && range.to - range.from < EPSILON) throw new Error("ループの範囲が空です");
    if (this.moving && this.current !== "countIn") {
      const now = this.now();
      this.anchorBeat = this.beatAt(now);
      this.anchorMs = now;
    }
    this.range = range;
    this.emit();
  }

  /** 時間で起きる状態の変化（カウントインの終わり、曲の終わり）を反映する。描画のたびに呼ぶ。 */
  update(): void {
    const now = this.now();
    if (this.current === "countIn" && now >= this.anchorMs) this.become("playing");
    if (this.current === "playing" && this.beatAt(now) >= this.timeline.endBeat - EPSILON) {
      this.anchorBeat = this.timeline.endBeat;
      this.become("stopped");
    }
  }

  /** 演奏順の小節番号（0始まり） */
  measureIndexAt(beat: Beat): number {
    const { measures } = this.timeline;
    let low = 0;
    let high = measures.length - 1;
    while (low < high) {
      const mid = Math.ceil((low + high) / 2);
      if (measures[mid]!.beat <= beat + EPSILON) low = mid;
      else high = mid - 1;
    }
    return low;
  }

  /** 再生を始める（始めた）拍。カウントインの行き先 */
  get startBeat(): Beat {
    return this.anchorBeat;
  }

  /** 速度を反映した、その拍でのBPM */
  bpmAt(beat: Beat): number {
    const { tempos } = this.timeline;
    const tempo = tempos.findLast((t) => t.beat <= beat + EPSILON) ?? tempos[0];
    return (tempo?.bpm ?? 120) * this.rate;
  }

  private measureAt(beat: Beat) {
    return this.timeline.measures[this.measureIndexAt(beat)] ?? { beat: 0 };
  }

  /** 弱起や終わりの短い小節では、次の小節の長さで数える。 */
  private countInBeats(beat: Beat): number {
    const { measures, endBeat } = this.timeline;
    const i = this.measureIndexAt(beat);
    const start = (n: number) => measures[n]?.beat ?? endBeat;
    return Math.max(start(i + 1) - start(i), start(i + 2) - start(i + 1), 1);
  }

  private songMs(beat: Beat): number {
    return beatToMs(this.timeline.tempos, beat, this.rate);
  }
  private become(state: TransportState): void {
    if (state === this.current) return;
    this.current = state;
    this.emit();
  }
  private emit(): void {
    for (const cb of [...this.listeners]) cb();
  }
}

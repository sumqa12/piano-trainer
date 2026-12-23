import { beatToMs, msToBeat } from "../core/clock.ts";
import type { Beat, Timeline } from "../core/types.ts";

export type TransportState = "stopped" | "countIn" | "playing" | "waiting" | "paused";
/**
 * jump: 位置が飛んだか止まった。鳴っている音も止める。
 * rate: 位置は続いたまま、この先の時刻だけが変わった。まだ鳴っていない予約を取り直す。
 * state: 時間どおりに進んだ結果の変化。予約はそのままでよい。
 */
export type TransportChange = "jump" | "rate" | "state";

export interface LoopRange {
  from: Beat;
  to: Beat;
}
/** ここまで来たら止まって待つ拍。laps は、ループの何周先にあるか */
export interface HoldPoint {
  beat: Beat;
  laps: number;
}
/** 続けて演奏する範囲 [from, to) と、その中の拍が来る時刻 */
export interface Span {
  from: Beat;
  to: Beat;
  msAt(beat: Beat): number;
}

export const MIN_SPEED = 0.25;
export const MAX_SPEED = 1.5;
export const SPEED_STEP = 0.05;

/** 拍の比較で許す計算誤差 */
export const BEAT_EPSILON = 1e-6;

/**
 * 曲の位置を決める唯一の時計。「この時刻にこの拍」という基準と速度だけを持ち、
 * 経過を足し込まない。止める、飛ぶ、速度を変えるたびに基準を取り直す。
 */
export class Transport {
  private readonly timeline: Timeline;
  private readonly now: () => number;
  private readonly listeners = new Set<(change: TransportChange) => void>();
  private current: TransportState = "stopped";
  /** anchorMs の時点で anchorBeat にいる。カウントイン中は、anchorMs が演奏を始める時刻 */
  private anchorMs = 0;
  private anchorBeat: Beat = 0;
  private rate = 1;
  private range: LoopRange | null = null;
  private hold: HoldPoint | null = null;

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
  /** 時間とともに位置が進んでいる */
  get moving(): boolean {
    return this.current === "playing" || this.current === "countIn";
  }
  /** 練習の途中（待っているあいだも含む） */
  get active(): boolean {
    return this.moving || this.current === "waiting";
  }
  /** カウントインが終わる時刻と拍 */
  get anchor(): { ms: number; beat: Beat } {
    return { ms: this.anchorMs, beat: this.anchorBeat };
  }

  onChange(cb: (change: TransportChange) => void): () => void {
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
    if (this.hold && perfMs >= this.holdMs()) return this.hold.beat;
    const position = this.songMs(this.anchorBeat) + elapsed;
    const lap = this.lap();
    if (lap && position >= lap.end) {
      return msToBeat(this.timeline.tempos, lap.start + ((position - lap.end) % lap.length), this.rate);
    }
    return Math.min(msToBeat(this.timeline.tempos, position, this.rate), this.timeline.endBeat);
  }

  /** 今の周でその拍が来る時刻 */
  perfAt(beat: Beat): number {
    const from = this.moving ? this.anchorMs : this.now();
    if (this.current === "countIn" && beat < this.anchorBeat) {
      return from - ((this.anchorBeat - beat) * 60000) / this.bpmAt(this.anchorBeat);
    }
    return from + this.songMs(beat) - this.songMs(this.anchorBeat);
  }

  /** 指定した時間幅に演奏する範囲。ループの折り返しで分かれ、待つ拍より先は含まない。 */
  spans(fromMs: number, toMs: number): Span[] {
    if (!this.moving) return [];
    const start = Math.max(fromMs, this.anchorMs);
    const end = Math.min(toMs, this.holdMs());
    const { tempos, endBeat } = this.timeline;
    const spans: Span[] = [];
    /** songStart から始まる一続きを、時刻 originMs に置く */
    const add = (originMs: number, songStart: number, songEnd: number) => {
      const a = Math.max(start - originMs, 0);
      const b = Math.min(end - originMs, songEnd - songStart);
      if (b <= a) return;
      spans.push({
        from: msToBeat(tempos, songStart + a, this.rate),
        to: msToBeat(tempos, songStart + b, this.rate),
        msAt: (beat) => originMs + this.songMs(beat) - songStart,
      });
    };
    const first = this.songMs(this.anchorBeat);
    const lap = this.lap();
    if (!lap) {
      add(this.anchorMs, first, this.songMs(endBeat));
      return spans;
    }
    add(this.anchorMs, first, lap.end);
    const wrapMs = this.anchorMs + lap.end - first;
    const skipped = Math.max(0, Math.floor((start - wrapMs) / lap.length));
    for (let ms = wrapMs + skipped * lap.length; ms < end; ms += lap.length) add(ms, lap.start, lap.end);
    return spans;
  }

  /** play() を呼んだときに始まる拍。一時停止からは、直前の小節の頭に戻る。 */
  get nextStart(): Beat {
    const { range } = this;
    let start = this.anchorBeat;
    if (start >= this.timeline.endBeat - BEAT_EPSILON) start = 0;
    if (this.current === "paused") start = this.timeline.measures[this.measureIndexAt(start)]?.beat ?? 0;
    return range && (start < range.from || start >= range.to) ? range.from : start;
  }

  /** leadMs は、最初のカウントの音を予約するための余裕。 */
  play({ countIn, leadMs = 0 }: { countIn: Beat; leadMs?: number }): void {
    if (this.active) return;
    this.anchorBeat = this.nextStart;
    this.anchorMs = this.now() + leadMs + (countIn * 60000) / this.bpmAt(this.anchorBeat);
    this.hold = null;
    this.current = "countIn";
    this.emit("jump");
  }

  pause(): void {
    if (!this.active) return;
    // カウントインの途中なら、始めるはずだった位置に留まる
    this.anchorBeat = Math.max(this.beatAt(this.now()), this.current === "countIn" ? this.anchorBeat : 0);
    this.halt("paused");
  }

  stop(): void {
    this.anchorBeat = this.range?.from ?? 0;
    this.halt("stopped");
  }

  /** 再生中なら、その位置からそのまま続ける。ループの外へは出ず、範囲の頭へ移る。 */
  seek(beat: Beat): void {
    const { range } = this;
    const target = Math.min(Math.max(beat, 0), this.timeline.endBeat);
    this.anchorBeat = range && (target < range.from || target >= range.to) ? range.from : target;
    this.anchorMs = this.now();
    this.hold = null;
    this.current = this.active ? "playing" : "stopped";
    this.emit("jump");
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
    } else {
      this.rebase(now);
    }
    this.rate = next;
    this.emit("rate");
  }

  /** 範囲の外にいたら、範囲の頭へ移る。 */
  setLoop(range: LoopRange | null): void {
    if (range && range.to - range.from < BEAT_EPSILON) throw new Error("ループの範囲が空です");
    const now = this.now();
    if (this.current !== "countIn") this.rebase(now);
    this.range = range;
    this.hold = null;
    if (this.current === "waiting") {
      this.current = "playing";
      this.anchorMs = now;
    }
    if (range && (this.anchorBeat < range.from || this.anchorBeat >= range.to)) this.anchorBeat = range.from;
    this.emit("jump");
  }

  /** 次に待つ拍を決める。待っていたところなら、そこから進み始める。先に update() を呼んでおく。 */
  setHold(point: HoldPoint | null): void {
    if (this.current === "waiting") {
      this.anchorMs = this.now();
      this.current = "playing";
    }
    this.hold = point;
    // 前の待つ拍で打ち切っていた予約を、その先まで取り直させる
    if (this.active) this.emit("rate");
  }

  /** 位置を変えずに、基準（anchor）を今の時刻へ取り直す。 */
  rebaseNow(): void {
    this.rebase(this.now());
  }

  get holding(): HoldPoint | null {
    return this.hold;
  }
  /** 待つ拍に着くまでの時間。待つ拍がなければ無限大 */
  msUntilHold(perfMs: number): number {
    return this.current === "waiting" ? 0 : this.holdMs() - perfMs;
  }

  /** 時間で起きる状態の変化（カウントインの終わり、待つ拍、曲の終わり）を反映する。 */
  update(): void {
    const now = this.now();
    if (this.current === "countIn" && now >= this.anchorMs) {
      this.current = "playing";
      this.emit("state");
    }
    if (this.current !== "playing") return;
    this.foldLaps(now);
    if (this.hold && now >= this.holdMs()) {
      this.anchorBeat = this.hold.beat;
      this.hold = null;
      this.current = "waiting";
      this.emit("state");
    } else if (this.beatAt(now) >= this.timeline.endBeat - BEAT_EPSILON) {
      this.anchorBeat = this.timeline.endBeat;
      this.current = "stopped";
      this.emit("state");
    }
  }

  /** 演奏順の小節番号（0始まり） */
  measureIndexAt(beat: Beat): number {
    const { measures } = this.timeline;
    let low = 0;
    let high = measures.length - 1;
    while (low < high) {
      const mid = Math.ceil((low + high) / 2);
      if (measures[mid]!.beat <= beat + BEAT_EPSILON) low = mid;
      else high = mid - 1;
    }
    return low;
  }

  /** 速度を反映した、その拍でのBPM */
  bpmAt(beat: Beat): number {
    const { tempos } = this.timeline;
    const tempo = tempos.findLast((t) => t.beat <= beat + BEAT_EPSILON) ?? tempos[0];
    return (tempo?.bpm ?? 120) * this.rate;
  }

  /** 基準を今の時刻に取り直す。位置は変わらない。 */
  private rebase(now: number): void {
    if (!this.moving) return;
    if (now < this.anchorMs) return;
    this.foldLaps(now);
    this.anchorBeat = this.beatAt(now);
    this.anchorMs = now;
    this.current = "playing";
  }

  /** ループを折り返していたら、基準を今の周の頭へ移す。 */
  private foldLaps(now: number): void {
    const lap = this.lap();
    if (!lap || !this.range) return;
    const wrapMs = this.anchorMs + lap.end - this.songMs(this.anchorBeat);
    if (now < wrapMs) return;
    const extra = Math.floor((now - wrapMs) / lap.length);
    this.anchorMs = wrapMs + extra * lap.length;
    this.anchorBeat = this.range.from;
    if (this.hold) this.hold = { beat: this.hold.beat, laps: Math.max(0, this.hold.laps - extra - 1) };
  }

  private halt(state: "paused" | "stopped"): void {
    this.hold = null;
    this.current = state;
    this.emit("jump");
  }

  /** ループの範囲を、曲頭からのミリ秒で表したもの */
  private lap(): { start: number; end: number; length: number } | null {
    if (!this.range) return null;
    const start = this.songMs(this.range.from);
    const end = this.songMs(this.range.to);
    return { start, end, length: end - start };
  }

  private holdMs(): number {
    if (!this.hold) return Number.POSITIVE_INFINITY;
    const ahead = this.hold.laps * (this.lap()?.length ?? 0);
    return this.anchorMs + this.songMs(this.hold.beat) - this.songMs(this.anchorBeat) + ahead;
  }

  private songMs(beat: Beat): number {
    return beatToMs(this.timeline.tempos, beat, this.rate);
  }
  private emit(change: TransportChange): void {
    for (const cb of [...this.listeners]) cb(change);
  }
}

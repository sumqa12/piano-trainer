import type { SoundOutput } from "../audio/audioEngine.ts";
import type { Beat, Hand } from "../core/types.ts";
import type { LoadedScore } from "../score/readScore.ts";
import { Playback } from "./playback.ts";
import { countInFor } from "./pulses.ts";
import { BEAT_EPSILON, Transport } from "./transport.ts";
import { buildGroups, WaitMode, type WaitReport } from "./waitMode.ts";

export interface PracticeOptions {
  /** flow: 一定の速度で進む / wait: 正しい音を弾くまで止まる */
  mode: "flow" | "wait";
  hands: "both" | Hand;
  /** 弾かない手をアプリが鳴らす */
  playOther: boolean;
  metronome: boolean;
  /** お手本。アプリが両手を弾き、待たない */
  demo: boolean;
}

export const DEFAULT_OPTIONS: PracticeOptions = {
  mode: "flow",
  hands: "both",
  playOther: true,
  metronome: true,
  demo: false,
};

const INITIAL_SPEED = 0.7;
const TICK_MS = 25;
/** 最初のカウントを予約する余裕。出力の遅延より長くする */
const START_LEAD_MS = 60;

/** 1曲の練習。時計、音、待つモードをつなぐ。Reactの外で動く。 */
export class PracticeSession {
  readonly transport: Transport;
  readonly score: LoadedScore;
  private readonly output: SoundOutput;
  private readonly playback: Playback;
  private range: { lowest: number; highest: number };
  private readonly now: () => number;
  private readonly listeners = new Set<() => void>();
  private wait: WaitMode | null = null;
  private settings = DEFAULT_OPTIONS;
  /** 待つモードで最後まで弾いたときの記録 */
  report: WaitReport | null = null;
  /** 直前に間違えて弾いた音 */
  lastWrong: { midi: number; atMs: number } | null = null;

  constructor(
    score: LoadedScore,
    output: SoundOutput,
    range: { lowest: number; highest: number },
    now = () => performance.now(),
  ) {
    this.score = score;
    this.output = output;
    this.range = range;
    this.now = now;
    this.transport = new Transport(score.timeline, now);
    this.transport.setSpeed(INITIAL_SPEED);
    this.playback = new Playback(this.transport, score, output, now);
    this.applyOptions();
    this.transport.onChange((change) => {
      if (change === "state") {
        if (this.transport.state === "waiting") this.wait?.arrived(this.now());
        if (this.transport.state === "stopped") this.report = this.wait?.report() ?? null;
      }
      this.emit();
    });
  }

  /** 画面を開いているあいだ動かす。戻り値を呼ぶと、音も止まる。 */
  run(): () => void {
    const timer = setInterval(() => this.tick(), TICK_MS);
    return () => {
      clearInterval(timer);
      this.transport.pause();
    };
  }

  get options(): PracticeOptions {
    return this.settings;
  }

  onChange(cb: () => void): () => void {
    this.listeners.add(cb);
    return () => void this.listeners.delete(cb);
  }

  configure(change: Partial<PracticeOptions>): void {
    this.settings = { ...this.settings, ...change };
    this.applyOptions();
    this.emit();
  }

  /** 弾ける範囲が変わったら、待つ音を選び直す。 */
  setRange(range: { lowest: number; highest: number }): void {
    if (range.lowest === this.range.lowest && range.highest === this.range.highest) return;
    this.range = range;
    this.applyOptions();
  }

  /** ピアノの音源が要るか */
  get needsPiano(): boolean {
    const { demo, hands, playOther } = this.settings;
    return demo || (hands !== "both" && playOther);
  }

  /** ループしている範囲。演奏順の小節番号で、両端を含む */
  get loop(): { from: number; to: number } | null {
    const range = this.transport.loop;
    if (!range) return null;
    const next = this.score.timeline.measures.findIndex((m) => m.beat >= range.to - BEAT_EPSILON);
    return {
      from: this.transport.measureIndexAt(range.from),
      to: (next < 0 ? this.score.timeline.measures.length : next) - 1,
    };
  }

  start(): void {
    if (this.transport.active) return;
    this.report = null;
    this.lastWrong = null;
    const start = this.transport.nextStart;
    const { beats } = countInFor(this.score, start);
    this.transport.play({ countIn: beats, leadMs: this.output.latencyMs + START_LEAD_MS });
    this.wait?.begin(start);
    this.tick();
  }

  toggle(): void {
    if (this.transport.active) this.transport.pause();
    else this.start();
  }

  seek(beat: Beat): void {
    this.report = null;
    this.transport.seek(beat);
    if (this.transport.active) this.wait?.moveTo(this.transport.anchor.beat);
  }

  /** 演奏順の小節番号で指定する（両端を含む）。null で解除 */
  setLoop(measures: { from: number; to: number } | null): void {
    const list = this.score.timeline.measures;
    const from = measures && list[measures.from];
    this.report = null;
    this.transport.setLoop(
      from ? { from: from.beat, to: list[measures.to + 1]?.beat ?? this.score.timeline.endBeat } : null,
    );
    if (this.transport.active) this.wait?.moveTo(this.transport.beatAt(this.now()));
  }

  noteOn(midi: number, atMs: number): void {
    if (!this.wait || !this.transport.active) return;
    if (this.wait.noteOn(midi, atMs) === "wrong") {
      this.lastWrong = { midi, atMs };
      this.emit();
    }
  }

  /** カウントインの残りの拍数。演奏中は null */
  countAt(nowMs: number): number | null {
    if (this.transport.state !== "countIn") return null;
    const { beat } = this.transport.anchor;
    const { step, pulses } = countInFor(this.score, beat);
    const left = Math.ceil((beat - this.transport.beatAt(nowMs)) / step - 1e-6);
    return Math.min(Math.max(left, 1), pulses.length);
  }

  private tick(): void {
    this.transport.update();
    this.playback.tick();
  }

  private applyOptions(): void {
    const { mode, hands, playOther, metronome, demo } = this.settings;
    const mine: Hand[] = hands === "both" ? ["R", "L"] : [hands];
    const other: Hand[] = hands === "both" ? [] : [hands === "R" ? "L" : "R"];
    this.playback.configure({ hands: demo ? ["R", "L"] : playOther ? other : [], metronome });

    const waits = mode === "wait" && !demo;
    this.wait = waits
      ? new WaitMode(this.transport, buildGroups(this.score.timeline, mine, this.range))
      : null;
    if (!this.transport.active) return;
    if (this.wait) this.wait.begin(Math.max(this.transport.beatAt(this.now()), 0));
    else this.transport.setHold(null);
  }

  private emit(): void {
    for (const cb of [...this.listeners]) cb();
  }
}

import type { SoundOutput } from "../audio/audioEngine.ts";
import { expectedEvents } from "../core/clock.ts";
import { SPEED_UP } from "../core/rules.ts";
import type { Beat, Hand } from "../core/types.ts";
import type { LoadedScore } from "../score/readScore.ts";
import { LiveJudge, type Mark, type TakeResult } from "./liveJudge.ts";
import { Playback } from "./playback.ts";
import { countInFor } from "./pulses.ts";
import { BEAT_EPSILON, SPEED_STEP, Transport } from "./transport.ts";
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
  /** 自動加速。ループでうまく弾けたら速度を上げる */
  speedUp: boolean;
  speedLimit: number;
}

export const DEFAULT_OPTIONS: PracticeOptions = {
  mode: "flow",
  hands: "both",
  playOther: true,
  metronome: true,
  demo: false,
  speedUp: false,
  speedLimit: 1,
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
  private readonly markListeners = new Set<(mark: Mark | null) => void>();
  private readonly takeListeners = new Set<(result: TakeResult) => void>();
  private wait: WaitMode | null = null;
  /** 流すモードで、自分が弾くときだけ */
  private judge: LiveJudge | null = null;
  private settings = DEFAULT_OPTIONS;
  private nextTake = 1;
  /** 続けてうまく弾けた周の数 */
  private streak = 0;
  /** 今の通しと、その前の通しの判定 */
  private marks: Mark[] = [];
  /** 最後まで弾いたときの採点。ループ中は出さない */
  result: TakeResult | null = null;
  /** ループで直前に終えた周の点 */
  lapScore: number | null = null;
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
    this.applyRoles();
    this.transport.onChange((change) => {
      if (change === "jump") this.judge?.cut(this.now());
      if (change === "rate") this.judge?.retime();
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

  /** 判定が1つ決まるたびに呼ぶ。null は、すべて消す合図 */
  onMark(cb: (mark: Mark | null) => void): () => void {
    this.markListeners.add(cb);
    return () => void this.markListeners.delete(cb);
  }
  /** 1回の通し（ループなら1周）を弾き終えるたびに呼ぶ。 */
  onTake(cb: (result: TakeResult) => void): () => void {
    this.takeListeners.add(cb);
    return () => void this.takeListeners.delete(cb);
  }

  configure(change: Partial<PracticeOptions>): void {
    const before = this.settings;
    const next = { ...before, ...change };
    // 弾く内容が変わらない設定では、待つモードや採点の途中経過を消さない
    const same = before.mode === next.mode && before.hands === next.hands && before.demo === next.demo;
    // 弾き終えたばかりの通しは、変える前の設定で記録する
    if (!same) this.judge?.cut(this.now());
    this.settings = next;
    if (same) this.applySound();
    else this.applyRoles();
    this.emit();
  }

  /** 今の通しの番号と、画面に残っている判定。表示を作り直したときに使う。 */
  marksAt(nowMs: number): { take: number; marks: Mark[] } {
    const take = this.takeAt(nowMs);
    const here = this.transport.measureIndexAt(this.transport.beatAt(nowMs));
    return { take, marks: this.marks.filter((m) => m.take >= take || m.measureIndex > here) };
  }
  takeAt(nowMs: number): number {
    return this.judge?.takeAt(nowMs) ?? this.nextTake - 1;
  }

  /** 弾ける範囲が変わったら、待つ音を選び直す。 */
  setRange(range: { lowest: number; highest: number }): void {
    if (range.lowest === this.range.lowest && range.highest === this.range.highest) return;
    this.range = range;
    this.applyRoles();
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

  start({ countIn = true } = {}): void {
    if (this.transport.active) return;
    this.judge?.cut(this.now());
    this.clearResults();
    this.lastWrong = null;
    this.marks = [];
    for (const cb of [...this.markListeners]) cb(null);
    const start = this.transport.nextStart;
    const beats = countIn ? countInFor(this.score, start).beats : 0;
    this.transport.play({ countIn: beats, leadMs: this.output.latencyMs + START_LEAD_MS });
    this.wait?.begin(start);
    this.judge?.begin(this.now());
    this.tick();
  }

  /** 止めて頭に戻り、結果も閉じる。 */
  stop(): void {
    this.transport.stop();
    this.clearResults();
    this.emit();
  }

  seek(beat: Beat): void {
    this.transport.seek(beat);
    this.clearResults();
    if (!this.transport.active) return;
    this.wait?.moveTo(this.transport.anchor.beat);
    this.judge?.begin(this.now());
  }

  /** 演奏順の小節番号で指定する（両端を含む）。null で解除 */
  setLoop(measures: { from: number; to: number } | null): void {
    const list = this.score.timeline.measures;
    const from = measures && list[measures.from];
    this.transport.setLoop(
      from ? { from: from.beat, to: list[measures.to + 1]?.beat ?? this.score.timeline.endBeat } : null,
    );
    this.clearResults();
    if (!this.transport.active) return;
    this.wait?.moveTo(this.transport.beatAt(this.now()));
    this.judge?.begin(this.now());
  }

  noteOn(midi: number, velocity: number, atMs: number): void {
    this.judge?.noteOn(midi, velocity, atMs);
    if (!this.wait || !this.transport.active) return;
    if (this.wait.noteOn(midi, atMs) === "wrong") {
      this.lastWrong = { midi, atMs };
      this.emit();
    }
  }

  noteOff(midi: number, atMs: number): void {
    this.judge?.noteOff(midi, atMs);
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
    this.judge?.update(this.now());
    this.playback.tick();
  }

  private applySound(): void {
    const { hands, playOther, metronome, demo } = this.settings;
    const other: Hand[] = hands === "both" ? [] : [hands === "R" ? "L" : "R"];
    this.playback.configure({ hands: demo ? ["R", "L"] : playOther ? other : [], metronome });
  }

  /** 誰がどの手を弾き、待つのか採点するのかを決め直す。 */
  private applyRoles(): void {
    this.applySound();
    const { mode, hands, demo } = this.settings;
    const mine: Hand[] = hands === "both" ? ["R", "L"] : [hands];
    this.judge?.cut(this.now());
    this.judge =
      mode === "flow" && !demo
        ? new LiveJudge(this.transport, this.score.timeline, this.playable(mine), {
            onMark: (mark) => this.marked(mark),
            onTake: (result) => this.took(result),
            firstTake: this.nextTake,
          })
        : null;

    const waits = mode === "wait" && !demo;
    this.wait = waits
      ? new WaitMode(this.transport, buildGroups(this.score.timeline, mine, this.range))
      : null;
    if (!this.transport.active) return;
    if (this.wait) this.wait.begin(Math.max(this.transport.beatAt(this.now()), 0));
    else this.transport.setHold(null);
    // 止まらずに設定だけ変えたときは、今の位置から先を採点する
    if (this.transport.state === "playing") this.transport.rebaseNow();
    this.judge?.begin(this.now());
  }

  /** 鍵盤の範囲を外れて弾けない音は、採点しない。 */
  private playable(hands: Hand[]) {
    const { lowest, highest } = this.range;
    return expectedEvents(this.score.timeline, hands).filter((e) => e.midi >= lowest && e.midi <= highest);
  }

  private marked(mark: Mark): void {
    this.nextTake = Math.max(this.nextTake, mark.take + 1);
    this.marks = this.marks.filter((m) => m.take >= mark.take - 1);
    this.marks.push(mark);
    for (const cb of [...this.markListeners]) cb(mark);
  }

  private took(result: TakeResult): void {
    if (this.transport.loop) {
      this.lapScore = result.total;
      this.maybeSpeedUp(result.total);
    } else {
      this.result = result;
    }
    for (const cb of [...this.takeListeners]) cb(result);
    this.emit();
  }

  private maybeSpeedUp(total: number): void {
    const { speedUp, speedLimit } = this.settings;
    this.streak = total >= SPEED_UP.score ? this.streak + 1 : 0;
    if (!speedUp || this.streak < SPEED_UP.streak || !this.transport.active) return;
    this.streak = 0;
    const next = Math.min(this.transport.speed + SPEED_STEP, speedLimit);
    if (next > this.transport.speed) this.transport.setSpeed(next);
  }

  private clearResults(): void {
    this.report = null;
    this.result = null;
    this.lapScore = null;
    this.streak = 0;
  }

  private emit(): void {
    for (const cb of [...this.listeners]) cb();
  }
}

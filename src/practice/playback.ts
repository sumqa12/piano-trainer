import type { CancelSound, SoundOutput } from "../audio/audioEngine.ts";
import type { Hand, NoteEvent } from "../core/types.ts";
import type { LoadedScore } from "../score/readScore.ts";
import { buildPulses, countInFor, type Pulse } from "./pulses.ts";
import { BEAT_EPSILON, type Transport } from "./transport.ts";

/** これだけ先までの音を予約しておく */
const LOOKAHEAD_MS = 100;
/** 処理が止まっていたなどで、これより遅れた音は鳴らさない */
const TOO_LATE_MS = 150;
/** 予約し直したとき、鳴ったばかりの同じ音を重ねないために覚えておく時間 */
const REMEMBER_MS = 300;
/** 予約を始めるとき、これだけ前から見る。呼ばれるまでのわずかな遅れで、始まりの音を落とさないため */
const RESTART_SLACK_MS = 60;
const GRACE_MS = 70;
const VELOCITY: Record<Hand, number> = { R: 80, L: 66 };

export interface PlaybackOptions {
  /** アプリが鳴らす手 */
  hands: readonly Hand[];
  metronome: boolean;
}

interface Scheduled {
  event: NoteEvent | Pulse;
  atMs: number;
  cancel: CancelSound;
}

/** 少し先までの音を、曲の時計に合わせて予約する。25msごとに tick() を呼ぶ。 */
export class Playback {
  private readonly transport: Transport;
  private readonly score: LoadedScore;
  private readonly output: SoundOutput;
  private readonly now: () => number;
  private readonly notes: NoteEvent[];
  private readonly pulses: Pulse[];
  private scheduled: Scheduled[] = [];
  /** ここまでは予約済み */
  private until: number | null = null;
  private options: PlaybackOptions = { hands: [], metronome: true };

  constructor(transport: Transport, score: LoadedScore, output: SoundOutput, now = () => performance.now()) {
    this.transport = transport;
    this.score = score;
    this.output = output;
    this.now = now;
    this.notes = [...score.timeline.notes].sort((a, b) => a.onset - b.onset);
    this.pulses = buildPulses(score);
    transport.onChange((change) => {
      if (change === "jump") this.silence();
      else if (change === "rate") this.reschedule();
    });
  }

  configure(options: PlaybackOptions): void {
    this.options = options;
    this.reschedule();
  }

  tick(): void {
    this.output.sync();
    const now = this.now();
    this.scheduled = this.scheduled.filter((s) => s.atMs > now - REMEMBER_MS);
    if (!this.transport.moving) {
      this.until = null;
      return;
    }
    const from = this.until ?? now - RESTART_SLACK_MS;
    const to = now + this.output.latencyMs + LOOKAHEAD_MS;
    if (to <= from) return;
    this.until = to;

    if (this.transport.state === "countIn") this.countIn(from, to);
    for (const span of this.transport.spans(from, to)) {
      for (const note of within(this.notes, (n) => n.onset, span)) {
        if (this.options.hands.includes(note.hand)) this.note(note, span.msAt);
      }
      if (this.options.metronome) {
        for (const pulse of within(this.pulses, (p) => p.beat, span))
          this.click(pulse, span.msAt(pulse.beat));
      }
    }
  }

  private note(note: NoteEvent, msAt: (beat: number) => number): void {
    const onset = msAt(note.onset);
    const velocity = VELOCITY[note.hand];
    // 装飾音は、主音の直前に短く鳴らす
    if (!note.graded) {
      this.add(note, onset - GRACE_MS, (at) => this.output.playNote(note.midi, velocity, at, GRACE_MS));
      return;
    }
    const length = msAt(note.onset + note.duration) - onset;
    this.add(note, onset, (at) => this.output.playNote(note.midi, velocity, at, length));
  }

  private click(pulse: Pulse, atMs: number): void {
    this.add(pulse, atMs, (at) => this.output.playClick(pulse.accent, at));
  }

  /** カウントは、メトロノームを切っていても鳴らす。 */
  private countIn(from: number, to: number): void {
    const { beat } = this.transport.anchor;
    for (const pulse of countInFor(this.score, beat).pulses) {
      const at = this.transport.perfAt(beat + pulse.beat);
      if (at >= from && at < to) this.click({ ...pulse, beat: beat + pulse.beat }, at);
    }
  }

  private add(event: Scheduled["event"], atMs: number, play: (atMs: number) => CancelSound): void {
    if (atMs < this.now() - TOO_LATE_MS) return;
    if (this.scheduled.some((s) => same(s.event, event))) return;
    this.scheduled.push({ event, atMs, cancel: play(atMs) });
  }

  /** まだ鳴っていない予約だけを取り消し、今の時刻から予約し直す。 */
  private reschedule(): void {
    const started = this.now() + this.output.latencyMs;
    this.scheduled = this.scheduled.filter((s) => {
      if (s.atMs <= started) return true;
      s.cancel();
      return false;
    });
    this.until = null;
    this.tick();
  }

  private silence(): void {
    this.output.stopAll();
    this.scheduled = [];
    this.until = null;
  }
}

const same = (a: Scheduled["event"], b: Scheduled["event"]) =>
  a === b || ("beat" in a && "beat" in b && Math.abs(a.beat - b.beat) < BEAT_EPSILON);

/** 拍の順に並んだものから [from, to) を取り出す。境目の計算誤差で抜けたり重なったりしないようにする。 */
function* within<T>(sorted: T[], beatOf: (item: T) => number, { from, to }: { from: number; to: number }) {
  let low = 0;
  let high = sorted.length;
  while (low < high) {
    const mid = (low + high) >> 1;
    if (beatOf(sorted[mid]!) < from - BEAT_EPSILON) low = mid + 1;
    else high = mid;
  }
  for (let i = low; i < sorted.length && beatOf(sorted[i]!) < to - BEAT_EPSILON; i++) yield sorted[i]!;
}

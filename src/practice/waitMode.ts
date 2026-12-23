import type { Beat, Hand, Timeline } from "../core/types.ts";
import { BEAT_EPSILON, type Transport } from "./transport.ts";

/** 同じ拍で始まり、そろうまで待つ音の組 */
export interface WaitGroup {
  beat: Beat;
  midis: ReadonlySet<number>;
  measureIndex: number;
}
export interface WaitReport {
  mistakes: number;
  /** 待った時間の長い小節。長い順に3つまで */
  slow: { measureIndex: number; waitedMs: number }[];
}

/** これより短い待ちは、つまずきとして数えない */
const NOTICEABLE_MS = 300;
const SLOW_LIMIT = 3;

/** 装飾音と、鍵盤の範囲を外れて弾けない音は待たない。 */
export function buildGroups(
  timeline: Timeline,
  hands: readonly Hand[],
  range: { lowest: number; highest: number },
): WaitGroup[] {
  const groups: { beat: Beat; midis: Set<number>; measureIndex: number }[] = [];
  const notes = timeline.notes
    .filter((n) => n.graded && hands.includes(n.hand) && n.midi >= range.lowest && n.midi <= range.highest)
    .sort((a, b) => a.onset - b.onset);
  for (const { onset, midi, measureIndex } of notes) {
    const last = groups.at(-1);
    if (last && onset - last.beat < BEAT_EPSILON) last.midis.add(midi);
    else groups.push({ beat: onset, midis: new Set([midi]), measureIndex });
  }
  return groups;
}

/** 正しい音がそろうまで曲を止める。新しい打鍵だけを数え、離したかどうかは問わない。 */
export class WaitMode {
  private readonly transport: Transport;
  private readonly groups: WaitGroup[];
  private index = 0;
  private readonly pressed = new Set<number>();
  private waitingSince: number | null = null;
  private mistakes = 0;
  private readonly waited = new Map<number, number>();

  constructor(transport: Transport, groups: WaitGroup[]) {
    this.transport = transport;
    this.groups = groups;
  }

  /** 記録を消して、その拍から始める。 */
  begin(beat: Beat): void {
    this.mistakes = 0;
    this.waited.clear();
    this.moveTo(beat);
  }

  /** 記録を残したまま、その拍以降の最初の組へ移る。 */
  moveTo(beat: Beat): void {
    this.pressed.clear();
    this.waitingSince = null;
    this.index = this.groups.findIndex((g) => g.beat >= beat - BEAT_EPSILON);
    const { loop } = this.transport;
    const next = this.groups[this.index];
    if (loop && (!next || next.beat >= loop.to - BEAT_EPSILON)) {
      this.index = this.firstInLoop();
      const first = this.groups[this.index];
      this.transport.setHold(first ? { beat: first.beat, laps: 1 } : null);
    } else {
      this.transport.setHold(next ? { beat: next.beat, laps: 0 } : null);
    }
  }

  /** 待つ拍に着いた */
  arrived(nowMs: number): void {
    this.waitingSince = nowMs;
  }

  noteOn(midi: number, atMs: number): "hit" | "wrong" | "ignored" {
    this.transport.update();
    const group = this.groups[this.index];
    if (!group) return "ignored";
    // 1拍より前に弾いた音は、次の組のつもりとはみなさない
    const beatMs = 60000 / this.transport.bpmAt(group.beat);
    if (this.transport.msUntilHold(atMs) > beatMs) return "ignored";
    if (!group.midis.has(midi)) {
      this.mistakes++;
      return "wrong";
    }
    this.pressed.add(midi);
    if (this.pressed.size === group.midis.size) this.complete(group, atMs);
    return "hit";
  }

  report(): WaitReport {
    const slow = [...this.waited]
      .map(([measureIndex, waitedMs]) => ({ measureIndex, waitedMs }))
      .filter((m) => m.waitedMs >= NOTICEABLE_MS)
      .sort((a, b) => b.waitedMs - a.waitedMs)
      .slice(0, SLOW_LIMIT);
    return { mistakes: this.mistakes, slow };
  }

  private complete(group: WaitGroup, atMs: number): void {
    if (this.waitingSince !== null) {
      const waited = Math.max(0, atMs - this.waitingSince);
      this.waited.set(group.measureIndex, (this.waited.get(group.measureIndex) ?? 0) + waited);
    }
    this.waitingSince = null;
    this.pressed.clear();

    const { loop, holding } = this.transport;
    let next = this.index + 1;
    // 折り返す前に次の周の分を先に弾いたら、そのあとの組も同じ周にある
    let laps = holding?.laps ?? 0;
    if (loop && (this.groups[next]?.beat ?? Number.POSITIVE_INFINITY) >= loop.to - BEAT_EPSILON) {
      next = this.firstInLoop();
      laps++;
    }
    this.index = next;
    const target = this.groups[next];
    this.transport.setHold(target ? { beat: target.beat, laps } : null);
  }

  private firstInLoop(): number {
    const { loop } = this.transport;
    if (!loop) return 0;
    const i = this.groups.findIndex((g) => g.beat >= loop.from - BEAT_EPSILON);
    // 範囲に弾く音がなければ、待たずに回し続ける
    return i >= 0 && this.groups[i]!.beat < loop.to - BEAT_EPSILON ? i : this.groups.length;
  }
}

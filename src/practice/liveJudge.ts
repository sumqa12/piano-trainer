import { beatToMs, type ExpectedEvent } from "../core/clock.ts";
import { WINDOW_MS } from "../core/rules.ts";
import { type Grade, gradeOf, scoreOf } from "../core/scoring.ts";
import type { Beat, Hand, PlayedNote, Timeline } from "../core/types.ts";
import { BEAT_EPSILON, type Transport } from "./transport.ts";

/** 画面に出す1つの判定 */
export interface Mark {
  /** 何回目の通し（ループなら周）か */
  take: number;
  kind: Grade | "miss" | "extra";
  midi: number;
  beat: Beat;
  measureIndex: number;
  /** 正なら遅い */
  errorMs: number;
  /** 楽譜の要素。余分な音にはない */
  elementIds: string[];
}

/** 1回の通し（ループなら1周）の結果 */
export interface TakeResult {
  total: number;
  noteScore: number;
  timingScore: number;
  /** その手の音を弾けた割合。対象の音がなければ null */
  hitRate: Record<Hand, number | null>;
  /** ずれの中央値。正なら遅い */
  medianErrorMs: number;
  counts: Record<Mark["kind"], number>;
  /** 点数に入れない参考。弾けた音の、手ごとの強さの平均（1〜127）と、楽譜に対する長さの割合の中央値 */
  touch: { velocity: Record<Hand, number | null>; length: number | null };
  /** 演奏順の小節番号ごとの、採点する音の数と抜けた数 */
  measures: Map<number, { notes: number; misses: number }>;
  /** 演奏順の小節番号。両端を含む */
  fromMeasure: number;
  toMeasure: number;
  /** 小節の頭から始めたか。途中で設定を変えたときなどは false で、記録に残さない */
  fromMeasureHead: boolean;
  /** 途中で変えたときは、最も遅い速度 */
  speed: number;
  /** 時刻は通しの先頭から */
  played: PlayedNote[];
}

interface Slot {
  event: ExpectedEvent;
  onsetMs: number;
  hit: { errorMs: number; grade: Grade; played: PlayedNote } | null;
  missed: boolean;
}
interface Take {
  id: number;
  from: Beat;
  to: Beat;
  startMs: number;
  endMs: number;
  slots: Slot[];
  /** ここより前の音は、抜けたかどうか決まっている */
  settled: number;
  extras: { measureIndex: number }[];
  played: PlayedNote[];
  speed: number;
}

/** 打鍵が処理されるまでの遅れを見込み、窓が過ぎてからこれだけ待って抜けと決める */
const GRACE_MS = 60;

/** 計算誤差で等級の境目をまたがないよう、1000分の1ミリ秒に丸める。同じ演奏なら毎回同じ点になる。 */
const round = (ms: number) => Math.round(ms * 1000) / 1000;

/** 空なら0 */
function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = sorted.length >> 1;
  return sorted.length % 2 ? sorted[middle]! : ((sorted[middle - 1] ?? 0) + (sorted[middle] ?? 0)) / 2;
}

/** 演奏しながら採点する。打鍵は届いた時刻で判定するので、処理が遅れても結果は変わらない。 */
export class LiveJudge {
  private readonly transport: Transport;
  private readonly timeline: Timeline;
  private readonly events: ExpectedEvent[];
  private readonly onMark: (mark: Mark) => void;
  private readonly onTake: (result: TakeResult) => void;
  /** 時刻の順。ループでは、次の周も先に用意しておく */
  private takes: Take[] = [];
  private lastId: number;
  /** 弾いている（いた）通しの番号。先に用意しただけの周は含まない */
  private playing: number;

  constructor(
    transport: Transport,
    timeline: Timeline,
    events: ExpectedEvent[],
    {
      onMark,
      onTake,
      firstTake,
    }: {
      onMark: (mark: Mark) => void;
      onTake: (result: TakeResult) => void;
      firstTake: number;
    },
  ) {
    this.transport = transport;
    this.timeline = timeline;
    this.events = events;
    this.onMark = onMark;
    this.onTake = onTake;
    this.lastId = firstTake - 1;
    this.playing = this.lastId;
  }

  /** 時計の今の基準の位置から採点を始める。 */
  begin(nowMs: number): void {
    this.cut(nowMs);
    const { ms, beat } = this.transport.anchor;
    this.open(beat, ms);
    this.prepareNext(nowMs);
  }

  /** 弾き終えていれば結果を出し、途中のものは捨てる。 */
  cut(nowMs: number): void {
    this.takeAt(nowMs);
    const done = this.takes.filter((t) => t.endMs <= nowMs);
    this.takes = [];
    for (const take of done) this.finish(take);
  }

  /** 速度が変わったら、この先の音の時刻を取り直す。すでに過ぎた音はそのまま。 */
  retime(): void {
    const { ms, beat } = this.transport.anchor;
    const counting = this.transport.state === "countIn";
    const at = Math.max(
      0,
      this.takes.findLastIndex((t) => t.startMs <= ms + 0.001),
    );
    const current = this.takes[at];
    if (!current) return;
    if (counting) current.startMs = ms;
    current.speed = counting ? this.transport.speed : Math.min(current.speed, this.transport.speed);
    this.place(current, beat, ms);
    for (let i = at + 1; i < this.takes.length; i++) {
      const next = this.takes[i]!;
      next.startMs = this.takes[i - 1]!.endMs;
      next.speed = this.transport.speed;
      this.place(next, next.from, next.startMs);
    }
  }

  noteOn(midi: number, velocity: number, atMs: number): void {
    const same = this.takes.flatMap((take) =>
      take.slots.filter((s) => s.event.midi === midi).map((slot) => ({ take, slot })),
    );
    for (const [i, { take, slot }] of same.entries()) {
      const errorMs = round(atMs - slot.onsetMs);
      // 同じ鍵の次の音が近いときは、間隔の半分で窓を切る。手前側は、前の音の窓が先に受け取る
      const next = same[i + 1]?.slot.onsetMs ?? Number.POSITIVE_INFINITY;
      const after = round(next - slot.onsetMs) / 2;
      if (errorMs < -WINDOW_MS || errorMs >= Math.min(WINDOW_MS, after)) continue;
      if (slot.hit) {
        if (!slot.event.graded) return;
        break;
      }
      slot.hit = { errorMs, grade: gradeOf(errorMs), played: this.record(take, midi, velocity, atMs) };
      slot.missed = false;
      if (slot.event.graded) this.mark(take, slot, slot.hit.grade, errorMs);
      return;
    }
    this.extra(midi, velocity, atMs);
  }

  noteOff(midi: number, atMs: number): void {
    for (const take of this.takes) {
      const note = take.played.findLast((p) => p.midi === midi && p.offMs === undefined);
      if (note) note.offMs = round(atMs - take.startMs);
    }
  }

  /** 窓が過ぎた音を抜けとし、終わった通しの結果を出す。 */
  update(nowMs: number): void {
    this.takeAt(nowMs);
    for (const take of this.takes) {
      for (; take.settled < take.slots.length; take.settled++) {
        const slot = take.slots[take.settled]!;
        if (slot.onsetMs + WINDOW_MS + GRACE_MS > nowMs) break;
        if (slot.hit || !slot.event.graded) continue;
        slot.missed = true;
        this.mark(take, slot, "miss", 0);
      }
    }
    const ended = (t: Take) =>
      Math.max(t.endMs, (t.slots.at(-1)?.onsetMs ?? 0) + WINDOW_MS) + GRACE_MS <= nowMs;
    const done = this.takes.filter(ended);
    if (done.length > 0) this.takes = this.takes.filter((t) => !done.includes(t));
    this.prepareNext(nowMs);
    for (const take of done) this.finish(take);
  }

  /** その時刻に弾いている通しの番号。終わったあとは最後の番号 */
  takeAt(nowMs: number): number {
    const take = this.takes.findLast((t) => t.startMs <= nowMs) ?? this.takes[0];
    if (take) this.playing = take.id;
    return this.playing;
  }

  private open(from: Beat, startMs: number): void {
    const to = this.transport.loop?.to ?? this.timeline.endBeat;
    const take: Take = {
      id: ++this.lastId,
      from,
      to,
      startMs,
      endMs: startMs,
      slots: this.events
        .filter((e) => e.beat >= from - BEAT_EPSILON && e.beat < to - BEAT_EPSILON)
        .map((event) => ({ event, onsetMs: 0, hit: null, missed: false })),
      settled: 0,
      extras: [],
      played: [],
      speed: this.transport.speed,
    };
    this.place(take, from, startMs);
    this.takes.push(take);
  }

  /** ループ中は1周先まで用意し、次の周の始まりの音を早めに弾いても受け取れるようにする。 */
  private prepareNext(nowMs: number): void {
    const { loop } = this.transport;
    const last = this.takes.at(-1);
    if (loop && last && last.startMs <= nowMs) this.open(loop.from, last.endMs);
  }

  /** beat が ms に来るとして、それ以降の音の時刻を決める。 */
  private place(take: Take, beat: Beat, ms: number): void {
    const { tempos } = this.timeline;
    const { speed } = this.transport;
    const origin = ms - beatToMs(tempos, beat, speed);
    for (const slot of take.slots) {
      if (slot.event.beat >= beat - BEAT_EPSILON)
        slot.onsetMs = origin + beatToMs(tempos, slot.event.beat, speed);
    }
    take.endMs = origin + beatToMs(tempos, take.to, speed);
  }

  /** 窓に入らない打鍵。始まる前と終わったあとの試し弾きは数えない。 */
  private extra(midi: number, velocity: number, atMs: number): void {
    const [first] = this.takes;
    if (!first || round(atMs - first.startMs) < -WINDOW_MS) return;
    const take = this.takes.find((t) => round(atMs - t.endMs) < 0);
    if (!take) return;
    const beat = Math.min(Math.max(this.beatIn(take, atMs), take.from), take.to);
    const measureIndex = this.transport.measureIndexAt(beat);
    take.extras.push({ measureIndex });
    this.record(take, midi, velocity, atMs);
    this.onMark({ take: take.id, kind: "extra", midi, beat, measureIndex, errorMs: 0, elementIds: [] });
  }

  /** 画面に出すためのおよその位置 */
  private beatIn(take: Take, atMs: number): Beat {
    return atMs >= take.startMs ? this.transport.beatAt(atMs) : take.from;
  }

  private record(take: Take, midi: number, velocity: number, atMs: number): PlayedNote {
    const note: PlayedNote = { midi, velocity, onMs: round(atMs - take.startMs) };
    take.played.push(note);
    return note;
  }

  private touch(take: Take): TakeResult["touch"] {
    const { tempos } = this.timeline;
    const lengths: number[] = [];
    const strengths: Record<Hand, number[]> = { R: [], L: [] };
    for (const { event, hit } of take.slots) {
      if (!hit || !event.graded) continue;
      for (const hand of event.hands) strengths[hand].push(hit.played.velocity);
      const { onMs, offMs } = hit.played;
      const written =
        beatToMs(tempos, event.beat + event.duration, take.speed) - beatToMs(tempos, event.beat, take.speed);
      // 弾き終えたときにまだ押している音は、長さが決まっていない
      if (offMs !== undefined && written > 0) lengths.push((offMs - onMs) / written);
    }
    const mean = (v: number[]) =>
      v.length === 0 ? null : Math.round(v.reduce((a, b) => a + b, 0) / v.length);
    return {
      velocity: { R: mean(strengths.R), L: mean(strengths.L) },
      length: lengths.length === 0 ? null : median(lengths),
    };
  }

  private mark(take: Take, { event }: Slot, kind: Mark["kind"], errorMs: number): void {
    const { midi, beat, measureIndex, elementIds } = event;
    this.onMark({ take: take.id, kind, midi, beat, measureIndex, errorMs, elementIds });
  }

  private finish(take: Take): void {
    const graded = take.slots.filter((s) => s.event.graded);
    if (graded.length === 0) return;
    const hits = graded.flatMap((s) => s.hit ?? []);
    const counts: TakeResult["counts"] = {
      perfect: 0,
      good: 0,
      ok: 0,
      miss: graded.length - hits.length,
      extra: take.extras.length,
    };
    for (const { grade } of hits) counts[grade]++;

    const measures: TakeResult["measures"] = new Map();
    for (const { event, hit } of graded) {
      const m = measures.get(event.measureIndex) ?? { notes: 0, misses: 0 };
      measures.set(event.measureIndex, { notes: m.notes + 1, misses: m.misses + (hit ? 0 : 1) });
    }
    const rate = (hand: Hand) => {
      const own = graded.filter((s) => s.event.hands.includes(hand));
      return own.length === 0 ? null : own.filter((s) => s.hit).length / own.length;
    };
    const fromMeasure = this.transport.measureIndexAt(take.from);

    this.onTake({
      ...scoreOf(
        hits.map((h) => h.grade),
        counts.miss,
        counts.extra,
      ),
      hitRate: { R: rate("R"), L: rate("L") },
      medianErrorMs: Math.round(median(hits.map((h) => h.errorMs))),
      touch: this.touch(take),
      counts,
      measures,
      fromMeasure,
      toMeasure: this.transport.measureIndexAt(take.to - BEAT_EPSILON * 10),
      fromMeasureHead: Math.abs(this.timeline.measures[fromMeasure]!.beat - take.from) < BEAT_EPSILON,
      speed: take.speed,
      played: take.played.sort((a, b) => a.onMs - b.onMs),
    });
  }
}

/** 抜けた割合の高い小節。高い順に3つまで */
export function weakMeasures({ measures }: Pick<TakeResult, "measures">): number[] {
  return [...measures]
    .filter(([, m]) => m.misses > 0)
    .sort(([ia, a], [ib, b]) => b.misses / b.notes - a.misses / a.notes || b.misses - a.misses || ia - ib)
    .slice(0, 3)
    .map(([index]) => index);
}

import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { expectedEvents, toExpected } from "../core/clock.ts";
import { judge } from "../core/scoring.ts";
import type { Hand, NoteEvent } from "../core/types.ts";
import { ReplayInput } from "../midi/replayInput.ts";
import type { LoadedScore } from "../score/readScore.ts";
import { LiveJudge, type Mark, type TakeResult, weakMeasures } from "./liveJudge.ts";
import { PracticeSession } from "./session.ts";
import { Transport } from "./transport.ts";

const note = (midi: number, hand: Hand, onset: number, duration: number, graded = true): NoteEvent => ({
  id: `${hand}${onset}-${midi}${graded ? "" : "g"}`,
  elementIds: [`e-${hand}${onset}-${midi}`],
  midi,
  hand,
  onset,
  duration,
  measureIndex: Math.floor(onset / 4),
  graded,
});
/** 連打、和音、ユニゾン、装飾音、テンポの変化を含む4小節 */
const score: LoadedScore = {
  timeline: {
    notes: [
      ...[60, 60, 60, 60, 62, 64, 64, 65].map((m, i) => note(m, "R", i / 2, 0.5)),
      ...[67, 65, 64, 62].map((m, i) => note(m, "R", 4 + i, 1)),
      note(66, "R", 5, 0, false),
      ...[60, 64, 67].map((m) => note(m, "R", 8, 4)),
      ...[60, 62, 64, 65].map((m, i) => note(m, "R", 12 + i, 1)),
      ...[48, 43, 60, 48].map((m, i) => note(m, "L", i * 4, 4)),
    ],
    tempos: [
      { beat: 0, bpm: 120 },
      { beat: 8, bpm: 84 },
    ],
    measures: [0, 4, 8, 12].map((beat, index) => ({ index, beat, elementId: "" })),
    endBeat: 16,
  },
  chords: [],
  meters: [{ beat: 0, count: 4, unit: 4 }],
};
const silent = () => () => {};
const output = { latencyMs: 0, sync() {}, stopAll() {}, playNote: silent, playClick: silent };

/** 種から決まる乱数。失敗したときに同じ演奏をやり直せる */
function random(seed: number) {
  let s = seed;
  return () => {
    s = (Math.imul(s ^ (s >>> 15), 0x2c1b3c6d) + 0x9e3779b9) | 0;
    return ((s ^ (s >>> 13)) >>> 0) / 2 ** 32;
  };
}
type Played = { midi: number; onMs: number };

/** 楽譜どおりの演奏を、ずらす、抜く、弾き間違える、2度弾く */
function perform(rand: () => number, speed: number, hands: Hand[]): Played[] {
  const played: Played[] = [];
  for (const e of toExpected(score.timeline, hands, speed)) {
    const roll = rand();
    if (roll < 0.1) continue;
    const onMs = Math.max(0, e.onsetMs + (rand() - 0.5) * (roll < 0.2 ? 500 : 200));
    played.push({ midi: roll > 0.92 ? e.midi + 1 : e.midi, onMs });
    if (roll > 0.85) played.push({ midi: e.midi, onMs: onMs + 60 });
  }
  return played.sort((a, b) => a.onMs - b.onMs);
}

let session: PracticeSession;
let stop: () => void;
let marks: Mark[];
let takes: TakeResult[];
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setInterval", "clearInterval", "setTimeout", "clearTimeout", "performance"] });
  // 実際の時計のように、同じ1ミリ秒の中でも呼ぶたびに少し進める
  let last = 0;
  let creep = 0;
  session = new PracticeSession(score, output, { lowest: 28, highest: 103 }, () => {
    creep = performance.now() === last ? creep + 0.007 : 0.003;
    last = performance.now();
    return last + creep;
  });
  session.transport.setSpeed(1);
  marks = [];
  takes = [];
  session.onMark((m) => m && marks.push(m));
  session.onTake((r) => takes.push(r));
  stop = session.run();
});
afterEach(() => {
  stop();
  vi.useRealTimers();
});
const pass = (ms: number) => vi.advanceTimersByTime(ms);
/** 始めて、曲の頭の時刻を返す。まだカウントイン中 */
function begin(): number {
  session.start();
  return session.transport.anchor.ms;
}
const until = (ms: number) => pass(Math.max(0, Math.ceil(ms - performance.now())));
/** 打鍵を、届いた時刻より最大 lagMs 遅れて処理させながら弾く */
function play(origin: number, played: Played[], rand = () => 0, lagMs = 0): void {
  for (const { midi, onMs } of played) {
    until(origin + onMs + rand() * lagMs);
    session.noteOn(midi, 80, origin + onMs);
  }
}

describe("参照コードの採点と一致する", () => {
  const seeds = Array.from({ length: 120 }, (_, i) => i + 1);
  test.each(seeds)("乱数 %i", (seed) => {
    const rand = random(seed);
    const speed = [0.5, 0.7, 1, 1.5][seed % 4]!;
    const hands: Hand[] = [["R", "L"], ["R"], ["L"]][seed % 3] as Hand[];
    session.configure({ hands: hands.length === 2 ? "both" : hands[0]! });
    session.transport.setSpeed(speed);
    const end = session.transport.perfAt(16) - session.transport.perfAt(0);
    // 終わったあとの試し弾きは数えない決まりなので、突き合わせでは除く
    const played = perform(rand, speed, hands).filter((p) => p.onMs < end);
    const origin = begin();
    // 処理が最大100ms遅れても、届いた時刻で判定する
    play(origin, played, rand, 100);
    until(origin + end + 400);

    const want = judge(toExpected(score.timeline, hands, speed), played);
    expect(takes).toHaveLength(1);
    const { total, counts } = takes[0]!;
    expect({ total, miss: counts.miss, extra: counts.extra }).toEqual({
      total: want.total,
      miss: want.misses.length,
      extra: want.extras.length,
    });
    expect(session.result).toBe(takes[0]);
  });
});

test("同じ演奏を ReplayInput で流すと、始める時刻や処理の遅れに関係なく同じ点になる", () => {
  const events = perform(random(7), 1, ["R", "L"]).map((p) => ({
    type: "on" as const,
    midi: p.midi,
    velocity: 80,
    atMs: Math.round(p.onMs),
  }));
  const input = new ReplayInput(events);
  input.onNote((e) => e.type === "on" && session.noteOn(e.midi, e.velocity, e.atMs));
  for (let i = 0; i < 30; i++) {
    pass(1000 + ((i * 377) % 911) / 7);
    input.play(begin());
    pass(20_000);
  }
  expect(takes).toHaveLength(30);
  const summary = (r: TakeResult) =>
    JSON.stringify([r.total, r.noteScore, r.timingScore, r.counts, r.medianErrorMs]);
  expect(new Set(takes.map(summary)).size).toBe(1);
});

test("等級の境目ちょうどの打鍵も、始める時刻の端数に関係なく同じ等級になる", () => {
  const rand = random(1);
  const events = expectedEvents(score.timeline, ["L"]);
  const onsets = toExpected(score.timeline, ["L"], 0.7).map((e) => e.onsetMs);
  const kinds = new Set<string>();
  // 計算誤差は、開いてから間もない時刻のときに等級の境目をまたぎやすい
  for (let i = 0; i < 20_000; i++) {
    const startMs = 1000 + rand() * 70_000;
    const transport = new Transport(score.timeline, () => startMs);
    transport.setSpeed(0.7);
    transport.play({ countIn: 0 });
    const live = new LiveJudge(transport, score.timeline, events, {
      onMark: (m) => kinds.add(m.kind),
      onTake: () => {},
      firstTake: 1,
    });
    live.begin(startMs);
    for (const [k, onset] of onsets.entries()) live.noteOn(events[k]!.midi, 80, startMs + (onset + 40));
  }
  expect([...kinds]).toEqual(["perfect"]);
});

describe("画面の判定", () => {
  test("抜けは窓が過ぎてから出し、最後の結果と数が合う", () => {
    const origin = begin();
    until(origin + 140);
    expect(marks).toEqual([]);
    until(origin + 260);
    expect(marks.map((m) => [m.kind, m.midi]).sort()).toEqual([
      ["miss", 48],
      ["miss", 60],
    ]);
    play(origin, [{ midi: 61, onMs: 400 }]);
    expect(marks.at(-1)).toMatchObject({ kind: "extra", midi: 61, elementIds: [] });
    until(origin + 20_000);
    const count = (kind: Mark["kind"]) => marks.filter((m) => m.kind === kind).length;
    expect({ miss: count("miss"), extra: count("extra") }).toEqual({
      miss: takes[0]!.counts.miss,
      extra: takes[0]!.counts.extra,
    });
  });
  test("届いてから処理されるまで長く止まっても、抜けを取り消して正解にする", () => {
    const origin = begin();
    until(origin + 1000);
    session.noteOn(48, 80, origin + 20);
    expect(marks.at(-1)).toMatchObject({ kind: "perfect", midi: 48, errorMs: 20 });
  });
  test("お手本と待つモードでは採点しない", () => {
    for (const change of [{ demo: true }, { demo: false, mode: "wait" as const }]) {
      session.configure(change);
      begin();
      pass(12_000);
      session.transport.stop();
    }
    expect([marks, takes]).toEqual([[], []]);
  });
});

describe("採点する範囲", () => {
  const perfect = (from: number, to: number, speed = 1): Played[] =>
    toExpected(score.timeline, ["R", "L"], speed)
      .filter((e) => e.graded && e.onsetMs >= from && e.onsetMs < to)
      .map((e) => ({ midi: e.midi, onMs: e.onsetMs - from }));

  test("途中で止めた演奏は採点しない。始める前の試し弾きは数えない", () => {
    const origin = begin();
    session.noteOn(60, 80, origin - 900);
    play(origin, perfect(0, 2000));
    session.transport.pause();
    pass(3000);
    expect(takes).toEqual([]);
    expect(marks.every((m) => m.kind === "perfect")).toBe(true);
  });

  test("再生中に飛んだ先の、最初の音から採点する", () => {
    begin();
    pass(3000);
    session.seek(4);
    const origin = session.transport.anchor.ms;
    play(origin, perfect(2000, 20_000));
    pass(3000);
    expect(takes).toHaveLength(1);
    expect(takes[0]).toMatchObject({ total: 100, fromMeasure: 1, toMeasure: 3, fromMeasureHead: true });
  });

  test("途中で速度を変えても、変えたあとの時刻で判定し、遅いほうの速度を残す", () => {
    const origin = begin();
    play(origin, perfect(0, 1900));
    until(origin + 1900);
    session.transport.setSpeed(0.5);
    const { transport } = session;
    for (const e of toExpected(score.timeline, ["R", "L"]).filter((n) => n.graded && n.onsetMs >= 2000)) {
      const beat = score.timeline.notes.find((n) => n.id === e.id)!.onset;
      const at = transport.perfAt(beat);
      until(at);
      session.noteOn(e.midi, 80, at);
    }
    pass(8000);
    expect(takes[0]).toMatchObject({ total: 100, speed: 0.5 });
  });

  test("カウントイン中に速度を変えても、短いループを取り違えない", () => {
    session.setLoop({ from: 1, to: 1 });
    session.transport.setSpeed(1.5);
    begin();
    pass(200);
    session.transport.setSpeed(0.25);
    const origin = session.transport.anchor.ms;
    play(
      origin,
      perfect(2000, 4000).map((p) => ({ ...p, onMs: p.onMs * 4 })),
    );
    until(origin + 8300);
    expect(takes[0]).toMatchObject({ total: 100, speed: 0.25 });
  });

  test("途中で手を変えたら、小節の途中からの採点だと分かるようにする", () => {
    const origin = begin();
    until(origin + 700);
    session.configure({ hands: "L" });
    session.configure({ metronome: false });
    until(origin + 20_000);
    expect(takes).toHaveLength(1);
    expect(takes[0]!.fromMeasureHead).toBe(false);
  });

  test("弾ける範囲を外れた音は採点しない", () => {
    session.setRange({ lowest: 50, highest: 103 });
    const origin = begin();
    until(origin + 20_000);
    expect(takes[0]!.hitRate.L).toBe(0); // 3小節目のユニゾンのドだけが残る
    expect(takes[0]!.counts.miss).toBe(19);
  });
});

describe("ループ", () => {
  /** 2小節目。1周2000ms */
  const lap = [
    [67, 0],
    [43, 0],
    [65, 500],
    [64, 1000],
    [62, 1500],
  ] as const;
  beforeEach(() => session.setLoop({ from: 1, to: 1 }));
  const playLap = (origin: number, n: number, late = 0, skip = 0) => {
    play(
      origin,
      lap.slice(skip).map(([midi, at]) => ({ midi, onMs: n * 2000 + at + late })),
    );
  };

  test("周ごとに採点し、折り返しをまたぐ早い打鍵と遅い打鍵をそれぞれの周に入れる", () => {
    const origin = begin();
    playLap(origin, 0);
    // 2周目の頭の2音を100ms早く弾く。1周目の範囲の中に入る
    play(origin, [
      { midi: 67, onMs: 1900 },
      { midi: 43, onMs: 1901 },
    ]);
    playLap(origin, 1, 0, 2);
    until(origin + 4300);
    expect(takes.map((t) => [t.counts.miss, t.counts.extra])).toEqual([
      [0, 0],
      [0, 0],
    ]);
    expect(takes[0]!.total).toBe(100);
    expect(takes[1]!.counts.ok).toBe(2);
    expect(session.lapScore).toBe(takes[1]!.total);
    expect(session.result).toBeNull();
  });

  test("自動加速は、85点以上が2周続いたときだけ上げ、上限で止まる", () => {
    session.transport.setSpeed(0.9);
    session.configure({ speedUp: true, speedLimit: 1 });
    begin();
    const speeds: number[] = [];
    session.onTake(() => speeds.push(session.transport.speed));
    const { transport } = session;
    const start = transport.anchor.ms;
    until(start);
    /** 今の周を弾く。miss なら何も弾かない */
    const oneLap = (miss = false) => {
      const target = speeds.length + 1;
      for (const [midi, at] of lap) {
        const beat = 4 + at / 500;
        while (transport.beatAt(performance.now()) < beat - 0.02) pass(5);
        if (!miss) session.noteOn(midi, 80, performance.now());
      }
      while (speeds.length < target) pass(5);
    };
    oneLap();
    oneLap(true);
    oneLap();
    expect(transport.speed).toBe(0.9);
    oneLap();
    expect(transport.speed).toBe(0.95);
    for (let i = 0; i < 6; i++) oneLap();
    expect(transport.speed).toBe(1);
  });
});

test("強さと長さは参考として出し、点数には影響しない", () => {
  session.setLoop({ from: 1, to: 1 });
  const totals = [40, 100].map((velocity) => {
    const origin = begin();
    // 右手は楽譜の半分の長さで弾き、左手は押したままにする
    session.noteOn(43, 60, origin);
    for (const [i, midi] of [67, 65, 64, 62].entries()) {
      until(origin + i * 500);
      session.noteOn(midi, velocity, origin + i * 500);
      session.noteOff(midi, origin + i * 500 + 250);
    }
    until(origin + 2300);
    const { touch, total } = takes.at(-1)!;
    expect(touch.velocity).toEqual({ R: velocity, L: 60 });
    expect(touch.length).toBeCloseTo(0.5, 2);
    session.stop();
    return total;
  });
  expect(totals).toEqual([100, 100]);
});

test("苦手な小節は、抜けた割合の高い順に3つまで", () => {
  const measures = new Map([
    [0, { notes: 4, misses: 1 }],
    [1, { notes: 4, misses: 0 }],
    [2, { notes: 2, misses: 2 }],
    [3, { notes: 8, misses: 4 }],
    [4, { notes: 2, misses: 1 }],
  ]);
  expect(weakMeasures({ measures })).toEqual([2, 3, 4]);
});

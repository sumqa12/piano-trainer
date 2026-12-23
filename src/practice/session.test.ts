import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import type { SoundOutput } from "../audio/audioEngine.ts";
import type { NoteEvent } from "../core/types.ts";
import type { LoadedScore } from "../score/readScore.ts";
import { buildPulses, countInFor } from "./pulses.ts";
import { PracticeSession } from "./session.ts";

const LATENCY = 40;

/** 頼まれた音を記録する。鳴る前に取り消された音は消す。 */
class FakeOutput implements SoundOutput {
  readonly latencyMs = LATENCY;
  sounds: { name: string; atMs: number; durationMs: number }[] = [];
  sync() {}
  playNote(midi: number, _velocity: number, atMs: number, durationMs: number) {
    return this.add(String(midi), atMs, durationMs);
  }
  playClick(accent: boolean, atMs: number) {
    return this.add(accent ? "X" : "x", atMs, 0);
  }
  stopAll() {
    this.sounds = this.sounds.filter((s) => s.atMs <= performance.now());
  }
  private add(name: string, atMs: number, durationMs: number) {
    // 出力の遅延より早くは聞こえない
    const sound = { name, atMs: Math.max(atMs, performance.now()), durationMs };
    this.sounds.push(sound);
    return () => {
      if (sound.atMs > performance.now()) this.sounds = this.sounds.filter((s) => s !== sound);
    };
  }
  /** 開始からのミリ秒と音。メトロノームを除く */
  notes(origin: number) {
    return this.sounds
      .filter((s) => /\d/.test(s.name))
      .map((s) => [s.name, Math.round(s.atMs - origin)] as const)
      .sort((a, b) => a[1] - b[1] || Number(a[0]) - Number(b[0]));
  }
  clicks() {
    return this.sounds.filter((s) => !/\d/.test(s.name));
  }
}

const note = (midi: number, hand: "R" | "L", onset: number, duration: number): NoteEvent => ({
  id: `${hand}${onset}-${midi}`,
  elementIds: [],
  midi,
  hand,
  onset,
  duration,
  measureIndex: Math.floor(onset / 4),
  graded: true,
});
/** 120BPM、4/4で3小節。右手は四分音符、左手は小節ごとの全音符 */
const score: LoadedScore = {
  timeline: {
    notes: [
      ...[60, 62, 64, 65, 67, 69, 71, 72, 74, 76, 77, 79].map((m, i) => note(m, "R", i, 1)),
      ...[36, 41, 43].map((m, i) => note(m, "L", i * 4, 4)),
    ],
    tempos: [{ beat: 0, bpm: 120 }],
    measures: [0, 4, 8].map((beat, index) => ({ index, beat, elementId: "" })),
    endBeat: 12,
  },
  chords: [],
  meters: [{ beat: 0, count: 4, unit: 4 }],
};

let output: FakeOutput;
let session: PracticeSession;
let stop: () => void;
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setInterval", "clearInterval", "performance"] });
  vi.advanceTimersByTime(1000);
  output = new FakeOutput();
  // 実際の時計のように、呼ぶたびに少し進める。同じ時刻が続くことを当てにした不具合を見つけるため
  let creep = 0;
  session = new PracticeSession(score, output, { lowest: 28, highest: 103 }, () => {
    creep += 0.001;
    return performance.now() + creep;
  });
  session.transport.setSpeed(1);
  stop = session.run();
});
afterEach(() => {
  stop();
  vi.useRealTimers();
});
const pass = (ms: number) => vi.advanceTimersByTime(ms);
/** 始めて、曲の頭まで進める。戻り値は曲の頭の時刻 */
function begin(): number {
  session.start();
  const { ms } = session.transport.anchor;
  pass(Math.ceil(ms - performance.now()));
  return ms;
}
const press = (...midis: number[]) => {
  for (const midi of midis) session.noteOn(midi, 80, performance.now());
};

describe("流すモード", () => {
  test("お手本は、両手の音を楽譜の時刻どおりに1回ずつ鳴らす", () => {
    session.configure({ demo: true });
    const origin = begin();
    pass(7000);
    expect(output.notes(origin)).toEqual([
      ["36", 0],
      ["60", 0],
      ["62", 500],
      ["64", 1000],
      ["65", 1500],
      ["41", 2000],
      ["67", 2000],
      ["69", 2500],
      ["71", 3000],
      ["72", 3500],
      ["43", 4000],
      ["74", 4000],
      ["76", 4500],
      ["77", 5000],
      ["79", 5500],
    ]);
    expect(session.transport.state).toBe("stopped");
  });

  test("自分が弾く手は鳴らさない", () => {
    begin();
    pass(3000);
    expect(output.notes(0)).toEqual([]);
    session.configure({ hands: "R" });
    pass(3000);
    expect(output.notes(0).map((n) => n[0])).toEqual(["43"]);
  });

  test("カウント4回のあと、曲のメトロノームが同じ間隔で続く", () => {
    begin();
    pass(2100);
    const clicks = output.clicks();
    expect(clicks.map((c) => c.name).join("")).toMatch(/^XxxxXxxxX/);
    for (let i = 1; i < clicks.length; i++) {
      expect(clicks[i]!.atMs - clicks[i - 1]!.atMs).toBeCloseTo(500, 0);
    }
  });

  test("画面のカウントは、鳴る音と同時に減り、曲に入ると消える", () => {
    session.start();
    const { ms } = session.transport.anchor;
    const at = [-2050, -1999, -1501, -1499, -999, -499, -1].map((d) => session.countAt(ms + d));
    expect(at).toEqual([4, 4, 4, 3, 2, 1, 1]);
    pass(2200);
    expect(session.countAt(performance.now())).toBeNull();
  });

  test("速度を変えても、音の抜けも重なりもない", () => {
    session.configure({ demo: true });
    begin();
    for (let i = 0; i < 40; i++) {
      pass(90);
      session.transport.setSpeed(i % 2 ? 0.8 : 1.2);
    }
    session.transport.setSpeed(1);
    pass(7000);
    const names = output.sounds.filter((s) => /\d/.test(s.name)).map((s) => s.name);
    expect(names.sort()).toEqual(score.timeline.notes.map((n) => String(n.midi)).sort());
  });

  test("止めると、まだ鳴っていない音は鳴らない", () => {
    session.configure({ demo: true });
    const origin = begin();
    pass(950);
    session.transport.pause();
    pass(2000);
    expect(output.notes(origin).map((n) => n[0])).toEqual(["36", "60", "62"]);
  });

  test("再生中に飛んだ先の、最初の音も鳴らす", () => {
    session.configure({ demo: true });
    begin();
    pass(700);
    session.seek(8);
    const from = performance.now();
    pass(200);
    expect(
      output
        .notes(from)
        .filter((n) => n[1] >= 0)
        .map((n) => n[0])
        .sort(),
    ).toEqual(["43", "74"]);
  });

  test("ループは、折り返しでも間隔を保つ", () => {
    session.configure({ demo: true });
    session.setLoop({ from: 1, to: 1 });
    expect(session.loop).toEqual({ from: 1, to: 1 });
    const origin = begin();
    pass(3800);
    expect(output.notes(origin).filter((n) => n[0] === "41" || n[0] === "67")).toEqual([
      ["41", 0],
      ["67", 0],
      ["41", 2000],
      ["67", 2000],
    ]);
    expect(output.notes(origin)).toHaveLength(10);
  });
});

describe("待つモード", () => {
  beforeEach(() => session.configure({ mode: "wait" }));
  const { state, beat } = {
    state: () => session.transport.state,
    beat: () => session.transport.beatAt(performance.now()),
  };

  test("組のすべての音がそろうまで止まる。離す必要はない", () => {
    begin();
    pass(1000);
    expect([state(), beat()]).toEqual(["waiting", 0]);
    press(60);
    pass(500);
    expect(state()).toBe("waiting");
    press(36);
    pass(400);
    expect(state()).toBe("playing");
    pass(300);
    expect([state(), beat()]).toEqual(["waiting", 1]);
  });

  test("間違えた音は数えるが、進行を妨げない", () => {
    begin();
    pass(100);
    press(61);
    expect(session.lastWrong?.midi).toBe(61);
    press(60, 36);
    pass(100);
    expect(state()).toBe("playing");
  });

  test("少し早く弾いても、弾き直しにならない", () => {
    begin();
    pass(10);
    press(60, 36);
    pass(400);
    press(62);
    pass(300);
    expect(state()).toBe("playing");
    expect(beat()).toBeGreaterThan(1.3);
  });

  test("アプリが弾く手の同じ拍の音は、そろったときに鳴る", () => {
    session.configure({ hands: "R" });
    begin();
    pass(1000);
    expect(output.notes(0)).toEqual([]);
    press(60);
    pass(100);
    expect(output.notes(0).map((n) => n[0])).toEqual(["36"]);
  });

  test("早めに弾き続けても、アプリが弾く手の音は抜けない", () => {
    session.configure({ hands: "R" });
    begin();
    press(60);
    for (const midi of [62, 64, 65, 67, 69, 71, 72, 74, 76, 77, 79]) {
      pass(450);
      press(midi);
      pass(50);
    }
    pass(1000);
    expect(output.notes(0).map((n) => n[0])).toEqual(["36", "41", "43"]);
    expect(session.report).toEqual({ mistakes: 0, slow: [] });
  });

  test("1つの音だけのループでも、早めに弾けば止まらない", () => {
    session.configure({ hands: "L" });
    session.setLoop({ from: 0, to: 0 });
    begin();
    pass(10);
    press(36);
    for (let lap = 0; lap < 5; lap++) {
      pass(1900);
      expect(state()).toBe("playing");
      press(36);
      pass(100);
      expect(state()).toBe("playing");
    }
    pass(2100);
    expect([state(), beat()]).toEqual(["waiting", 0]);
  });

  test("最後まで弾くと、間違いの数と時間のかかった小節を示す", () => {
    session.configure({ hands: "R" });
    begin();
    for (const { midi } of score.timeline.notes.filter((n) => n.hand === "R")) {
      pass(midi === 69 ? 2500 : 550);
      if (midi === 71) press(70);
      press(midi);
    }
    pass(1000);
    expect(state()).toBe("stopped");
    expect(session.report?.mistakes).toBe(1);
    expect(session.report?.slow[0]?.measureIndex).toBe(1);
  });

  test("弾ける範囲を外れた音は待たない", () => {
    session.setRange({ lowest: 48, highest: 103 });
    begin();
    pass(100);
    press(60);
    pass(100);
    expect(state()).toBe("playing");
  });
});

describe("メトロノームの拍", () => {
  const withMeter = (count: number, unit: number, measures: number[], endBeat: number): LoadedScore => ({
    ...score,
    timeline: {
      ...score.timeline,
      measures: measures.map((beat, index) => ({ index, beat, elementId: "" })),
      endBeat,
    },
    meters: [{ beat: 0, count, unit }],
  });
  test("弱起は小節の後ろ側として数え、カウントは弱起の前まで", () => {
    const pickup = withMeter(4, 4, [0, 1, 5], 9);
    expect(buildPulses(pickup).map((p) => [p.beat, p.accent])).toEqual([
      [0, false],
      [1, true],
      [2, false],
      [3, false],
      [4, false],
      [5, true],
      [6, false],
      [7, false],
      [8, false],
    ]);
    expect(countInFor(pickup, 0).pulses.map((p) => p.beat)).toEqual([-3, -2, -1]);
    expect(countInFor(pickup, 1).pulses).toHaveLength(4);
  });
  test("6/8は付点四分音符で数える", () => {
    const compound = withMeter(6, 8, [0, 3], 6);
    expect(buildPulses(compound).map((p) => p.beat)).toEqual([0, 1.5, 3, 4.5]);
    expect(countInFor(compound, 0).pulses.map((p) => p.beat)).toEqual([-3, -1.5]);
  });
});

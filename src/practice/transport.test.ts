import { beforeEach, describe, expect, test } from "vitest";
import type { Timeline } from "../core/types.ts";
import { Transport } from "./transport.ts";

/** 4拍の小節が4つ。0〜8拍は120BPM、8拍からは60BPM */
const timeline: Timeline = {
  notes: [],
  tempos: [
    { beat: 0, bpm: 120 },
    { beat: 8, bpm: 60 },
  ],
  measures: [0, 4, 8, 12].map((beat, index) => ({ index, beat, elementId: `m${index}` })),
  endBeat: 16,
};

let now = 0;
let t: Transport;
beforeEach(() => {
  now = 1000;
  t = new Transport(timeline, () => now);
});
const beat = () => t.beatAt(now);
/** カウントインを終えて、曲の頭にいる状態にする */
const start = () => {
  t.play({ countIn: 4 });
  now += 2000;
  t.update();
};

test("カウントインは1小節。手前の拍から数えて演奏に入る", () => {
  t.play({ countIn: 4 });
  expect(t.state).toBe("countIn");
  expect(beat()).toBeCloseTo(-4);
  now += 1500;
  t.update();
  expect(beat()).toBeCloseTo(-1);
  now += 500;
  t.update();
  expect(t.state).toBe("playing");
  expect(beat()).toBeCloseTo(0);
});

test("テンポの変化をまたいで進み、終わりで止まる", () => {
  start();
  now += 4000 + 3000;
  expect(beat()).toBeCloseTo(11);
  now += 60_000;
  t.update();
  expect([t.state, beat()]).toEqual(["stopped", 16]);
  t.play({ countIn: 4 });
  expect(t.perfAt(0)).toBeCloseTo(now + 2000);
});

describe("速度の変更", () => {
  test("同じ拍に留まり、そのあとの進み方だけが変わる", () => {
    start();
    now += 1234;
    const before = beat();
    t.setSpeed(0.5);
    expect(beat()).toBeCloseTo(before, 9);
    now += 1000;
    expect(beat()).toBeCloseTo(before + 1, 9);
  });
  test("何度変えても、ずれが溜まらない", () => {
    start();
    now += 100;
    const before = beat();
    for (let i = 0; i < 1000; i++) t.setSpeed(i % 2 ? 0.7 : 1.1);
    expect(beat()).toBeCloseTo(before, 6);
  });
  test("カウントイン中は、残りの拍数を保つ", () => {
    t.play({ countIn: 4 });
    now += 1000;
    t.setSpeed(0.5);
    expect(beat()).toBeCloseTo(-2);
    now += 1999;
    t.update();
    expect(t.state).toBe("countIn");
    now += 1;
    t.update();
    expect(t.state).toBe("playing");
  });
  test("5%刻みで、25〜150%に収める", () => {
    const at = (v: number) => {
      t.setSpeed(v);
      return t.speed;
    };
    expect([at(0.71), at(0.1), at(9), at(0.35)]).toEqual([0.7, 0.25, 1.5, 0.35]);
  });
});

test("一時停止した位置を保ち、再開は小節の頭から", () => {
  start();
  now += 3000;
  t.pause();
  now += 99_999;
  expect(beat()).toBeCloseTo(6);
  t.play({ countIn: 4 });
  expect(t.perfAt(4)).toBeCloseTo(now + 2000);
});

test("カウントイン中に止めると、開始位置に戻る", () => {
  t.seek(4);
  t.play({ countIn: 4 });
  now += 500;
  t.pause();
  expect(beat()).toBe(4);
});

test("再生中に飛ぶと、その位置から続く", () => {
  start();
  t.seek(8);
  now += 1000;
  expect([t.state, beat()]).toEqual(["playing", 9]);
  t.seek(-5);
  expect(beat()).toBe(0);
});

test("ループは何周しても正確に戻る", () => {
  t.setLoop({ from: 4, to: 12 });
  t.play({ countIn: 4 });
  now = t.perfAt(4);
  t.update();
  const lap = 2000 + 4000;
  now += 500;
  for (const laps of [0, 1, 1000]) expect(t.beatAt(now + lap * laps)).toBeCloseTo(5, 6);
  now += lap * 3;
  t.update();
  expect(t.state).toBe("playing");
  t.setLoop(null);
  expect(beat()).toBeCloseTo(5, 6);
});

test("perfAt は beatAt の逆になる", () => {
  start();
  t.setSpeed(0.7);
  for (const b of [0, 3.5, 8, 15]) expect(t.beatAt(t.perfAt(b))).toBeCloseTo(b, 9);
});

test("小節番号は、小節の頭で切り替わる", () => {
  expect([-1, 0, 3.99, 4, 15, 16].map((b) => t.measureIndexAt(b))).toEqual([0, 0, 0, 1, 3, 3]);
});

test("ループの外へ飛ぶと、範囲の頭に移る", () => {
  t.setLoop({ from: 4, to: 12 });
  for (const outside of [0, 12, 16]) {
    t.seek(outside);
    expect(beat()).toBe(4);
  }
  t.seek(8);
  expect(beat()).toBe(8);
});

describe("待つ拍", () => {
  test("その拍で止まり、放すと時間の経過に関係なくそこから続く", () => {
    start();
    t.setHold({ beat: 2, laps: 0 });
    now += 5000;
    expect(beat()).toBe(2);
    t.update();
    expect(t.state).toBe("waiting");
    now += 5000;
    t.setHold(null);
    now += 500;
    expect([t.state, beat()]).toEqual(["playing", 3]);
  });
  test("ループの先の周にある拍で止まる", () => {
    t.setLoop({ from: 0, to: 4 });
    start();
    t.setHold({ beat: 1, laps: 2 });
    for (let i = 0; i < 8; i++) {
      now += 500;
      t.update();
      expect(t.state).toBe("playing");
    }
    now += 500;
    t.update();
    expect([t.state, beat()]).toEqual(["waiting", 1]);
  });
});

test("spans は、細かく区切っても抜けや重なりがなく、時刻が beatAt と合う", () => {
  t.setLoop({ from: 4, to: 12 });
  t.play({ countIn: 4 });
  const begin = now;
  const seen: number[] = [];
  for (let ms = begin; ms < begin + 2000 + 6000 * 2; ms += 37) {
    now = ms;
    t.update();
    for (const span of t.spans(ms, Math.min(ms + 37, begin + 2000 + 6000 * 2))) {
      for (let b = 4; b < 12; b++) {
        if (b >= span.from - 1e-6 && b < span.to - 1e-6) {
          seen.push(b);
          expect(t.beatAt(span.msAt(b) + 0.001)).toBeCloseTo(b, 4);
        }
      }
    }
  }
  const lap = [4, 5, 6, 7, 8, 9, 10, 11];
  expect(seen).toEqual([...lap, ...lap]);
});

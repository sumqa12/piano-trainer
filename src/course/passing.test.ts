import { describe, expect, test } from "vitest";
import type { TakeResult } from "../practice/liveJudge.ts";
import { judgeExercise, judgeFinal } from "./passing.ts";

const take = (change: Partial<TakeResult> = {}): TakeResult => ({
  total: 80,
  noteScore: 1,
  timingScore: 1,
  hitRate: { R: 0.75, L: 0.75 },
  medianErrorMs: 0,
  counts: { perfect: 1, good: 0, ok: 0, miss: 0, extra: 0 },
  touch: { velocity: { R: 80, L: 80 }, length: 1 },
  measures: new Map(),
  fromMeasure: 0,
  toMeasure: 7,
  fromMeasureHead: true,
  speed: 1,
  played: [],
  ...change,
});
const both = { hands: ["R", "L"] as const, measureCount: 8 };

describe("最終課題・演奏", () => {
  test("条件ちょうどで合格する", () => {
    expect(judgeFinal(take(), both)).toEqual({ passed: true, missing: [] });
  });
  test.each([
    [{ total: 79 }, "80点以上"],
    [{ hitRate: { R: 0.749, L: 1 } }, "右手の正解率を75%以上にする（今回は74%）"],
    [{ hitRate: { R: 1, L: 0.5 } }, "左手"],
    [{ hitRate: { R: 1, L: null } }, "左手"],
    [{ speed: 0.95 }, "速度を100%以上"],
    [{ fromMeasure: 1 }, "最初から最後まで"],
    [{ toMeasure: 6 }, "最初から最後まで"],
  ])("%o なら不合格にし、足りないことを示す", (change, text) => {
    const { passed, missing } = judgeFinal(take(change), both);
    expect(passed).toBe(false);
    expect(missing).toHaveLength(1);
    expect(missing[0]).toContain(text);
  });
  test("片手では合格しない", () => {
    expect(judgeFinal(take(), { ...both, hands: ["R"] }).missing).toEqual(["両手で弾く"]);
  });
});

test("練習曲は、指定の速度と点で合格する", () => {
  const pass = { speed: 0.8, score: 70 };
  expect(judgeExercise(take({ total: 70, speed: 0.8, hitRate: { R: 1, L: 0.2 } }), pass, both).passed).toBe(
    true,
  );
  expect(judgeExercise(take({ total: 69, speed: 0.75 }), pass, both).missing).toHaveLength(2);
});

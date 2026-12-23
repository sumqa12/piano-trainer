import { expect, test, vi } from "vitest";
import { CalibrationRun, evaluateTaps } from "./calibration.ts";

const clicks = Array.from({ length: 12 }, (_, i) => 5000 + i * 600);

test("ずれの中央値を校正値にする。1回の大きな外れには動かされない", () => {
  const taps = clicks.map((c, i) => c + 30 + (i % 3) * 5);
  taps[4] = clicks[4]! + 200;
  expect(evaluateTaps(clicks, taps)).toEqual({ kind: "ok", ms: 35 });
  expect(
    evaluateTaps(
      clicks,
      clicks.map((c) => c - 20),
    ),
  ).toEqual({ kind: "ok", ms: -20 });
});
test("ばらつきが大きいときと、叩いた回数が足りないときは、値を出さない", () => {
  expect(
    evaluateTaps(
      clicks,
      clicks.map((c, i) => c + (i % 2 ? 80 : -20)),
    ).kind,
  ).toBe("scattered");
  expect(evaluateTaps(clicks, clicks.slice(0, 7)).kind).toBe("few");
  expect(evaluateTaps(clicks, []).kind).toBe("few");
});

test("16回鳴らし、慣れるための4回を除いて測る", () => {
  vi.useFakeTimers({ toFake: ["setInterval", "clearInterval", "performance"] });
  const heard: number[] = [];
  const silent = () => {};
  const output = {
    latencyMs: 40,
    sync: silent,
    stopAll: silent,
    playNote: () => silent,
    playClick: (_: boolean, atMs: number) => {
      heard.push(atMs);
      return silent;
    },
  };
  const onEnd = vi.fn();
  const run = new CalibrationRun(output, onEnd);
  let next = 0;
  for (let ms = 0; ms < 12_000; ms++) {
    vi.advanceTimersByTime(1);
    const click = heard[next];
    // 最初の4回はでたらめに叩き、あとは25ms遅れて叩く
    if (click !== undefined && performance.now() >= click + (next < 4 ? 200 : 25)) {
      run.tap(performance.now());
      next++;
    }
  }
  vi.useRealTimers();
  expect(heard).toHaveLength(16);
  expect(onEnd).toHaveBeenCalledOnce();
  const result = onEnd.mock.calls[0]![0];
  expect(result.kind).toBe("ok");
  expect(Math.abs(result.ms - 25)).toBeLessThanOrEqual(1);
});

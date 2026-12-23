import { expect, test } from "vitest";
import { buildPaths, xAt } from "./cursor.ts";

const a = { system: 0, left: 0, right: 100 };
const b = { system: 0, left: 100, right: 200 };
const c = { system: 1, left: 0, right: 150 };

test("音符の位置に合わせ、小節の境目と段の変わり目をつなぐ", () => {
  const [first, second, third] = buildPaths([
    {
      beat: 0,
      end: 4,
      box: a,
      notes: [
        { beat: 0, x: 20 },
        { beat: 0, x: 22 },
        { beat: 2, x: 60 },
      ],
    },
    { beat: 4, end: 8, box: b, notes: [{ beat: 5, x: 140 }] },
    { beat: 8, end: 12, box: c, notes: [] },
  ]);
  expect([0, 1, 2, 3, 4].map((x) => xAt(first!, x))).toEqual([20, 40, 60, 80, 100]);
  expect([4, 5, 8].map((x) => xAt(second!, x))).toEqual([100, 140, 200]);
  expect([-3, 8, 10, 99].map((x) => xAt(third!, x))).toEqual([0, 0, 75, 150]);
});

test("反復で前に戻る小節は、右端まで進んでから戻る", () => {
  const [first] = buildPaths([
    { beat: 0, end: 4, box: b, notes: [{ beat: 0, x: 120 }] },
    { beat: 4, end: 8, box: a, notes: [{ beat: 4, x: 20 }] },
  ]);
  expect(xAt(first!, 3.999)).toBeCloseTo(200, 0);
});

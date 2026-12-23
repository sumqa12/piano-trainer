import { expect, test } from "vitest";
import { keyLayout, noteName } from "./keys.ts";

test("76鍵は白鍵45、黒鍵31になる", () => {
  const { keys, whites } = keyLayout(28, 103);
  expect(whites).toBe(45);
  expect(keys.filter((k) => k.black)).toHaveLength(31);
});

test("音名は中央のドをC4とする", () => {
  expect([28, 60, 61, 103].map(noteName)).toEqual(["E1", "C4", "C♯4", "G7"]);
});

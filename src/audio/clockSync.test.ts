import { expect, test } from "vitest";
import { ClockSync } from "./clockSync.ts";

test("1回ごとの揺れをならし、時計の速さの違いには付いていく", () => {
  const clock = new ClockSync();
  let worst = 0;
  // 音声時計が1万分の1だけ速く、読み取りに ±5ms の揺れがある状態で5分間
  for (let ms = 0; ms < 300_000; ms += 25) {
    const real = ms * 1.0001 + 700;
    clock.add(real + ((ms / 25) % 3) * 5 - 5, ms);
    if (ms > 1000) worst = Math.max(worst, Math.abs(clock.toContextMs(ms) - real));
  }
  expect(worst).toBeLessThan(1);
});

test("単発の外れは無視し、続けば新しい対応に切り替える", () => {
  const clock = new ClockSync();
  for (let i = 0; i < 50; i++) clock.add(i * 25, i * 25);
  clock.add(2000, 1250);
  expect(clock.toContextMs(1250)).toBe(1250);
  for (let i = 0; i < 4; i++) clock.add(1000 + i * 25, 1300 + i * 25);
  expect(clock.toContextMs(1400)).toBe(1100);
});

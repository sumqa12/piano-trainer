/** 76鍵の標準的な配列。測った範囲が正しく見えるかの目安と、画面の鍵盤の初期値にだけ使う。 */
export const STANDARD_76 = { lowest: 28, highest: 103 } as const;

export type RangeVerdict =
  | { kind: "standard" }
  /** 右端が左端より低いなど、測り間違い */
  | { kind: "invalid" }
  | { kind: "octaveShift"; octaves: number }
  | { kind: "transpose"; semitones: number }
  /** 76鍵ではない。別の機種か、端でない鍵を弾いた */
  | { kind: "otherSize"; keys: number };

export function judgeRange(lowest: number, highest: number): RangeVerdict {
  if (highest <= lowest) return { kind: "invalid" };
  const shift = lowest - STANDARD_76.lowest;
  if (highest - STANDARD_76.highest !== shift) return { kind: "otherSize", keys: highest - lowest + 1 };
  if (shift === 0) return { kind: "standard" };
  return shift % 12 === 0
    ? { kind: "octaveShift", octaves: shift / 12 }
    : { kind: "transpose", semitones: shift };
}

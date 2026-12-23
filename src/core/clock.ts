import type { ExpectedNote } from "./scoring.ts";
import type { Beat, Hand, TempoPoint, Timeline } from "./types.ts";

/** 曲頭からの経過ms。speed は 1 = 原速、0.5 = 半分の速さ。 */
export function beatToMs(tempos: TempoPoint[], beat: Beat, speed = 1): number {
  let ms = 0;
  for (let i = 0; i < tempos.length; i++) {
    const { beat: from, bpm } = tempos[i]!;
    if (beat <= from && i > 0) break;
    const to = Math.min(beat, tempos[i + 1]?.beat ?? Infinity);
    ms += ((to - from) * 60000) / (bpm * speed);
  }
  return ms;
}

export function msToBeat(tempos: TempoPoint[], ms: number, speed = 1): Beat {
  let rest = ms;
  for (let i = 0; i < tempos.length; i++) {
    const { beat: from, bpm } = tempos[i]!;
    const next = tempos[i + 1]?.beat ?? Infinity;
    const len = ((next - from) * 60000) / (bpm * speed);
    if (rest < len || next === Infinity) return from + (rest * bpm * speed) / 60000;
    rest -= len;
  }
  return 0;
}

/** 採点対象を作る。同時刻・同鍵（両手のユニゾンなど）は1音にまとめる。 */
export function toExpected(tl: Timeline, hands: Hand[], speed = 1): (ExpectedNote & { hands: Hand[] })[] {
  const merged = new Map<string, ExpectedNote & { hands: Hand[] }>();
  for (const n of tl.notes) {
    if (!hands.includes(n.hand)) continue;
    const key = `${n.midi}@${n.onset.toFixed(4)}`;
    const same = merged.get(key);
    if (same) {
      same.graded ||= n.graded;
      if (!same.hands.includes(n.hand)) same.hands.push(n.hand);
      continue;
    }
    merged.set(key, {
      id: n.id,
      midi: n.midi,
      onsetMs: beatToMs(tl.tempos, n.onset, speed),
      graded: n.graded,
      hands: [n.hand],
    });
  }
  return [...merged.values()].sort((a, b) => a.onsetMs - b.onsetMs);
}

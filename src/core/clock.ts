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

/** 弾くべき1音。楽譜では複数の音符になることがある */
export interface ExpectedEvent {
  id: string;
  /** 楽譜の要素。ユニゾンやタイでは複数 */
  elementIds: string[];
  midi: number;
  beat: Beat;
  duration: Beat;
  graded: boolean;
  hands: Hand[];
  measureIndex: number;
}

/** 採点対象を作る。同時刻・同鍵（両手のユニゾンなど）は1音にまとめる。 */
export function expectedEvents(tl: Timeline, hands: readonly Hand[]): ExpectedEvent[] {
  const merged = new Map<string, ExpectedEvent>();
  for (const n of tl.notes) {
    if (!hands.includes(n.hand)) continue;
    const key = `${n.midi}@${n.onset.toFixed(4)}`;
    const same = merged.get(key);
    if (same) {
      same.graded ||= n.graded;
      same.duration = Math.max(same.duration, n.duration);
      same.elementIds.push(...n.elementIds);
      if (!same.hands.includes(n.hand)) same.hands.push(n.hand);
      continue;
    }
    merged.set(key, {
      id: n.id,
      elementIds: [...n.elementIds],
      midi: n.midi,
      beat: n.onset,
      duration: n.duration,
      graded: n.graded,
      hands: [n.hand],
      measureIndex: n.measureIndex,
    });
  }
  return [...merged.values()].sort((a, b) => a.beat - b.beat);
}

/** 採点対象を、曲頭からのミリ秒で表したもの */
export function toExpected(tl: Timeline, hands: Hand[], speed = 1): (ExpectedNote & { hands: Hand[] })[] {
  return expectedEvents(tl, hands).map(({ id, midi, beat, graded, hands: by }) => ({
    id,
    midi,
    onsetMs: beatToMs(tl.tempos, beat, speed),
    graded,
    hands: by,
  }));
}

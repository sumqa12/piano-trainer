import type { Beat } from "../core/types.ts";
import { type LoadedScore, type MeterPoint, pulseOf } from "../score/readScore.ts";
import { BEAT_EPSILON } from "./transport.ts";

/** メトロノームの1打 */
export interface Pulse {
  beat: Beat;
  accent: boolean;
}

const meterAt = (score: LoadedScore, beat: Beat): MeterPoint =>
  score.meters.findLast((m) => m.beat <= beat + BEAT_EPSILON) ?? { beat: 0, count: 4, unit: 4 };
const fullLength = ({ count, unit }: MeterPoint): Beat => (count * 4) / unit;
const lengthOf = ({ timeline }: LoadedScore, index: number): Beat =>
  (timeline.measures[index + 1]?.beat ?? timeline.endBeat) - (timeline.measures[index]?.beat ?? 0);

/** 弱起で欠けている長さ */
const missingAtStart = (score: LoadedScore): Beat =>
  Math.max(0, fullLength(meterAt(score, 0)) - lengthOf(score, 0));

/** 曲全体のメトロノーム。弱起の小節は、拍子の後ろ側に当てはめる。 */
export function buildPulses(score: LoadedScore): Pulse[] {
  return score.timeline.measures.flatMap(({ beat }, i) => {
    const meter = meterAt(score, beat);
    const step = pulseOf(meter);
    const offset = i === 0 ? missingAtStart(score) : 0;
    const count = Math.round(fullLength(meter) / step);
    return Array.from({ length: count }, (_, k) => ({
      beat: beat + k * step - offset,
      accent: k === 0,
    })).filter((p) => p.beat >= beat - BEAT_EPSILON && p.beat < beat + lengthOf(score, i) - BEAT_EPSILON);
  });
}

/**
 * 1小節のカウント。弱起の曲の頭では、弱起の前までを数える（4拍子で1拍の弱起なら「1、2、3」）。
 * 拍は、始める拍からの差（負の数）で表す。
 */
export function countInFor(score: LoadedScore, start: Beat): { beats: Beat; step: Beat; pulses: Pulse[] } {
  const meter = meterAt(score, start);
  const step = pulseOf(meter);
  const full = fullLength(meter);
  const missing = start < BEAT_EPSILON ? missingAtStart(score) : 0;
  let beats = missing || full;
  if (beats < step * 2 - BEAT_EPSILON) beats += full;
  const pulses = Array.from({ length: Math.round(beats / step) }, (_, k) => ({
    beat: k * step - beats,
    accent: Math.abs((k * step) % full) < BEAT_EPSILON,
  }));
  return { beats, step, pulses };
}

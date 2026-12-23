import { FINAL_PLAY } from "../core/rules.ts";
import type { Hand } from "../core/types.ts";
import type { TakeResult } from "../practice/liveJudge.ts";

export interface Verdict {
  passed: boolean;
  /** 合格に足りなかったこと */
  missing: string[];
}
export interface PlayContext {
  hands: readonly Hand[];
  measureCount: number;
}

const percent = (rate: number) => `${Math.round(rate * 100)}%`;

function commonFaults(result: TakeResult, speed: number, { hands, measureCount }: PlayContext): string[] {
  const { fromMeasure, toMeasure, fromMeasureHead } = result;
  const whole = fromMeasure === 0 && fromMeasureHead && toMeasure === measureCount - 1;
  return [
    ...(whole ? [] : ["最初から最後まで弾く"]),
    ...(hands.length === 2 ? [] : ["両手で弾く"]),
    ...(result.speed >= speed ? [] : [`速度を${percent(speed)}以上にする（今回は${percent(result.speed)}）`]),
  ];
}
const scoreFault = (total: number, want: number) =>
  total >= want ? [] : [`${want}点以上を取る（今回は${total}点）`];
const verdict = (missing: string[]): Verdict => ({ passed: missing.length === 0, missing });

/** レッスンの練習曲の合否 */
export const judgeExercise = (
  result: TakeResult,
  pass: { speed: number; score: number },
  context: PlayContext,
): Verdict =>
  verdict([...commonFaults(result, pass.speed, context), ...scoreFault(result.total, pass.score)]);

/** 最終課題・演奏の合否 */
export function judgeFinal(result: TakeResult, context: PlayContext): Verdict {
  const { speed, total, hitRate } = FINAL_PLAY;
  const weak = (["R", "L"] as const).flatMap((hand) => {
    const rate = result.hitRate[hand] ?? 0;
    const name = hand === "R" ? "右手" : "左手";
    // 74.6%を「75%」と見せて不合格にしないよう、切り捨てる
    return rate >= hitRate
      ? []
      : [`${name}の正解率を${percent(hitRate)}以上にする（今回は${Math.floor(rate * 100)}%）`];
  });
  return verdict([...commonFaults(result, speed, context), ...scoreFault(result.total, total), ...weak]);
}

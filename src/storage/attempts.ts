import { RULES_VERSION } from "../core/rules.ts";
import type { TakeResult } from "../practice/liveJudge.ts";
import { type Attempt, db } from "./db.ts";

export type AttemptContext = Pick<Attempt, "pieceId" | "context" | "view" | "hands"> & {
  measureCount: number;
};

export function toAttempt(result: TakeResult, context: AttemptContext, endedAt = new Date()): Attempt {
  const { measureCount, ...rest } = context;
  const whole = result.fromMeasure === 0 && result.toMeasure === measureCount - 1;
  const lengthMs = result.played.at(-1)?.onMs ?? 0;
  return {
    id: crypto.randomUUID(),
    ...rest,
    startedAt: new Date(endedAt.getTime() - Math.max(0, lengthMs)).toISOString(),
    speed: result.speed,
    range: whole ? null : { fromMeasure: result.fromMeasure, toMeasure: result.toMeasure },
    total: result.total,
    noteScore: result.noteScore,
    timingScore: result.timingScore,
    hitRate: result.hitRate,
    medianErrorMs: result.medianErrorMs,
    measureMisses: Object.fromEntries(
      [...result.measures].filter(([, m]) => m.misses > 0).map(([index, m]) => [index, m.misses]),
    ),
    played: result.played,
    rulesVersion: RULES_VERSION,
  };
}

/** 同じ条件の点だけを比べる。採点基準の版が違えば比べない。 */
export const sameCondition = (a: Attempt, b: Attempt) =>
  a.pieceId === b.pieceId &&
  a.context === b.context &&
  a.speed === b.speed &&
  a.rulesVersion === b.rulesVersion &&
  [...a.hands].sort().join() === [...b.hands].sort().join() &&
  a.range?.fromMeasure === b.range?.fromMeasure &&
  a.range?.toMeasure === b.range?.toMeasure;

/**
 * 記録を残し、同じ条件でのそれまでの最高点を返す（なければ null）。
 * 演奏の中身は場所を取るので、最終課題と自己最高のものだけに残す。
 */
export async function saveAttempt(attempt: Attempt): Promise<number | null> {
  const tx = (await db()).transaction("attempts", "readwrite");
  const rivals = (await tx.store.index("pieceId").getAll(attempt.pieceId)).filter((a) =>
    sameCondition(a, attempt),
  );
  const best = rivals.length > 0 ? Math.max(...rivals.map((a) => a.total)) : null;
  const isBest = best === null || attempt.total > best;
  const isFinal = attempt.context === "final";
  if (isBest && !isFinal) {
    for (const old of rivals) if (old.played) await tx.store.put({ ...old, played: null });
  }
  await tx.store.put(isBest || isFinal ? attempt : { ...attempt, played: null });
  await tx.done;
  return best;
}

/** 曲ごとの、両手で通したときの最高点。採点基準が今と同じ記録だけを見る。 */
export async function bestScores(): Promise<Map<string, { total: number; speed: number }>> {
  const best = new Map<string, { total: number; speed: number }>();
  for (const { pieceId, total, speed, range, hands, rulesVersion } of await (await db()).getAll("attempts")) {
    if (range || hands.length < 2 || rulesVersion !== RULES_VERSION) continue;
    const old = best.get(pieceId);
    if (!old || total > old.total || (total === old.total && speed > old.speed))
      best.set(pieceId, { total, speed });
  }
  return best;
}

export const countAttempts = async () => (await db()).count("attempts");

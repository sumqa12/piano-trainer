import { GRADE_MS, GRADE_WEIGHT, NOTE_SHARE, WINDOW_MS } from "./rules.ts";

export interface ExpectedNote {
  id: string;
  midi: number;
  onsetMs: number;
  graded: boolean;
}
export interface Input {
  midi: number;
  onMs: number;
}
export type Grade = "perfect" | "good" | "ok";
export interface Hit {
  id: string;
  errorMs: number;
  grade: Grade;
}

export function gradeOf(errorMs: number): Grade {
  const a = Math.abs(errorMs);
  return a <= GRADE_MS.perfect ? "perfect" : a <= GRADE_MS.good ? "good" : "ok";
}

export function scoreOf(grades: Grade[], misses: number, extras: number) {
  const tp = grades.length;
  const denom = 2 * tp + misses + extras;
  const noteScore = denom === 0 ? 0 : (2 * tp) / denom;
  const timingScore = tp === 0 ? 0 : grades.reduce((sum, g) => sum + GRADE_WEIGHT[g], 0) / tp;
  const total = Math.round(100 * noteScore * (NOTE_SHARE + (1 - NOTE_SHARE) * timingScore));
  return { noteScore, timingScore, total };
}

/** 同じ鍵の判定窓が重ならないように、隣の同音との間隔の半分で窓を切る。 */
export function buildWindows(expected: ExpectedNote[], windowMs = WINDOW_MS) {
  const byPitch = new Map<number, ExpectedNote[]>();
  for (const e of expected) (byPitch.get(e.midi) ?? byPitch.set(e.midi, []).get(e.midi)!).push(e);
  const out = new Map<number, { note: ExpectedNote; from: number; to: number }[]>();
  for (const [midi, list] of byPitch) {
    list.sort((a, b) => a.onsetMs - b.onsetMs);
    out.set(
      midi,
      list.map((note, i) => {
        const prev = i > 0 ? (note.onsetMs - list[i - 1]!.onsetMs) / 2 : Infinity;
        const next = i < list.length - 1 ? (list[i + 1]!.onsetMs - note.onsetMs) / 2 : Infinity;
        return {
          note,
          from: note.onsetMs - Math.min(windowMs, prev),
          to: note.onsetMs + Math.min(windowMs, next),
        };
      }),
    );
  }
  return out;
}

/** 演奏全体をまとめて採点する。演奏中の判定（practice/liveJudge.ts）は、これと同じ結果になる。 */
export function judge(expected: ExpectedNote[], inputs: Input[], windowMs = WINDOW_MS) {
  const windows = buildWindows(expected, windowMs);
  const hits = new Map<string, Hit>();
  const extras: Input[] = [];
  for (const input of [...inputs].sort((a, b) => a.onMs - b.onMs)) {
    const w = windows.get(input.midi)?.find((x) => input.onMs >= x.from && input.onMs < x.to);
    if (!w) {
      extras.push(input);
      continue;
    }
    if (hits.has(w.note.id)) {
      if (w.note.graded) extras.push(input);
      continue;
    }
    const errorMs = input.onMs - w.note.onsetMs;
    hits.set(w.note.id, { id: w.note.id, errorMs, grade: gradeOf(errorMs) });
  }
  const graded = expected.filter((e) => e.graded);
  const gradedHits = graded.flatMap((e) => hits.get(e.id) ?? []);
  const misses = graded.filter((e) => !hits.has(e.id));
  const score = scoreOf(
    gradedHits.map((h) => h.grade),
    misses.length,
    extras.length,
  );
  return { hits, misses, extras, ...score };
}

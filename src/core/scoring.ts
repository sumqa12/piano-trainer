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

export const WINDOW_MS = 150;
const GRADE = { perfect: 40, good: 90 } as const;
const WEIGHT: Record<Grade, number> = { perfect: 1, good: 0.8, ok: 0.5 };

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
    const a = Math.abs(errorMs);
    hits.set(w.note.id, {
      id: w.note.id,
      errorMs,
      grade: a <= GRADE.perfect ? "perfect" : a <= GRADE.good ? "good" : "ok",
    });
  }
  const graded = expected.filter((e) => e.graded);
  const gradedHits = graded.flatMap((e) => hits.get(e.id) ?? []);
  const misses = graded.filter((e) => !hits.has(e.id));
  const tp = gradedHits.length;
  const denom = 2 * tp + misses.length + extras.length;
  const noteScore = denom === 0 ? 0 : (2 * tp) / denom;
  const timingScore = tp === 0 ? 0 : gradedHits.reduce((s, h) => s + WEIGHT[h.grade], 0) / tp;
  const total = Math.round(100 * noteScore * (0.7 + 0.3 * timingScore));
  return { hits, misses, extras, noteScore, timingScore, total };
}

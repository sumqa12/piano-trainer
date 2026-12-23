import type { Beat } from "../core/types.ts";

/** 楽譜に書かれた小節1つの、画面上の位置 */
export interface MeasureBox {
  /** 段の番号 */
  system: number;
  left: number;
  right: number;
}
export interface MeasurePath {
  system: number;
  /** 拍の順。位置は必ず右へ進む */
  points: { beat: Beat; x: number }[];
}

/**
 * 演奏順の小節ごとに、拍から横位置への対応を作る。
 * 音符のある拍は音符の位置に合わせ、間は等速でつなぐ。
 */
export function buildPaths(
  measures: { beat: Beat; end: Beat; box: MeasureBox; notes: { beat: Beat; x: number }[] }[],
): MeasurePath[] {
  const paths = measures.map(({ beat, box, notes }) => {
    const points: MeasurePath["points"] = [];
    for (const note of [...notes].sort((a, b) => a.beat - b.beat || a.x - b.x)) {
      const last = points.at(-1);
      if (!last || (note.beat > last.beat && note.x > last.x)) points.push(note);
    }
    // 小節の頭に音符がなければ、小節の左端から始める
    if (!points[0] || points[0].beat > beat) points.unshift({ beat, x: box.left });
    return { system: box.system, points };
  });
  return paths.map((path, i) => {
    const { end, box } = measures[i]!;
    const next = measures[i + 1];
    // 同じ段で隣へ続くなら次の頭まで、段が変わるか反復で戻るなら小節の右端まで進む
    const continues = next && next.box.system === box.system && Math.abs(next.box.left - box.right) < 2;
    return {
      ...path,
      points: [...path.points, { beat: end, x: continues ? paths[i + 1]!.points[0]!.x : box.right }],
    };
  });
}

export function xAt({ points }: MeasurePath, beat: Beat): number {
  const next = points.findIndex((p) => p.beat > beat);
  if (next === 0) return points[0]!.x;
  const b = points[next];
  if (!b) return points.at(-1)!.x;
  const a = points[next - 1]!;
  return a.x + ((b.x - a.x) * (beat - a.beat)) / (b.beat - a.beat);
}

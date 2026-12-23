import type { ScoreSource } from "../core/notation.ts";
import type { Example } from "../course/types.ts";
import { chordPitches, chordText, fifthsOf, pitchText, scalePitches } from "./names.ts";

export const DEFAULT_TEMPO = 80;

/** 解説の譜例を、譜面の定義にする。 */
export function exampleScore(example: Example): ScoreSource {
  if ("score" in example) return { fifths: 0, time: "4/4", ...example.score };
  if ("chord" in example) {
    const { chord, inversions = [0] } = example;
    return {
      fifths: 0,
      time: "4/4",
      hideTime: true,
      measures: inversions.map((n, i) => ({
        R: `${chordText(chordPitches(chord, n))}/1`,
        ...(i === 0 && { chords: chord }),
      })),
    };
  }
  const notes = scalePitches(example.scale).map(pitchText);
  return {
    fifths: fifthsOf(example.scale),
    time: "4/4",
    measures: [notes.slice(0, 4), notes.slice(4)].map((four) => ({
      R: `${four[0]}/4 ${four.slice(1).join(" ")}`,
    })),
  };
}

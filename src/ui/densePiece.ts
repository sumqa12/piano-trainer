import { toMusicXml } from "../core/musicXml.ts";
import { defineScore } from "../core/notation.ts";

const MEASURES = 84;

/** 1小節24音（右手16分音符、左手8分音符）で、2,016音の曲 */
export function densePiece() {
  const right = [
    "C4",
    "E4",
    "G4",
    "C5",
    "E5",
    "G5",
    "C6",
    "G5",
    "E5",
    "C5",
    "G4",
    "E4",
    "F4",
    "A4",
    "C5",
    "F5",
  ];
  const left = ["C2", "G2", "C3", "E3", "F2", "C3", "F3", "A3"];
  const voice = (notes: string[], type: number) => `${notes[0]}/${type} ${notes.slice(1).join(" ")}`;
  const measures = Array.from({ length: MEASURES }, () => ({
    R: voice(right, 16),
    L: voice(left, 8),
    chords: "C F",
  }));
  const title = "2,000音の検証用";
  return {
    title,
    musicXml: toMusicXml(defineScore({ fifths: 0, time: "4/4", measures }), { title, tempo: 120 }),
  };
}

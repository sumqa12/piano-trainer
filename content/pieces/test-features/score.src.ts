import { defineScore } from "../../../src/core/notation.ts";

/** 弱起、反復、括弧、タイ、装飾音、3連符、2声、臨時記号、テンポ・調・拍子の変化、両手のユニゾンを含む。 */
export default defineScore({
  fifths: 1,
  time: "4/4",
  measures: [
    { beats: 1, R: "D4/8 F#4", L: "r/4" },
    { repeat: "start", R: "G4/4 B4 D5/8 C5 B4 A4", L: "G2/2 [B2 D3 G3]", chords: "G ." },
    { R: "{D5} C5/4 B4/8. A4/16 G4/2~", L: "C3/4 E3 D3 [F#3 C4]", chords: "C D7/F#" },
    { R: "G4/4 3(A4/8 B4 C5) C#5/4 C5", L: "E3/2 [A2 E3]", chords: "Em A7" },
    { ending: 1, repeat: "end", R: "D5/2. D4/8 F#4", L: "D3/1", chords: "D7" },
    { ending: 2, R: "D5/1", L: "D3/2 D2", chords: "Dsus4" },
    {
      tempo: 66,
      fifths: -2,
      R: ["Bb4/2 A4", "D4/4 F4 Eb4/2"],
      L: "Bb2/8 F3 Bb3 F3 F2 C3 F3 C3",
      chords: "Bb F7",
    },
    { R: "Bb4/16 C5 D5 Eb5 F5/8 F5 F5/16 F5 F5/8 r/4", L: "Bb2/2 F2", chords: "Bbadd9 F" },
    { tempo: 96, time: "6/8", R: "Bb4/8 D5 F5 Bb5/4.", L: "Bb1/4. [F3 Bb3]", chords: "Bb ." },
    { R: "Bb3/2.", L: "Bb3/2.", chords: "Bb" },
  ],
});

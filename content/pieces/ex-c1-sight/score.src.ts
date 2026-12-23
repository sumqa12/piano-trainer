import { defineScore } from "../../../src/core/notation.ts";

export default defineScore({
  fifths: 1,
  time: "3/4",
  measures: [
    { R: "B4/4 D5 B4", L: "G3/2." },
    { R: "A4/4. G4/8 A4/4", L: "F#3/2." },
    { R: "G4/4 B4 D5", L: "E3/2." },
    { R: "C5/2.", L: "C3/4 E3 G3" },
    { R: "B4/4 D5 G5", L: "D3/2." },
    { R: "F#5/4. E5/8 D5/4", L: "D3/4 F#3 A3" },
    { R: "C5/4 A4 F#4", L: "D3/2 C3/4" },
    { R: "G4/2.", L: "G2/2." },
  ],
});

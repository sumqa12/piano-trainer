import { defineScore } from "../../../src/core/notation.ts";

export default defineScore({
  fifths: 0,
  time: "4/4",
  measures: [
    { R: "C5/4 E5 G5 C6", L: "C3/2 C2" },
    { R: "A5/4 F5 C5/2", L: "F2/2 F3" },
    { R: "B4/4 D5 G5 B5", L: "G2/2 D2" },
    { R: "C6/2 G5", L: "C2/2 C3" },
    { R: "E4/4 C4 G4 C4", L: "C4/4 G3 E3 C3" },
    { R: "A3/4 C4 F4 A4", L: "F3/2 F2" },
    { R: "G4/4 B3 D4 F4", L: "G2/2 B2" },
    { R: "E4/2 C4", L: "C2/1" },
  ],
});

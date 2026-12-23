import { defineScore } from "../../../src/core/notation.ts";

export default defineScore({
  fifths: 0,
  time: "4/4",
  measures: [
    { R: "C4/4 D4 E4 C4", L: "C3/1" },
    { R: "E4/4 F4 G4/2", L: "C3/2 E3" },
    { R: "r/1", L: "G3/4 F3 E3 D3" },
    { R: "r/1", L: "C3/2 G2" },
    { R: "G4/4 A4 G4 F4", L: "E3/2 F3" },
    { R: "E4/4 C4 E4/2", L: "G3/2 C3" },
    { R: "D4/4 E4 F4 D4", L: "G2/2 B2" },
    { R: "C4/1", L: "C3/1" },
  ],
});

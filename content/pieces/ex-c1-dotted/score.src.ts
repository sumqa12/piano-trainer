import { defineScore } from "../../../src/core/notation.ts";

export default defineScore({
  fifths: 0,
  time: "4/4",
  measures: [
    { R: "E4/4. F4/8 G4/4 E4", L: "C3/2 G3" },
    { R: "D4/4. E4/8 F4/2", L: "B2/2 G2" },
    { R: "E4/4. G4/8 C5/2~", L: "C3/2 E3" },
    { R: "C5/4 B4 A4/2", L: "F3/2 F2" },
    { R: "G4/4. A4/8 G4/4 F4", L: "E3/2 D3" },
    { R: "E4/2. D4/8 E4", L: "C3/2. C3/4" },
    { R: "F4/4. E4/8 D4/2~", L: "G2/2 B2" },
    { R: "D4/4 C4/2.", L: "G2/4 C3/2." },
  ],
});

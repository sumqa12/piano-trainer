import { defineScore } from "../../../src/core/notation.ts";

/** 主題をハ長調に移した16小節。13小節目の頭は、原曲どおり前の小節からタイで入る。 */
export default defineScore({
  fifths: 0,
  time: "4/4",
  measures: [
    { R: "E4/4 E4 F4 G4", L: "C3/2 E3" },
    { R: "G4/4 F4 E4 D4", L: "E3/2 G2" },
    { R: "C4/4 C4 D4 E4", L: "A2/2 C3" },
    { R: "E4/4. D4/8 D4/2", L: "G3/4 G2 B2/2" },
    { R: "E4/4 E4 F4 G4", L: "C3/4 G3 E3 G3" },
    { R: "G4/4 F4 E4 D4", L: "E3/4 G3 G2 B2" },
    { R: "C4/4 C4 D4 E4", L: "A2/4 E3 B2 C3" },
    { R: "D4/4. C4/8 C4/2", L: "G2/2 C3" },
    { R: "D4/4 D4 E4 C4", L: "G2/2 C3" },
    { R: "D4/4 E4/8 F4 E4/4 C4", L: "B2/2 C3" },
    { R: "D4/4 E4/8 F4 E4/4 D4", L: "B2/2 G#2" },
    { R: "C4/4 D4 G3 E4~", L: "A2/4 F#2 G2/2" },
    { R: "E4/4 E4 F4 G4", L: "C3/2 E3" },
    { R: "G4/4 F4 E4 D4", L: "E3/4 D3 C3 G2" },
    { R: "C4/4 C4 D4 E4", L: "A2/4 E3 F3 G3" },
    { R: "D4/4. C4/8 C4/2", L: "G3/4 G2 C3/2" },
  ],
});

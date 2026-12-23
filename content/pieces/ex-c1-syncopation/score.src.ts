import { defineScore } from "../../../src/core/notation.ts";

/** 左手が拍を刻み、右手が拍の頭をまたぐ。1小節目と5小節目は、同じリズムの2通りの書き方。 */
export default defineScore({
  fifths: 0,
  time: "4/4",
  measures: [
    { R: "E4/4 G4/8 A4/4 G4/8 E4/4", L: "C3/4 G3 C3 G3" },
    { R: "D4/8 E4/4 D4/8 C4/2", L: "A2/4 E3 A2 E3" },
    { R: "F4/4 A4/8 C5/4 A4/8 F4/4", L: "F2/4 C3 F2 C3" },
    { R: "G4/4 G4 F4/8 D4/4.", L: "G2/4 D3 G2 D3" },
    { R: "E4/4 G4/8 A4~ A4 G4 E4/4", L: "C3/4 G3 C3 G3" },
    { R: "C5/8 A4/4 G4/8 A4/2", L: "A2/4 E3 A2 E3" },
    { R: "F4/4 A4 G4/8 D4/4.", L: "F2/4 C3 G2 D3" },
    { R: "C4/1", L: "C3/1" },
  ],
});

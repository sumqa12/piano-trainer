import { JSDOM } from "jsdom";
import { VerovioToolkit } from "verovio/esm";
import createVerovioModule from "verovio/wasm";
import { beforeAll, describe, expect, test } from "vitest";
import features from "../../content/pieces/test-features/score.src.ts";
import { beatToMs } from "../core/clock.ts";
import { toMusicXml } from "../core/musicXml.ts";
import { defineScore, type MeasureSource, parseVoice } from "../core/notation.ts";
import { readScore } from "./readScore.ts";

let toolkit: VerovioToolkit;
beforeAll(async () => {
  toolkit = new VerovioToolkit(await createVerovioModule());
});
const { DOMParser } = new JSDOM().window;
const read = (xml: string) =>
  readScore(toolkit, xml, (text) => new DOMParser().parseFromString(text, "text/xml"));
const xmlOf = (measures: MeasureSource[], { fifths = 0, time = "4/4" } = {}) =>
  toMusicXml(defineScore({ fifths, time, measures }), { title: "t", tempo: 120 });

describe("検証用の曲", () => {
  const load = () => read(toMusicXml(features, { title: "t", tempo: 96 }));

  test("弱起、反復、括弧、拍子の変化を含めた小節の並びと長さ", () => {
    const { timeline } = load();
    expect(timeline.measures.map((m) => m.beat)).toEqual([0, 1, 5, 9, 13, 17, 21, 25, 29, 33, 37, 41, 44]);
    expect(timeline.endBeat).toBe(47);
  });
  test("テンポの変化", () => {
    expect(load().timeline.tempos).toEqual([
      { beat: 0, bpm: 96 },
      { beat: 33, bpm: 66 },
      { beat: 41, bpm: 96 },
    ]);
  });
  test("タイは小節をまたいで1音になり、装飾音は採点しない", () => {
    const { notes } = load().timeline;
    expect(notes.find((n) => n.id === "m2R1-5")).toMatchObject({
      onset: 7,
      duration: 3,
      elementIds: ["m2R1-5", "m3R1-1"],
    });
    expect(notes.filter((n) => !n.graded).map((n) => n.id)).toEqual(["m2R1-1", "m2R1-1-rend2"]);
    expect(notes.find((n) => n.id === "m2R1-2")?.onset).toBe(5);
  });
  test("コードネームは反復の2回目にも置かれる", () => {
    const { chords } = load();
    expect(chords.filter((c) => c.text === "D7/F♯").map((c) => c.beat)).toEqual([7, 23]);
    expect(chords.at(-1)).toEqual({ beat: 44, text: "B♭" });
  });
  test("拍子の変化", () => {
    expect(load().meters).toEqual([
      { beat: 0, count: 4, unit: 4 },
      { beat: 41, count: 6, unit: 8 },
    ]);
  });
  test("演奏時刻はVerovioの計算と一致する", () => {
    const { timeline } = load();
    const last = toolkit.renderToTimemap({}).at(-1);
    expect(Math.abs(beatToMs(timeline.tempos, timeline.endBeat) - last!.tstamp)).toBeLessThan(20);
  });
});

describe("譜面の生成", () => {
  const signs = (xml: string) =>
    [...xml.matchAll(/<note id="([^"]+)">(?:(?!<\/note>).)*<accidental>([^<]+)/g)].map(
      (m) => `${m[1]} ${m[2]}`,
    );

  test("臨時記号は、調号と小節内の前の音から必要なときだけ付く", () => {
    const xml = xmlOf([{ R: "F#4/4 F4 F4 C#5" }, { R: "F4/4 C5 C#5 F#4" }], { fifths: 1 });
    expect(signs(xml)).toEqual([
      "m1R1-2 natural",
      "m1R1-4 sharp",
      "m2R1-1 natural",
      "m2R1-3 sharp",
      "m2R1-4 sharp",
    ]);
  });
  test("フラットの調号", () => {
    expect(signs(xmlOf([{ R: "Bb4/4 Eb5 Ab4 A4" }], { fifths: -2 }))).toEqual([
      "m1R1-3 flat",
      "m1R1-4 natural",
    ]);
  });
  test("小節をまたぐタイの先には付けず、そのあとの同じ音には付ける", () => {
    expect(signs(xmlOf([{ R: "C#5/1~" }, { R: "C#5/2 C#5" }]))).toEqual(["m1R1-1 sharp", "m2R1-2 sharp"]);
  });
  test("臨時記号は、声部をまたいで時間順に効く", () => {
    expect(signs(xmlOf([{ R: ["r/2 F4/2", "F#4/4 r r/2"] }]))).toEqual(["m1R1-2 natural", "m1R2-1 sharp"]);
  });

  const beams = (R: string, time = "4/4") =>
    [...xmlOf([{ R }], { time }).matchAll(/<note id[^\n]*/g)].map((m) =>
      [...m[0].matchAll(/<beam number="\d">([^<]+)/g)].map((b) => b[1]).join("+"),
    );
  test.each([
    ["4/4", "C4/8 D4 E4 F4 G4 A4 r B4", ["begin", "continue", "continue", "end", "begin", "end", ""]],
    ["3/4", "C4/8 D4 E4 F4 G4/4", ["begin", "end", "begin", "end", ""]],
    ["6/8", "C4/8 D4 E4 F4 G4 A4", ["begin", "continue", "end", "begin", "continue", "end"]],
    ["2/4", "C4/8. D4/16 E4 F4 G4/8", ["begin", "end+backward hook", "begin+begin", "continue+end", "end"]],
  ])("%s の連桁: %s", (time, R, want) => expect(beams(R, time)).toEqual(want));

  test("間違いは、場所を添えて知らせる", () => {
    expect(() => xmlOf([{ R: "C4/4 D4" }])).toThrow("1番目の小節 R 声部1: 長さが2拍です（正しくは4拍）");
    expect(() => xmlOf([{ R: "C4/1~" }, { R: "D4/1" }])).toThrow("タイの先に同じ音がありません");
    expect(() => xmlOf([{ R: "C4/1", chords: "Cxx" }])).toThrow("読めないコードネーム");
    expect(() => parseVoice("C4/4 H4")).toThrow("読めない記法です: 「H4」");
    expect(() => parseVoice("3(C4/8 D4 E4")).toThrow("閉じていません");
    expect(() => parseVoice("C4/3")).toThrow("使えない長さ");
  });
});

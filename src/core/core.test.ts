import { JSDOM } from "jsdom";
import { VerovioToolkit } from "verovio/esm";
import createVerovioModule from "verovio/wasm";
import { expect, test } from "vitest";
import { beatToMs, msToBeat, toExpected } from "./clock.ts";
import { judge } from "./scoring.ts";
import { buildTimeline, readNoteMeta } from "./timeline.ts";

// docs/reference のテストを移したもの。期待値は変えない。
type Expected = [midi: number, onsetMs: number, graded?: boolean][];
type Played = [midi: number, onMs: number][];

const ten: Played = Array.from({ length: 10 }, (_, i) => [60 + i, i * 500]);
const shift = (d: number): Played => ten.map(([m, t]) => [m, t + d]);
const cases: [string, Expected, Played, number[]][] = [
  ["完璧", ten, ten, [100, 0, 0]],
  ["全体が60ms遅い", ten, shift(60), [94, 0, 0]],
  ["全体が120ms遅い", ten, shift(120), [85, 0, 0]],
  ["全体が200ms遅い", ten, shift(200), [0, 10, 10]],
  ["1音抜け", ten, ten.slice(1), [95, 1, 0]],
  ["1音を弾き間違い", ten, [[99, 0], ...ten.slice(1)], [90, 1, 1]],
  ["余分な1音", ten, [...ten, [99, 700]], [95, 0, 1]],
  [
    "連打の1つ目だけ抜け",
    [
      [60, 0],
      [60, 200],
    ],
    [[60, 200]],
    [67, 1, 0],
  ],
  [
    "二度打ち",
    [[60, 0]],
    [
      [60, 0],
      [60, 80],
    ],
    [67, 0, 1],
  ],
  ["無演奏", ten, [], [0, 10, 0]],
  [
    "装飾音を省略",
    [
      [60, 0],
      [62, 100, false],
    ],
    [[60, 0]],
    [100, 0, 0],
  ],
  [
    "装飾音も演奏",
    [
      [60, 0],
      [62, 100, false],
    ],
    [
      [60, 0],
      [62, 100],
    ],
    [100, 0, 0],
  ],
];
test.each(cases)("採点: %s", (_name, expected, played, want) => {
  const r = judge(
    expected.map(([midi, onsetMs, graded = true], k) => ({ id: `n${k}`, midi, onsetMs, graded })),
    played.map(([midi, onMs]) => ({ midi, onMs })),
  );
  expect([r.total, r.misses.length, r.extras.length]).toEqual(want);
});

const note = (
  id: string,
  step: string,
  octave: number,
  dur: number,
  type: string,
  staff: number,
  { tie = "", pre = "" } = {},
) =>
  `<note id="${id}">${pre}<pitch><step>${step}</step><octave>${octave}</octave></pitch>${dur ? `<duration>${dur}</duration>` : ""}` +
  `${tie ? `<tie type="${tie}"/>` : ""}<voice>${staff}</voice><type>${type}</type><staff>${staff}</staff>` +
  `${tie ? `<notations><tied type="${tie}"/></notations>` : ""}</note>`;
const back = "<backup><duration>8</duration></backup>";
const XML = `<?xml version="1.0"?><score-partwise version="4.0"><part-list><score-part id="P1"><part-name>P</part-name></score-part></part-list><part id="P1">
<measure number="1"><attributes><divisions>2</divisions><key><fifths>0</fifths></key><time><beats>4</beats><beat-type>4</beat-type></time><staves>2</staves><clef number="1"><sign>G</sign><line>2</line></clef><clef number="2"><sign>F</sign><line>4</line></clef></attributes><barline location="left"><repeat direction="forward"/></barline><direction><direction-type><words>t</words></direction-type><sound tempo="60"/></direction>
${note("r1", "C", 5, 2, "quarter", 1)}${note("r2", "E", 5, 2, "quarter", 1, { pre: "<chord/>" })}${note("r3", "D", 5, 2, "quarter", 1)}${note("r4", "G", 5, 4, "half", 1, { tie: "start" })}${back}${note("l1", "C", 3, 8, "whole", 2)}</measure>
<measure number="2">${note("r5", "G", 5, 4, "half", 1, { tie: "stop" })}${note("g1", "G", 5, 0, "eighth", 1, { pre: "<grace/>" })}${note("r6", "F", 5, 4, "half", 1)}${back}${note("l2", "G", 2, 8, "whole", 2)}<barline location="right"><repeat direction="backward"/></barline></measure>
<measure number="3">${note("r7", "C", 4, 8, "whole", 1)}${back}${note("l3", "C", 4, 8, "whole", 2)}</measure>
</part></score-partwise>`;

test("タイムライン: タイ・反復・装飾音・ユニゾン", async () => {
  const tk = new VerovioToolkit(await createVerovioModule());
  tk.setOptions({ breaks: "none" });
  expect(tk.loadData(XML)).toBeTruthy();
  const mei = new new JSDOM().window.DOMParser().parseFromString(tk.getMEI(), "text/xml");
  const tl = buildTimeline(tk, readNoteMeta(mei));
  const get = (id: string) => tl.notes.find((n) => n.id === id);
  expect(get("r4")).toMatchObject({ onset: 2, duration: 4, elementIds: ["r4", "r5"] });
  expect(get("r5")).toBeUndefined();
  expect(get("r4-rend2")?.onset).toBe(10);
  expect(get("r6")?.onset).toBe(6);
  expect(get("g1")?.graded).toBe(false);
  expect(get("l1")?.hand).toBe("L");
  expect(tl.measures).toHaveLength(5);
  expect(tl.endBeat).toBe(20);
  expect(toExpected(tl, ["R", "L"]).at(-1)?.hands).toEqual(["R", "L"]);
  const svg = tk.renderToSVG(1);
  for (const n of tl.notes) for (const id of n.elementIds) expect(svg).toContain(`id="${id}"`);
});

test("時計: テンポ変化と速度", () => {
  const t = [
    { beat: 0, bpm: 120 },
    { beat: 4, bpm: 60 },
  ];
  expect(beatToMs(t, 6)).toBe(4000);
  expect(beatToMs(t, 6, 0.5)).toBe(8000);
  expect(beatToMs(t, -2)).toBe(-1000);
  for (const b of [-2, 0, 3, 4, 7.5]) expect(msToBeat(t, beatToMs(t, b, 0.75), 0.75)).toBeCloseTo(b, 9);
});

import { buildTimeline, readNoteMeta, type VerovioLike } from "../core/timeline.ts";
import type { Beat, Timeline } from "../core/types.ts";

export interface ChordPoint {
  beat: Beat;
  text: string;
}
/** 拍子。次の MeterPoint まで続く */
export interface MeterPoint {
  beat: Beat;
  count: number;
  unit: number;
}
export interface LoadedScore {
  timeline: Timeline;
  chords: ChordPoint[];
  meters: MeterPoint[];
}

/** メトロノームとカウントの1拍の長さ。6/8などは付点四分音符で数える。 */
export const pulseOf = ({ count, unit }: { count: number; unit: number }): Beat =>
  unit === 8 && count % 3 === 0 ? 1.5 : 4 / unit;

export interface ReadToolkit extends VerovioLike {
  setOptions(options: object): void;
  loadData(data: string): boolean | number;
  getMEI(): string;
}

/** 反復の2回目以降に付く `-rendN` を外し、楽譜上の要素のIDにする。 */
export const scoreId = (id: string) => id.replace(/-rend\d+$/, "");

/** 楽譜を読み、演奏順のTimelineとコードネームを取り出す。ブラウザと教材検証の両方で使う。 */
export function readScore(
  toolkit: ReadToolkit,
  musicXml: string,
  parseXml: (xml: string) => Document,
): LoadedScore {
  toolkit.setOptions({ breaks: "none", header: "none", footer: "none" });
  if (!toolkit.loadData(musicXml)) throw new Error("楽譜を読み込めませんでした");
  const mei = parseXml(toolkit.getMEI());
  const timeline = buildTimeline(toolkit, readNoteMeta(mei));
  return { timeline, ...readMeasures(mei, timeline) };
}

/** 小節ごとのコードネームと拍子を、演奏順に並べ直す。 */
function readMeasures(mei: Document, timeline: Timeline): Pick<LoadedScore, "chords" | "meters"> {
  const written = new Map<string, { chords: ChordPoint[]; count: number; unit: number }>();
  let count = 4;
  let unit = 4;
  for (const el of mei.getElementsByTagName("*")) {
    if (el.tagName === "meterSig") {
      count = Number(el.getAttribute("count") ?? count);
      unit = Number(el.getAttribute("unit") ?? unit);
    }
    if (el.tagName !== "measure") continue;
    const chords = [...el.getElementsByTagName("harm")].map((harm) => ({
      beat: ((Number(harm.getAttribute("tstamp") ?? 1) - 1) * 4) / unit,
      text: (harm.textContent ?? "").trim(),
    }));
    written.set(el.getAttribute("xml:id") ?? "", { chords, count, unit });
  }

  const chords: ChordPoint[] = [];
  const meters: MeterPoint[] = [];
  for (const { beat, elementId } of timeline.measures) {
    const measure = written.get(scoreId(elementId));
    if (!measure) continue;
    chords.push(...measure.chords.map((c) => ({ beat: beat + c.beat, text: c.text })));
    const last = meters.at(-1);
    if (last?.count !== measure.count || last.unit !== measure.unit) {
      meters.push({ beat, count: measure.count, unit: measure.unit });
    }
  }
  return { chords, meters };
}

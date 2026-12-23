import type { Hand } from "./types.ts";

/** 譜面の長さは、四分音符=48 の整数で数える。32分音符の3連符まで割り切れる。 */
export const TICKS_PER_BEAT = 48;

export interface Pitch {
  step: "A" | "B" | "C" | "D" | "E" | "F" | "G";
  alter: number;
  octave: number;
}
export interface ScoreNote {
  /** 空なら休符 */
  pitches: Pitch[];
  ticks: number;
  /** 4 = 四分音符 */
  type: number;
  dots: number;
  triplet: "start" | "middle" | "stop" | null;
  /** 次の同じ高さの音へタイでつなぐ */
  tie: boolean;
  grace: boolean;
}
export interface TimeSignature {
  beats: number;
  unit: number;
}
interface MeasureCommon {
  tempo?: number;
  /** 調号。♯の数を正、♭の数を負で表す */
  fifths?: number;
  /** 弱起など、拍子より短い小節の長さ（四分音符の数） */
  beats?: number;
  repeat?: "start" | "end" | "both";
  ending?: number;
}
export interface ScoreMeasure extends MeasureCommon {
  voices: Record<Hand, ScoreNote[][]>;
  /** 小節を等分した位置に置くコードネーム。null は前のコードが続く */
  chords: (string | null)[];
  time?: TimeSignature;
}
export interface Score {
  fifths: number;
  time: TimeSignature;
  /** 拍子を当てる問題などで、拍子記号を書かない */
  hideTime?: boolean;
  measures: ScoreMeasure[];
}

/** score.src.ts に書く形。R と L は parseVoice の記法。声部が複数なら配列にする。 */
export interface MeasureSource extends MeasureCommon {
  R?: string | string[];
  L?: string | string[];
  /** 例 `"C . G7 ."`。点は前のコードが続くこと */
  chords?: string;
  time?: string;
}
export interface ScoreSource {
  fifths: number;
  time: string;
  hideTime?: boolean;
  measures: MeasureSource[];
}

const PITCH = /^([A-G])(##|#|bb|b)?(\d)$/;
const ALTERS: Record<string, number> = { "#": 1, "##": 2, b: -1, bb: -2 };
const SEMITONES = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };

export function parsePitch(text: string): Pitch {
  const m = PITCH.exec(text);
  if (!m) throw new Error(`読めない音です: 「${text}」`);
  return { step: m[1] as Pitch["step"], alter: m[2] ? ALTERS[m[2]]! : 0, octave: Number(m[3]) };
}
export const pitchToMidi = (p: Pitch) => (p.octave + 1) * 12 + SEMITONES[p.step] + p.alter;

const NOTE = /^(3\()?(\[[^\]]+\]|[A-G][#b]*\d|r)(?:\/(\d+)(\.*))?(~)?(\))?$/;

/** 空白で区切る。ただし [ ] と { } の中は区切らない。 */
const splitTokens = (text: string) => text.match(/\{[^}]*\}|(?:\[[^\]]*\]|[^\s[{])+/g) ?? [];

const splitPitches = (body: string) => body.slice(1, -1).trim().split(/\s+/).map(parsePitch);

/**
 * 1小節1声部を読む。
 * `C4/4` 四分音符のド、`C4/8.` 付点8分、長さを省くと直前と同じ、`r/4` 休符、
 * `[C4 E4]/2` 和音、`C4/2~` 次の音へタイ、`3(C4/8 D4 E4)` 3連符、`{D5}` 次の音に付く装飾音。
 */
export function parseVoice(text: string): ScoreNote[] {
  const notes: ScoreNote[] = [];
  let type = 4;
  let dots = 0;
  let inTriplet = false;
  for (const token of splitTokens(text)) {
    if (token.startsWith("{")) {
      for (const pitch of splitPitches(token)) {
        notes.push({ pitches: [pitch], ticks: 0, type: 8, dots: 0, triplet: null, tie: false, grace: true });
      }
      continue;
    }
    const m = NOTE.exec(token);
    if (!m) throw new Error(`読めない記法です: 「${token}」`);
    const [, open, body = "", length, dotText = "", tie, close] = m;
    if (length) {
      type = Number(length);
      dots = dotText.length;
      if (![1, 2, 4, 8, 16, 32].includes(type)) throw new Error(`使えない長さです: 「${token}」`);
    }
    if (open) inTriplet = true;
    if (close && !inTriplet) throw new Error(`3連符の括弧が合いません: 「${token}」`);
    const plain = ((TICKS_PER_BEAT * 4) / type) * (2 - 0.5 ** dots);
    const ticks = inTriplet ? (plain * 2) / 3 : plain;
    if (!Number.isInteger(ticks)) throw new Error(`細かすぎる長さです: 「${token}」`);
    notes.push({
      pitches: body === "r" ? [] : body.startsWith("[") ? splitPitches(body) : [parsePitch(body)],
      ticks,
      type,
      dots,
      triplet: open ? "start" : close ? "stop" : inTriplet ? "middle" : null,
      tie: !!tie,
      grace: false,
    });
    if (close) inTriplet = false;
  }
  if (inTriplet) throw new Error("3連符の括弧が閉じていません");
  return notes;
}

function parseTime(text: string): TimeSignature {
  const m = /^(\d+)\/(\d+)$/.exec(text);
  if (!m) throw new Error(`読めない拍子です: 「${text}」`);
  return { beats: Number(m[1]), unit: Number(m[2]) };
}

export const measureTicks = (time: TimeSignature, beats?: number) =>
  (beats ?? (time.beats * 4) / time.unit) * TICKS_PER_BEAT;

/** 短い記法から譜面を作り、各声部の長さが拍子と合うかを確かめる。 */
export function defineScore(source: ScoreSource): Score {
  let time = parseTime(source.time);
  const measures = source.measures.map(({ R, L, chords, time: change, ...common }, i): ScoreMeasure => {
    if (change) time = parseTime(change);
    const want = measureTicks(time, common.beats);
    const read = (hand: Hand, text: string | string[] = []) =>
      [text].flat().map((voice, v) => {
        const where = `${i + 1}番目の小節 ${hand} 声部${v + 1}`;
        let notes: ScoreNote[];
        try {
          notes = parseVoice(voice);
        } catch (error) {
          throw new Error(`${where}: ${(error as Error).message}`);
        }
        const got = notes.reduce((sum, n) => sum + n.ticks, 0);
        if (got !== want) {
          const beats = (ticks: number) => ticks / TICKS_PER_BEAT;
          throw new Error(`${where}: 長さが${beats(got)}拍です（正しくは${beats(want)}拍）`);
        }
        return notes;
      });
    return {
      ...common,
      ...(change && { time }),
      voices: { R: read("R", R), L: read("L", L) },
      chords:
        chords
          ?.trim()
          .split(/\s+/)
          .map((c) => (c === "." ? null : c)) ?? [],
    };
  });
  return {
    fifths: source.fifths,
    time: parseTime(source.time),
    ...(source.hideTime && { hideTime: true }),
    measures,
  };
}

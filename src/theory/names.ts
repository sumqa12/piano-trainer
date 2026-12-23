import { Chord, Key, Note, Scale } from "tonal";
import { type Pitch, parsePitch, pitchToMidi } from "../core/notation.ts";

const SOLFEGE = { C: "ド", D: "レ", E: "ミ", F: "ファ", G: "ソ", A: "ラ", B: "シ" };
const KEY_LETTERS = { C: "ハ", D: "ニ", E: "ホ", F: "ヘ", G: "ト", A: "イ", B: "ロ" };
const SIGNS: Record<number, string> = { [-2]: "♭♭", [-1]: "♭", 0: "", 1: "♯", 2: "♯♯" };

/** 表示用に、# と b を ♯ と ♭ にする。コードネームの種類（add9 など）は変えない。 */
export const prettyChord = (name: string) =>
  name
    .replace(/(^|\/)([A-G])([#b])/g, (_, before, step, sign) => before + step + (sign === "#" ? "♯" : "♭"))
    .replace("m7b5", "m7♭5");

export const solfege = (p: Pitch) => SOLFEGE[p.step] + SIGNS[p.alter];
/** 例「ファ♯（F♯4）」 */
export const pitchName = (p: Pitch) => `${solfege(p)}（${p.step}${SIGNS[p.alter]}${p.octave}）`;

/** 例 "G major" → 「ト長調」、"A harmonic minor" → 「イ短調の和声的短音階」 */
export function keyName(key: string): string {
  const [tonic = "", ...rest] = key.split(" ");
  const p = parsePitch(`${tonic}4`);
  const letter = (p.alter > 0 ? "嬰" : p.alter < 0 ? "変" : "") + KEY_LETTERS[p.step];
  const kind = rest.join(" ");
  if (kind === "major") return `${letter}長調`;
  if (kind === "minor") return `${letter}短調`;
  const scale = { "harmonic minor": "和声的短音階", "melodic minor": "旋律的短音階（上り）" }[kind];
  if (!scale) throw new Error(`読めない調です: 「${key}」`);
  return `${letter}短調の${scale}`;
}

/** 調号。♯の数を正、♭の数を負で表す */
export function fifthsOf(key: string): number {
  const [tonic = "", ...rest] = key.split(" ");
  return rest.at(-1) === "minor" ? Key.minorKey(tonic).alteration : Key.majorKey(tonic).alteration;
}

const spell = (name: string): Pitch => parsePitch(name);

/** 和音の構成音を低い順に並べる。inversion を上げるほど、下の音を1オクターブ上へ移す。 */
export function chordPitches(name: string, inversion = 0, octave = 4): Pitch[] {
  const chord = Chord.get(name);
  const tonic = chord.tonic;
  if (chord.empty || !tonic) throw new Error(`読めないコードネームです: 「${name}」`);
  if (inversion < 0 || inversion >= chord.intervals.length)
    throw new Error(`${name}に第${inversion}転回形はありません`);
  const notes = chord.intervals.map((i) => Note.transpose(`${tonic}${octave}`, i));
  const moved = notes.map((n, i) => (i < inversion ? Note.transpose(n, "8P") : n)).map(spell);
  return moved.sort((a, b) => pitchToMidi(a) - pitchToMidi(b));
}

/** 主音から1オクターブ上の主音まで */
export function scalePitches(key: string, octave = 4): Pitch[] {
  const scale = Scale.get(key);
  const tonic = scale.tonic;
  if (scale.empty || !tonic) throw new Error(`読めない音階です: 「${key}」`);
  return [...scale.intervals, "8P"].map((i) => spell(Note.transpose(`${tonic}${octave}`, i)));
}

/** score.src.ts の記法に戻す */
export const pitchText = ({ step, alter, octave }: Pitch) =>
  `${step}${{ [-2]: "bb", [-1]: "b", 0: "", 1: "#", 2: "##" }[alter]}${octave}`;
export const chordText = (pitches: Pitch[]) => `[${pitches.map(pitchText).join(" ")}]`;

export type Clef = "treble" | "bass";
/** 音の段の番号。C0を0とし、白鍵1つごとに1増える */
export const stepIndex = (p: Pitch) => p.octave * 7 + "CDEFGAB".indexOf(p.step);
export const BOTTOM_LINE = { treble: 4 * 7 + 2, bass: 2 * 7 + 4 };

/** 五線での場所。例「下から2番目の線」「上の加線1本目」 */
export function placeOf(p: Pitch, clef: Clef): string {
  const n = stepIndex(p) - BOTTOM_LINE[clef];
  const staff = clef === "treble" ? "ト音記号" : "ヘ音記号";
  if (n >= 0 && n <= 8) {
    return `${staff}の下から${Math.floor(n / 2) + 1}番目の${n % 2 ? "間" : "線"}`;
  }
  const away = n < 0 ? -n : n - 8;
  const side = n < 0 ? "下" : "上";
  if (away === 1) return `${staff}の五線のすぐ${side}`;
  const line = Math.floor(away / 2);
  return `${staff}の${side}の加線${line}本目${away % 2 ? `のすぐ${side}` : ""}`;
}

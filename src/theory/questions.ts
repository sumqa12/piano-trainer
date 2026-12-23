import { Interval, Key, Note } from "tonal";
import {
  type Pitch,
  parsePitch,
  parseVoice,
  pitchToMidi,
  type ScoreSource,
  TICKS_PER_BEAT,
} from "../core/notation.ts";
import {
  BOTTOM_LINE,
  type Clef,
  chordPitches,
  chordText,
  fifthsOf,
  keyName,
  pitchName,
  pitchText,
  placeOf,
  prettyChord,
  scalePitches,
  stepIndex,
} from "./names.ts";
import { pick, type Random, seeded, shuffle } from "./random.ts";

export const QUESTION_KINDS = [
  "readNote",
  "playScale",
  "playChord",
  "interval",
  "keySignature",
  "chordFunction",
  "nameChord",
  "ear",
  "noteValue",
  "timeSignature",
  "syncopation",
] as const;
export type QuestionKind = (typeof QUESTION_KINDS)[number];

/** 鍵盤で答える。octave が false なら、どのオクターブでもよい */
export interface KeysAnswer {
  type: "keys";
  order: "one" | "sequence" | "chord";
  midis: number[];
  octave: boolean;
  /** 和音の一番下の音まで問う */
  bass: boolean;
}
export interface ChoiceAnswer {
  type: "choice";
  options: string[];
  correct: number;
}
export interface Question {
  kind: QuestionKind;
  /** 同じ問題を続けて出さないための印 */
  key: string;
  prompt: string;
  figure: ScoreSource | null;
  /** 聴き取りで鳴らす音 */
  sound: number[] | null;
  answer: KeysAnswer | ChoiceAnswer;
  explanation: string;
  /** 答えの音。鍵盤に示す */
  reveal: Pitch[];
}

/** 出題の範囲。使う種類に要るものだけを書く。 */
export interface Scope {
  kinds: QuestionKind[];
  /** 譜表ごとの音の範囲 */
  notes?: Partial<Record<Clef, [lowest: string, highest: string]>>;
  /** 加線の付く音と、五線のすぐ外の音だけにする */
  outside?: boolean;
  /** 譜面を読む問題の調号 */
  fifths?: number[];
  /** 例 "G major"、"A harmonic minor" */
  scales?: string[];
  /** 調号と和音の役割を問う調 */
  keys?: string[];
  chords?: string[];
  inversions?: number[];
  /** 例 "3M"、"5P" */
  intervals?: string[];
  /** 聴き分ける和音の種類。例 ["", "m"] */
  ears?: string[];
}

const measure = (R: string, L?: string) => ({ R, ...(L !== undefined && { L }) });
const plain = (measures: ScoreSource["measures"], more: Partial<ScoreSource> = {}): ScoreSource => ({
  fifths: 0,
  time: "4/4",
  hideTime: true,
  measures,
  ...more,
});
const INVERSIONS = ["基本形", "第1転回形", "第2転回形", "第3転回形"];

export function readNote(note: string, clef: Clef, fifths = 0): Question {
  const pitch = parsePitch(note);
  const text = `${note}/1`;
  return {
    kind: "readNote",
    key: `readNote:${clef}:${note}:${fifths}`,
    prompt: "この音を弾いてください。",
    figure: plain([clef === "treble" ? measure(text) : { L: text }], { fifths }),
    sound: null,
    answer: { type: "keys", order: "one", midis: [pitchToMidi(pitch)], octave: true, bass: false },
    explanation: `${placeOf(pitch, clef)}は、${pitchName(pitch)}です。`,
    reveal: [pitch],
  };
}

export function playScale(scale: string): Question {
  const pitches = scalePitches(scale);
  return {
    kind: "playScale",
    key: `playScale:${scale}`,
    prompt: `${keyName(scale)}を、主音から1オクターブ上の主音まで、順に弾いてください。`,
    figure: null,
    sound: null,
    answer: { type: "keys", order: "sequence", midis: pitches.map(pitchToMidi), octave: false, bass: false },
    explanation: `${keyName(scale)}は、${pitches.map((p) => pitchName(p).replace(/（.*/, "")).join("・")}です。`,
    reveal: pitches,
  };
}

export function playChord(chord: string, inversion?: number): Question {
  const pitches = chordPitches(chord, inversion ?? 0);
  const form = inversion === undefined ? "" : `の${INVERSIONS[inversion]}`;
  // 分数コードは、名前が一番下の音を決めている
  const bass = inversion !== undefined || chord.includes("/");
  return {
    kind: "playChord",
    key: `playChord:${chord}:${inversion ?? ""}`,
    prompt: `${prettyChord(chord)}${form}を弾いてください。${bass ? "" : "音の並びは自由です。"}`,
    figure: null,
    sound: null,
    answer: {
      type: "keys",
      order: "chord",
      midis: pitches.map(pitchToMidi),
      octave: false,
      bass,
    },
    explanation: `${prettyChord(chord)}${form}は、下から${pitches.map((p) => pitchName(p).replace(/（.*/, "")).join("・")}です。`,
    reveal: pitches,
  };
}

/** 教材に直接書いた、鍵盤で答える問題 */
export type KeyboardSpec =
  | { kind: "readNote"; note: string; clef: Clef; fifths?: number }
  | { kind: "playScale"; scale: string }
  | { kind: "playChord"; chord: string; inversion?: number };
export function questionOf(spec: KeyboardSpec): Question {
  if (spec.kind === "readNote") return readNote(spec.note, spec.clef, spec.fifths);
  if (spec.kind === "playScale") return playScale(spec.scale);
  return playChord(spec.chord, spec.inversion);
}

function choices(random: Random, right: string, wrong: string[]): ChoiceAnswer {
  const others = shuffle(
    random,
    [...new Set(wrong)].filter((w) => w !== right),
  ).slice(0, 3);
  const options = shuffle(random, [right, ...others]);
  return { type: "choice", options, correct: options.indexOf(right) };
}
/** 並べ替えずに出す */
const ordered = (options: string[], right: string): ChoiceAnswer => ({
  type: "choice",
  options,
  correct: options.indexOf(right),
});

const QUALITIES: Record<string, string> = { P: "完全", M: "長", m: "短", A: "増", d: "減" };
function intervalName(name: string): string {
  const { num, q } = Interval.get(name);
  const quality = QUALITIES[q];
  if (!quality) throw new Error(`読めない音程です: 「${name}」`);
  return `${quality}${num}度`;
}
/** 1つだけ条件の違う音程 */
function nearIntervals(name: string): string[] {
  const { num, q } = Interval.get(name);
  const perfect = (n: number) => [1, 4, 5].includes(((n - 1) % 7) + 1);
  const swapped = q === "M" ? ["m"] : q === "m" ? ["M"] : perfect(num) ? ["P", "A", "d"] : ["M", "m"];
  const beside = [num - 1, num + 1].filter((n) => n >= 2 && n <= 8);
  return [
    ...swapped.map((s) => `${num}${s}`),
    ...beside.flatMap((n) => (perfect(n) ? [`${n}P`] : [`${n}M`, `${n}m`])),
  ];
}

const NEAR_CHORDS: Record<string, string[]> = {
  "": ["m", "aug"],
  m: ["", "dim"],
  dim: ["m", "dim7"],
  aug: ["", "m"],
  "6": ["", "m7"],
  "7": ["maj7", "m7"],
  maj7: ["7", "m7"],
  m7: ["7", "m7b5"],
  m7b5: ["m7", "dim7"],
  dim7: ["dim", "m7b5"],
  sus4: ["", "add9"],
  add9: ["", "sus4"],
};
const EAR_NAMES: Record<string, string> = {
  "": "長三和音",
  m: "短三和音",
  dim: "減三和音",
  aug: "増三和音",
  "7": "属七の和音（7）",
  maj7: "長七の和音（maj7）",
  m7: "短七の和音（m7）",
  m7b5: "半減七の和音（m7♭5）",
  dim7: "減七の和音（dim7）",
  sus4: "sus4",
  add9: "add9",
};
const splitChord = (name: string) => {
  const m = /^([A-G][#b]?)([^/]*)(\/.+)?$/.exec(name);
  if (!m) throw new Error(`読めないコードネームです: 「${name}」`);
  return { root: m[1]!, kind: m[2]!, bass: m[3] ?? "" };
};

const FUNCTIONS = ["トニック（T）", "サブドミナント（S）", "ドミナント（D）"];
/** 度数ごとの役割。iiiのように見方の分かれるものは出さない */
const FUNCTION_OF = [0, 1, null, 1, 2, 0, 2];

const BEATS: Record<number, string> = {
  0.25: "4分の1拍",
  0.5: "半拍",
  0.75: "4分の3拍",
  1: "1拍",
  1.5: "1拍半",
  2: "2拍",
  2.5: "2拍半",
  3: "3拍",
  4: "4拍",
};
const VALUES = ["1", "2", "2.", "4", "4.", "8.", "2~4", "2~8", "4~4", "4~8", "4.~8", "8~8", "8.~16", "2.~4"];
const NOTE_NAMES: Record<string, string> = {
  1: "全音符",
  2: "二分音符",
  4: "四分音符",
  8: "八分音符",
  16: "十六分音符",
};

/** 拍子と、その拍子の小節の例 */
const METERS: Record<string, { rhythms: string[]; reason: string }> = {
  "2/4": { rhythms: ["4 4", "8 8 4", "4 8 8", "4. 8"], reason: "四分音符2つ分の長さ" },
  "3/4": { rhythms: ["4 4 4", "2 4", "4 2", "8 8 4 4", "4. 8 4"], reason: "四分音符3つ分の長さ" },
  "4/4": { rhythms: ["4 4 4 4", "2 4 4", "4. 8 2", "8 8 4 2", "4 2 4"], reason: "四分音符4つ分の長さ" },
  "6/8": { rhythms: ["8 8 8 8 8 8", "4. 8 8 8", "4 8 4 8"], reason: "八分音符3つのまとまりが2つ" },
};
/** 4/4拍子で、拍の頭を1つだけまたぐリズム */
const SYNCOPATIONS = [
  "8 4 8 4 4",
  "4 8 4 8 4",
  "4 4 8 4 8",
  "8 8~ 8 8 4 4",
  "4 8 8~ 8 8 4",
  "4 4 8 8~ 8 8",
  "8 4 8 8 8 4",
  "8 8 8 4 8 4",
  "8 8 4 8 4 8",
];

/** "4. 8 2" のような長さの並びに、高さを付ける */
const withPitch = (rhythm: string, note: string) =>
  rhythm
    .split(" ")
    .map((length) => `${note}/${length}`)
    .join(" ");

/** 前の音が伸びていて、弾き直さない拍（1始まり） */
export function heldBeats(voice: string): number[] {
  const starts = new Set<number>();
  let at = 0;
  let tied = false;
  for (const note of parseVoice(voice)) {
    if (!tied && note.pitches.length > 0) starts.add(at);
    tied = note.tie;
    at += note.ticks;
  }
  return Array.from({ length: at / TICKS_PER_BEAT }, (_, i) => i)
    .filter((i) => !starts.has(i * TICKS_PER_BEAT))
    .map((i) => i + 1);
}

const need = <T>(value: T[] | undefined, name: string, kind: QuestionKind): T[] => {
  if (!value?.length) throw new Error(`${kind} の出題には ${name} が要ります`);
  return value;
};

const makers: Record<QuestionKind, (random: Random, scope: Scope) => Question> = {
  readNote(random, { notes = {}, outside, fifths = [0] }) {
    const clefs = (["treble", "bass"] as const).filter((c) => notes[c]);
    const all = clefs.flatMap((clef) => {
      const [low, high] = notes[clef]!.map((n) => stepIndex(parsePitch(n))) as [number, number];
      return Array.from({ length: high - low + 1 }, (_, i) => ({ clef, step: low + i })).filter(
        ({ step }) => !outside || step < BOTTOM_LINE[clef] - 1 || step > BOTTOM_LINE[clef] + 9,
      );
    });
    // 音の数の多い譜表に偏らないよう、先に譜表を選ぶ
    const clef = pick(random, need(clefs, "notes", "readNote"));
    const { step } = pick(
      random,
      all.filter((n) => n.clef === clef),
    );
    const sharps = pick(random, fifths);
    const letter = "CDEFGAB"[step % 7]!;
    const order = "FCGDAEB".indexOf(letter);
    const altered = sharps >= 0 ? order < sharps : 6 - order < -sharps;
    return readNote(
      `${letter}${altered ? (sharps > 0 ? "#" : "b") : ""}${Math.floor(step / 7)}`,
      clef,
      sharps,
    );
  },
  playScale: (random, { scales }) => playScale(pick(random, need(scales, "scales", "playScale"))),
  playChord(random, { chords, inversions }) {
    const chord = pick(random, need(chords, "chords", "playChord"));
    return playChord(
      chord,
      inversions?.length && !chord.includes("/") ? pick(random, inversions) : undefined,
    );
  },
  interval(random, { intervals }) {
    const name = pick(random, need(intervals, "intervals", "interval"));
    const low = parsePitch(`${pick(random, ["C", "D", "E", "F", "G", "A"])}4`);
    const high = parsePitch(Note.transpose(pitchText(low), name));
    return {
      kind: "interval",
      key: `interval:${name}:${low.step}`,
      prompt: "2つの音の音程はどれですか。",
      figure: plain([measure(`${pitchText(low)}/2 ${pitchText(high)}`)]),
      sound: null,
      answer: choices(random, intervalName(name), nearIntervals(name).map(intervalName)),
      explanation: `${pitchName(low)}から${pitchName(high)}までは${intervalName(name)}で、半音${pitchToMidi(high) - pitchToMidi(low)}個分です。`,
      reveal: [low, high],
    };
  },
  keySignature(random, { keys }) {
    const key = pick(random, need(keys, "keys", "keySignature"));
    const mode = key.split(" ").at(-1)!;
    const fifths = fifthsOf(key);
    const tonics =
      mode === "minor"
        ? ["Ab", "Eb", "Bb", "F", "C", "G", "D", "A", "E", "B", "F#", "C#", "G#", "D#", "A#"]
        : ["Cb", "Gb", "Db", "Ab", "Eb", "Bb", "F", "C", "G", "D", "A", "E", "B", "F#", "C#"];
    const at = tonics.indexOf(key.split(" ")[0]!);
    const near = [at - 1, at + 1, 14 - at, at - 2, at + 2].flatMap((i) =>
      tonics[i] ? [`${tonics[i]} ${mode}`] : [],
    );
    const count = fifths === 0 ? "調号がない" : `${fifths > 0 ? "♯" : "♭"}が${Math.abs(fifths)}つの`;
    return {
      kind: "keySignature",
      key: `keySignature:${key}`,
      prompt: `この調号の${mode === "minor" ? "短調" : "長調"}はどれですか。`,
      figure: plain([{}], { fifths }),
      sound: null,
      answer: choices(random, keyName(key), near.slice(0, 3).map(keyName)),
      explanation: `${count}${mode === "minor" ? "短調" : "長調"}は、${keyName(key)}です。`,
      reveal: [],
    };
  },
  chordFunction(random, { keys }) {
    const key = pick(random, need(keys, "keys", "chordFunction"));
    const [tonic = "", mode] = key.split(" ");
    const triads = mode === "minor" ? Key.minorKey(tonic).harmonic.triads : Key.majorKey(tonic).triads;
    const degree = pick(random, [0, 1, 3, 4, 5, 6]);
    const chord = triads[degree]!;
    const role = FUNCTIONS[FUNCTION_OF[degree]!]!;
    return {
      kind: "chordFunction",
      key: `chordFunction:${key}:${chord}`,
      prompt: `${keyName(key)}で、${prettyChord(chord)}の役割はどれですか。`,
      figure: null,
      sound: null,
      answer: ordered(FUNCTIONS, role),
      explanation: `${prettyChord(chord)}は${keyName(key)}の${degree + 1}番目の和音で、${role}です。`,
      reveal: chordPitches(chord),
    };
  },
  nameChord(random, { chords, inversions = [0] }) {
    const list = need(chords, "chords", "nameChord");
    const chord = pick(random, list);
    const { root, kind, bass } = splitChord(chord);
    const inversion = bass ? 0 : pick(random, inversions);
    const pitches = chordPitches(chord, inversion);
    const near = (NEAR_CHORDS[kind] ?? []).map((k) => root + k + bass);
    const others = shuffle(
      random,
      list.filter((c) => c !== chord),
    );
    return {
      kind: "nameChord",
      key: `nameChord:${chord}:${inversion}`,
      prompt: "この和音のコードネームはどれですか。",
      figure: plain([measure(`${chordText(pitches)}/1`)]),
      sound: null,
      answer: choices(random, prettyChord(chord), [...near, ...others].slice(0, 3).map(prettyChord)),
      explanation: `下から${pitches.map((p) => pitchName(p).replace(/（.*/, "")).join("・")}なので、${prettyChord(chord)}${inversion ? `の${INVERSIONS[inversion]}` : ""}です。`,
      reveal: pitches,
    };
  },
  ear(random, { ears }) {
    const list = need(ears, "ears", "ear");
    const kind = pick(random, list);
    const root = pick(random, ["C", "D", "Eb", "E", "F", "G", "A", "Bb"]);
    const pitches = chordPitches(root + kind);
    const nameOf = (k: string) => {
      const name = EAR_NAMES[k];
      if (!name) throw new Error(`聴き分けに使えない和音です: 「${k}」`);
      return name;
    };
    return {
      kind: "ear",
      key: `ear:${root}${kind}`,
      prompt: "和音を聴いて、種類を選んでください。",
      figure: null,
      sound: pitches.map(pitchToMidi),
      answer: ordered(list.map(nameOf), nameOf(kind)),
      explanation: `鳴ったのは${prettyChord(root + kind)}（${pitches.map((p) => pitchName(p).replace(/（.*/, "")).join("・")}）で、${nameOf(kind)}です。`,
      reveal: pitches,
    };
  },
  noteValue(random) {
    const value = pick(random, VALUES);
    const parts = value.split("~");
    const note = pick(random, ["G4", "A4", "B4", "C5"]);
    const voice = parts.map((p, i) => `${note}/${p}${i < parts.length - 1 ? "~" : ""}`).join(" ");
    const beatsOf = (text: string) => parseVoice(`C4/${text}`)[0]!.ticks / TICKS_PER_BEAT;
    const total = parts.reduce((sum, p) => sum + beatsOf(p), 0);
    const nameOf = (p: string) => `${p.endsWith(".") ? "付点" : ""}${NOTE_NAMES[p.replace(".", "")]}`;
    const right = BEATS[total]!;
    const list = Object.keys(BEATS)
      .map(Number)
      .sort((a, b) => a - b)
      .filter((b) => b >= 0.5);
    const at = Math.min(Math.max(list.indexOf(total) - 1, 0), list.length - 4);
    const [first = ""] = parts;
    const explanation =
      parts.length > 1
        ? `${parts.map((p) => `${nameOf(p)}（${BEATS[beatsOf(p)]}）`).join("と")}をタイでつなぐので、合わせて${right}です。`
        : first.endsWith(".")
          ? `${NOTE_NAMES[first.slice(0, -1)]}（${BEATS[beatsOf(first.slice(0, -1))]}）に、その半分（${BEATS[beatsOf(first.slice(0, -1)) / 2]}）を足すので、${right}です。`
          : `${nameOf(first)}は${right}です。`;
    return {
      kind: "noteValue",
      key: `noteValue:${value}`,
      prompt: "この音を鳴らす長さは、合わせて何拍ですか。四分音符を1拍とします。",
      figure: plain([{ ...measure(voice), beats: total }]),
      sound: null,
      answer: ordered(
        list.slice(at, at + 4).map((b) => BEATS[b]!),
        right,
      ),
      explanation,
      reveal: [],
    };
  },
  timeSignature(random) {
    const time = pick(random, Object.keys(METERS));
    const { rhythms, reason } = METERS[time]!;
    const rhythm = pick(random, rhythms);
    return {
      kind: "timeSignature",
      key: `timeSignature:${rhythm}`,
      prompt: "この小節は何拍子ですか。",
      figure: plain([measure(withPitch(rhythm, "B4"))], { time }),
      sound: null,
      answer: ordered(Object.keys(METERS), time),
      explanation: `${reason}なので、${time}拍子です。`,
      reveal: [],
    };
  },
  syncopation(random) {
    const rhythm = pick(random, SYNCOPATIONS);
    const voice = withPitch(rhythm, "B4");
    const right = `${heldBeats(voice)[0]}拍目`;
    return {
      kind: "syncopation",
      key: `syncopation:${rhythm}`,
      prompt: "前の音が伸びていて、拍の頭で弾き直さないのは何拍目ですか。",
      figure: plain([measure(voice, withPitch("4 4 4 4", "C3"))], { hideTime: false }),
      sound: null,
      answer: ordered(["1拍目", "2拍目", "3拍目", "4拍目"], right),
      explanation: `下の段の四分音符が拍の頭です。${right}の頭では、上の段の音が前から伸びています。`,
      reveal: [],
    };
  },
};

/** シードから問題を作る。種類はなるべく均等に出し、同じ問題は繰り返さない。 */
export function generateQuestions(scope: Scope, count: number, seed: number): Question[] {
  const random = seeded(seed);
  const questions: Question[] = [];
  const used = new Set<string>();
  let kinds: QuestionKind[] = [];
  for (let tries = 0; questions.length < count; tries++) {
    if (tries > count * 200) throw new Error(`出題の範囲が狭く、${count}問を作れません`);
    if (kinds.length === 0) kinds = shuffle(random, need(scope.kinds, "kinds", "readNote"));
    const question = makers[kinds.at(-1)!](random, scope);
    if (used.has(question.key)) {
      // その種類を出し尽くしたときに、止まらず次の種類へ進む
      if (random() < 0.05) kinds.pop();
      continue;
    }
    kinds.pop();
    used.add(question.key);
    questions.push(question);
  }
  return questions;
}

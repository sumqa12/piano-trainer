import { describe, expect, test, vi } from "vitest";
import { defineScore, parsePitch, pitchToMidi } from "../core/notation.ts";
import { judgeKeys, KeyCollector } from "./keyAnswer.ts";
import { chordPitches, fifthsOf, keyName, pitchText, placeOf, prettyChord, scalePitches } from "./names.ts";
import {
  generateQuestions,
  heldBeats,
  type KeysAnswer,
  playChord,
  playScale,
  QUESTION_KINDS,
  readNote,
  type Scope,
} from "./questions.ts";

const names = (pitches: ReturnType<typeof chordPitches>) => pitches.map(pitchText).join(" ");
const midi = (...notes: string[]) => notes.map((n) => pitchToMidi(parsePitch(n)));

/** コース1〜8で使う範囲をひととおり含める */
const WIDE: Scope = {
  kinds: [...QUESTION_KINDS],
  notes: { treble: ["A3", "C6"], bass: ["C2", "E4"] },
  fifths: [0, 1, -2, 4, -5],
  scales: ["C major", "G major", "Bb major", "A minor", "A harmonic minor", "C melodic minor"],
  keys: ["C major", "G major", "Db major", "A minor", "C# minor", "F minor"],
  chords: [
    "C",
    "Am",
    "F#m",
    "Bdim",
    "Caug",
    "G7",
    "Cmaj7",
    "Am7",
    "Bm7b5",
    "G#dim7",
    "Dsus4",
    "Cadd9",
    "D/F#",
    "C6",
  ],
  inversions: [0, 1, 2],
  intervals: ["2m", "2M", "3m", "3M", "4P", "4A", "5d", "5P", "6m", "6M", "7m", "7M", "8P"],
  ears: ["", "m", "dim", "aug", "7", "maj7", "m7", "m7b5", "dim7", "sus4", "add9"],
};

describe("音の綴り", () => {
  test("和音と転回形", () => {
    expect(names(chordPitches("G"))).toBe("G4 B4 D5");
    expect(names(chordPitches("G", 1))).toBe("B4 D5 G5");
    expect(names(chordPitches("Gb", 2))).toBe("Db5 Gb5 Bb5");
    expect(names(chordPitches("Bm7b5"))).toBe("B4 D5 F5 A5");
    expect(names(chordPitches("D/F#"))).toBe("F#4 A4 D5");
    expect(() => chordPitches("C", 3)).toThrow("第3転回形");
    expect(() => chordPitches("Czz")).toThrow("読めないコードネーム");
  });
  test("音階と調の名前", () => {
    expect(names(scalePitches("D major"))).toBe("D4 E4 F#4 G4 A4 B4 C#5 D5");
    expect(names(scalePitches("A harmonic minor"))).toBe("A4 B4 C5 D5 E5 F5 G#5 A5");
    expect(["G major", "Bb major", "F# minor", "A harmonic minor"].map(keyName)).toEqual([
      "ト長調",
      "変ロ長調",
      "嬰ヘ短調",
      "イ短調の和声的短音階",
    ]);
    expect(["G major", "Bb major", "F# minor", "C minor"].map(fifthsOf)).toEqual([1, -2, 3, -3]);
    expect(["Bb", "Bm7b5", "D/F#", "Cadd9"].map(prettyChord)).toEqual(["B♭", "Bm7♭5", "D/F♯", "Cadd9"]);
  });
  test("五線での場所", () => {
    const place = (n: string, clef: "treble" | "bass") => placeOf(parsePitch(n), clef);
    expect(place("G4", "treble")).toBe("ト音記号の下から2番目の線");
    expect(place("A4", "treble")).toBe("ト音記号の下から2番目の間");
    expect(place("F3", "bass")).toBe("ヘ音記号の下から4番目の線");
    expect(place("C4", "treble")).toBe("ト音記号の下の加線1本目");
    expect(place("C4", "bass")).toBe("ヘ音記号の上の加線1本目");
    expect(place("G5", "treble")).toBe("ト音記号の五線のすぐ上");
    expect(place("C6", "treble")).toBe("ト音記号の上の加線2本目");
    expect(place("B5", "treble")).toBe("ト音記号の上の加線1本目のすぐ上");
    expect(place("C2", "bass")).toBe("ヘ音記号の下の加線2本目");
  });
});

describe("鍵盤の答え", () => {
  const answer = (q: { answer: unknown }) => q.answer as KeysAnswer;
  test("1音は、高さも合っていること", () => {
    const g4 = answer(readNote("G4", "treble"));
    expect(judgeKeys(g4, midi("G4"))).toBe(true);
    expect(judgeKeys(g4, midi("G5"))).toBe(false);
    // 綴りは問わない
    expect(judgeKeys(answer(readNote("F#4", "treble", 1)), midi("Gb4"))).toBe(true);
  });
  test("音階は、どのオクターブからでもよいが、順番どおりに弾く", () => {
    const d = answer(playScale("D major"));
    const low = midi("D2", "E2", "F#2", "G2", "A2", "B2", "C#3", "D3");
    expect(judgeKeys(d, low)).toBe(true);
    expect(judgeKeys(d, low.toReversed())).toBe(false);
    expect(judgeKeys(d, low.with(3, low[3]! + 12))).toBe(false);
    expect(
      judgeKeys(
        d,
        low.map((m) => m + 1),
      ),
    ).toBe(false);
  });
  test("和音は、指定がなければ並びを問わず、転回形の指定があれば一番下の音を見る", () => {
    expect(judgeKeys(answer(playChord("G")), midi("D3", "G3", "B3", "G4"))).toBe(true);
    expect(judgeKeys(answer(playChord("G")), midi("G3", "B3"))).toBe(false);
    expect(judgeKeys(answer(playChord("G")), midi("G3", "Bb3", "D4"))).toBe(false);
    expect(judgeKeys(answer(playChord("G", 1)), midi("G4", "B3", "D4"))).toBe(true);
    expect(judgeKeys(answer(playChord("G", 1)), midi("G3", "B3", "D4"))).toBe(false);
    expect(judgeKeys(answer(playChord("D/F#")), midi("F#3", "A3", "D4"))).toBe(true);
    expect(judgeKeys(answer(playChord("D/F#")), midi("D3", "F#3", "A3"))).toBe(false);
  });
  test("和音は、最後の鍵から300ms待って渡す", () => {
    vi.useFakeTimers();
    try {
      const got: number[][] = [];
      const keys = new KeyCollector(answer(playChord("C")), (p) => got.push(p));
      keys.noteOn(60);
      vi.advanceTimersByTime(250);
      keys.noteOn(64);
      vi.advanceTimersByTime(250);
      keys.noteOn(67);
      vi.advanceTimersByTime(299);
      expect(got).toEqual([]);
      vi.advanceTimersByTime(1);
      expect(got).toEqual([[60, 64, 67]]);
      keys.noteOn(60);
      keys.stop();
      vi.advanceTimersByTime(1000);
      expect(got).toHaveLength(1);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("出題", () => {
  test("同じシードなら同じ問題、違うシードなら違う問題になる", () => {
    expect(generateQuestions(WIDE, 20, 5)).toEqual(generateQuestions(WIDE, 20, 5));
    expect(generateQuestions(WIDE, 20, 5)).not.toEqual(generateQuestions(WIDE, 20, 6));
  });
  test("どのシードでも、答えが1つに決まり、譜例が作れる", () => {
    for (let seed = 0; seed < 300; seed++) {
      const questions = generateQuestions(WIDE, 22, seed);
      expect(new Set(questions.map((q) => q.key)).size).toBe(22);
      // 種類を均等に出す
      expect(new Set(questions.slice(0, 11).map((q) => q.kind)).size).toBe(11);
      for (const { answer, figure, key, kind } of questions) {
        if (figure) defineScore(figure);
        if (answer.type === "keys") {
          expect(judgeKeys(answer, answer.midis), key).toBe(true);
          if (kind === "readNote") expect(answer.midis[0], key).toBeGreaterThanOrEqual(35);
          continue;
        }
        expect(answer.options[answer.correct], key).toBeDefined();
        expect(new Set(answer.options).size, key).toBe(answer.options.length);
        expect(answer.options.length, key).toBeGreaterThanOrEqual(3);
      }
    }
  });
  test("拍の頭をまたぐ拍は、どのリズムでも1つだけ", () => {
    expect(heldBeats("C4/4 C4/8 C4/4 C4/8 C4/4")).toEqual([3]);
    expect(heldBeats("C4/4 C4/8 C4/8~ C4/8 C4/8 C4/4")).toEqual([3]);
    expect(heldBeats("C4/2 C4/2")).toEqual([2, 4]);
    for (let seed = 0; seed < 100; seed++) {
      const [q] = generateQuestions({ kinds: ["syncopation"] }, 1, seed);
      expect(heldBeats(q!.figure!.measures[0]!.R as string)).toHaveLength(1);
    }
  });
  test("加線の問題には、五線の中の音を出さない", () => {
    const scope: Scope = {
      kinds: ["readNote"],
      outside: true,
      notes: { treble: ["A3", "C6"], bass: ["C2", "E4"] },
    };
    for (const q of generateQuestions(scope, 12, 1)) expect(q.explanation).toContain("加線");
  });
  test("範囲が狭すぎれば、止まらずに知らせる", () => {
    expect(() => generateQuestions({ kinds: ["playScale"], scales: ["C major"] }, 2, 1)).toThrow(
      "範囲が狭く",
    );
    expect(() => generateQuestions({ kinds: ["playChord"] }, 1, 1)).toThrow("chords が要ります");
  });
});

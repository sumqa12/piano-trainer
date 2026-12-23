import type { KeysAnswer } from "./questions.ts";

/** 和音は、最後の鍵を押してからこれだけ待って判定する */
export const CHORD_WAIT_MS = 300;

const pitchClass = (midi: number) => midi % 12;

/** 弾いた順の鍵が、答えと合うか。綴りは問わない。 */
export function judgeKeys(answer: KeysAnswer, played: readonly number[]): boolean {
  const { order, midis, octave, bass } = answer;
  if (order === "chord") {
    const classes = (list: readonly number[]) =>
      [...new Set(list.map(pitchClass))].sort((a, b) => a - b).join();
    if (classes(midis) !== classes(played)) return false;
    return !bass || pitchClass(Math.min(...midis)) === pitchClass(Math.min(...played));
  }
  if (played.length !== midis.length) return false;
  // どのオクターブから始めてもよいが、途中で飛んではいけない
  const shift = octave ? 0 : played[0]! - midis[0]!;
  return shift % 12 === 0 && midis.every((m, i) => m + shift === played[i]);
}

/** 打鍵を集め、答えがそろったところで渡す。弾き直せば、新しい答えとして集め直す。 */
export class KeyCollector {
  private readonly answer: KeysAnswer;
  private readonly onAnswer: (played: number[]) => void;
  private played: number[] = [];
  private timer: ReturnType<typeof setTimeout> | undefined;

  constructor(answer: KeysAnswer, onAnswer: (played: number[]) => void) {
    this.answer = answer;
    this.onAnswer = onAnswer;
  }

  noteOn(midi: number): void {
    this.played.push(midi);
    if (this.answer.order === "chord") {
      clearTimeout(this.timer);
      this.timer = setTimeout(() => this.finish(), CHORD_WAIT_MS);
    } else if (this.played.length === this.answer.midis.length) this.finish();
  }

  /** 途中まで弾いた音の数 */
  get count(): number {
    return this.played.length;
  }

  stop(): void {
    clearTimeout(this.timer);
    this.played = [];
  }

  private finish(): void {
    const { played } = this;
    this.played = [];
    this.onAnswer(played);
  }
}

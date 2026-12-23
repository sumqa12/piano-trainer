import { type KeyBox, keyLayout } from "../core/keys.ts";
import type { Beat, NoteEvent } from "../core/types.ts";
import type { Mark } from "../practice/liveJudge.ts";
import type { BeatView } from "../practice/view.ts";
import type { LoadedScore } from "../score/readScore.ts";
import type { Settings } from "../storage/db.ts";

/** 1拍の高さ。速度を変えても変えない */
const BEAT_PX = 120;
/** 同じ鍵の連打が、つながって見えないようにする切れ目 */
const GAP_PX = 4;
const MAX_KEYBOARD_PX = 170;

const NAMES = {
  solfege: ["ド", "ド♯", "レ", "レ♯", "ミ", "ファ", "ファ♯", "ソ", "ソ♯", "ラ", "ラ♯", "シ"],
  letters: ["C", "C♯", "D", "D♯", "E", "F", "F♯", "G", "G♯", "A", "A♯", "B"],
};
const COLORS = {
  background: "#14181f",
  bar: "#4a5464",
  octave: "#232a35",
  text: "#e8ebf0",
  R: "#5aa9ff",
  L: "#ffb454",
  stripe: "rgba(0, 0, 0, 0.28)",
  onNote: "#10141a",
  white: "#f4f5f7",
  black: "#1d2430",
  edge: "#6b7480",
  pressed: "#2fbf71",
  hit: "#2fbf71",
  off: "#e0b400",
  miss: "#ff6b5e",
};
/** 判定の言葉を鍵の上に出しておく時間 */
const WORD_MS = 700;

/** 色だけに頼らず、言葉でも示す */
function looks({ kind, errorMs }: Mark): { color: string; word: string } {
  if (kind === "perfect") return { color: COLORS.hit, word: "◎" };
  if (kind === "miss") return { color: COLORS.miss, word: "✕" };
  if (kind === "extra") return { color: COLORS.miss, word: "余" };
  return { color: COLORS.off, word: errorMs < 0 ? "早" : "遅" };
}
const keyOf = (midi: number, beat: Beat) => `${midi}@${beat.toFixed(4)}`;

/** 上から落ちるノーツと鍵盤をCanvasに描く。 */
export class NotesRenderer implements BeatView {
  private readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D;
  private readonly score: LoadedScore;
  private readonly notes: NoteEvent[];
  private readonly longest: Beat;
  private readonly keys: Map<number, KeyBox>;
  private readonly keyOrder: KeyBox[];
  private readonly whites: number;
  private readonly lowest: number;
  private readonly stripes: CanvasPattern;
  private readonly pressed = new Set<number>();
  private readonly judged = new Map<string, Mark>();
  private words: { midi: number; color: string; word: string; atMs: number }[] = [];
  private width = 0;
  private height = 0;
  noteNames: Settings["noteNames"] = "none";

  constructor(canvas: HTMLCanvasElement, score: LoadedScore, range: { lowest: number; highest: number }) {
    this.canvas = canvas;
    this.ctx = canvas.getContext("2d", { alpha: false })!;
    this.score = score;
    this.notes = [...score.timeline.notes].sort((a, b) => a.onset - b.onset);
    this.longest = this.notes.reduce((max, n) => Math.max(max, n.duration), 0);
    const { keys, whites } = keyLayout(range.lowest, range.highest);
    this.keyOrder = keys;
    this.keys = new Map(keys.map((k) => [k.midi, k]));
    this.whites = whites;
    this.lowest = range.lowest;
    this.stripes = this.createStripes();
  }

  resize(): void {
    const { clientWidth, clientHeight } = this.canvas;
    const ratio = window.devicePixelRatio || 1;
    this.width = clientWidth;
    this.height = clientHeight;
    this.canvas.width = Math.round(clientWidth * ratio);
    this.canvas.height = Math.round(clientHeight * ratio);
    this.ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
  }

  setPressed(midi: number, down: boolean): void {
    if (down) this.pressed.add(midi);
    else this.pressed.delete(midi);
  }

  mark(mark: Mark): void {
    if (mark.kind !== "extra") this.judged.set(keyOf(mark.midi, mark.beat), mark);
    this.words = this.words.filter((w) => w.midi !== mark.midi);
    this.words.push({ midi: mark.midi, ...looks(mark), atMs: performance.now() });
  }

  resetMarks(marks: readonly Mark[]): void {
    this.judged.clear();
    for (const mark of marks) if (mark.kind !== "extra") this.judged.set(keyOf(mark.midi, mark.beat), mark);
    this.words = [];
  }

  frame(beat: Beat, take: number): void {
    const { ctx, width } = this;
    const line = this.height - Math.min(MAX_KEYBOARD_PX, this.height * 0.28);
    const yOf = (b: Beat) => line - (b - beat) * BEAT_PX;
    const lastVisible = beat + line / BEAT_PX;

    ctx.fillStyle = COLORS.background;
    ctx.fillRect(0, 0, width, line);
    this.drawGrid(line, yOf, beat, lastVisible);

    const outside: NoteEvent[] = [];
    for (let i = this.firstFrom(beat - this.longest); i < this.notes.length; i++) {
      const note = this.notes[i]!;
      if (note.onset > lastVisible) break;
      if (note.onset + note.duration < beat && note.onset < beat) continue;
      const key = this.keys.get(note.midi);
      const mark = this.judged.get(keyOf(note.midi, note.onset));
      if (key) this.drawNote(note, key, yOf, line, mark?.take === take ? mark : undefined);
      else outside.push(note);
    }
    for (const note of outside) this.drawOutside(note, Math.min(yOf(note.onset), line));
    this.drawChords(yOf, beat, lastVisible);
    this.drawWords(line);
    this.drawKeyboard(line);
  }

  private drawWords(line: number): void {
    const now = performance.now();
    this.words = this.words.filter((w) => now - w.atMs < WORD_MS);
    const unit = this.width / this.whites;
    for (const { midi, color, word, atMs } of this.words) {
      const key = this.keys.get(midi);
      if (!key) continue;
      const age = (now - atMs) / WORD_MS;
      this.ctx.globalAlpha = 1 - age ** 3;
      const x = (key.x + key.width / 2) * unit;
      const y = line - 26 - age * 14;
      this.ctx.fillStyle = COLORS.background;
      this.ctx.beginPath();
      this.ctx.arc(x, y, 17, 0, Math.PI * 2);
      this.ctx.fill();
      this.text(word, x, y, { color, size: 24, align: "center" });
    }
    this.ctx.globalAlpha = 1;
  }

  private drawGrid(line: number, yOf: (b: Beat) => number, from: Beat, to: Beat): void {
    const { ctx, width } = this;
    const unit = width / this.whites;
    ctx.fillStyle = COLORS.octave;
    for (const key of this.keyOrder) if (key.midi % 12 === 0) ctx.fillRect(key.x * unit, 0, 1, line);
    ctx.fillStyle = COLORS.bar;
    for (const { beat } of this.score.timeline.measures) {
      if (beat > to) break;
      if (beat >= from) ctx.fillRect(0, yOf(beat), width, 1.5);
    }
  }

  private drawNote(note: NoteEvent, key: KeyBox, yOf: (b: Beat) => number, line: number, mark?: Mark): void {
    const { ctx } = this;
    const unit = this.width / this.whites;
    const inset = key.black ? 0 : unit * 0.1;
    const x = key.x * unit + inset;
    const w = key.width * unit - inset * 2;
    // 装飾音は長さを持たないので、小さく固定して描く
    const full = note.graded ? Math.max(note.duration * BEAT_PX - GAP_PX, 6) : 12;
    const bottom = Math.min(yOf(note.onset), line);
    const top = yOf(note.onset) - full;
    if (bottom <= top) return;

    ctx.fillStyle = mark ? looks(mark).color : COLORS[note.hand];
    ctx.beginPath();
    ctx.roundRect(x, top, w, bottom - top, 4);
    ctx.fill();
    if (note.hand === "L") {
      // 色だけに頼らず、左手には斜線を重ねる。模様はノーツと一緒に動かす
      ctx.save();
      ctx.translate(x, top);
      ctx.fillStyle = this.stripes;
      ctx.beginPath();
      ctx.roundRect(0, 0, w, bottom - top, 4);
      ctx.fill();
      ctx.restore();
    }
    if (this.noteNames !== "none" && bottom - top >= 14) {
      this.text(NAMES[this.noteNames][note.midi % 12]!, x + w / 2, bottom - 8, {
        color: COLORS.onNote,
        size: Math.min(15, unit * 0.62),
        align: "center",
        maxWidth: w - 2,
      });
    }
  }

  /** 弾ける範囲の外の音は、端に矢印で示す。 */
  private drawOutside(note: NoteEvent, y: number): void {
    const low = note.midi < this.lowest;
    const name = `${NAMES.letters[note.midi % 12]}${Math.floor(note.midi / 12) - 1}`;
    this.text(low ? `◀ ${name}` : `${name} ▶`, low ? 6 : this.width - 6, y - 8, {
      color: COLORS[note.hand],
      size: 15,
      align: low ? "left" : "right",
    });
  }

  private drawChords(yOf: (b: Beat) => number, from: Beat, to: Beat): void {
    const { ctx } = this;
    for (const { beat, text } of this.score.chords) {
      if (beat > to) break;
      if (beat < from) continue;
      const y = yOf(beat) - 16;
      ctx.font = "700 20px system-ui, sans-serif";
      ctx.fillStyle = "rgba(20, 24, 31, 0.8)";
      ctx.fillRect(4, y - 14, ctx.measureText(text).width + 12, 28);
      this.text(text, 10, y, { color: COLORS.text, size: 20, align: "left" });
    }
  }

  private drawKeyboard(top: number): void {
    const { ctx } = this;
    const unit = this.width / this.whites;
    const height = this.height - top;
    ctx.fillStyle = COLORS.edge;
    ctx.fillRect(0, top, this.width, height);
    for (const key of this.keyOrder) {
      const on = this.pressed.has(key.midi);
      ctx.fillStyle = on ? COLORS.pressed : key.black ? COLORS.black : COLORS.white;
      const h = key.black ? height * 0.62 : height;
      ctx.fillRect(key.x * unit + 0.5, top + 2, key.width * unit - 1, h - 2);
      if (key.midi % 12 === 0) {
        this.text(`C${key.midi / 12 - 1}`, (key.x + 0.5) * unit, this.height - 12, {
          color: COLORS.edge,
          size: 12,
          align: "center",
        });
      }
    }
  }

  private text(
    text: string,
    x: number,
    y: number,
    {
      color,
      size,
      align,
      maxWidth,
    }: { color: string; size: number; align: CanvasTextAlign; maxWidth?: number },
  ): void {
    const { ctx } = this;
    ctx.font = `700 ${size}px system-ui, sans-serif`;
    ctx.fillStyle = color;
    ctx.textAlign = align;
    ctx.textBaseline = "middle";
    ctx.fillText(text, x, y, maxWidth);
  }

  /** その拍以降に始まる最初の音 */
  private firstFrom(beat: Beat): number {
    let low = 0;
    let high = this.notes.length;
    while (low < high) {
      const mid = (low + high) >> 1;
      if (this.notes[mid]!.onset < beat) low = mid + 1;
      else high = mid;
    }
    return low;
  }

  private createStripes(): CanvasPattern {
    const size = 10;
    const tile = new OffscreenCanvas(size, size);
    const c = tile.getContext("2d")!;
    c.strokeStyle = COLORS.stripe;
    c.lineWidth = 3;
    for (const shift of [-size, 0, size]) {
      c.moveTo(shift, size);
      c.lineTo(shift + size, 0);
    }
    c.stroke();
    return this.ctx.createPattern(tile, "repeat")!;
  }
}

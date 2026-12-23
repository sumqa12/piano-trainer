import { isBlack } from "../core/keys.ts";
import type { Beat } from "../core/types.ts";
import type { Mark } from "../practice/liveJudge.ts";
import type { BeatView } from "../practice/view.ts";
import { buildPaths, type MeasureBox, type MeasurePath, xAt } from "./cursor.ts";
import type { OpenedScore } from "./openScore.ts";
import { scoreId } from "./readScore.ts";

/** 譜面から1.5m離れても読める大きさ（%） */
const SCALE = 55;
const TOP_MARGIN = 12;

/** 判定の見せ方。色だけに頼らず、記号でも区別する。点は付点と紛れるので使わない */
const looks = ({ kind, errorMs }: Mark) => {
  if (kind === "perfect") return { name: "hit", sign: "✓" };
  if (kind === "miss") return { name: "miss", sign: "×" };
  return { name: "off", sign: errorMs < 0 ? "◀" : "▶" };
};
/** 五線の一番下の線の高さ。ドを0、レを1と数えた音の段で表す */
const BOTTOM_LINE = { treble: 4 * 7 + 2, bass: 2 * 7 + 4 };
const STEPS = [0, 0, 1, 1, 2, 3, 3, 4, 4, 5, 5, 6];

interface Drawn {
  mark: Mark;
  nodes: Element[];
  notes: Element[];
}

/** 画面幅で折り返した楽譜と、現在位置の線を描く。 */
export class ScoreRenderer implements BeatView {
  private readonly score: OpenedScore;
  /** 縦に動く入れ物 */
  private readonly scroller: HTMLElement;
  private readonly pages: HTMLElement;
  private readonly cursor: HTMLElement;
  private systems: { top: number; height: number }[] = [];
  private paths: MeasurePath[] = [];
  private system = -1;
  private byId = new Map<string, Element>();
  /** 楽譜上の小節ごとの、出ている判定。反復の1回目と2回目は同じ小節になる */
  private readonly drawn = new Map<string, Drawn[]>();
  private readonly overlay: HTMLElement;
  private entered = { take: -1, measure: -1 };

  constructor(score: OpenedScore, scroller: HTMLElement) {
    this.score = score;
    this.scroller = scroller;
    this.pages = document.createElement("div");
    this.cursor = document.createElement("div");
    this.cursor.className = "score-cursor";
    this.overlay = document.createElement("div");
    scroller.replaceChildren(this.pages, this.cursor, this.overlay);
  }

  /** 今の幅で組み直す。 */
  layout(): void {
    const { toolkit } = this.score;
    toolkit.setOptions({
      breaks: "auto",
      scale: SCALE,
      pageWidth: Math.max(1000, Math.floor((this.scroller.clientWidth * 100) / SCALE)),
      pageHeight: 60000,
      adjustPageHeight: true,
      pageMarginTop: 60,
      pageMarginBottom: 60,
    });
    toolkit.redoLayout();
    const svgs: Element[] = [];
    for (let page = 1; page <= toolkit.getPageCount(); page++) {
      const svg = new DOMParser().parseFromString(toolkit.renderToSVG(page), "image/svg+xml").documentElement;
      svgs.push(document.adoptNode(svg));
    }
    this.pages.replaceChildren(...svgs);
    this.measurePositions();
    this.resetMarks([]);
    this.system = -1;
  }

  mark(mark: Mark): void {
    const measureId = this.measureId(mark.measureIndex);
    const list = this.drawn.get(measureId) ?? [];
    this.drawn.set(measureId, list);
    if (mark.kind === "extra") {
      const node = this.extraNote(mark, measureId);
      if (node) list.push({ mark, nodes: [node], notes: [] });
      return;
    }
    const notes = mark.elementIds.flatMap((id) => this.byId.get(scoreId(id)) ?? []);
    // 同じ音符の前の判定は置き換える
    const old = list.findIndex((d) => d.notes[0] !== undefined && d.notes[0] === notes[0]);
    if (old >= 0) this.erase(list.splice(old, 1));
    const { name, sign } = looks(mark);
    for (const note of notes) note.classList.add(`mark-${name}`);
    const head = notes[0]?.querySelector("g.notehead")?.getBoundingClientRect();
    const nodes: Element[] = [];
    if (head) {
      const origin = this.pages.getBoundingClientRect();
      const node = this.place(
        `sign ${name}`,
        head.right - origin.left + 1,
        head.top + head.height / 2 - origin.top,
      );
      node.textContent = sign;
      nodes.push(node);
    }
    list.push({ mark, nodes, notes });
  }

  resetMarks(marks: readonly Mark[]): void {
    for (const list of this.drawn.values()) this.erase(list);
    this.drawn.clear();
    this.entered = { take: -1, measure: -1 };
    for (const mark of marks) this.mark(mark);
  }

  /** 小節に入ったら、反復の1回目や前の周の判定を消す。早めに弾いた今回の音は残す。 */
  private enter(measureIndex: number, take: number): void {
    // 1回の通しは前にしか進まない。弾き終えて頭に戻ったときは、反復の2回目の色を残す
    if (take === this.entered.take && measureIndex <= this.entered.measure) return;
    this.entered = { take, measure: measureIndex };
    const id = this.measureId(measureIndex);
    const list = this.drawn.get(id);
    if (!list) return;
    const current = (d: Drawn) => d.mark.take === take && d.mark.measureIndex === measureIndex;
    this.erase(list.filter((d) => !current(d)));
    // 消した音符に今回の判定も付いていたときのため、色を付け直す
    const kept = list.filter(current);
    for (const d of kept) for (const note of d.notes) note.classList.add(`mark-${looks(d.mark).name}`);
    this.drawn.set(id, kept);
  }

  private erase(list: Drawn[]): void {
    for (const { nodes, notes } of list) {
      for (const node of nodes) node.remove();
      for (const note of notes) note.classList.remove("mark-hit", "mark-off", "mark-miss");
    }
  }

  private place(className: string, x: number, y: number): HTMLElement {
    const node = document.createElement("div");
    node.className = `score-mark ${className}`;
    node.style.transform = `translate(${x}px, ${y}px) translateY(-50%)`;
    this.overlay.append(node);
    return node;
  }

  /** 楽譜にない音は、その高さに小さな音符で薄く出す。 */
  private extraNote({ midi, beat, measureIndex }: Mark, measureId: string): Element | null {
    const path = this.paths[measureIndex];
    const staves = this.byId.get(measureId)?.querySelectorAll("g.staff");
    const bass = midi < 60 && (staves?.length ?? 0) > 1;
    const lines = [...(staves?.[bass ? 1 : 0]?.querySelectorAll(":scope > path") ?? [])]
      .map((line) => line.getBoundingClientRect().top)
      .sort((a, b) => a - b);
    if (!path || lines.length < 2) return null;
    const bottom = lines.at(-1)!;
    const half = (bottom - lines[0]!) / (lines.length - 1) / 2;
    const step = (Math.floor(midi / 12) - 1) * 7 + STEPS[midi % 12]!;
    const y =
      bottom - (step - BOTTOM_LINE[bass ? "bass" : "treble"]) * half - this.pages.getBoundingClientRect().top;
    const node = this.place("extra", xAt(path, beat) - half, y);
    node.style.setProperty("--size", `${half * 2}px`);
    if (isBlack(midi)) node.dataset.sharp = "♯";
    return node;
  }

  private measureId(index: number): string {
    return scoreId(this.score.timeline.measures[index]?.elementId ?? "");
  }

  frame(beat: Beat, take: number): void {
    const { measures } = this.score.timeline;
    let index = measures.findLastIndex((m) => m.beat <= beat + 1e-6);
    if (index < 0) index = 0;
    this.enter(index, take);
    const path = this.paths[index];
    if (!path) return;
    if (path.system !== this.system) this.moveToSystem(path.system);
    const { top } = this.systems[path.system]!;
    this.cursor.style.transform = `translate(${xAt(path, beat)}px, ${top}px)`;
  }

  private moveToSystem(system: number): void {
    const { top, height } = this.systems[system]!;
    // 開いた直後は動かして見せず、段が変わったときだけなめらかに送る
    const behavior = this.system < 0 ? "instant" : "smooth";
    this.system = system;
    this.cursor.style.height = `${height}px`;
    this.scroller.scrollTo({ top: Math.max(0, top - TOP_MARGIN), behavior });
  }

  private measurePositions(): void {
    const origin = this.pages.getBoundingClientRect();
    const systemElements = [...this.pages.querySelectorAll("g.system")];
    this.systems = systemElements.map((el) => {
      const r = el.getBoundingClientRect();
      return { top: r.top - origin.top, height: r.height };
    });
    const systemOf = new Map(systemElements.map((el, i) => [el, i]));
    this.byId = new Map([...this.pages.querySelectorAll("g[id]")].map((el) => [el.id, el]));
    const { byId } = this;

    const boxOf = (elementId: string): MeasureBox => {
      const el = byId.get(scoreId(elementId));
      // 五線の1本目が、音符のはみ出しを含まない小節の幅になる
      const line = el?.querySelector("g.staff > path")?.getBoundingClientRect();
      const system = systemOf.get(el?.closest("g.system") as Element) ?? 0;
      return { system, left: (line?.left ?? 0) - origin.left, right: (line?.right ?? 0) - origin.left };
    };
    const headX = (id: string) => {
      const head = byId.get(id)?.querySelector("g.notehead")?.getBoundingClientRect();
      return head ? head.left + head.width / 2 - origin.left : null;
    };

    const { measures, notes, endBeat } = this.score.timeline;
    const notesIn = measures.map(() => [] as { beat: Beat; x: number }[]);
    for (const n of notes) {
      const x = n.graded ? headX(n.elementIds[0]!) : null;
      if (x !== null) notesIn[n.measureIndex]?.push({ beat: n.onset, x });
    }
    this.paths = buildPaths(
      measures.map((m, i) => ({
        beat: m.beat,
        end: measures[i + 1]?.beat ?? endBeat,
        box: boxOf(m.elementId),
        notes: notesIn[i]!,
      })),
    );
  }
}

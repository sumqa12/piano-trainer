import type { Beat } from "../core/types.ts";
import type { BeatView } from "../practice/view.ts";
import { buildPaths, type MeasureBox, type MeasurePath, xAt } from "./cursor.ts";
import type { OpenedScore } from "./openScore.ts";
import { scoreId } from "./readScore.ts";

/** 譜面から1.5m離れても読める大きさ（%） */
const SCALE = 55;
const TOP_MARGIN = 12;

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

  constructor(score: OpenedScore, scroller: HTMLElement) {
    this.score = score;
    this.scroller = scroller;
    this.pages = document.createElement("div");
    this.cursor = document.createElement("div");
    this.cursor.className = "score-cursor";
    scroller.replaceChildren(this.pages, this.cursor);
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
    this.system = -1;
  }

  frame(beat: Beat): void {
    const { measures } = this.score.timeline;
    let index = measures.findLastIndex((m) => m.beat <= beat + 1e-6);
    if (index < 0) index = 0;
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
    const byId = new Map([...this.pages.querySelectorAll("g[id]")].map((el) => [el.id, el]));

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

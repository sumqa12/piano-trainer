import type { Beat, MeasurePoint, NoteEvent, TempoPoint, Timeline } from "./types.ts";

interface TimemapEntry {
  qstamp?: number;
  tempo?: number;
  on?: string[];
  off?: string[];
  measureOn?: string;
}
export interface VerovioLike {
  renderToTimemap(o: object): TimemapEntry[];
  getMIDIValuesForElement(id: string): { pitch: number };
}
/** 楽譜データから先に読み取っておく情報。キーは反復展開前の音符ID。 */
export interface NoteMeta {
  staff: number;
  tieStop: boolean;
  grace: boolean;
}

/** Verovio の getMEI() から NoteMeta を作る。IDのない取り込み曲でも、描画と同じIDが得られる。 */
export function readNoteMeta(mei: Document): Map<string, NoteMeta> {
  const idOf = (el: Element) => el.getAttribute("xml:id") ?? "";
  const tieEnds = new Set(
    [...mei.getElementsByTagName("tie")].map((t) => (t.getAttribute("endid") ?? "").slice(1)),
  );
  const meta = new Map<string, NoteMeta>();
  for (const note of mei.getElementsByTagName("note")) {
    let p: Element | null = note,
      grace = false,
      staff = 1;
    for (; p; p = p.parentElement) {
      if (p.hasAttribute("grace")) grace = true; // 和音の装飾音は親の chord に付く
      if (p.tagName === "staff") {
        staff = Number(p.getAttribute("n") ?? 1);
        break;
      }
    }
    meta.set(idOf(note), { staff, tieStop: tieEnds.has(idOf(note)), grace });
  }
  return meta;
}

const baseId = (id: string) => id.replace(/-rend\d+$/, "");

export function buildTimeline(tk: VerovioLike, meta: Map<string, NoteMeta>): Timeline {
  const notes: NoteEvent[] = [],
    tempos: TempoPoint[] = [],
    measures: MeasurePoint[] = [];
  const open = new Map<string, { note: NoteEvent }>();
  const lastByKey = new Map<string, NoteEvent>();
  const graceAt = new Map<number, Beat>(); // 譜表ごとの、直前の装飾音の開始拍
  let endBeat = 0;
  for (const { qstamp, ...e } of tk.renderToTimemap({ includeMeasures: true })) {
    if (qstamp === undefined) throw new Error("演奏時刻表に拍の情報がありません");
    endBeat = Math.max(endBeat, qstamp);
    if (e.tempo) tempos.push({ beat: qstamp, bpm: e.tempo });
    if (e.measureOn) measures.push({ index: measures.length, beat: qstamp, elementId: e.measureOn });
    for (const id of e.off ?? []) {
      const o = open.get(id);
      if (!o) continue;
      o.note.duration = qstamp - o.note.onset;
      open.delete(id);
    }
    const graceStaves = new Set<number>();
    for (const id of e.on ?? []) {
      const m = meta.get(baseId(id));
      if (!m) throw new Error(`音符 ${id} の情報がありません`);
      const midi = tk.getMIDIValuesForElement(baseId(id)).pitch;
      const key = `${m.staff}:${midi}`;
      const prev = lastByKey.get(key);
      if (m.tieStop && prev && Math.abs(prev.onset + prev.duration - qstamp) < 1e-6) {
        prev.elementIds.push(baseId(id));
        open.set(id, { note: prev });
        continue;
      }
      // Verovio は装飾音の分だけ主音を後ろへずらす。主音を本来の拍に戻す。
      let onset = qstamp;
      if (m.grace) {
        if (!graceAt.has(m.staff)) graceAt.set(m.staff, qstamp);
      } else if (graceAt.has(m.staff)) {
        onset = graceAt.get(m.staff)!;
        graceStaves.add(m.staff);
      }
      const note: NoteEvent = {
        id,
        elementIds: [baseId(id)],
        midi,
        hand: m.staff === 1 ? "R" : "L",
        onset,
        duration: 0,
        measureIndex: Math.max(0, measures.length - 1),
        graded: !m.grace,
      };
      notes.push(note);
      lastByKey.set(key, note);
      open.set(id, { note });
    }
    for (const staff of graceStaves) graceAt.delete(staff);
  }
  return { notes, tempos, measures, endBeat };
}

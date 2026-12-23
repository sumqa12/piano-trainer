import type { ScoreSource } from "../core/notation.ts";
import type { KeyboardSpec, Scope } from "../theory/questions.ts";

/** 解説に添える譜例。どれか1つを書く */
export type Example = {
  /** 原速。1分間の四分音符の数 */
  tempo?: number;
  /** 鳴らすときに、拍を刻むクリックを添える */
  click?: boolean;
} & (
  | { score: Partial<Pick<ScoreSource, "fifths" | "time">> & Pick<ScoreSource, "measures"> }
  | { chord: string; inversions?: number[] }
  | { scale: string }
);

export type LessonStep =
  /** body は空行で段落を分ける */
  | { type: "explain"; title: string; body: string; example: Example }
  | { type: "keyboard"; intro?: string; question: KeyboardSpec }
  | { type: "exercise"; piece: string; intro?: string; pass: { speed: number; score: number } }
  | { type: "quiz"; scope: Scope; count: number; pass: number };

export interface Lesson {
  id: string;
  title: string;
  steps: LessonStep[];
}

export interface FinalTask {
  piece: string;
  /** 読譜が目的のコースでは、楽譜モードに限る */
  scoreOnly: boolean;
  theory: Scope;
}

/** 一覧に載せる情報。レッスンの中身は、開いたときに読む */
export interface Course {
  id: string;
  number: number;
  title: string;
  summary: string;
  lessons: { id: string; title: string }[];
  /** 教材がまだなければ null */
  final: FinalTask | null;
}

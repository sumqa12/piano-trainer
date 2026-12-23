import type { Beat } from "../core/types.ts";

/** 楽譜とノーツの共通の口。どちらも渡された拍を描くだけで、自分では進まない。 */
export interface BeatView {
  frame(beat: Beat): void;
}

import type { Beat } from "../core/types.ts";
import type { Mark } from "./liveJudge.ts";

/** 楽譜とノーツの共通の口。どちらも渡された拍を描くだけで、自分では進まない。 */
export interface BeatView {
  /** take は今の通し（ループなら周）の番号 */
  frame(beat: Beat, take: number): void;
  mark(mark: Mark): void;
  /** 今ある判定を消し、渡されたものを順に描き直す。 */
  resetMarks(marks: readonly Mark[]): void;
}

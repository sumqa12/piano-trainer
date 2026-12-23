/** 曲内の位置は「四分音符=1」の拍（qstamp）で持つ。秒・ミリ秒では持たない。 */
export type Beat = number;
export type Hand = "R" | "L";

export interface NoteEvent {
  id: string;            // 演奏上の一意ID（反復2回目は "xxx-rend2"）
  elementIds: string[];  // 楽譜SVG上の要素ID。タイで結合した音は複数になる
  midi: number;          // MIDIノート番号
  hand: Hand;
  onset: Beat;
  duration: Beat;        // タイ結合後の長さ
  measureIndex: number;  // 反復展開後の小節番号（0始まり）
  graded: boolean;       // 装飾音は false
}
export interface TempoPoint { beat: Beat; bpm: number }
export interface MeasurePoint { index: number; beat: Beat; elementId: string }
export interface Timeline {
  notes: NoteEvent[];
  tempos: TempoPoint[];
  measures: MeasurePoint[];
  endBeat: Beat;
}
export interface PlayedNote { midi: number; velocity: number; onMs: number; offMs?: number }

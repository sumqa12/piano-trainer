import { Emitter } from "./emitter.ts";
import type { MidiInput, MidiState, NoteInput, PedalInput } from "./types.ts";

/**
 * 今使っている入力を1つ持ち、受け手に中継する。
 * 受け手は、入力が切り替わっても登録し直さなくてよい。Reactの外に置く。
 */
export class MidiHub {
  private current: MidiInput | null = null;
  private unsubscribe: (() => void)[] = [];
  private readonly notes = new Emitter<NoteInput>();
  private readonly pedals = new Emitter<PedalInput>();
  private readonly states = new Emitter<MidiState>();

  get input(): MidiInput | null {
    return this.current;
  }

  /** 前の入力を閉じ、押されている鍵を離してから切り替える。開くのは呼び出し側。 */
  async use(next: MidiInput | null): Promise<void> {
    const previous = this.current;
    if (previous === next) return;
    // 閉じる前に付け替えを確定し、続けて呼ばれても二重に登録しない
    const closing = previous?.close();
    for (const off of this.unsubscribe) off();
    this.current = next;
    this.unsubscribe = next
      ? [
          next.onNote((e) => this.notes.emit(e)),
          next.onPedal((e) => this.pedals.emit(e)),
          next.onState((s) => this.states.emit(s)),
        ]
      : [];
    this.states.emit(next?.state ?? "disconnected");
    await closing;
  }

  onNote(cb: (e: NoteInput) => void) {
    return this.notes.on(cb);
  }
  onPedal(cb: (e: PedalInput) => void) {
    return this.pedals.on(cb);
  }
  onState(cb: (s: MidiState) => void) {
    return this.states.on(cb);
  }
}

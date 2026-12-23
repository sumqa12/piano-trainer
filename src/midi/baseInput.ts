import { Emitter } from "./emitter.ts";
import type { MidiInput, MidiPort, MidiState, NoteInput, PedalInput } from "./types.ts";

const PEDAL_DOWN = 64;

/**
 * 押されている鍵とペダルを1か所で管理し、受け手に必ず対になった打鍵と離鍵を届ける。
 * 切断や無音では、押されているものをすべて離したことにする。
 */
export abstract class BaseMidiInput implements MidiInput {
  private readonly held = new Map<string, { midi: number; channel: number }>();
  private pedalDown = false;
  private current: MidiState = "disconnected";
  private readonly notes = new Emitter<NoteInput>();
  private readonly pedals = new Emitter<PedalInput>();
  private readonly states = new Emitter<MidiState>();

  abstract listPorts(): Promise<MidiPort[]>;
  abstract open(portId: string): Promise<void>;
  abstract close(): Promise<void>;

  get state(): MidiState {
    return this.current;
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

  protected noteOn(midi: number, velocity: number, atMs: number, channel: number): void {
    // 離鍵を取りこぼしたまま同じ鍵が来たら、先に離す
    this.noteOff(midi, atMs, channel);
    this.held.set(`${channel}:${midi}`, { midi, channel });
    this.notes.emit({ type: "on", midi, velocity, atMs, channel });
  }

  /** 対応する打鍵のない離鍵は捨てる（JUNO-DSで実際に届く）。 */
  protected noteOff(midi: number, atMs: number, channel: number): void {
    if (this.held.delete(`${channel}:${midi}`)) {
      this.notes.emit({ type: "off", midi, velocity: 0, atMs, channel });
    }
  }

  protected pedal(value: number, atMs: number): void {
    this.pedalDown = value >= PEDAL_DOWN;
    this.pedals.emit({ value, down: this.pedalDown, atMs });
  }

  protected releaseAll(atMs: number): void {
    for (const { midi, channel } of [...this.held.values()]) this.noteOff(midi, atMs, channel);
    if (this.pedalDown) this.pedal(0, atMs);
  }

  protected setState(next: MidiState, atMs: number): void {
    if (next === this.current) return;
    if (next !== "connected") this.releaseAll(atMs);
    this.current = next;
    this.states.emit(next);
  }
}

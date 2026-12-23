import { BaseMidiInput } from "./baseInput.ts";
import type { MidiPort } from "./types.ts";

/** 記録した演奏。atMs は演奏の先頭からの時刻。 */
export type ReplayEvent =
  | { type: "on"; midi: number; velocity: number; atMs: number }
  | { type: "off"; midi: number; atMs: number }
  | { type: "pedal"; value: number; atMs: number };

const CHANNEL = 1;

/** 記録した演奏を流す。届く時刻がタイマーのずれで変わっても、atMs は記録どおりになる。 */
export class ReplayInput extends BaseMidiInput {
  private readonly events: ReplayEvent[];
  private timer: ReturnType<typeof setTimeout> | null = null;

  constructor(events: ReplayEvent[]) {
    super();
    this.events = [...events].sort((a, b) => a.atMs - b.atMs);
  }

  async listPorts(): Promise<MidiPort[]> {
    return [{ id: "replay", name: "記録した演奏" }];
  }
  async open(): Promise<void> {
    this.setState("connected", performance.now());
  }
  async close(): Promise<void> {
    this.stop();
    this.setState("disconnected", performance.now());
  }

  /** startMs（performance.now() の時間軸）を先頭として流す。 */
  play(startMs = performance.now()): void {
    this.stop();
    let next = 0;
    const step = () => {
      const now = performance.now();
      for (let e = this.events[next]; e && startMs + e.atMs <= now; e = this.events[++next]) {
        this.send(e, startMs + e.atMs);
      }
      const upcoming = this.events[next];
      this.timer = upcoming ? setTimeout(step, startMs + upcoming.atMs - now) : null;
    };
    step();
  }

  stop(): void {
    if (this.timer !== null) clearTimeout(this.timer);
    this.timer = null;
    this.releaseAll(performance.now());
  }

  private send(e: ReplayEvent, atMs: number): void {
    if (e.type === "on") this.noteOn(e.midi, e.velocity, atMs, CHANNEL);
    else if (e.type === "off") this.noteOff(e.midi, atMs, CHANNEL);
    else this.pedal(e.value, atMs);
  }
}

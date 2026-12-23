import { BaseMidiInput } from "./baseInput.ts";
import type { MidiPort } from "./types.ts";

export const VIRTUAL_PORT: MidiPort = { id: "virtual", name: "画面の鍵盤" };
const CHANNEL = 1;

/** 画面の鍵盤とPCのキーボード。実機なしで全機能を試すための入力。 */
export class VirtualInput extends BaseMidiInput {
  async listPorts(): Promise<MidiPort[]> {
    return [VIRTUAL_PORT];
  }
  async open(): Promise<void> {
    this.setState("connected", performance.now());
  }
  async close(): Promise<void> {
    this.setState("disconnected", performance.now());
  }

  press(midi: number, velocity: number, atMs = performance.now()): void {
    if (this.state === "connected") this.noteOn(midi, velocity, atMs, CHANNEL);
  }
  release(midi: number, atMs = performance.now()): void {
    this.noteOff(midi, atMs, CHANNEL);
  }
  releaseEverything(): void {
    this.releaseAll(performance.now());
  }
}

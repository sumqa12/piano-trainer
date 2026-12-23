export interface MidiPort {
  id: string;
  name: string;
}

export interface NoteInput {
  type: "on" | "off";
  midi: number;
  velocity: number;
  /** performance.now() と同じ時間軸 */
  atMs: number;
  /** 1〜16 */
  channel: number;
}

export interface PedalInput {
  value: number;
  down: boolean;
  atMs: number;
}

/** silent: ポートは開いているが、キーボードからの信号が途絶えている */
export type MidiState = "connected" | "disconnected" | "silent";

export interface MidiInput {
  readonly state: MidiState;
  listPorts(): Promise<MidiPort[]>;
  open(portId: string): Promise<void>;
  close(): Promise<void>;
  onNote(cb: (e: NoteInput) => void): () => void;
  onPedal(cb: (e: PedalInput) => void): () => void;
  onState(cb: (s: MidiState) => void): () => void;
}

/** unsupported: 非対応のブラウザ / denied: 許可されていない / notFound: ポートがない / busy: ポートを開けない */
export type MidiErrorCode = "unsupported" | "denied" | "notFound" | "busy";

export class MidiError extends Error {
  readonly code: MidiErrorCode;
  constructor(code: MidiErrorCode, cause?: unknown) {
    super(`MIDI: ${code}`, { cause });
    this.name = "MidiError";
    this.code = code;
  }
}

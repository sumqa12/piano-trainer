import { BaseMidiInput } from "./baseInput.ts";
import { parseMidi } from "./parse.ts";
import { MidiError, type MidiPort } from "./types.ts";

/** JUNO-DSは約250msごとに FE を送る。これだけ途絶えたら、電源かケーブルを疑う。 */
const SILENT_AFTER_MS = 1000;
const WATCH_EVERY_MS = 250;

export async function requestMidiAccess(): Promise<MIDIAccess> {
  if (!navigator.requestMIDIAccess) throw new MidiError("unsupported");
  try {
    return await navigator.requestMIDIAccess({ sysex: false });
  } catch (cause) {
    throw new MidiError("denied", cause);
  }
}

const toPort = (p: MIDIPort): MidiPort => ({ id: p.id, name: p.name ?? "名前のないポート" });
const livePorts = (access: MIDIAccess) => [...access.inputs.values()].filter((p) => p.state === "connected");

export class WebMidiInput extends BaseMidiInput {
  private readonly access: MIDIAccess;
  /** null ならすべてのチャンネルを受ける */
  private readonly channel: number | null;
  private target: MidiPort | null = null;
  private port: MIDIInput | null = null;
  private opening = false;
  private lastMessageMs = 0;
  private lastWatchMs = 0;
  private watch: ReturnType<typeof setInterval> | null = null;

  constructor(access: MIDIAccess, channel: number | null) {
    super();
    this.access = access;
    this.channel = channel;
  }

  /** この接続で一度でも FE を受けたか */
  get hasActiveSensing(): boolean {
    return this.watch !== null;
  }

  async listPorts(): Promise<MidiPort[]> {
    return livePorts(this.access).map(toPort);
  }

  async open(portId: string): Promise<void> {
    const port = livePorts(this.access).find((p) => p.id === portId);
    await this.openSaved(port ? toPort(port) : { id: portId, name: "" });
  }

  /** 覚えたポートをIDで、なければ名前で探して開く。見つからなくても、つながれば自動で開く。 */
  async openSaved(saved: MidiPort): Promise<void> {
    this.target = saved;
    this.access.addEventListener("statechange", this.onStateChange);
    const ports = livePorts(this.access);
    const port = ports.find((p) => p.id === saved.id) ?? ports.find((p) => p.name === saved.name);
    if (!port) throw new MidiError("notFound");
    await this.attach(port);
  }

  async close(): Promise<void> {
    this.target = null;
    this.access.removeEventListener("statechange", this.onStateChange);
    const port = this.port;
    this.detach();
    await port?.close();
  }

  private async attach(port: MIDIInput): Promise<void> {
    if (this.opening) return;
    this.opening = true;
    try {
      await port.open();
    } catch (cause) {
      throw new MidiError("busy", cause);
    } finally {
      this.opening = false;
    }
    // 開くのを待つ間に、閉じられたか抜かれた
    if (!this.target || port.state !== "connected") return;
    this.detach();
    this.port = port;
    port.addEventListener("midimessage", this.onMessage);
    this.setState("connected", performance.now());
  }

  private detach(): void {
    this.port?.removeEventListener("midimessage", this.onMessage);
    this.port = null;
    if (this.watch !== null) clearInterval(this.watch);
    this.watch = null;
    this.setState("disconnected", performance.now());
  }

  private readonly onStateChange = (event: Event): void => {
    const changed = (event as MIDIConnectionEvent).port;
    if (changed?.type !== "input" || !this.target) return;
    if (changed.state === "disconnected") {
      if (changed.id === this.port?.id) this.detach();
    } else if (!this.port) {
      // 開けなければ未接続のまま残し、画面の接続ボタンでやり直せる
      this.openSaved(this.target).catch(() => {});
    }
  };

  private readonly onMessage = (event: MIDIMessageEvent): void => {
    const message = event.data && parseMidi(event.data);
    const atMs = event.timeStamp;
    this.lastMessageMs = atMs;
    if (this.state === "silent") this.setState("connected", atMs);
    if (!message) return;

    if (message.type === "activeSensing") {
      if (this.watch === null) this.startWatch();
    } else if (message.type === "reset") {
      this.releaseAll(atMs);
    } else if (this.channel === null || message.channel === this.channel) {
      if (message.type === "on") this.noteOn(message.midi, message.velocity, atMs, message.channel);
      else if (message.type === "off") this.noteOff(message.midi, atMs, message.channel);
      else this.pedal(message.value, atMs);
    }
  };

  private startWatch(): void {
    this.lastWatchMs = performance.now();
    this.watch = setInterval(() => {
      const now = performance.now();
      const late = now - this.lastWatchMs > WATCH_EVERY_MS * 2;
      this.lastWatchMs = now;
      // 画面が隠れるなどで監視自体が遅れた回は、たまった受信を先に処理させるため判定しない
      if (!late && now - this.lastMessageMs > SILENT_AFTER_MS) this.setState("silent", now);
    }, WATCH_EVERY_MS);
  }
}

import { parseMidi } from "./parse.ts";
import type { MidiPort } from "./types.ts";

export interface Detection {
  /** 開けなかったポートの名前（別のアプリが使用中など） */
  onBusy(name: string): void;
  /** 最初の打鍵が届いたポートとチャンネル */
  onKey(port: MidiPort, channel: number): void;
}

/** 全ポートで打鍵を待つ。返り値を呼ぶと待つのをやめる。 */
export function detectPort(access: MIDIAccess, detection: Detection): () => void {
  const listening = new Map<MIDIInput, (e: MIDIMessageEvent) => void>();

  const stop = (keep?: MIDIInput) => {
    access.removeEventListener("statechange", listenToAll);
    for (const [port, listener] of listening) {
      port.removeEventListener("midimessage", listener);
      if (port !== keep) port.close().catch(() => {});
    }
    listening.clear();
  };

  const listenToAll = () => {
    for (const port of access.inputs.values()) {
      if (port.state !== "connected" || listening.has(port)) continue;
      const listener = (event: MIDIMessageEvent) => {
        const message = event.data && parseMidi(event.data);
        if (message?.type !== "on") return;
        stop(port);
        detection.onKey({ id: port.id, name: port.name ?? "名前のないポート" }, message.channel);
      };
      listening.set(port, listener);
      port.addEventListener("midimessage", listener);
      port.open().catch(() => {
        if (listening.has(port)) detection.onBusy(port.name ?? "名前のないポート");
      });
    }
  };

  access.addEventListener("statechange", listenToAll);
  listenToAll();
  return () => stop();
}

import type { VirtualInput } from "./virtualInput.ts";

/** 物理的な位置で割り当てる。C から1オクターブ。 */
const KEYS = [
  "KeyA",
  "KeyW",
  "KeyS",
  "KeyE",
  "KeyD",
  "KeyF",
  "KeyT",
  "KeyG",
  "KeyY",
  "KeyH",
  "KeyU",
  "KeyJ",
  "KeyK",
];
const VELOCITY = 80;
const LOWEST_C = 36;
const HIGHEST_C = 84;

/** PCのキーボードを仮想鍵盤につなぐ。返り値を呼ぶと外す。 */
export function attachPcKeyboard(input: VirtualInput): () => void {
  let c = 60;
  /** 押している間にオクターブを変えても、押した音を離せるように覚える */
  const pressed = new Map<string, number>();

  const down = (e: KeyboardEvent) => {
    if (e.repeat || e.ctrlKey || e.metaKey || e.altKey || isTyping(e.target)) return;
    if (e.code === "KeyZ") c = Math.max(LOWEST_C, c - 12);
    else if (e.code === "KeyX") c = Math.min(HIGHEST_C, c + 12);
    const index = KEYS.indexOf(e.code);
    if (index < 0) return;
    pressed.set(e.code, c + index);
    input.press(c + index, VELOCITY, e.timeStamp);
  };
  const up = (e: KeyboardEvent) => {
    const midi = pressed.get(e.code);
    if (midi === undefined) return;
    pressed.delete(e.code);
    input.release(midi, e.timeStamp);
  };
  // 別の窓へ移ると離したことが届かない
  const blur = () => {
    pressed.clear();
    input.releaseEverything();
  };

  window.addEventListener("keydown", down);
  window.addEventListener("keyup", up);
  window.addEventListener("blur", blur);
  return () => {
    window.removeEventListener("keydown", down);
    window.removeEventListener("keyup", up);
    window.removeEventListener("blur", blur);
    blur();
  };
}

function isTyping(target: EventTarget | null): boolean {
  if (target instanceof HTMLInputElement)
    return !["range", "radio", "checkbox", "button"].includes(target.type);
  return target instanceof HTMLTextAreaElement || target instanceof HTMLSelectElement;
}

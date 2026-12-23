import { type CSSProperties, type PointerEvent, useEffect, useMemo, useRef } from "react";
import { keyLayout, noteName } from "../core/keys.ts";
import { hub, virtualInput } from "./device.ts";

interface Props {
  lowest: number;
  highest: number;
  /** 画面から弾けるようにする */
  playable: boolean;
  /** 印を付ける鍵と、その名前 */
  marks?: ReadonlyMap<number, string> | undefined;
}

/** 押されている鍵を示す鍵盤。打鍵のたびにReactを再描画せず、要素のクラスを直接変える。 */
export function Keyboard({ lowest, highest, playable, marks }: Props) {
  const root = useRef<HTMLDivElement>(null);
  const { keys, whites } = useMemo(() => keyLayout(lowest, highest), [lowest, highest]);

  useEffect(() => {
    const keyOf = (midi: number) => root.current?.querySelector(`[data-midi="${midi}"]`);
    return hub.onNote((e) => keyOf(e.midi)?.classList.toggle("on", e.type === "on"));
  }, []);

  /** 指ごとに押している鍵 */
  const pointers = useRef(new Map<number, number>());
  const down = (e: PointerEvent<HTMLDivElement>) => {
    const key = (e.target as HTMLElement).closest<HTMLElement>("[data-midi]");
    if (!key || e.button !== 0) return;
    const midi = Number(key.dataset.midi);
    const box = key.getBoundingClientRect();
    const depth = Math.min(1, Math.max(0, (e.clientY - box.top) / box.height));
    e.currentTarget.setPointerCapture(e.pointerId);
    pointers.current.set(e.pointerId, midi);
    virtualInput.press(midi, Math.round(20 + depth * 100), e.timeStamp);
  };
  const up = (e: PointerEvent) => {
    const midi = pointers.current.get(e.pointerId);
    if (midi === undefined) return;
    pointers.current.delete(e.pointerId);
    virtualInput.release(midi, e.timeStamp);
  };

  return (
    <div
      ref={root}
      className={`keyboard${playable ? " playable" : ""}`}
      style={{ "--whites": whites } as CSSProperties}
      role="img"
      aria-label={`鍵盤 ${noteName(lowest)}から${noteName(highest)}まで${marks?.size ? `。印: ${[...marks.keys()].map(noteName).join("、")}` : ""}`}
      {...(playable && {
        onPointerDown: down,
        onPointerUp: up,
        onPointerCancel: up,
        onLostPointerCapture: up,
      })}
    >
      {keys.map((k) => (
        <div
          key={k.midi}
          data-midi={k.midi}
          className={k.black ? "key black" : "key white"}
          data-mark={marks?.get(k.midi)}
          style={{ left: `${(k.x / whites) * 100}%`, width: `${(k.width / whites) * 100}%` }}
        >
          {k.midi % 12 === 0 && <span>{noteName(k.midi)}</span>}
        </div>
      ))}
    </div>
  );
}

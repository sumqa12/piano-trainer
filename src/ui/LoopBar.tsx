import { useRef, useState } from "react";

export interface MeasureRange {
  from: number;
  to: number;
}

/** 小節バーの下の帯。なぞった範囲をループにする。 */
export function LoopBar({
  count,
  loop,
  onChange,
}: {
  count: number;
  loop: MeasureRange | null;
  onChange: (loop: MeasureRange) => void;
}) {
  const [drag, setDrag] = useState<{ start: number; end: number } | null>(null);
  const bar = useRef<HTMLDivElement>(null);
  const measureAt = (clientX: number) => {
    const { left, width } = bar.current!.getBoundingClientRect();
    return Math.min(Math.max(Math.floor(((clientX - left) / width) * count), 0), count - 1);
  };
  const shown = drag ? { from: Math.min(drag.start, drag.end), to: Math.max(drag.start, drag.end) } : loop;

  return (
    <div
      ref={bar}
      className="loop-bar"
      title="なぞった範囲をループします"
      data-testid="loop-bar"
      onPointerDown={(e) => {
        e.currentTarget.setPointerCapture(e.pointerId);
        const at = measureAt(e.clientX);
        setDrag({ start: at, end: at });
      }}
      onPointerMove={(e) => drag && setDrag({ ...drag, end: measureAt(e.clientX) })}
      onPointerCancel={() => setDrag(null)}
      onPointerUp={() => {
        if (shown && drag) onChange(shown);
        setDrag(null);
      }}
    >
      {shown && (
        <div
          className="loop-range"
          style={{
            left: `${(shown.from / count) * 100}%`,
            width: `${((shown.to - shown.from + 1) / count) * 100}%`,
          }}
        />
      )}
    </div>
  );
}

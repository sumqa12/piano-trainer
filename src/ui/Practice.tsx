import { type RefObject, useEffect, useReducer, useRef, useState } from "react";
import { NotesRenderer } from "../notes-view/notesRenderer.ts";
import { SPEED_STEP, Transport } from "../practice/transport.ts";
import type { BeatView } from "../practice/view.ts";
import { type OpenedScore, openScore } from "../score/openScore.ts";
import { pulseOf } from "../score/readScore.ts";
import { ScoreRenderer } from "../score/scoreRenderer.ts";
import type { Settings } from "../storage/db.ts";
import { hub, rangeOf, updateSettings, useDevice } from "./device.ts";
import { loadPiece } from "./pieces.ts";

type Loaded = { title: string; score: OpenedScore };
const INITIAL_SPEED = 0.7;

export function Practice({ pieceId }: { pieceId: string }) {
  const [loaded, setLoaded] = useState<Loaded | "loading" | "missing" | "failed">("loading");
  const [attempt, retry] = useReducer((n: number) => n + 1, 0);

  // attempt は読み込み直しの合図
  useEffect(() => {
    let left = false;
    const load = async () => {
      setLoaded("loading");
      const piece = await loadPiece(pieceId);
      const next = piece ? { title: piece.title, score: await openScore(piece.musicXml) } : "missing";
      if (!left) setLoaded(next);
    };
    load().catch(() => !left && setLoaded("failed"));
    return () => {
      left = true;
    };
  }, [pieceId, attempt]);

  if (loaded === "loading") return <p role="status">楽譜を読み込んでいます。</p>;
  if (loaded === "missing") return <p>この曲は見つかりません。</p>;
  if (loaded === "failed")
    return (
      <p className="notice bad" role="alert">
        楽譜を読み込めません。通信を確かめてください。{" "}
        <button type="button" onClick={retry}>
          読み込み直す
        </button>
      </p>
    );
  return <Player {...loaded} />;
}

function Player({ title, score }: Loaded) {
  const [transport] = useState(() => {
    const t = new Transport(score.timeline);
    t.setSpeed(INITIAL_SPEED);
    return t;
  });
  const settings = useDevice((s) => s.settings);
  const [, rerender] = useReducer((n: number) => n + 1, 0);
  const [measure, setMeasure] = useState(0);
  const view = useRef<BeatView | null>(null);
  const stage = useRef<HTMLDivElement>(null);
  const count = useRef<HTMLDivElement>(null);

  useEffect(() => transport.onChange(rerender), [transport]);
  useEffect(() => {
    // E2Eで、画面の状態と時計を突き合わせるため
    if (import.meta.env.DEV) Object.assign(window, { practice: { transport, score, view } });
  }, [transport, score]);

  // 画面の更新ごとに、今の時刻の拍を表示へ渡すだけ。経過は足し込まない
  useEffect(() => {
    let id = 0;
    const draw = () => {
      id = requestAnimationFrame(draw);
      transport.update();
      const beat = transport.beatAt(performance.now());
      view.current?.frame(beat);
      setMeasure(transport.measureIndexAt(beat));
      if (count.current) count.current.textContent = countText(transport, score, beat);
    };
    draw();
    return () => cancelAnimationFrame(id);
  }, [transport, score]);

  useEffect(() => {
    const hidden = () => document.hidden && transport.pause();
    document.addEventListener("visibilitychange", hidden);
    const off = hub.onState((s) => s !== "connected" && transport.pause());
    return () => {
      document.removeEventListener("visibilitychange", hidden);
      off();
    };
  }, [transport]);

  const { measures } = score.timeline;
  const toMeasure = (index: number) => {
    const target = measures[Math.min(Math.max(index, 0), measures.length - 1)];
    if (target) transport.seek(target.beat);
  };
  const toggle = () => (transport.moving ? transport.pause() : transport.play());
  const faster = () => transport.setSpeed(transport.speed + SPEED_STEP);
  const slower = () => transport.setSpeed(transport.speed - SPEED_STEP);
  const switchView = () => updateSettings({ view: settings.view === "score" ? "notes" : "score" });

  const keys = useRef<(e: KeyboardEvent) => void>(() => {});
  keys.current = (e) => {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const target = e.target as HTMLElement;
    if (e.key === "Tab") {
      // 通常のフォーカス移動を妨げないよう、譜面を選んでいるときだけ
      if (target !== stage.current || e.shiftKey) return;
      switchView();
    } else if (target.closest("input, select, textarea")) return;
    else if (e.key === " ") {
      if (target.closest("button, a")) return;
      if (!e.repeat) toggle();
    } else if (e.key === "ArrowUp") faster();
    else if (e.key === "ArrowDown") slower();
    else if (e.key === "ArrowLeft")
      toMeasure(transport.measureIndexAt(transport.beatAt(performance.now())) - 1);
    else if (e.key === "ArrowRight")
      toMeasure(transport.measureIndexAt(transport.beatAt(performance.now())) + 1);
    else if (e.key === "Escape") transport.stop();
    else return;
    e.preventDefault();
  };
  useEffect(() => {
    const listener = (e: KeyboardEvent) => keys.current(e);
    window.addEventListener("keydown", listener);
    stage.current?.focus();
    return () => window.removeEventListener("keydown", listener);
  }, []);

  const bpm = Math.round(transport.bpmAt(measures[measure]?.beat ?? 0));
  return (
    <div className="practice">
      <div className="practice-title">
        <h1>{title}</h1>
        <span>
          小節 <output data-testid="measure">{measure + 1}</output>/{measures.length}
        </span>
      </div>
      {/* biome-ignore lint/a11y/noNoninteractiveTabindex: Tabでの表示切り替えと、キー操作の受け口 */}
      <section className="stage" ref={stage} tabIndex={0} aria-label="譜面。Tabで楽譜とノーツを切り替え">
        {settings.view === "score" ? (
          <ScoreView score={score} view={view} />
        ) : (
          <NotesView score={score} view={view} noteNames={settings.noteNames} />
        )}
        <div className="count" ref={count} aria-hidden="true" />
      </section>
      {/* biome-ignore lint/a11y/noStaticElementInteractions lint/a11y/useKeyWithClickEvents: マウスで押したあと、キー操作の先を譜面へ戻すだけ */}
      <div
        className={`controls${transport.moving ? " playing" : ""}`}
        onClick={(e) =>
          e.detail > 0 && !(e.target as HTMLElement).closest("select") && stage.current?.focus()
        }
      >
        <input
          type="range"
          className="measure-bar"
          aria-label="小節"
          min={0}
          max={measures.length - 1}
          value={measure}
          onChange={(e) => toMeasure(Number(e.target.value))}
        />
        <div className="row">
          <button type="button" className="main" onClick={toggle}>
            {transport.moving ? "一時停止" : "開始"}
          </button>
          <button type="button" onClick={() => transport.stop()}>
            最初へ
          </button>
          <span className="row">
            速度
            <button type="button" aria-label="遅くする" onClick={slower}>
              −
            </button>
            <output data-testid="speed">
              {Math.round(transport.speed * 100)}%　{bpm}BPM
            </output>
            <button type="button" aria-label="速くする" onClick={faster}>
              ＋
            </button>
          </span>
          <Choice
            label="表示"
            value={settings.view}
            options={{ score: "楽譜", notes: "ノーツ" }}
            onChange={(view) => updateSettings({ view })}
          />
          {settings.view === "notes" && (
            <label className="row">
              音名
              <select
                value={settings.noteNames}
                onChange={(e) => updateSettings({ noteNames: e.target.value as Settings["noteNames"] })}
              >
                <option value="none">なし</option>
                <option value="solfege">ドレミ</option>
                <option value="letters">CDE</option>
              </select>
            </label>
          )}
        </div>
      </div>
    </div>
  );
}

/** カウントインの残りの拍を、その曲の拍の単位で数える。 */
function countText(transport: Transport, score: OpenedScore, beat: number): string {
  if (transport.state !== "countIn") return "";
  const start = transport.startBeat;
  const meter = score.meters.findLast((m) => m.beat <= start + 1e-6);
  return String(Math.max(1, Math.ceil((start - beat) / (meter ? pulseOf(meter) : 1) - 1e-6)));
}

function Choice<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T;
  options: Record<T, string>;
  onChange: (value: T) => void;
}) {
  return (
    <fieldset className="choice">
      <legend>{label}</legend>
      {(Object.entries(options) as [T, string][]).map(([key, text]) => (
        <button key={key} type="button" aria-pressed={key === value} onClick={() => onChange(key)}>
          {text}
        </button>
      ))}
    </fieldset>
  );
}

type ViewRef = RefObject<BeatView | null>;

function ScoreView({ score, view }: { score: OpenedScore; view: ViewRef }) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = box.current!;
    const renderer = new ScoreRenderer(score, el);
    let width = 0;
    const observer = new ResizeObserver(() => {
      if (el.clientWidth === width) return;
      width = el.clientWidth;
      renderer.layout();
      view.current = renderer;
    });
    observer.observe(el);
    return () => {
      observer.disconnect();
      view.current = null;
    };
  }, [score, view]);
  return <div className="score" ref={box} data-testid="score" />;
}

function NotesView({
  score,
  view,
  noteNames,
}: {
  score: OpenedScore;
  view: ViewRef;
  noteNames: Settings["noteNames"];
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const renderer = useRef<NotesRenderer | null>(null);
  const kind = useDevice((s) => s.kind);
  const profile = useDevice((s) => s.profile);
  const { lowest, highest } = rangeOf({ kind, profile });

  useEffect(() => {
    const el = canvas.current!;
    const next = new NotesRenderer(el, score, { lowest, highest });
    renderer.current = next;
    view.current = next;
    const observer = new ResizeObserver(() => next.resize());
    observer.observe(el);
    const off = hub.onNote((e) => next.setPressed(e.midi, e.type === "on"));
    return () => {
      observer.disconnect();
      off();
      view.current = null;
    };
  }, [score, view, lowest, highest]);
  useEffect(() => {
    if (renderer.current) renderer.current.noteNames = noteNames;
  });
  return <canvas className="notes" ref={canvas} data-testid="notes" />;
}

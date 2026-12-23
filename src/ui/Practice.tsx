import { type RefObject, useEffect, useReducer, useRef, useState } from "react";
import { noteName } from "../core/keys.ts";
import type { Hand } from "../core/types.ts";
import type { PlayContext, Verdict } from "../course/passing.ts";
import { NotesRenderer } from "../notes-view/notesRenderer.ts";
import type { TakeResult } from "../practice/liveJudge.ts";
import { type PracticeOptions, PracticeSession } from "../practice/session.ts";
import { SPEED_STEP } from "../practice/transport.ts";
import type { BeatView } from "../practice/view.ts";
import type { WaitReport } from "../practice/waitMode.ts";
import { type OpenedScore, openScore } from "../score/openScore.ts";
import { ScoreRenderer } from "../score/scoreRenderer.ts";
import { saveAttempt, toAttempt } from "../storage/attempts.ts";
import type { Settings } from "../storage/db.ts";
import { audio, hub, prepareSound, rangeOf, updateSettings, useDevice } from "./device.ts";
import { LoopBar, type MeasureRange } from "./LoopBar.tsx";
import { loadPiece } from "./pieces.ts";
import { Result, type Saved } from "./Result.tsx";

type Loaded = { pieceId: string; title: string; score: OpenedScore };

/** 合否のある演奏。なければ、自由な練習になる */
export interface Task {
  /** final は、条件を変えられず、途中で止めると無効になる */
  context: "exercise" | "final";
  speed: number;
  /** 楽譜モードに限る */
  scoreOnly: boolean;
  /** 合格の条件などの説明 */
  guide: string;
  judge(result: TakeResult, context: PlayContext): Verdict;
  onResult(result: TakeResult, verdict: Verdict): void;
}
interface TaskProps {
  task?: Task;
  /** 合格したあとに進むところ */
  onNext?: () => void;
}

export function Practice({ pieceId, ...task }: { pieceId: string } & TaskProps) {
  const [loaded, setLoaded] = useState<Loaded | "loading" | "missing" | "failed">("loading");
  const [attempt, retry] = useReducer((n: number) => n + 1, 0);

  // attempt は読み込み直しの合図
  useEffect(() => {
    let left = false;
    const load = async () => {
      setLoaded("loading");
      const piece = await loadPiece(pieceId);
      const next = piece
        ? { pieceId, title: piece.title, score: await openScore(piece.musicXml) }
        : "missing";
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
  return <Player {...loaded} {...task} />;
}

const PROGRESS = { flow: "流す", wait: "待つ" };
const HANDS = { both: "両手", R: "右手", L: "左手" };
/** ループを初めて付けるときの長さ */
const LOOP_LENGTH = 4;
/** 間違えた音を画面に出しておく時間 */
const WRONG_SHOWN_MS = 1200;

const SPEED_LIMITS = [0.6, 0.7, 0.8, 0.9, 1, 1.1, 1.2, 1.3, 1.4, 1.5];

function Player({ pieceId, title, score, task, onNext }: Loaded & TaskProps) {
  /** 最終課題では、条件を変えられない */
  const fixed = task?.context === "final";
  const kind = useDevice((s) => s.kind);
  const profile = useDevice((s) => s.profile);
  const settings = useDevice((s) => s.settings);
  const audioStatus = useDevice((s) => s.audioStatus);
  const { lowest, highest } = rangeOf({ kind, profile });
  const [session] = useState(() => {
    const next = new PracticeSession(score, audio, { lowest, highest });
    if (task) next.transport.setSpeed(task.speed);
    return next;
  });
  const shownView = task?.scoreOnly ? "score" : settings.view;
  const { transport, options, loop, report, result, lapScore } = session;
  const [, rerender] = useReducer((n: number) => n + 1, 0);
  const [measure, setMeasure] = useState(0);
  const [preparing, setPreparing] = useState(false);
  const [silent, setSilent] = useState(false);
  const [saved, setSaved] = useState<Saved | null>(null);
  const [judged, setJudged] = useState<{ result: TakeResult; verdict: Verdict } | null>(null);
  const [aborted, setAborted] = useState(false);
  const lastLoop = useRef<MeasureRange | null>(null);
  const left = useRef(false);
  const view = useRef<BeatView | null>(null);
  const stage = useRef<HTMLDivElement>(null);
  const count = useRef<HTMLDivElement>(null);
  const wrong = useRef<HTMLDivElement>(null);

  useEffect(() => session.onChange(rerender), [session]);
  useEffect(() => session.setRange({ lowest, highest }), [session, lowest, highest]);
  useEffect(() => {
    left.current = false;
    const stop = session.run();
    const off = hub.onNote((e) => {
      if (e.type === "on") session.noteOn(e.midi, e.velocity, e.atMs);
      else session.noteOff(e.midi, e.atMs);
    });
    const offMark = session.onMark((mark) => {
      if (mark) view.current?.mark(mark);
      else view.current?.resetMarks([]);
    });
    return () => {
      left.current = true;
      off();
      offMark();
      stop();
    };
  }, [session]);
  const latest = useRef({ task, shownView });
  latest.current = { task, shownView };
  useEffect(
    () =>
      session.onTake((take) => {
        const { task, shownView } = latest.current;
        const hands: Hand[] = session.options.hands === "both" ? ["R", "L"] : [session.options.hands];
        const measureCount = score.timeline.measures.length;
        if (task && take.played.length > 0) {
          const verdict = task.judge(take, { hands, measureCount });
          setJudged({ result: take, verdict });
          task.onResult(take, verdict);
        }
        // 小節の途中から採点したものと、何も弾かなかったものは残さない
        if (!take.fromMeasureHead || take.played.length === 0) return;
        const attempt = toAttempt(take, {
          pieceId,
          context: task?.context ?? "practice",
          view: shownView,
          hands,
          measureCount,
        });
        saveAttempt(attempt).then(
          (best) => setSaved({ result: take, best }),
          () => setSaved({ result: take, best: "failed" }),
        );
        // 端末の空きが減ったときに消されにくくする。断られても使える
        void navigator.storage?.persist?.().catch(() => {});
      }),
    [session, pieceId, score],
  );
  useEffect(() => {
    // E2Eで、画面の状態と時計を突き合わせるため
    if (import.meta.env.DEV) Object.assign(window, { practice: { session, transport, score, view } });
  }, [session, transport, score]);

  // 画面の更新ごとに、今の時刻の拍を表示へ渡すだけ。経過は足し込まない
  useEffect(() => {
    let id = 0;
    const draw = () => {
      id = requestAnimationFrame(draw);
      const now = performance.now();
      const beat = transport.beatAt(now);
      view.current?.frame(beat, session.takeAt(now));
      setMeasure(transport.measureIndexAt(beat));
      if (count.current) count.current.textContent = String(session.countAt(now) ?? "");
      const last = session.lastWrong;
      if (wrong.current) {
        const recent = last && now - last.atMs < WRONG_SHOWN_MS;
        wrong.current.textContent = recent ? `✕ ${noteName(last.midi)}` : "";
      }
    };
    draw();
    return () => cancelAnimationFrame(id);
  }, [session, transport]);

  useEffect(() => {
    const hidden = () => document.hidden && transport.pause();
    document.addEventListener("visibilitychange", hidden);
    const off = hub.onState((s) => s !== "connected" && transport.pause());
    return () => {
      document.removeEventListener("visibilitychange", hidden);
      off();
    };
  }, [transport]);

  // 最終課題は、止めた時点で無効にして頭に戻す。信号の途絶や、別のタブを開いたときも同じ
  const paused = transport.state === "paused";
  useEffect(() => {
    if (!fixed || !paused) return;
    session.stop();
    setAborted(true);
  }, [fixed, paused, session]);

  const { measures } = score.timeline;
  const toMeasure = (index: number) => {
    const target = measures[Math.min(Math.max(index, 0), measures.length - 1)];
    if (target) session.seek(target.beat);
  };
  const currentMeasure = () => transport.measureIndexAt(transport.beatAt(performance.now()));
  const start = async (demo: boolean) => {
    if (preparing) return;
    setAborted(false);
    session.configure({ demo });
    setPreparing(true);
    const ready = await prepareSound(session.needsPiano);
    if (left.current) return;
    setPreparing(false);
    setSilent(!ready);
    session.start();
  };
  /** 練習の途中でアプリが弾く手ができたら、その場で音源を用意する。 */
  const configure = (change: Partial<PracticeOptions>) => {
    session.configure(change);
    if (transport.active && session.needsPiano) void prepareSound(true).then((ready) => setSilent(!ready));
  };
  const practiceLoop = (index: number) => {
    changeLoop({ from: index, to: index });
    void start(false);
  };
  const toggle = () => (transport.active ? transport.pause() : start(false));
  const faster = () => transport.setSpeed(transport.speed + SPEED_STEP);
  const slower = () => transport.setSpeed(transport.speed - SPEED_STEP);
  const switchView = () => updateSettings({ view: settings.view === "score" ? "notes" : "score" });
  const changeLoop = (range: MeasureRange | null) => {
    if (range) lastLoop.current = range;
    session.setLoop(range);
  };
  const toggleLoop = () => {
    if (loop) return changeLoop(null);
    const from = currentMeasure();
    changeLoop(lastLoop.current ?? { from, to: Math.min(from + LOOP_LENGTH, measures.length) - 1 });
  };

  const keys = useRef<(e: KeyboardEvent) => void>(() => {});
  keys.current = (e) => {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const target = e.target as HTMLElement;
    if (e.key === "Tab") {
      // 通常のフォーカス移動を妨げないよう、譜面を選んでいるときだけ
      if (target !== stage.current || e.shiftKey || task?.scoreOnly) return;
      switchView();
    } else if (fixed) {
      // 弾いている間の押し間違いで、その回を無効にしない
      if (e.key !== " " || e.repeat || target.closest("button, a, input")) return;
      if (!transport.active) void start(false);
    } else if (e.key === "Escape") session.stop();
    else if (target.closest("input:not([type=checkbox]), select, textarea")) return;
    else if (e.key === " ") {
      if (target.closest("button, a, input")) return;
      if (!e.repeat) void toggle();
    } else if (e.key === "ArrowUp") faster();
    else if (e.key === "ArrowDown") slower();
    else if (e.key === "ArrowLeft") toMeasure(currentMeasure() - 1);
    else if (e.key === "ArrowRight") toMeasure(currentMeasure() + 1);
    else if (e.key.toLowerCase() === "l") {
      if (!e.repeat) toggleLoop();
    } else return;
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
        <span role="status">
          {preparing && audioStatus === "loading" && "ピアノの音を読み込んでいます"}
          {silent && "音を出せません。通信と、Windowsの音の出力先を確かめてください"}
          {transport.active && options.demo && "お手本"}
          {transport.state === "waiting" && "弾くのを待っています"}
        </span>
        <span>
          小節 <output data-testid="measure">{measure + 1}</output>/{measures.length}
        </span>
      </div>
      <section
        className="stage"
        ref={stage}
        // biome-ignore lint/a11y/noNoninteractiveTabindex: Tabでの表示切り替えと、キー操作の受け口
        tabIndex={0}
        aria-label={task?.scoreOnly ? "譜面" : "譜面。Tabで楽譜とノーツを切り替え"}
      >
        {shownView === "score" ? (
          <ScoreView session={session} score={score} view={view} />
        ) : (
          <NotesView session={session} score={score} view={view} noteNames={settings.noteNames} />
        )}
        <div className="count" ref={count} aria-hidden="true" />
        <div className="wrong" ref={wrong} data-testid="wrong" />
        {lapScore !== null && (
          <output className="lap" data-testid="lap">
            {lapScore}点
          </output>
        )}
        {report && <Report report={report} onLoop={practiceLoop} />}
        {result && (
          <Result
            result={result}
            saved={saved?.result === result ? saved : null}
            verdict={judged?.result === result ? judged.verdict : null}
            onNext={onNext}
            onLoop={fixed ? undefined : practiceLoop}
            onRetry={() => start(false)}
            onClose={() => session.stop()}
          />
        )}
      </section>
      {/* biome-ignore lint/a11y/noStaticElementInteractions lint/a11y/useKeyWithClickEvents: マウスで押したあと、キー操作の先を譜面へ戻すだけ */}
      <div
        className={`controls${transport.active ? " playing" : ""}`}
        onClick={(e) =>
          e.detail > 0 &&
          !(e.target as HTMLElement).closest("select, input[type=number]") &&
          stage.current?.focus()
        }
      >
        {task && <p className="guide">{task.guide}</p>}
        {aborted && (
          <p className="guide bad" role="alert">
            途中で止まったので、この回は無効です。もう一度、最初から弾いてください。
          </p>
        )}
        {!fixed && (
          <>
            <input
              type="range"
              className="measure-bar"
              aria-label="小節"
              min={0}
              max={measures.length - 1}
              value={measure}
              onChange={(e) => toMeasure(Number(e.target.value))}
            />
            <LoopBar count={measures.length} loop={loop} onChange={changeLoop} />
          </>
        )}
        <div className="row">
          <button type="button" className="main" onClick={toggle} disabled={preparing}>
            {transport.active ? (fixed ? "やめる" : "一時停止") : "開始"}
          </button>
          {!fixed && (
            <>
              <button type="button" onClick={() => session.stop()}>
                最初へ
              </button>
              <button type="button" onClick={() => start(true)} disabled={preparing || transport.active}>
                お手本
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
            </>
          )}
          {!task?.scoreOnly && (
            <Choice
              label="表示"
              value={settings.view}
              options={{ score: "楽譜", notes: "ノーツ" }}
              onChange={(view) => updateSettings({ view })}
            />
          )}
          {shownView === "notes" && (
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
        <div className="row">
          {!fixed && (
            <>
              <Choice
                label="進み方"
                value={options.mode}
                options={PROGRESS}
                onChange={(mode) => session.configure({ mode })}
              />
              <Choice
                label="弾く手"
                value={options.hands}
                options={HANDS}
                onChange={(hands) => configure({ hands })}
              />
              {options.hands !== "both" && (
                <Check
                  label="もう片方を鳴らす"
                  checked={options.playOther}
                  onChange={(playOther) => configure({ playOther })}
                />
              )}
              <span className="row">
                <Check label="ループ" checked={loop !== null} onChange={toggleLoop} />
                {loop && <LoopInputs loop={loop} count={measures.length} onChange={changeLoop} />}
              </span>
              {loop && options.mode === "flow" && (
                <span className="row">
                  <Check
                    label="自動加速"
                    checked={options.speedUp}
                    onChange={(speedUp) => session.configure({ speedUp })}
                  />
                  {options.speedUp && (
                    <label className="row">
                      上限
                      <select
                        value={options.speedLimit}
                        onChange={(e) => session.configure({ speedLimit: Number(e.target.value) })}
                      >
                        {SPEED_LIMITS.map((limit) => (
                          <option key={limit} value={limit}>
                            {Math.round(limit * 100)}%
                          </option>
                        ))}
                      </select>
                    </label>
                  )}
                </span>
              )}
            </>
          )}
          <span className="row">
            <Check
              label="メトロノーム"
              checked={options.metronome}
              onChange={(metronome) => session.configure({ metronome })}
            />
            <input
              type="range"
              aria-label="メトロノームの音量"
              min={0}
              max={100}
              step={5}
              value={settings.clickVolume}
              onChange={(e) => updateSettings({ clickVolume: Number(e.target.value) })}
            />
          </span>
        </div>
      </div>
    </div>
  );
}

function Report({ report, onLoop }: { report: WaitReport; onLoop: (measureIndex: number) => void }) {
  return (
    <div className="report" role="status">
      <p>
        最後まで弾きました。間違えた音は{report.mistakes}回です。
        {report.slow.length > 0 && "時間のかかった小節を選ぶと、そこだけを繰り返せます。"}
      </p>
      {report.slow.length > 0 && (
        <div className="row">
          {report.slow.map(({ measureIndex, waitedMs }) => (
            <button key={measureIndex} type="button" onClick={() => onLoop(measureIndex)}>
              {measureIndex + 1}小節（{(waitedMs / 1000).toFixed(1)}秒）
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

function LoopInputs({
  loop,
  count,
  onChange,
}: {
  loop: MeasureRange;
  count: number;
  onChange: (loop: MeasureRange) => void;
}) {
  const field = (label: string, value: number, min: number, max: number, apply: (v: number) => void) => (
    <input
      type="number"
      aria-label={label}
      min={min + 1}
      max={max + 1}
      value={value + 1}
      onChange={(e) => {
        const next = Math.round(e.target.valueAsNumber) - 1;
        if (next >= min && next <= max) apply(next);
      }}
    />
  );
  return (
    <>
      {field("ループの最初の小節", loop.from, 0, loop.to, (from) => onChange({ ...loop, from }))}〜
      {field("ループの最後の小節", loop.to, loop.from, count - 1, (to) => onChange({ ...loop, to }))}
      小節
    </>
  );
}

function Check({
  label,
  checked,
  onChange,
}: {
  label: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
}) {
  return (
    <label className="row">
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      {label}
    </label>
  );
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

/** 作り直した表示に、今までの判定を描き直す。 */
const restoreMarks = (session: PracticeSession, view: BeatView) =>
  view.resetMarks(session.marksAt(performance.now()).marks);

function ScoreView({
  session,
  score,
  view,
}: {
  session: PracticeSession;
  score: OpenedScore;
  view: ViewRef;
}) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = box.current!;
    const renderer = new ScoreRenderer(score, el);
    let width = 0;
    const observer = new ResizeObserver(() => {
      if (el.clientWidth === width) return;
      width = el.clientWidth;
      renderer.layout();
      restoreMarks(session, renderer);
      view.current = renderer;
    });
    observer.observe(el);
    return () => {
      observer.disconnect();
      view.current = null;
    };
  }, [session, score, view]);
  return <div className="score" ref={box} data-testid="score" />;
}

function NotesView({
  session,
  score,
  view,
  noteNames,
}: {
  session: PracticeSession;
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
    restoreMarks(session, next);
    view.current = next;
    const observer = new ResizeObserver(() => next.resize());
    observer.observe(el);
    const off = hub.onNote((e) => next.setPressed(e.midi, e.type === "on"));
    return () => {
      observer.disconnect();
      off();
      view.current = null;
    };
  }, [session, score, view, lowest, highest]);
  useEffect(() => {
    if (renderer.current) renderer.current.noteNames = noteNames;
  });
  return <canvas className="notes" ref={canvas} data-testid="notes" />;
}

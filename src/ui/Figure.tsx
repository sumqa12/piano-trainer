import { type RefObject, useEffect, useMemo, useRef, useState } from "react";
import { toMusicXml } from "../core/musicXml.ts";
import { defineScore, pitchToMidi, type ScoreSource } from "../core/notation.ts";
import type { Example } from "../course/types.ts";
import { PracticeSession } from "../practice/session.ts";
import { type OpenedScore, openScore } from "../score/openScore.ts";
import { ScoreRenderer } from "../score/scoreRenderer.ts";
import { DEFAULT_TEMPO, exampleScore } from "../theory/example.ts";
import { solfege } from "../theory/names.ts";
import { audio, prepareSound, rangeOf, useDevice } from "./device.ts";
import { Keyboard } from "./Keyboard.tsx";

type Opened = OpenedScore | "loading" | "failed";

function useScore(source: ScoreSource, tempo: number): Opened {
  const [opened, setOpened] = useState<Opened>("loading");
  useEffect(() => {
    let left = false;
    let score: OpenedScore | null = null;
    setOpened("loading");
    openScore(toMusicXml(defineScore(source), { title: "", tempo }))
      .then((next) => {
        if (left) return next.toolkit.destroy();
        score = next;
        setOpened(next);
      })
      .catch(() => !left && setOpened("failed"));
    return () => {
      left = true;
      score?.toolkit.destroy();
    };
  }, [source, tempo]);
  return opened;
}

function ScoreBox({ opened, view }: { opened: Opened; view?: RefObject<ScoreRenderer | null> }) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (typeof opened === "string") return;
    const el = box.current!;
    const renderer = new ScoreRenderer(opened, el);
    let width = 0;
    const observer = new ResizeObserver(() => {
      if (el.clientWidth === width) return;
      width = el.clientWidth;
      renderer.layout();
    });
    observer.observe(el);
    if (view) view.current = renderer;
    return () => {
      observer.disconnect();
      if (view) view.current = null;
    };
  }, [opened, view]);
  if (opened === "failed")
    return (
      <p className="notice bad" role="alert">
        譜例を読み込めません。通信を確かめて、ページを読み込み直してください。
      </p>
    );
  return <div className="score figure" ref={box} data-testid="figure" />;
}

/** 問題に添える、動かない譜例 */
export function Figure({ source }: { source: ScoreSource }) {
  return <ScoreBox opened={useScore(source, DEFAULT_TEMPO)} />;
}

/** 解説の譜例と鍵盤図。鳴らすと、譜例の線と鍵が動く。 */
export function ExampleView({ example }: { example: Example }) {
  const source = useMemo(() => exampleScore(example), [example]);
  const opened = useScore(source, example.tempo ?? DEFAULT_TEMPO);
  const marks = useMemo(() => {
    const { measures } = defineScore(source);
    const notes = measures.flatMap(({ voices }) => [...voices.R, ...voices.L].flat());
    return new Map(notes.flatMap((n) => n.pitches.map((p) => [pitchToMidi(p), solfege(p)] as const)));
  }, [source]);
  const { kind, profile } = useDevice();
  const range = rangeOf({ kind, profile });
  const view = useRef<ScoreRenderer | null>(null);
  const keys = useRef<HTMLDivElement>(null);
  const [session, setSession] = useState<PracticeSession | null>(null);
  const [active, setActive] = useState(false);
  const [state, setState] = useState<"idle" | "preparing" | "silent">("idle");

  useEffect(() => {
    if (typeof opened === "string") return;
    const next = new PracticeSession(opened, audio, { lowest: 0, highest: 127 });
    next.configure({ demo: true, metronome: example.click ?? false });
    next.transport.setSpeed(1);
    const stop = next.run();
    const off = next.onChange(() => setActive(next.transport.active));
    setSession(next);
    return () => {
      off();
      stop();
      setSession(null);
      setActive(false);
    };
  }, [opened, example]);

  // 練習画面と同じ時計を見て、線と鍵を動かす
  useEffect(() => {
    if (!session || !active) return;
    const { transport } = session;
    const { notes } = session.score.timeline;
    let id = 0;
    const light = (sounding: ReadonlySet<number>) => {
      for (const key of keys.current?.querySelectorAll<HTMLElement>("[data-midi]") ?? [])
        key.classList.toggle("sound", sounding.has(Number(key.dataset.midi)));
    };
    const draw = () => {
      id = requestAnimationFrame(draw);
      const beat = transport.beatAt(performance.now());
      view.current?.frame(Math.max(beat, 0), 0);
      light(new Set(notes.filter((n) => n.onset <= beat && beat < n.onset + n.duration).map((n) => n.midi)));
    };
    draw();
    return () => {
      cancelAnimationFrame(id);
      light(new Set());
    };
  }, [session, active]);

  const play = async () => {
    if (!session) return;
    if (active) return session.stop();
    setState("preparing");
    const ready = await prepareSound(true);
    setState(ready ? "idle" : "silent");
    if (ready) session.start({ countIn: example.click ?? false });
  };
  return (
    <div className="example">
      <ScoreBox opened={opened} view={view} />
      <div ref={keys}>
        <Keyboard {...range} playable={kind === "virtual"} marks={marks} />
      </div>
      <div className="row">
        <button type="button" onClick={play} disabled={!session || state === "preparing"}>
          {active ? "止める" : "譜例を聴く"}
        </button>
        {state === "preparing" && <span role="status">ピアノの音を読み込んでいます。</span>}
        {state === "silent" && (
          <span role="alert">音を出せません。通信と、Windowsの音の出力先を確かめてください。</span>
        )}
      </div>
    </div>
  );
}

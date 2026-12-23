import { useEffect, useMemo, useRef, useState } from "react";
import { noteName } from "../core/keys.ts";
import { pitchToMidi } from "../core/notation.ts";
import { judgeKeys, KeyCollector } from "../theory/keyAnswer.ts";
import { solfege } from "../theory/names.ts";
import type { Question } from "../theory/questions.ts";
import { audio, hub, playOnScreen, prepareSound, rangeOf, useDevice } from "./device.ts";
import { Figure } from "./Figure.tsx";
import { Keyboard } from "./Keyboard.tsx";

/** 弾いた鍵、または選んだ選択肢の番号 */
export type Response = number[] | number;

export const isCorrect = ({ answer }: Question, response: Response | null): boolean =>
  answer.type === "keys"
    ? Array.isArray(response) && judgeKeys(answer, response)
    : response === answer.correct;

export const responseText = ({ answer }: Question, response: Response | null): string =>
  response === null
    ? "答えていません"
    : Array.isArray(response)
      ? response.map(noteName).join("・")
      : answer.type === "choice"
        ? (answer.options[response] ?? "")
        : "";

const SOUND_MS = 1800;

/**
 * 問題を1つ出す。
 * once: 最初の答えで決まり、すぐ答え合わせをする / retry: 合うまで弾き直す / exam: 答え直せて、合否は出さない
 */
export function QuestionView({
  question,
  policy,
  response,
  onResponse,
}: {
  question: Question;
  policy: "once" | "retry" | "exam";
  response: Response | null;
  onResponse: (response: Response) => void;
}) {
  const { answer, figure, sound, reveal, explanation, prompt } = question;
  const { kind, profile, connection } = useDevice();
  const range = rangeOf({ kind, profile });
  const [shown, setShown] = useState(false);
  const [silent, setSilent] = useState(false);
  const correct = isCorrect(question, response);
  const settled = policy === "exam" ? false : policy === "once" ? response !== null : correct;
  const revealed = settled || (policy === "retry" && shown);
  const marks = useMemo(
    () => (revealed ? new Map(reveal.map((p) => [pitchToMidi(p), solfege(p)] as const)) : undefined),
    [revealed, reveal],
  );

  const respond = useRef(onResponse);
  respond.current = onResponse;
  useEffect(() => {
    if (answer.type !== "keys" || settled) return;
    const keys = new KeyCollector(answer, (played) => respond.current(played));
    const off = hub.onNote((e) => e.type === "on" && keys.noteOn(e.midi));
    return () => {
      off();
      keys.stop();
    };
  }, [answer, settled]);

  const listen = async () => {
    const ready = await prepareSound(true);
    setSilent(!ready);
    if (!ready) return;
    audio.stopAll();
    audio.sync();
    const at = performance.now() + audio.latencyMs + 60;
    for (const midi of sound ?? []) audio.playNote(midi, 76, at, SOUND_MS);
  };

  return (
    <div className="question" data-testid="question">
      <p className="prompt">{prompt}</p>
      {figure && <Figure source={figure} />}
      {sound && (
        <div className="row">
          <button type="button" className="main" onClick={listen}>
            和音を聴く
          </button>
          {silent && (
            <span role="alert">音を出せません。通信と、Windowsの音の出力先を確かめてください。</span>
          )}
        </div>
      )}
      {answer.type === "choice" && (
        <div className="options">
          {answer.options.map((option, i) => (
            <button
              key={option}
              type="button"
              aria-pressed={response === i}
              className={`option${settled ? (i === answer.correct ? " right" : response === i ? " false" : "") : ""}`}
              disabled={settled}
              onClick={() => onResponse(i)}
            >
              {settled && (i === answer.correct ? "○ " : response === i ? "✕ " : "")}
              {option}
            </button>
          ))}
        </div>
      )}
      {answer.type === "keys" && kind !== "virtual" && connection !== "connected" && (
        <p className="notice bad" role="alert">
          キーボードがつながっていません。<a href="#/">ホーム</a>でつなぐか、
          <button type="button" onClick={playOnScreen}>
            画面の鍵盤で弾く
          </button>
        </p>
      )}
      {(answer.type === "keys" || (revealed && reveal.length > 0)) && (
        <Keyboard {...range} playable={kind === "virtual"} marks={marks} />
      )}
      <div className="feedback" role="status">
        {policy === "exam" && answer.type === "keys" && response !== null && (
          <p>弾いた音: {responseText(question, response)}　弾き直すと、答えが置き換わります。</p>
        )}
        {policy !== "exam" && response !== null && (
          <p className={correct ? "ok" : "bad"}>
            {correct ? "○ 正解です。" : "✕ 違います。"}
            {!correct && answer.type === "keys" && `弾いた音は${responseText(question, response)}です。`}
            {!correct && policy === "retry" && "もう一度弾いてください。"}
          </p>
        )}
        {revealed && <p>{explanation}</p>}
      </div>
      {policy === "retry" && !revealed && response !== null && (
        <button type="button" onClick={() => setShown(true)}>
          答えを見る
        </button>
      )}
    </div>
  );
}

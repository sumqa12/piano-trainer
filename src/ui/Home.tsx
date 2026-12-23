import { useEffect, useState } from "react";
import { isCompleted, isOpen, nextStep } from "../course/progress.ts";
import { bestScores } from "../storage/attempts.ts";
import { courses } from "./courses.ts";
import { connectSaved, disconnect, playOnScreen, rangeOf, useDevice } from "./device.ts";
import { ErrorMessage } from "./Help.tsx";
import { Keyboard } from "./Keyboard.tsx";
import { pieces } from "./pieces.ts";
import { useProgress } from "./progress.ts";

/** 練習曲はレッスンの中で弾く。検証用の譜面は、開発中だけ並べる */
const songs = pieces.filter((p) => p.kind === "piece" || (p.kind === "test" && import.meta.env.DEV));

function Continue() {
  const { lessons, courses: progress } = useProgress();
  const next = nextStep(courses, progress, lessons);
  if (!next) return null;
  const { course } = next;
  return (
    <section>
      <h2>続きから</h2>
      <p>
        コース{course.number}　{course.title}
      </p>
      {next.kind === "lesson" ? (
        <a className="button main" href={`#/lesson/${next.lesson.id}`}>
          「{next.lesson.title}」を{next.started ? "続ける" : "始める"}
        </a>
      ) : (
        <a className="button main" href={`#/course/${course.id}`}>
          最終課題を受ける
        </a>
      )}
    </section>
  );
}

function Courses() {
  const { lessons, courses: progress } = useProgress();
  return (
    <section>
      <h2>コース</h2>
      <ol className="courses">
        {courses.map((c) => {
          const open = isOpen(c, courses, progress);
          const done = c.lessons.filter((l) => lessons.get(l.id)?.completedAt).length;
          const state = isCompleted(c.id, progress)
            ? "✓ 修了"
            : !open
              ? `🔒 コース${c.number - 1}を修了すると開きます`
              : c.final
                ? `レッスン ${done}/${c.lessons.length}`
                : "準備中";
          return (
            <li key={c.id} className={open ? "" : "locked"}>
              {open ? <a href={`#/course/${c.id}`}>{c.title}</a> : <span>{c.title}</span>}
              <span className="progress-state">{state}</span>
              <p>{c.summary}</p>
            </li>
          );
        })}
      </ol>
    </section>
  );
}

export function Home() {
  const device = useDevice();
  const { profile, kind, connection, error, audioStatus } = device;
  const { lowest, highest } = rangeOf(device);
  const virtual = kind === "virtual";
  const [best, setBest] = useState<Awaited<ReturnType<typeof bestScores>>>(new Map());
  // 読めなくても曲は選べるので、点を出さないだけにする
  useEffect(() => void bestScores().then(setBest, () => {}), []);
  const savedDevice = profile && profile.port.id !== "virtual" ? profile : null;

  return (
    <>
      <h1>ピアノ練習</h1>
      {(savedDevice || virtual) && <Continue />}
      <section>
        <h2>キーボード</h2>
        {!savedDevice && !virtual && (
          <p>はじめに、キーボードをつないで設定します。キーボードがなくても、画面の鍵盤で試せます。</p>
        )}
        {savedDevice && !virtual && (
          <p>
            {savedDevice.port.name}（{savedDevice.highestMidi - savedDevice.lowestMidi + 1}鍵）
          </p>
        )}
        {virtual && (
          <p>
            画面の鍵盤を押すか、PCのキーボードで弾けます。A W S E D F T G Y H U J K
            がドから1オクターブ、ZとXでオクターブを移します。
          </p>
        )}
        {error && <ErrorMessage code={error} />}
        {connection === "silent" && (
          <p className="notice bad" role="alert">
            キーボードからの信号が途絶えました。JUNO-DSの電源と、MIDIケーブルを確かめてください。
          </p>
        )}
        {virtual && audioStatus === "loading" && <p role="status">ピアノの音を読み込んでいます。</p>}
        {virtual && audioStatus === "failed" && (
          <p className="notice bad" role="alert">
            ピアノの音を読み込めません。通信を確かめてください。{" "}
            <button type="button" onClick={playOnScreen}>
              読み込み直す
            </button>
          </p>
        )}
        <div className="row">
          {savedDevice && !virtual && connection === "disconnected" && (
            <button type="button" className="main" onClick={connectSaved}>
              接続する
            </button>
          )}
          <a className={`button${savedDevice ? "" : " main"}`} href="#/setup">
            {savedDevice ? "設定し直す" : "キーボードを設定する"}
          </a>
          {profile && connection === "connected" && (
            <a className="button" href="#/timing">
              タイミングを合わせる
            </a>
          )}
          {virtual ? (
            <button type="button" onClick={() => disconnect().then(() => savedDevice && connectSaved())}>
              画面の鍵盤をやめる
            </button>
          ) : (
            <button type="button" onClick={playOnScreen}>
              画面の鍵盤で弾く
            </button>
          )}
        </div>
        {(savedDevice || virtual) && <Keyboard lowest={lowest} highest={highest} playable={virtual} />}
      </section>
      <Courses />
      <section>
        <h2>曲</h2>
        <ul>
          {songs.map((p) => (
            <li key={p.id}>
              <a href={`#/practice/${p.id}`}>{p.title}</a>
              {best.has(p.id) &&
                `　最高${best.get(p.id)!.total}点（速度${Math.round(best.get(p.id)!.speed * 100)}%）`}
            </li>
          ))}
        </ul>
      </section>
    </>
  );
}

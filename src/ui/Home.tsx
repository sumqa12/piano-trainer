import { useEffect, useState } from "react";
import { bestScores } from "../storage/attempts.ts";
import { connectSaved, disconnect, playOnScreen, rangeOf, useDevice } from "./device.ts";
import { ErrorMessage } from "./Help.tsx";
import { Keyboard } from "./Keyboard.tsx";
import { pieces } from "./pieces.ts";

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
      <section>
        <h2>曲</h2>
        <ul>
          {pieces.map((p) => (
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

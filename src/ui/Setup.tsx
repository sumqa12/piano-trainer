import { useEffect, useState } from "react";
import { noteName } from "../core/keys.ts";
import { detectPort } from "../midi/detectPort.ts";
import { judgeRange, STANDARD_76 } from "../midi/range.ts";
import { MidiError, type MidiErrorCode, type MidiPort } from "../midi/types.ts";
import { VIRTUAL_PORT } from "../midi/virtualInput.ts";
import { Calibrate } from "./Calibrate.tsx";
import {
  audio,
  connect,
  disconnect,
  getAccess,
  hub,
  playOnScreen,
  prepareSound,
  saveProfile,
  updateSettings,
  useDevice,
} from "./device.ts";
import { ErrorMessage, Troubleshooting } from "./Help.tsx";
import { Keyboard } from "./Keyboard.tsx";

type Step = "start" | "detect" | "range" | "touch" | "sound" | "timing";
const STEPS: { id: Step; label: string }[] = [
  { id: "start", label: "接続" },
  { id: "detect", label: "確認" },
  { id: "range", label: "範囲" },
  { id: "touch", label: "強弱" },
  { id: "sound", label: "音" },
  { id: "timing", label: "タイミング" },
];

interface Source {
  port: MidiPort;
  channel: number;
}
interface Range {
  lowest: number;
  highest: number;
}

export function Setup() {
  const [step, setStep] = useState<Step>("start");
  const [virtual, setVirtual] = useState(false);
  const [source, setSource] = useState<Source | null>(null);
  const [range, setRange] = useState<Range | null>(null);
  const at = STEPS.findIndex((s) => s.id === step);

  return (
    <>
      <h1>キーボードの設定</h1>
      <ol className="steps">
        {STEPS.map((s, i) => (
          <li key={s.id} className={i < at ? "done" : ""} aria-current={i === at ? "step" : undefined}>
            {s.label}
          </li>
        ))}
      </ol>
      <section>
        {step === "start" && (
          <Start
            onReady={(onScreen) => {
              setVirtual(onScreen);
              setStep("detect");
            }}
          />
        )}
        {step === "detect" && (
          <Detect
            virtual={virtual}
            onFound={(found) => {
              setSource(found);
              setStep("range");
            }}
          />
        )}
        {step === "range" && (
          <MeasureRange
            onDone={(measured) => {
              setRange(measured);
              setStep("touch");
            }}
          />
        )}
        {step === "touch" && <Touch onDone={() => setStep("sound")} />}
        {step === "sound" && source && range && (
          <Sound
            virtual={virtual}
            onDone={async () => {
              await saveProfile({ ...source, lowestMidi: range.lowest, highestMidi: range.highest });
              setStep("timing");
            }}
          />
        )}
        {step === "timing" && <Calibrate />}
        {virtual && step !== "start" && <Keyboard {...STANDARD_76} playable />}
      </section>
      {!virtual && <Troubleshooting />}
    </>
  );
}

function Start({ onReady }: { onReady: (onScreen: boolean) => void }) {
  const [error, setError] = useState<MidiErrorCode | null>(null);
  const [waiting, setWaiting] = useState(false);

  const start = async () => {
    setWaiting(true);
    setError(null);
    try {
      await getAccess();
      await disconnect();
      onReady(false);
    } catch (e) {
      setError(e instanceof MidiError ? e.code : "denied");
      setWaiting(false);
    }
  };
  const startOnScreen = () => {
    void playOnScreen();
    onReady(true);
  };

  return (
    <>
      <p className="task">キーボードの電源を入れてください</p>
      <p>「つなぐ」を押すと、ブラウザがMIDIの使用を確認します。「許可」を選んでください。</p>
      {error && <ErrorMessage code={error} />}
      <div className="row">
        <button type="button" className="main" onClick={start} disabled={waiting}>
          つなぐ
        </button>
        <button type="button" onClick={startOnScreen}>
          画面の鍵盤で試す
        </button>
      </div>
    </>
  );
}

function Detect({ virtual, onFound }: { virtual: boolean; onFound: (source: Source) => void }) {
  const [busy, setBusy] = useState<string[]>([]);
  const [error, setError] = useState<MidiErrorCode | null>(null);
  const [slow, setSlow] = useState(false);

  // 手順に入ったときに1度だけ待ち始める
  useEffect(() => {
    const timer = setTimeout(() => setSlow(true), 10_000);
    if (virtual) {
      const off = hub.onNote((e) => e.type === "on" && onFound({ port: VIRTUAL_PORT, channel: e.channel }));
      return () => {
        clearTimeout(timer);
        off();
      };
    }
    let stop = () => {};
    let left = false;
    getAccess().then((access) => {
      if (left) return;
      stop = detectPort(access, {
        onBusy: (name) => setBusy((names) => [...names, name]),
        onKey: (port, channel) => {
          connect(port, channel).then(
            () => onFound({ port, channel }),
            (e) => setError(e instanceof MidiError ? e.code : "busy"),
          );
        },
      });
    });
    return () => {
      left = true;
      clearTimeout(timer);
      stop();
    };
  }, []);

  return (
    <>
      <p className="task">どれかの鍵を弾いてください</p>
      <p>音が届いた機器を自動で選びます。</p>
      {error && <ErrorMessage code={error} />}
      {busy.length > 0 && (
        <p className="notice bad" role="alert">
          {busy.join("、")}
          を開けません。DAWなど、同じポートを使っている別のアプリを閉じ、ページを読み込み直してください。
        </p>
      )}
      {slow && !virtual && (
        <p className="notice">
          まだ届いていません。JUNO-DSのMIDI OUTから、Rubix22のMIDI INへつながっているか確かめてください。
        </p>
      )}
    </>
  );
}

function MeasureRange({ onDone }: { onDone: (range: Range) => void }) {
  const [lowest, setLowest] = useState<number | null>(null);
  const [highest, setHighest] = useState<number | null>(null);

  useEffect(() => {
    if (highest !== null) return;
    return hub.onNote((e) => {
      if (e.type === "on") (lowest === null ? setLowest : setHighest)(e.midi);
    });
  }, [lowest, highest]);

  const retry = () => {
    setLowest(null);
    setHighest(null);
  };

  if (lowest === null) return <p className="task">一番左の鍵を弾いてください</p>;
  if (highest === null)
    return (
      <>
        <p className="task">一番右の鍵を弾いてください</p>
        <p>左端は {noteName(lowest)} でした。</p>
      </>
    );

  const verdict = judgeRange(lowest, highest);
  const keys = highest - lowest + 1;
  return (
    <>
      <p className="task">
        {noteName(lowest)}〜{noteName(highest)}
        {verdict.kind !== "invalid" && `（${keys}鍵）`}
      </p>
      {verdict.kind === "standard" && <p className="ok">76鍵の標準的な範囲です。</p>}
      {verdict.kind === "invalid" && (
        <p className="notice bad">右端が左端より高い音になっていません。左、右の順に弾き直してください。</p>
      )}
      {verdict.kind === "octaveShift" && (
        <p className="notice bad">
          全体が{Math.abs(verdict.octaves)}オクターブ{verdict.octaves > 0 ? "高く" : "低く"}
          ずれています。キーボードのオクターブシフトを戻して、弾き直してください。
        </p>
      )}
      {verdict.kind === "transpose" && (
        <p className="notice bad">
          全体が{Math.abs(verdict.semitones)}半音{verdict.semitones > 0 ? "高く" : "低く"}
          ずれています。キーボードのトランスポーズを戻して、弾き直してください。
        </p>
      )}
      {verdict.kind === "otherSize" && (
        <p className="notice">76鍵ではありません。両端の鍵を弾いたなら、このまま進めます。</p>
      )}
      <div className="row">
        {verdict.kind !== "invalid" && (
          <button
            type="button"
            className={verdict.kind === "standard" ? "main" : ""}
            onClick={() => onDone({ lowest, highest })}
          >
            この範囲で進む
          </button>
        )}
        <button type="button" className={verdict.kind === "standard" ? "" : "main"} onClick={retry}>
          弾き直す
        </button>
      </div>
    </>
  );
}

/** 弱く弾いた音と強く弾いた音に、これだけ差があれば強弱が届いているとみなす */
const MIN_TOUCH_GAP = 10;

function Touch({ onDone }: { onDone: () => void }) {
  const [soft, setSoft] = useState<number | null>(null);
  const [hard, setHard] = useState<number | null>(null);
  const [pedal, setPedal] = useState(false);

  useEffect(() => hub.onPedal((e) => e.down && setPedal(true)), []);
  useEffect(() => {
    if (hard !== null) return;
    return hub.onNote((e) => {
      if (e.type === "on") (soft === null ? setSoft : setHard)(e.velocity);
    });
  }, [soft, hard]);

  const retry = () => {
    setSoft(null);
    setHard(null);
  };
  const enough = soft !== null && hard !== null && hard - soft >= MIN_TOUCH_GAP;

  return (
    <>
      <p className="task">
        {soft === null
          ? "鍵を1つ、弱く弾いてください"
          : hard === null
            ? "同じ鍵を、強く弾いてください"
            : enough
              ? "強弱が届いています"
              : "強弱の差が分かりません"}
      </p>
      <dl className="values">
        <div>
          <dt>弱く</dt>
          <dd>{soft ?? "－"}</dd>
        </div>
        <div>
          <dt>強く</dt>
          <dd>{hard ?? "－"}</dd>
        </div>
        <div>
          <dt>ペダル（なくても進めます）</dt>
          <dd>{pedal ? "届いた" : "踏むと確かめられます"}</dd>
        </div>
      </dl>
      {hard !== null && !enough && (
        <p className="notice">
          弱い音と強い音の差をもっと付けて、弾き直してください。変わらなければ、キーボードのベロシティの設定を確かめます。
        </p>
      )}
      <div className="row">
        {hard !== null && (
          <button type="button" className={enough ? "main" : ""} onClick={onDone}>
            次へ
          </button>
        )}
        {soft !== null && (
          <button type="button" className={enough ? "" : "main"} onClick={retry}>
            弾き直す
          </button>
        )}
      </div>
    </>
  );
}

const PROBLEMS = {
  app: "Windowsの音の出力先をRubix22にしてください。",
  keyboard: "JUNO-DSのLocal Switchと、Rubix22のダイレクトモニターをONにしてください。",
  double: "ほかの音源アプリが、同じMIDIで鳴っていないか確かめてください。",
} as const;

function Sound({ virtual, onDone }: { virtual: boolean; onDone: () => Promise<void> }) {
  const volume = useDevice((s) => s.settings.volume);
  const status = useDevice((s) => s.audioStatus);
  const [problem, setProblem] = useState<keyof typeof PROBLEMS | null>(null);
  const [saving, setSaving] = useState(false);
  const [saveFailed, setSaveFailed] = useState(false);

  const play = async () => {
    if (!(await prepareSound(true))) {
      // 音源は読めたのに鳴らせないなら、出力先の問題
      if (useDevice.getState().audioStatus !== "failed") setProblem("app");
      return;
    }
    audio.stopAll();
    const from = performance.now() + audio.latencyMs + 50;
    [60, 64, 67, 72].forEach((midi, i) => void audio.playNote(midi, 80, from + i * 400, 600));
  };
  const finish = async () => {
    setSaving(true);
    setSaveFailed(false);
    try {
      await onDone();
    } catch {
      setSaving(false);
      setSaveFailed(true);
    }
  };

  return (
    <>
      <p className="task">アプリの音を聞いてください</p>
      <p>
        {virtual
          ? "ちょうどよい大きさに合わせてください。"
          : "キーボードも弾き、両方が同じスピーカーから聞こえるか確かめてください。"}
      </p>
      <div className="row">
        <button type="button" onClick={play} disabled={status === "loading"}>
          お手本の音を鳴らす
        </button>
        <label className="row">
          音量
          <input
            type="range"
            min={0}
            max={100}
            step={5}
            value={volume}
            onChange={(e) => updateSettings({ volume: Number(e.target.value) })}
          />
          <output>{volume}</output>
        </label>
      </div>
      {status === "loading" && <p role="status">ピアノの音を読み込んでいます。</p>}
      {status === "failed" && (
        <p className="notice bad" role="alert">
          ピアノの音を読み込めません。通信を確かめて、もう一度鳴らしてください。
        </p>
      )}
      {!virtual && (
        <div className="row">
          <span>聞こえ方がおかしいとき</span>
          <button type="button" onClick={() => setProblem("app")}>
            アプリの音がない
          </button>
          <button type="button" onClick={() => setProblem("keyboard")}>
            演奏音がない
          </button>
          <button type="button" onClick={() => setProblem("double")}>
            二重に聞こえる
          </button>
        </div>
      )}
      {problem && (
        <p className="notice" role="status">
          {PROBLEMS[problem]}
        </p>
      )}
      {saveFailed && (
        <p className="notice bad" role="alert">
          設定を保存できませんでした。ブラウザの空き容量を確かめて、もう一度押してください。
        </p>
      )}
      <div className="row">
        <button type="button" className="main" onClick={finish} disabled={saving}>
          保存して次へ
        </button>
      </div>
    </>
  );
}

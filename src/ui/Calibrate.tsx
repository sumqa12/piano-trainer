import { useEffect, useRef, useState } from "react";
import { type CalibrationResult, CalibrationRun } from "../practice/calibration.ts";
import { audio, hub, prepareSound, saveCalibration, useDevice } from "./device.ts";
import { navigate } from "./router.ts";

type Phase = "ready" | "starting" | "running" | "noSound" | CalibrationResult;

/** クリックに合わせて叩いてもらい、アプリの音をどれだけ早く出すかを決める。 */
export function Calibrate() {
  const saved = useDevice((s) => s.profile?.audioCalibrationMs ?? 0);
  const [phase, setPhase] = useState<Phase>("ready");
  const [failed, setFailed] = useState(false);
  const run = useRef<CalibrationRun | null>(null);
  const left = useRef(false);
  const remaining = useRef<HTMLOutputElement>(null);

  useEffect(() => {
    left.current = false;
    const off = hub.onNote((e) => e.type === "on" && run.current?.tap(e.atMs));
    return () => {
      left.current = true;
      off();
      run.current?.cancel();
      run.current = null;
      audio.setCalibration(useDevice.getState().profile?.audioCalibrationMs ?? 0);
    };
  }, []);
  useEffect(() => {
    if (phase !== "running") return;
    const timer = setInterval(() => {
      if (remaining.current && run.current) remaining.current.value = String(run.current.remaining);
    }, 100);
    return () => clearInterval(timer);
  }, [phase]);

  const start = async () => {
    setPhase("starting");
    const ready = await prepareSound(false);
    if (left.current) return;
    if (!ready) return setPhase("noSound");
    audio.setCalibration(0);
    run.current = new CalibrationRun(audio, (result) => {
      run.current = null;
      audio.setCalibration(saved);
      setPhase(result);
    });
    setPhase("running");
  };
  const save = async (ms: number) => {
    try {
      await saveCalibration(ms);
      navigate("/");
    } catch {
      setFailed(true);
    }
  };

  if (phase === "running" || phase === "starting")
    return (
      <>
        <p className="task">クリックに合わせて、同じ鍵を叩いてください</p>
        <p>
          最初の4回は慣れるためのもので、測りません。残り <output ref={remaining}>12</output> 回
        </p>
      </>
    );
  if (typeof phase === "object" && phase.kind === "ok")
    return (
      <>
        <p className="task">
          {phase.ms === 0
            ? "ずれはありません"
            : `音を${Math.abs(phase.ms)}ミリ秒${phase.ms > 0 ? "早く" : "遅く"}出します`}
        </p>
        <p>これで、画面とメトロノームと演奏のタイミングがそろいます。</p>
        {failed && (
          <p className="notice bad" role="alert">
            保存できませんでした。もう一度押してください。
          </p>
        )}
        <div className="row">
          <button type="button" className="main" onClick={() => save(phase.ms)}>
            保存して終える
          </button>
          <button type="button" onClick={start}>
            測り直す
          </button>
        </div>
      </>
    );
  return (
    <>
      <p className="task">音のタイミングを合わせます</p>
      <p>
        クリックが16回鳴ります。どれか1つの鍵で、合わせて叩いてください。約10秒で終わります。
        {saved !== 0 && ` 今の値は${saved}ミリ秒です。`}
      </p>
      {phase === "noSound" && (
        <p className="notice bad" role="alert">
          音を出せません。Windowsの音の出力先を確かめて、もう一度始めてください。
        </p>
      )}
      {typeof phase === "object" && (
        <p className="notice bad" role="alert">
          {phase.kind === "few"
            ? "叩いた回数が足りません。クリック1回につき1回、最後まで叩いてください。"
            : "叩くタイミングのばらつきが大きいため、値を決められません。もう一度お願いします。"}
        </p>
      )}
      <div className="row">
        <button type="button" className="main" onClick={start}>
          {typeof phase === "object" ? "もう一度" : "始める"}
        </button>
        <button type="button" onClick={() => navigate("/")}>
          あとで
        </button>
      </div>
    </>
  );
}

import { useEffect, useState } from "react";
import { countAttempts } from "../storage/attempts.ts";
import type { Backup, BackupProblem } from "../storage/backup.ts";

const PROBLEMS: Record<BackupProblem, string> = {
  notBackup: "このアプリから書き出したファイルではありません。",
  newer: "新しい版のアプリで書き出されたファイルです。ページを読み込み直してから、もう一度選んでください。",
  broken: "ファイルの中身が壊れているため、読み込めません。別のファイルを選んでください。",
};

type Status = { kind: "idle" } | { kind: "confirm"; backup: Backup } | { kind: "error"; message: string };

export function SettingsPage() {
  const [count, setCount] = useState<number | null>(null);
  const [persisted, setPersisted] = useState<boolean | null>(null);
  const [status, setStatus] = useState<Status>({ kind: "idle" });

  useEffect(() => {
    countAttempts().then(setCount, () => {});
    navigator.storage?.persisted?.().then(setPersisted, () => {});
  }, []);

  const save = async () => {
    try {
      const { exportBackup } = await import("../storage/backup.ts");
      const backup = await exportBackup();
      const url = URL.createObjectURL(new Blob([JSON.stringify(backup)], { type: "application/json" }));
      const link = document.createElement("a");
      link.href = url;
      link.download = `piano-trainer-${backup.exportedAt.slice(0, 10)}.json`;
      link.click();
      // 保存が始まる前に消さない
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
    } catch {
      setStatus({
        kind: "error",
        message: "書き出せませんでした。ページを読み込み直して、もう一度押してください。",
      });
    }
  };
  const choose = async (file: File | undefined) => {
    if (!file) return;
    try {
      const { parseBackup } = await import("../storage/backup.ts");
      const backup = parseBackup(await file.text());
      setStatus(
        typeof backup === "string"
          ? { kind: "error", message: PROBLEMS[backup] }
          : { kind: "confirm", backup },
      );
    } catch {
      setStatus({ kind: "error", message: "ファイルを読めませんでした。もう一度選んでください。" });
    }
  };
  const restore = async (backup: Backup) => {
    try {
      const { restoreBackup } = await import("../storage/backup.ts");
      await restoreBackup(backup);
      // 機器の設定も入れ替わるので、開き直してつなぎ直す
      window.location.reload();
    } catch {
      setStatus({ kind: "error", message: "読み込めませんでした。今のデータは変わっていません。" });
    }
  };

  return (
    <>
      <h1>設定</h1>
      <section>
        <h2>データ</h2>
        <p>
          記録と設定は、このブラウザの中だけに保存しています。
          {count !== null && `演奏の記録は${count}件です。`}
        </p>
        {persisted === false && (
          <p className="notice">
            端末の空きが足りなくなると、ブラウザが記録を消すことがあります。ときどき書き出しておいてください。
          </p>
        )}
        <div className="row">
          <button type="button" onClick={save}>
            ファイルに書き出す
          </button>
          <label className="button">
            ファイルから読み込む
            <input
              type="file"
              accept="application/json,.json"
              className="visually-hidden"
              onChange={(e) => {
                void choose(e.target.files?.[0]);
                e.target.value = ""; // 同じファイルを選び直せるようにする
              }}
            />
          </label>
        </div>
        {status.kind === "error" && (
          <p className="notice bad" role="alert">
            {status.message}
          </p>
        )}
        {status.kind === "confirm" && (
          <div className="notice" role="alert">
            <p>
              今の記録{count ?? 0}件と設定を消し、ファイルの記録{status.backup.attempts.length}件（
              {new Date(status.backup.exportedAt).toLocaleString("ja-JP")}
              に書き出し）に置き換えます。元には戻せません。
            </p>
            <div className="row">
              <button type="button" className="main" onClick={() => restore(status.backup)}>
                置き換える
              </button>
              <button type="button" onClick={() => setStatus({ kind: "idle" })}>
                やめる
              </button>
            </div>
          </div>
        )}
      </section>
      <section>
        <h2>キーボード</h2>
        <div className="row">
          <a className="button" href="#/setup">
            キーボードを設定する
          </a>
          <a className="button" href="#/timing">
            タイミングを合わせる
          </a>
        </div>
      </section>
    </>
  );
}

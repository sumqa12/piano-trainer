import type { Verdict } from "../course/passing.ts";
import { type TakeResult, weakMeasures } from "../practice/liveJudge.ts";

/** best は、同じ条件でのそれまでの最高点。初めてなら null */
export interface Saved {
  result: TakeResult;
  best: number | null | "failed";
}

/** ずれの中央値がこれ以内なら、傾向はないとみなす */
const STEADY_MS = 15;

const percent = (rate: number | null) => (rate === null ? "－" : `${Math.round(rate * 100)}%`);

function trend(ms: number): string {
  if (Math.abs(ms) <= STEADY_MS) return "ちょうどよい";
  return `${Math.abs(ms)}ミリ秒${ms < 0 ? "早い" : "遅い"}`;
}

function bestText({ result, best }: Saved): string {
  if (best === "failed") return "記録を保存できませんでした。ブラウザの空き容量を確かめてください。";
  if (best === null) return "この条件での最初の記録です。";
  if (result.total > best) return `自己最高です。これまでは${best}点でした。`;
  return `これまでの最高は${best}点です。`;
}

export function Result({
  result,
  saved,
  verdict,
  onNext,
  onLoop,
  onRetry,
  onClose,
}: {
  result: TakeResult;
  saved: Saved | null;
  /** 練習曲と最終課題の合否。自由な練習では null */
  verdict: Verdict | null;
  onNext: (() => void) | undefined;
  /** なければ、小節の繰り返しを勧めない */
  onLoop: ((measureIndex: number) => void) | undefined;
  onRetry: () => void;
  onClose: () => void;
}) {
  const { total, hitRate, medianErrorMs, counts, measures, played, touch } = result;
  const weak = weakMeasures(result);
  const hits = counts.perfect + counts.good + counts.ok;
  return (
    <div className="report result" role="status">
      <p className="total">
        <output data-testid="total">{total}</output>点
        {verdict && (
          <span className={`verdict ${verdict.passed ? "ok" : "bad"}`} data-testid="verdict">
            {verdict.passed ? "　○ 合格" : "　✕ まだ合格ではありません"}
          </span>
        )}
      </p>
      {verdict && !verdict.passed && <p>合格に必要なこと: {verdict.missing.join("、")}</p>}
      {played.length === 0 ? (
        <p>弾いた音が届いていません。キーボードの接続を確かめてください。</p>
      ) : (
        <>
          <p>
            {result.fromMeasureHead
              ? saved && bestText(saved)
              : "小節の途中から採点したので、記録には残していません。"}
          </p>
          <dl className="values">
            <div>
              <dt>右手</dt>
              <dd>{percent(hitRate.R)}</dd>
            </div>
            <div>
              <dt>左手</dt>
              <dd>{percent(hitRate.L)}</dd>
            </div>
            <div>
              <dt>タイミングの傾向</dt>
              <dd>{hits > 0 ? trend(medianErrorMs) : "－"}</dd>
            </div>
            <div>
              <dt>ぴったり / 少しずれ / 大きめのずれ</dt>
              <dd>
                {counts.perfect} / {counts.good} / {counts.ok}
              </dd>
            </div>
            <div>
              <dt>抜け / 余分</dt>
              <dd>
                {counts.miss} / {counts.extra}
              </dd>
            </div>
          </dl>
          <p className="reference">
            参考（点数には入りません）　音の強さ: 右手 {touch.velocity.R ?? "－"}、左手{" "}
            {touch.velocity.L ?? "－"}
            （最大127）　音の長さ: 楽譜の{percent(touch.length)}
          </p>
          {weak.length > 0 && onLoop && (
            <div className="row">
              抜けの多い小節を繰り返す
              {weak.map((index) => (
                <button key={index} type="button" onClick={() => onLoop(index)}>
                  {index + 1}小節（{measures.get(index)!.notes}音中{measures.get(index)!.misses}音）
                </button>
              ))}
            </div>
          )}
        </>
      )}
      <div className="row">
        {verdict?.passed && onNext && (
          <button type="button" className="main" onClick={onNext}>
            次へ進む
          </button>
        )}
        <button type="button" className={verdict?.passed && onNext ? "" : "main"} onClick={onRetry}>
          もう一度
        </button>
        <button type="button" onClick={onClose}>
          閉じる
        </button>
      </div>
    </div>
  );
}

# 05 画面とデータ

## 画面

| 経路 | 画面 | 主な内容 |
|---|---|---|
| `#/` | ホーム | 「続きから」1つ、コース一覧と進み具合、MIDIの接続状態 |
| `#/setup` | セットアップ | 接続、鍵盤範囲、音量、校正 |
| `#/timing` | タイミング | 校正だけをやり直す |
| `#/course/:id` | コース | レッスン一覧、最終課題の演奏と理論の合否 |
| `#/lesson/:id` | レッスン | 手順を1つずつ表示 |
| `#/practice/:pieceId` | 練習 | 楽譜またはノーツ、設定 |
| `#/final/:courseId/play` | 最終課題・演奏 | 条件、開始、結果 |
| `#/final/:courseId/theory` | 最終課題・理論 | 10問、結果と解説 |
| `#/library` | ライブラリ | 同梱曲と取り込んだ曲、取り込み |
| `#/settings` | 設定 | 表示、音、機器、データの書き出しと読み込み、ライセンス |

### 練習画面

```
┌────────────────────────────────────────────────────────┐
│ ← メヌエット ト長調          小節 5/32      ● 接続中     │
├────────────────────────────────────────────────────────┤
│                                                        │
│              楽譜 または 落ちてくるノーツ                 │
│                                                        │
├────────────────────────────────────────────────────────┤
│ [━━━━●━━━━━━━━━━━━━━━━] 小節バー（ドラッグでループ範囲） │
│ ▶  速度 −[70%  84BPM]＋  [楽譜|ノーツ] [流す|待つ]        │
│    手 [両|右|左]  メトロノーム  お手本  その他            │
└────────────────────────────────────────────────────────┘
```

- 演奏中は操作部を薄くし、譜面を広く見せる。
- 両手が鍵盤にある前提で、文字と判定表示は1.5m離れても読める大きさにする。
- 楽譜の地は明るい色で固定し、周りの画面はライトとダークを選べる。
- 結果画面は、総合点、手ごとの正解率、早い・遅いの傾向、苦手な小節の順に出す。

### キー操作

`Space` 開始・一時停止、`Tab` 表示切り替え、`↑↓` 速度5%、`←→` 1小節移動、`L` ループ、`Esc` 停止。`Tab` の割り当ては練習画面の譜面にフォーカスがあるときだけにし、通常のフォーカス移動を妨げない。

仮想鍵盤は `A W S E D F T G Y H U J K` を C から1オクターブに割り当て、`Z` と `X` でオクターブを移す。仮想鍵盤を使うときだけ、アプリが演奏音を鳴らす。

## 曲の取り込み

MusicXML:
1. `.mxl` は展開して中の楽譜を取り出す。
2. パートが複数なら、使うパートを選んでもらう。譜表が2つあれば両手、1つなら右手とする。
3. Verovioで読み、曲名・小節数・音域・原速を確認画面に出す。

MIDIファイル:
1. 両手のトラックを選んでもらう。1トラックしかなければ、分割する音（初期値は中央のド）を決める。
2. 16分音符と3連符の格子に丸め、ずれの小さいほうを拍ごとに選ぶ。
3. 小節線をまたぐ音をタイに分け、MusicXMLを作る。
4. 「楽譜は自動変換のため読みにくい場合があります」と表示し、初期表示をノーツにする。

共通:
- 測った鍵盤の範囲を外れる音があれば数を示し、曲全体をオクターブ移すか、範囲外の音を採点から外すかを選んでもらう。
- 上限は10MB・5,000音。読めないときは、原因と対処を1文ずつ示す。
- XMLの外部参照は読み込まない。SVGへ文字列を差し込むときは無害化する。
- 取り込んだ曲は端末の中だけに保存し、外へ送らない。

## 保存データ（IndexedDB）

```ts
interface DeviceProfile {
  id: "default";
  port: { id: string; name: string }; channel: number;
  lowestMidi: number; highestMidi: number;
  audioCalibrationMs: number; hasActiveSensing: boolean;
}
interface LessonProgress { lessonId: string; completedAt: string | null; stepIndex: number }
interface CourseProgress {
  courseId: string;
  performance: { bestScore: number; passedAt: string | null };
  theory: { bestScore: number; passedAt: string | null };
}
interface Attempt {
  id: string; pieceId: string; startedAt: string;
  context: "practice" | "exercise" | "final";
  view: "score" | "notes"; speed: number; hands: Hand[];
  range: { fromMeasure: number; toMeasure: number } | null;
  total: number; noteScore: number; timingScore: number;
  hitRate: { R: number | null; L: number | null }; medianErrorMs: number;
  measureMisses: Record<number, number>;
  played: PlayedNote[] | null;   // 最終課題と自己最高のときだけ残す
  rulesVersion: number;          // 採点基準を変えたら上げる
}
interface ImportedPiece { id: string; title: string; musicXml: string; source: "musicxml" | "midi"; addedAt: string }
```

- ストアは `device`、`lessonProgress`、`courseProgress`、`attempts`（索引: `pieceId`、`startedAt`）、`pieces`、`settings`。
- コースが開いているかは保存せず、`courseProgress` から計算する。
- `navigator.storage.persist()` を求める。断られても使えるが、書き出しを勧める。
- 書き出しは版番号つきのJSON1ファイル。読み込みは検証してから、上書き前に確認する。
- `rulesVersion` が違う点数どうしは、最高点として比べない。合格の記録は取り消さない。

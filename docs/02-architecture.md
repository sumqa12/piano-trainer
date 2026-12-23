# 02 アーキテクチャ

## 技術構成

サーバーのないWebアプリ（PWA）。GitHub Pagesで公開し、ChromeかEdgeで開く。

| 役割 | 採用 | 確認した版（2026-12-23） | ライセンス |
|---|---|---|---|
| 言語・ビルド | TypeScript / Vite | 7.1.2 / 8.4.5 | Apache-2.0 / MIT |
| 画面 | React | 19.3.1 | MIT |
| 画面状態 | Zustand | 5.1.1 | MIT |
| 楽譜描画・演奏時刻 | Verovio（WASM） | 6.5.0 | LGPL-3.0 |
| ノーツ描画 | Canvas 2D | ブラウザ標準 | - |
| 音源 | smplr | 1.3.0 | MIT |
| 理論計算 | tonal | 6.20.0 | MIT |
| MIDIファイル | @tonejs/midi | 2.0.28 | MIT |
| .mxl展開 | fflate | 0.8.4 | MIT |
| 保存 | IndexedDB + idb | 8.0.4 | ISC |
| 教材検証 | zod | 4.6.7 | MIT |
| PWA | vite-plugin-pwa | 2.0.0 | MIT |
| テスト | Vitest / Playwright | 5.1.2 / 1.66.1 | MIT / Apache-2.0 |
| lint・整形 | Biome | 2.6.12 | MIT または Apache-2.0 |

依存は `package-lock.json` で固定する。Verovioのモジュールは約8MBあるので、楽譜を使う画面で遅延読み込みする。

## ディレクトリ

```
src/
  core/        時計、タイムライン、採点（DOMにもReactにも依存しない）
  midi/        MidiInput とその実装
  audio/       音源、クリック音、伴奏、音声時計との対応
  score/       Verovioの読み込み、SVG表示、色付け
  notes-view/  ノーツモードのCanvas描画
  practice/    Transport、先読み再生、メトロノーム、待つモード、校正、練習セッションの状態遷移
  theory/      問題の生成と判定、譜例
  course/      教材の型、合否、進み具合の計算
  import/      MusicXMLとMIDIファイルの取り込み
  storage/     IndexedDB
  ui/          画面と部品
content/       コース、レッスン、曲の定義と生成物
scripts/       教材の生成と検証
```

依存の向きは `ui → practice → (core, midi, audio)`。`core` は他のどれにも依存しない。

## データの流れ

```mermaid
flowchart TD
  X[MusicXML] --> V[Verovio]
  M[.mid] --> C[変換: 量子化してMusicXML生成] --> X
  V --> S[SVG楽譜]
  V --> T[Timeline]
  T --> TR[Transport]
  TR --> S
  TR --> N[ノーツ Canvas]
  TR --> A[音源・伴奏]
  K[MidiInput] --> J[採点 / 待つモード判定]
  T --> J
  J --> S
  J --> N
  J --> DB[(IndexedDB)]
```

MusicXMLを唯一の曲データとする。表示、再生、採点はすべてVerovioから得た同じIDを使う。

## Timelineの生成

実装は `docs/reference/timeline.ts`。Verovio 6.5.0で次を確認済み。

- MusicXMLの音符の `id` は、SVGと演奏時刻表の両方にそのまま出る。IDのない曲には自動でIDが付く。
- 反復は演奏時刻表で展開され、2回目の音は `-rend2` が付く。既定の楽譜表示は展開されないので、`-rendN` を外したIDで色を付ける。
- タイの音は演奏時刻表では別々に出る。`getMEI()` のタイ情報で1音に結合する。
- 装飾音があると直後の主音が後ろへずれる。主音を本来の拍に戻し、装飾音は採点対象外にする。
- 譜表1を右手、譜表2を左手とする。

`getMIDIValuesForElement()` の `time` は使わず、音高だけを使う。

## 時計

基準は `performance.now()`。Web MIDIの `event.timeStamp` も同じ時間軸なので、打鍵時刻をそのまま比較できる。

```ts
interface Transport {
  state: "stopped" | "countIn" | "playing" | "waiting" | "paused";
  beatAt(perfMs: number): Beat;   // 任意の時刻での曲の位置
  perfAt(beat: Beat): number;     // その拍が来る時刻
  play(opts: { countIn: Beat; leadMs?: number }): void; pause(): void; seek(beat: Beat): void;
  setSpeed(speed: number): void;  // 現在の拍を保ったまま速度だけ変える
  setLoop(range: { from: Beat; to: Beat } | null): void;
  setHold(point: { beat: Beat; laps: number } | null): void; // 待つモードで次に止まる拍。laps はループの何周先か
  spans(fromMs: number, toMs: number): Span[];  // その時間に演奏する範囲。先読み再生が使う
}
```

- 内部は「基準時刻・基準拍・速度」の組。速度変更、停止、待ち、ループのたびに基準を取り直す。
- 描画は `requestAnimationFrame` ごとに `beatAt(performance.now())` を呼ぶだけ。経過を加算しない。
- 採点は処理した時刻ではなく `event.timeStamp` を使う。描画が遅れても結果は変わらない。
- 画面が隠れたら一時停止する。最終課題中なら、その回を無効にする。

### 音を時計に合わせる

1. 25msごとに、100ms先までの音をAudioContextに予約する。
2. `getOutputTimestamp()` で `performance.now()` と音声時計の対応を取り、予約のたびに更新する。1回ごとの値は揺れるので、直近約1秒の中央値を使う。
3. 音声の出力遅延と校正値の分だけ早めに予約し、画面・入力・音の時刻をそろえる。
4. 停止、シーク、速度変更、待つ拍の変更では、予約済みで未発音の音を取り消す。

校正: メトロノームを16回鳴らし、利用者が1鍵で合わせて叩く。最初の4回を捨て、ずれの中央値を校正値として保存する。ばらつきが大きいとき（四分位範囲が60ms超）は保存せず、やり直しを促す。

## MIDI

```ts
interface MidiInput {
  readonly state: MidiState;
  listPorts(): Promise<MidiPort[]>;
  open(portId: string): Promise<void>;
  close(): Promise<void>;
  onNote(cb: (e: { type: "on" | "off"; midi: number; velocity: number; atMs: number; channel: number }) => void): () => void;
  onPedal(cb: (e: { value: number; down: boolean; atMs: number }) => void): () => void;
  onState(cb: (s: "connected" | "disconnected" | "silent") => void): () => void;
}
```

実装は3つ。`WebMidiInput`（実機）、`VirtualInput`（PCキーボードと画面の鍵盤）、`ReplayInput`（記録した演奏の再生、テスト用）。

| 受信 | 扱い |
|---|---|
| `9n`（ベロシティ1以上） | 打鍵 |
| `8n`、`9n` のベロシティ0 | 離鍵 |
| `Bn 40`（CC64） | ペダル。64以上を「踏んだ」とし、値は0〜127で保持 |
| `FE`（アクティブセンシング） | 生存確認だけに使う |
| `FF`（システムリセット） | 押されている鍵とペダルを解除 |
| `F8` など | 無視 |

- `requestMIDIAccess({ sysex: false })` で開く。SysExは使わない。
- セットアップで確定したチャンネルだけを受ける。JUNO-DSで音色を重ねたとき、1打鍵が複数回届くのを防ぐ。
- ポートはIDで覚え、見つからなければ名前で探す。どちらもなければセットアップを促す。
- 切断時と `silent` になったときは、押されている鍵とペダルをすべて解除し、練習を一時停止する。
- Rubix22がつながっていれば、JUNO-DSの電源が切れてもポートは残る。JUNO-DSは約250msごとに `FE` を送る仕様なので、一度でも `FE` を受けた接続で1秒途絶えたら `silent` とし、電源とケーブルの確認を促す。ブラウザまで `FE` が届くかはフェーズ0で確かめ、届かなければこの検知を省く。

### MIDI 2.0との関係

アプリはMIDI 1.0のメッセージだけを扱う。MIDI 2.0の有無で分岐せず、対応状況の確認もしない。

### セットアップ画面

1. MIDIの許可を求める。拒否されたら、ブラウザでの戻し方を示す。
2. 「どれかの鍵を弾いてください」。音が届いたポートとチャンネルを自動で選ぶ。
3. 「一番左の鍵」「一番右の鍵」を弾いてもらい、範囲を保存する。
   - 76鍵の標準的な配列なら E1〜G7（28〜103）。
   - 幅が合い、全体が12の倍数だけずれていれば、JUNO-DSのオクターブシフトの解除を案内する。
   - それ以外のずれなら、トランスポーズの解除を案内する。
4. 弱く・強く弾いてもらい、ベロシティが変わることを確かめる。ペダルは任意。
5. お手本の音を鳴らし、演奏音と両方聞こえるか確かめる。音量を調整する。
6. 遅延の校正を行う。

### つながらないときの案内

| 症状 | 確認すること |
|---|---|
| ポートがない | Rubix22のUSB接続とRoland製ドライバー |
| ポートはあるが音が来ない | JUNO-DSのMIDI OUTからRubix22のMIDI INへの配線。INとOUTの取り違え |
| ポートを開けない | DAWなど、同じポートを使っている別のアプリを閉じる |
| 弾いても音が出ない | JUNO-DSのLocal SwitchがON、Rubix22のダイレクトモニターがON |
| お手本だけ聞こえない | Windowsの出力先がRubix22か |
| 同じ音が二重に聞こえる | 他の音源アプリが同じMIDIで鳴っていないか |

## 音

- `AudioEngine` は音の開始・停止・一括停止・音量だけを公開し、smplrへの依存をこの中に閉じ込める。
- ピアノ、クリック、伴奏用のベースとドラムを用意する。
- smplrの既定では、音源をネットから取得する。`CacheStorage` を使って端末に保存し、オフラインでも鳴るようにする。音源を同梱する場合は `baseUrl` を自前に向け、先に音源データ自体のライセンスを確認する。
- 音声はブラウザの制約で、クリックなどの操作後にしか始まらない。練習開始ボタンで `resume()` する。

## 公開とCI

- GitHub Actions（`windows-latest`）で `npm run check`、`npm run e2e`、`npm run build` を実行する。
- `main` に入ったらGitHub Pagesへ自動公開する。サブパス配信になるので、Viteの `base` を設定し、ルーティングはハッシュ形式にする。
- 新しい版は、練習中には適用しない。ホーム画面で更新を知らせる。
- 公開ページは、キーボードを持たない人もPCのキーボードで1曲試せるようにする。
- アプリ本体はMITライセンス。Verovioなど依存ライブラリの表記一覧を画面に載せる。

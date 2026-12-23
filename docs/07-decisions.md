# 07 決定の記録

## 利用者が決めたこと

- レベルは「両手で簡単な曲が弾ける」。理論はクラシック・読譜とポップス・コード弾き。
- 最終課題は演奏と理論テスト。両方の合格で次のコースが開く。
- 同梱曲に加え、MusicXMLとMIDIファイルを取り込める。
- 自分用だが、作品として公開する。
- 機器はJUNO-DS76。音声とMIDIはRubix22を経由する。

## 設計で決めたこと

| 決定 | 理由 | 見送った案 |
|---|---|---|
| Webアプリ（PWA） | 作品を見る人がインストールせずに試せる。Web MIDIで足り、演奏音はPCを通らないので低遅延の専用音声処理も要らない | Electron: 配布と署名の手間が増える。必要になれば同じコードを包める。Tauri: 同様に利点が小さい。Unity・C#: 楽譜描画の選択肢が少ない |
| 楽譜はVerovio | 描画と演奏時刻を同じIDで得られ、反復も展開する。MusicXMLの時刻計算を自作せずに済む | OpenSheetMusicDisplay: 音符と時刻の対応付けを自分で組む部分が増える |
| お手本はPCから鳴らす | 今の配線で動き、演奏音と同じスピーカーに出る | JUNO-DSで鳴らす: PCからJUNO-DSへのMIDIケーブルが追加で要る |
| 音の長さとペダルは採点しない | 音色や奏法で適切な長さが変わり、正しい演奏を減点しやすい | 長さも採点 |
| 最終課題は飛び級できる | すでに弾ける利用者が、既知のレッスンを強いられない | 全レッスン必須 |
| コース1・2の最終課題は楽譜モード限定 | 読譜の力を確かめるコースのため | 全コースで自由選択 |
| サーバーなし | 利用者が1人で、記録は端末に置ける | クラウド同期。書き出しと読み込みで代える |

## 実装で変えたこと

| 変更 | 理由 |
|---|---|
| `MidiInput` に `state` と `close()` を加えた | 実機と仮想鍵盤を切り替えるとき、ポートを手放し、今の状態を知る必要がある |
| 鍵とペダルの保持と一括解除は、3実装の共通の基底クラスに置いた | 切断・無音・`FF` のどれでも、同じ解除を通すため |
| 全ポートで打鍵を待つ処理は `detectPort` に分けた | `MidiInput` は1つのポートを開く前提で、セットアップだけが全ポートを聞く |
| 仮想鍵盤だけでもセットアップを終えられる | 実機なしで全機能を試す要件のため。強弱は鍵を押す位置（下ほど強い）で付ける |
| `npm run content` はフェーズ2で加える | 中身になる譜面の生成器がフェーズ2の作業のため |
| Viteの `base` は相対パスにした | リポジトリ名を変えても動く |
| 教材の一覧は `npm run content` が `content/index.json` にまとめる | ブラウザでYAMLを読むライブラリを載せずに済む |
| Timelineとは別に、コードネームと拍子を `readScore` で取り出す | ノーツ表示、カウントイン、メトロノームで使う。参照コードの `Timeline` は変えない |
| `Transport` の `waiting` は、待つモードを作るフェーズ3で加える | 今は使う場所がない |
| 2,000音の曲は開発サーバーだけで `#/practice/test-dense` に出す | 速さの検証用で、公開版には要らない |

フェーズ2の実測（2026-12-23、Chrome 159、2,016音）: 1回の描画の95%点は楽譜0.1ms、ノーツ0.2ms。画面の更新間隔は最大12.4msで、60fps（16.7ms）に収まる。

## 未検証の前提（フェーズ0で確かめて記入）

| 前提 | 外れたときの対応 | 結果 |
|---|---|---|
| JUNO-DS76の範囲は E1〜G7（28〜103） | 測った範囲を使う。教材検証の範囲も直す | ○ 2026-12-23、想定どおり 28〜103 |
| Rubix22のMIDI入力がChromeで開ける | Rubix22のドライバーを入れ直す。だめならJUNO-DSをUSBで直結する | ○ 2026-12-23、Chrome 159で開けた。ポート名は `Rubix22`、チャンネルは1。受信から処理までの95%点は2.1ms |
| `FE` がブラウザまで届く | 無音の検知機能を省く | ○ 2026-12-23、約256ms間隔（最大257ms）で届いた。電源を切ると途絶え、入れ直すと再開した |
| アプリの音と演奏音が同じスピーカーから聞こえる | Rubix22のダイレクトモニターとWindowsの出力先を直す | ○ 2026-12-23、両方聞こえ、二重にもならない |
| smplrのピアノ音源データを再配布できる | 端末への保存だけにするか、別の音源にする | ○ 2026-12-23。[配布元](https://github.com/sfzinstruments/SplendidGrandPiano)と[smplr用の変換版](https://github.com/smpldsnds/sfzinstruments-splendid-grand-piano)のREADMEに、AKAIが2000年代初めに公有として公開した音源とある。LICENSEファイルとAKAI自身の文書は見つからず、READMEの記載が根拠 |

実機で分かったこと（2026-12-23）:

- 音声は `outputLatency` 40ms、`baseLatency` 10ms、48kHz。`getOutputTimestamp()` も使える。
- 離鍵は `8n` で届く。打鍵17回に対し離鍵が23回届いたので、対応する打鍵のない離鍵は無視する。
- ペダルの値は0と127だけだった。踏み込みの深さは使えない前提で作る。
- 電源を入れ直すとポートは切断されないまま `FF`、音色の切り替え（CC0、CC32、`Cn`）が届く。切断だけでなく、無音の検知と `FF` でも、押されている鍵とペダルを解除する。

フェーズ0の検証ページは `tools/phase0-check.html`。`node tools/phase0-serve.mjs` で配信し、`http://localhost:5180` で開く。試験用Chromeでは `file://` で開くとMIDIの許可が通らなかったため、localhostで配信する。

## 参考資料

- JUNO-DS MIDI Implementation: https://aadl.org/files/catalog_guides/1502169_midi.pdf （DS61/DS88版。約250msごとの `FE` 送信、`8n` / `9n`、CC64）
- JUNO-DS76 取扱説明書: https://www.adorama.com/col/productManuals/ROJUNODS76.pdf （Local Switch、オクターブシフト、トランスポーズ）
- Rubix22 Windows用ドライバー: https://www.roland.com/nz/support/by_product/rubix22/updates_drivers/3a8362ae-b4e3-473d-b325-2e88c689bd6a/
  - Windows標準のUSB Audio Class 2.0ドライバーでは正しく動かないと案内されている
- Windows 11のMIDI刷新: https://blogs.windows.com/windowsexperience/2026/02/17/making-music-with-midi-just-got-a-real-boost-in-windows-11/
  - MIDI 1.0のアプリは変更なしで動く。有効な環境では複数アプリが同じポートを使える
- 同、既知の問題: https://devblogs.microsoft.com/windows-music-dev/windows-midi-services-rollout-known-issues-and-workarounds
- Web MIDI API: https://www.w3.org/TR/webmidi/

# 参照コード

中核ロジックの動作確認済みの実装。Node 22.24、Verovio 6.5.0、TypeScript 7.1.2 の strict で確認した。

| ファイル | 内容 |
|---|---|
| `types.ts` | 曲データの型 |
| `timeline.ts` | Verovioの出力からTimelineを作る |
| `clock.ts` | 拍とミリ秒の変換、採点対象の作成 |
| `scoring.ts` | 採点 |
| `reference.test.mjs` | 上記のテスト14件 |

```
npm init -y && npm i verovio jsdom
node --test reference.test.mjs
```

`src/` へ移すときは、テストをVitestに書き換え、期待値は変えない。

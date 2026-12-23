import type { MidiErrorCode } from "../midi/types.ts";

const ERRORS: Record<MidiErrorCode, string> = {
  unsupported: "このブラウザはMIDIに対応していません。パソコンのChromeかEdgeで開いてください。",
  denied:
    "MIDIの使用が許可されていません。アドレス欄の左にあるアイコンを押し、「MIDI デバイス」を許可してから、もう一度お試しください。",
  notFound: "保存した機器が見つかりません。Rubix22のUSB接続を確かめてください。つながると自動で接続します。",
  busy: "MIDIポートを開けません。DAWなど、同じポートを使っている別のアプリを閉じてください。",
};

export const ErrorMessage = ({ code }: { code: MidiErrorCode }) => (
  <p className="notice bad" role="alert">
    {ERRORS[code]}
  </p>
);

const TROUBLES = [
  ["ポートがない", "Rubix22のUSB接続と、Roland製のドライバーを確かめます。"],
  [
    "弾いても反応しない",
    "JUNO-DSのMIDI OUTから、Rubix22のMIDI INへつなぎます。INとOUTの取り違えも確かめます。",
  ],
  ["ポートを開けない", "DAWなど、同じポートを使っている別のアプリを閉じます。"],
  ["演奏音が出ない", "JUNO-DSのLocal Switchと、Rubix22のダイレクトモニターをONにします。"],
  ["アプリの音だけ聞こえない", "Windowsの音の出力先をRubix22にします。"],
  ["同じ音が二重に聞こえる", "ほかの音源アプリが、同じMIDIで鳴っていないか確かめます。"],
] as const;

export const Troubleshooting = ({ open = false }: { open?: boolean }) => (
  <details className="help" open={open}>
    <summary>うまくいかないとき</summary>
    <dl>
      {TROUBLES.map(([symptom, remedy]) => (
        <div key={symptom}>
          <dt>{symptom}</dt>
          <dd>{remedy}</dd>
        </div>
      ))}
    </dl>
  </details>
);

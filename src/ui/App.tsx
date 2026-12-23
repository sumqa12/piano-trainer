import { STANDARD_76 } from "../midi/range.ts";
import type { MidiState } from "../midi/types.ts";
import { Calibrate } from "./Calibrate.tsx";
import { useDevice } from "./device.ts";
import { Home } from "./Home.tsx";
import { Keyboard } from "./Keyboard.tsx";
import { Practice } from "./Practice.tsx";
import { usePath } from "./router.ts";
import { SettingsPage } from "./SettingsPage.tsx";
import { Setup } from "./Setup.tsx";

// 色だけに頼らず、記号と言葉でも区別する
const STATES: Record<MidiState, string> = {
  connected: "● 接続中",
  silent: "▲ 信号が途絶えています",
  disconnected: "○ 未接続",
};

export function App() {
  const path = usePath();
  const ready = useDevice((s) => s.ready);
  const connection = useDevice((s) => s.connection);

  return (
    <>
      <header>
        <nav>
          <a href="#/">ホーム</a>
          <a href="#/settings">設定</a>
        </nav>
        <span className={`state ${connection}`} role="status">
          {STATES[connection]}
        </span>
      </header>
      <main>{ready && <Page path={path} />}</main>
    </>
  );
}

function Page({ path }: { path: string }) {
  if (path === "/") return <Home />;
  if (path === "/setup") return <Setup />;
  if (path === "/settings") return <SettingsPage />;
  if (path === "/timing")
    return (
      <section>
        <Calibrate />
        {useDevice.getState().kind === "virtual" && <Keyboard {...STANDARD_76} playable />}
      </section>
    );
  const pieceId = /^\/practice\/([a-z0-9-]+)$/.exec(path)?.[1];
  if (pieceId) return <Practice key={pieceId} pieceId={pieceId} />;
  return (
    <>
      <h1>ページが見つかりません</h1>
      <a href="#/">ホームへ戻る</a>
    </>
  );
}

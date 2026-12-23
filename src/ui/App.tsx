import { STANDARD_76 } from "../midi/range.ts";
import type { MidiState } from "../midi/types.ts";
import { Calibrate } from "./Calibrate.tsx";
import { CoursePage } from "./CoursePage.tsx";
import { useDevice } from "./device.ts";
import { FinalPage } from "./Final.tsx";
import { Home } from "./Home.tsx";
import { Keyboard } from "./Keyboard.tsx";
import { LessonPage } from "./LessonPage.tsx";
import { NotFound } from "./Locked.tsx";
import { Practice } from "./Practice.tsx";
import { useProgress } from "./progress.ts";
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
  const unsaved = useProgress((s) => s.unsaved);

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
      {unsaved && (
        <p className="notice bad" role="alert">
          進み具合を保存できません。ブラウザの空き容量を確かめて、ページを読み込み直してください。
        </p>
      )}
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
  const [, page, id, part] = /^\/(course|lesson|final)\/([a-z0-9-]+)(?:\/(play|theory))?$/.exec(path) ?? [];
  if (page === "course" && id && !part) return <CoursePage courseId={id} />;
  if (page === "lesson" && id && !part) return <LessonPage key={id} lessonId={id} />;
  if (page === "final" && id && part)
    return <FinalPage key={path} courseId={id} part={part as "play" | "theory"} />;
  const pieceId = /^\/practice\/([a-z0-9-]+)$/.exec(path)?.[1];
  if (pieceId) return <Practice key={pieceId} pieceId={pieceId} />;
  return <NotFound />;
}

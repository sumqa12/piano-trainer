import { FINAL_PLAY, FINAL_THEORY } from "../core/rules.ts";
import { emptyCourse, isCompleted, type TaskProgress } from "../course/progress.ts";
import { courses } from "./courses.ts";
import { Locked, NotFound, useOpen } from "./Locked.tsx";
import { pieces } from "./pieces.ts";
import { useProgress } from "./progress.ts";

const taskState = ({ bestScore, passedAt }: TaskProgress, unit: string) =>
  passedAt
    ? `✓ 合格（最高${bestScore}${unit}）`
    : bestScore > 0
      ? `まだ合格していません（最高${bestScore}${unit}）`
      : "まだ合格していません";

export function CoursePage({ courseId }: { courseId: string }) {
  const course = courses.find((c) => c.id === courseId);
  const open = useOpen(course);
  const lessons = useProgress((s) => s.lessons);
  const progress = useProgress((s) => s.courses);
  if (!course) return <NotFound />;
  if (!open) return <Locked course={course} />;
  const { final } = course;
  const { performance, theory } = progress.get(courseId) ?? emptyCourse(courseId);
  const next = courses.find((c) => c.number === course.number + 1);
  return (
    <>
      <h1>
        コース{course.number}　{course.title}
      </h1>
      <p>{course.summary}</p>
      {isCompleted(courseId, progress) && (
        <p className="notice ok">
          ✓ このコースを修了しました。
          {next && (
            <>
              {" "}
              <a href={`#/course/${next.id}`}>
                コース{next.number}「{next.title}」
              </a>
              が開いています。
            </>
          )}
        </p>
      )}
      {!final && <p className="notice">このコースの教材は、準備しています。</p>}
      {final && (
        <>
          <section>
            <h2>レッスン</h2>
            <ol className="lessons">
              {course.lessons.map((l) => {
                const p = lessons.get(l.id);
                return (
                  <li key={l.id}>
                    <a href={`#/lesson/${l.id}`}>{l.title}</a>
                    <span className="progress-state">{p?.completedAt ? "✓ 修了" : p ? "途中" : ""}</span>
                  </li>
                );
              })}
            </ol>
          </section>
          <section>
            <h2>最終課題</h2>
            <p>演奏と理論の両方に合格すると、コースを修了します。レッスンを終えていなくても受けられます。</p>
            <dl className="finals">
              <div>
                <dt>演奏「{pieces.find((p) => p.id === final.piece)?.title}」</dt>
                <dd>
                  <p>
                    速度100%、両手で最後まで通し、{FINAL_PLAY.total}点以上、右手と左手の正解率がそれぞれ
                    {FINAL_PLAY.hitRate * 100}%以上で合格です。{final.scoreOnly && "楽譜だけを見て弾きます。"}
                  </p>
                  <p data-testid="performance">{taskState(performance, "点")}</p>
                  <div className="row">
                    <a className="button main" href={`#/final/${courseId}/play`}>
                      演奏の最終課題を受ける
                    </a>
                    <a className="button" href={`#/practice/${final.piece}`}>
                      この曲を練習する
                    </a>
                  </div>
                </dd>
              </div>
              <div>
                <dt>理論</dt>
                <dd>
                  <p>
                    {FINAL_THEORY.count}問中{FINAL_THEORY.pass}問以上の正解で合格です。問題は毎回変わります。
                  </p>
                  <p data-testid="theory">{taskState(theory, "問正解")}</p>
                  <div className="row">
                    <a className="button main" href={`#/final/${courseId}/theory`}>
                      理論の最終課題を受ける
                    </a>
                  </div>
                </dd>
              </div>
            </dl>
          </section>
        </>
      )}
    </>
  );
}

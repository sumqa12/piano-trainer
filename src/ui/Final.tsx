import { useMemo, useState } from "react";
import { FINAL_PLAY, FINAL_THEORY } from "../core/rules.ts";
import { judgeFinal } from "../course/passing.ts";
import { isCompleted } from "../course/progress.ts";
import type { Course } from "../course/types.ts";
import { generateQuestions } from "../theory/questions.ts";
import { newSeed } from "../theory/random.ts";
import { courses } from "./courses.ts";
import { Figure } from "./Figure.tsx";
import { Locked, NotFound, useOpen } from "./Locked.tsx";
import { Practice, type Task } from "./Practice.tsx";
import { recordFinal, useProgress } from "./progress.ts";
import { isCorrect, QuestionView, type Response, responseText } from "./QuestionView.tsx";
import { useExposed } from "./Quiz.tsx";
import { navigate } from "./router.ts";

export function FinalPage({ courseId, part }: { courseId: string; part: "play" | "theory" }) {
  const course = courses.find((c) => c.id === courseId);
  const open = useOpen(course);
  if (!course) return <NotFound />;
  if (!open) return <Locked course={course} />;
  if (!course.final) return <NotFound />;
  return part === "play" ? <FinalPlay course={course} /> : <FinalTheory course={course} />;
}

function FinalPlay({ course }: { course: Course }) {
  const { piece, scoreOnly } = course.final!;
  const task = useMemo<Task>(
    () => ({
      context: "final",
      speed: FINAL_PLAY.speed,
      scoreOnly,
      guide: `最終課題です。両手、速度${FINAL_PLAY.speed * 100}%で最後まで通し、${FINAL_PLAY.total}点以上、右手と左手の正解率がそれぞれ${FINAL_PLAY.hitRate * 100}%以上で合格です。途中で止めると、その回は無効になります。`,
      judge: judgeFinal,
      onResult: (result, verdict) => recordFinal(course.id, "performance", result.total, verdict.passed),
    }),
    [course.id, scoreOnly],
  );
  return (
    <div className="lesson playing">
      <div className="lesson-bar">
        <a href={`#/course/${course.id}`}>コース{course.number}</a>
        <strong>最終課題・演奏</strong>
      </div>
      <Practice pieceId={piece} task={task} onNext={() => navigate(`/course/${course.id}`)} />
    </div>
  );
}

const { count, pass } = FINAL_THEORY;

function FinalTheory({ course }: { course: Course }) {
  const [seed, setSeed] = useState(newSeed);
  const questions = useMemo(() => generateQuestions(course.final!.theory, count, seed), [course, seed]);
  const [responses, setResponses] = useState<(Response | null)[]>(() => Array(count).fill(null));
  const [index, setIndex] = useState(0);
  const [finished, setFinished] = useState(false);
  const progress = useProgress((s) => s.courses);
  const question = questions[index]!;
  const response = responses[index] ?? null;
  useExposed(question);

  if (finished) {
    const right = questions.filter((q, i) => isCorrect(q, responses[i] ?? null)).length;
    return (
      <>
        <section role="status">
          <h1>最終課題・理論の結果</h1>
          <p className="big">
            {count}問中{right}問正解。{right >= pass ? "合格です。" : `合格には${pass}問の正解が必要です。`}
          </p>
          {isCompleted(course.id, progress) && <p className="ok">✓ コース{course.number}を修了しました。</p>}
          <div className="row">
            <a className="button main" href={`#/course/${course.id}`}>
              コース{course.number}へ戻る
            </a>
            <button
              type="button"
              onClick={() => {
                setSeed(newSeed());
                setResponses(Array(count).fill(null));
                setIndex(0);
                setFinished(false);
              }}
            >
              新しい問題で受け直す
            </button>
          </div>
        </section>
        {questions.map((q, i) => {
          const correct = isCorrect(q, responses[i] ?? null);
          return (
            <section key={q.key}>
              <h2 className={correct ? "ok" : "bad"}>
                {correct ? "○" : "✕"} {i + 1}問目
              </h2>
              <p>{q.prompt}</p>
              {q.figure && <Figure source={q.figure} />}
              <p>
                あなたの答え: {responseText(q, responses[i] ?? null)}
                <br />
                {q.explanation}
              </p>
            </section>
          );
        })}
      </>
    );
  }

  const next = () => {
    if (index + 1 < count) return setIndex(index + 1);
    const right = questions.filter((q, i) => isCorrect(q, responses[i] ?? null)).length;
    recordFinal(course.id, "theory", right, right >= pass);
    setFinished(true);
  };
  return (
    <section>
      <h1>最終課題・理論</h1>
      <p className="counter">
        {index + 1} / {count}問目（{pass}問正解で合格。答え合わせは最後にします）
      </p>
      <QuestionView
        key={question.key}
        question={question}
        policy="exam"
        response={response}
        onResponse={(r) => setResponses((old) => old.with(index, r))}
      />
      <div className="row">
        <button type="button" disabled={index === 0} onClick={() => setIndex(index - 1)}>
          前の問題
        </button>
        <button type="button" className="main" disabled={response === null} onClick={next}>
          {index + 1 < count ? "次の問題" : "答え合わせをする"}
        </button>
      </div>
    </section>
  );
}

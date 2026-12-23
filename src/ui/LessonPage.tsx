import { useCallback, useEffect, useMemo, useState } from "react";
import { judgeExercise } from "../course/passing.ts";
import { nextStep } from "../course/progress.ts";
import type { Course, Lesson, LessonStep } from "../course/types.ts";
import { questionOf } from "../theory/questions.ts";
import { courses, loadLesson } from "./courses.ts";
import { ExampleView } from "./Figure.tsx";
import { Locked, NotFound, useOpen } from "./Locked.tsx";
import { Practice, type Task } from "./Practice.tsx";
import { recordLesson, useProgress } from "./progress.ts";
import { isCorrect, QuestionView, type Response } from "./QuestionView.tsx";
import { Quiz, useExposed } from "./Quiz.tsx";

type Loaded = { course: Course; lesson: Lesson } | "loading" | "missing" | "failed";

export function LessonPage({ lessonId }: { lessonId: string }) {
  const [loaded, setLoaded] = useState<Loaded>("loading");
  const open = useOpen(typeof loaded === "string" ? undefined : loaded.course);
  useEffect(() => {
    let left = false;
    loadLesson(lessonId).then(
      (next) => !left && setLoaded(next ?? "missing"),
      () => !left && setLoaded("failed"),
    );
    return () => {
      left = true;
    };
  }, [lessonId]);
  if (loaded === "loading") return <p role="status">レッスンを読み込んでいます。</p>;
  if (loaded === "missing") return <NotFound />;
  if (loaded === "failed")
    return (
      <p className="notice bad" role="alert">
        レッスンを読み込めません。通信を確かめて、ページを読み込み直してください。
      </p>
    );
  if (!open) return <Locked course={loaded.course} />;
  return <Steps {...loaded} />;
}

function Steps({ course, lesson }: { course: Course; lesson: Lesson }) {
  const { steps } = lesson;
  const saved = useProgress((s) => s.lessons.get(lesson.id));
  const done = !!saved?.completedAt;
  // 途中なら続きから、終えていれば頭から開く
  const [index, setIndex] = useState(() =>
    saved && !done ? Math.min(saved.stepIndex, steps.length - 1) : 0,
  );
  const [passed, setPassed] = useState<ReadonlySet<number>>(new Set());
  const [finished, setFinished] = useState(false);
  const step = steps[index]!;
  const canGo = done || step.type === "explain" || passed.has(index) || index < (saved?.stepIndex ?? 0);
  const pass = useCallback(() => setPassed((old) => new Set(old).add(index)), [index]);

  useEffect(() => {
    recordLesson(lesson.id, index, false);
  }, [lesson.id, index]);

  if (finished) return <Finished course={course} lesson={lesson} />;
  const next = () => {
    if (index + 1 < steps.length) return setIndex(index + 1);
    recordLesson(lesson.id, index, true);
    setFinished(true);
  };
  return (
    <div className={`lesson${step.type === "exercise" ? " playing" : ""}`}>
      <div className="lesson-bar">
        <a href={`#/course/${course.id}`}>コース{course.number}</a>
        <strong>{lesson.title}</strong>
        <span>
          手順 <output data-testid="step">{index + 1}</output>/{steps.length}
        </span>
        <button type="button" disabled={index === 0} onClick={() => setIndex(index - 1)}>
          前へ
        </button>
        <button type="button" className="main" disabled={!canGo} onClick={next}>
          {index + 1 < steps.length ? "次へ" : "レッスンを終える"}
        </button>
      </div>
      <StepView key={index} step={step} canGo={canGo} onPass={pass} onNext={next} />
    </div>
  );
}

function StepView({
  step,
  canGo,
  onPass,
  onNext,
}: {
  step: LessonStep;
  canGo: boolean;
  onPass: () => void;
  onNext: () => void;
}) {
  if (step.type === "explain")
    return (
      <section>
        <h1>{step.title}</h1>
        {step.body
          .trim()
          .split(/\n\s*\n/)
          .map((paragraph) => (
            <p key={paragraph} className="body">
              {paragraph}
            </p>
          ))}
        <ExampleView example={step.example} />
      </section>
    );
  if (step.type === "keyboard") return <KeyboardStep step={step} onPass={onPass} />;
  if (step.type === "quiz")
    return (
      <section>
        <h1>小テスト</h1>
        <Quiz scope={step.scope} count={step.count} pass={step.pass} onPass={onPass} />
        {canGo && <p>「レッスンを終える」を押すと、このレッスンを修了します。</p>}
      </section>
    );
  return <Exercise step={step} onPass={onPass} onNext={onNext} />;
}

function KeyboardStep({
  step,
  onPass,
}: {
  step: Extract<LessonStep, { type: "keyboard" }>;
  onPass: () => void;
}) {
  const question = useMemo(() => questionOf(step.question), [step]);
  const [response, setResponse] = useState<Response | null>(null);
  useExposed(question);
  return (
    <section>
      <h1>鍵盤で確かめる</h1>
      {step.intro && <p className="body">{step.intro}</p>}
      <QuestionView
        question={question}
        policy="retry"
        response={response}
        onResponse={(r) => {
          setResponse(r);
          if (isCorrect(question, r)) onPass();
        }}
      />
    </section>
  );
}

function Exercise({
  step,
  onPass,
  onNext,
}: {
  step: Extract<LessonStep, { type: "exercise" }>;
  onPass: () => void;
  onNext: () => void;
}) {
  const { piece, pass, intro } = step;
  const task = useMemo<Task>(
    () => ({
      context: "exercise",
      speed: pass.speed,
      scoreOnly: false,
      guide: `${intro ?? ""}両手、速度${pass.speed * 100}%以上で最後まで通し、${pass.score}点以上で合格です。合否は「流す」で弾いたときに出ます。`,
      judge: (result, context) => judgeExercise(result, pass, context),
      onResult: (_, verdict) => verdict.passed && onPass(),
    }),
    [pass, intro, onPass],
  );
  return <Practice pieceId={piece} task={task} onNext={onNext} />;
}

function Finished({ course, lesson }: { course: Course; lesson: Lesson }) {
  const { lessons, courses: progress } = useProgress();
  const next = nextStep(courses, progress, lessons);
  return (
    <section>
      <h1>「{lesson.title}」を修了しました</h1>
      <div className="row">
        {next?.kind === "lesson" && (
          <a className="button main" href={`#/lesson/${next.lesson.id}`}>
            次のレッスン「{next.lesson.title}」へ
          </a>
        )}
        {next?.kind === "final" && (
          <a className="button main" href={`#/course/${next.course.id}`}>
            最終課題へ
          </a>
        )}
        <a className="button" href={`#/course/${course.id}`}>
          コース{course.number}へ戻る
        </a>
      </div>
    </section>
  );
}

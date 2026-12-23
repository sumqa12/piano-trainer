import { useEffect, useMemo, useState } from "react";
import { generateQuestions, type Question, type Scope } from "../theory/questions.ts";
import { newSeed } from "../theory/random.ts";
import { isCorrect, QuestionView, type Response } from "./QuestionView.tsx";

/** E2Eで、出ている問題の答えを知るため */
export function useExposed(question: Question | undefined): void {
  useEffect(() => {
    if (import.meta.env.DEV) Object.assign(window, { question });
  }, [question]);
}

/** レッスンの小テスト。1問ごとに答え合わせをする。 */
export function Quiz({
  scope,
  count,
  pass,
  onPass,
}: {
  scope: Scope;
  count: number;
  pass: number;
  onPass: () => void;
}) {
  const [seed, setSeed] = useState(newSeed);
  const questions = useMemo(() => generateQuestions(scope, count, seed), [scope, count, seed]);
  const [responses, setResponses] = useState<Response[]>([]);
  const [index, setIndex] = useState(0);
  const question = questions[index];
  const right = questions.filter((q, i) => isCorrect(q, responses[i] ?? null)).length;
  useExposed(question);

  if (!question) {
    const passed = right >= pass;
    return (
      <div className="quiz-result" role="status">
        <p className="big">
          {count}問中{right}問正解。{passed ? "合格です。" : `あと${pass - right}問で合格でした。`}
        </p>
        <button
          type="button"
          onClick={() => {
            setSeed(newSeed());
            setResponses([]);
            setIndex(0);
          }}
        >
          別の問題でもう一度
        </button>
      </div>
    );
  }
  const response = responses[index] ?? null;
  return (
    <>
      <p className="counter">
        {index + 1} / {count}問目（{pass}問正解で合格）
      </p>
      <QuestionView
        key={question.key}
        question={question}
        policy="once"
        response={response}
        onResponse={(r) => setResponses([...responses, r])}
      />
      <button
        type="button"
        className="main"
        disabled={response === null}
        onClick={() => {
          setIndex(index + 1);
          if (index + 1 === count && right >= pass) onPass();
        }}
      >
        {index + 1 < count ? "次の問題" : "結果を見る"}
      </button>
    </>
  );
}

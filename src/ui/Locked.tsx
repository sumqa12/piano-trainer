import { isOpen } from "../course/progress.ts";
import type { Course } from "../course/types.ts";
import { courses } from "./courses.ts";
import { useProgress } from "./progress.ts";

export const useOpen = (course: Course | undefined) => {
  const progress = useProgress((s) => s.courses);
  return !!course && isOpen(course, courses, progress);
};

export function Locked({ course }: { course: Course }) {
  return (
    <>
      <h1>
        コース{course.number}　{course.title}
      </h1>
      <p>まだ開いていません。コース{course.number - 1}の最終課題で、演奏と理論の両方に合格すると開きます。</p>
      <a href="#/">ホームへ戻る</a>
    </>
  );
}

export function NotFound() {
  return (
    <>
      <h1>ページが見つかりません</h1>
      <a href="#/">ホームへ戻る</a>
    </>
  );
}

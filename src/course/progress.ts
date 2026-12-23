import type { Course } from "./types.ts";

export interface LessonProgress {
  lessonId: string;
  completedAt: string | null;
  /** 開いたことのある、一番先の手順 */
  stepIndex: number;
}
export interface TaskProgress {
  bestScore: number;
  passedAt: string | null;
}
export interface CourseProgress {
  courseId: string;
  performance: TaskProgress;
  theory: TaskProgress;
}
export type FinalKind = "performance" | "theory";

export const emptyCourse = (courseId: string): CourseProgress => ({
  courseId,
  performance: { bestScore: 0, passedAt: null },
  theory: { bestScore: 0, passedAt: null },
});

/** 合格の記録は、あとの不合格で取り消さない。 */
export const updateTask = (old: TaskProgress, score: number, passed: boolean, at: string): TaskProgress => ({
  bestScore: Math.max(old.bestScore, score),
  passedAt: old.passedAt ?? (passed ? at : null),
});

type Courses = ReadonlyMap<string, CourseProgress>;
type Lessons = ReadonlyMap<string, LessonProgress>;

/** 演奏と理論の両方に合格すると修了 */
export function isCompleted(courseId: string, progress: Courses): boolean {
  const p = progress.get(courseId);
  return !!p?.performance.passedAt && !!p.theory.passedAt;
}

/** 前のコースをすべて修了していれば開く。保存せず、合格の記録から毎回決める。 */
export const isOpen = (course: Course, courses: readonly Course[], progress: Courses): boolean =>
  courses.filter((c) => c.number < course.number).every((c) => isCompleted(c.id, progress));

export type NextStep =
  | { kind: "lesson"; course: Course; lesson: { id: string; title: string }; started: boolean }
  | { kind: "final"; course: Course };

/** ホームの「続きから」で開くところ。教材のある開いたコースを終えていれば null */
export function nextStep(courses: readonly Course[], progress: Courses, lessons: Lessons): NextStep | null {
  const course = courses.find((c) => !isCompleted(c.id, progress));
  if (!course?.final) return null;
  const lesson = course.lessons.find((l) => !lessons.get(l.id)?.completedAt);
  return lesson
    ? { kind: "lesson", course, lesson, started: lessons.has(lesson.id) }
    : { kind: "final", course };
}

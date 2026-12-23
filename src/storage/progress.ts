import {
  type CourseProgress,
  emptyCourse,
  type FinalKind,
  type LessonProgress,
  updateTask,
} from "../course/progress.ts";
import { db } from "./db.ts";

export async function loadProgress(): Promise<{ lessons: LessonProgress[]; courses: CourseProgress[] }> {
  const tx = (await db()).transaction(["lessonProgress", "courseProgress"]);
  const [lessons, courses] = await Promise.all([
    tx.objectStore("lessonProgress").getAll(),
    tx.objectStore("courseProgress").getAll(),
  ]);
  return { lessons, courses };
}

/** 進んだ手順を残す。前の手順に戻っても、記録は戻さない。 */
export async function saveLesson(
  lessonId: string,
  stepIndex: number,
  completed: boolean,
): Promise<LessonProgress> {
  const tx = (await db()).transaction("lessonProgress", "readwrite");
  const old = await tx.store.get(lessonId);
  const next: LessonProgress = {
    lessonId,
    stepIndex: Math.max(old?.stepIndex ?? 0, stepIndex),
    completedAt: old?.completedAt ?? (completed ? new Date().toISOString() : null),
  };
  await tx.store.put(next);
  await tx.done;
  return next;
}

/** 最終課題の結果を残す。 */
export async function saveFinal(
  courseId: string,
  kind: FinalKind,
  score: number,
  passed: boolean,
): Promise<CourseProgress> {
  const tx = (await db()).transaction("courseProgress", "readwrite");
  const old = (await tx.store.get(courseId)) ?? emptyCourse(courseId);
  const next = { ...old, [kind]: updateTask(old[kind], score, passed, new Date().toISOString()) };
  await tx.store.put(next);
  await tx.done;
  return next;
}

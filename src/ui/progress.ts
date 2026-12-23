import { create } from "zustand";
import {
  type CourseProgress,
  emptyCourse,
  type FinalKind,
  type LessonProgress,
  updateTask,
} from "../course/progress.ts";
import { loadProgress, saveFinal, saveLesson } from "../storage/progress.ts";

interface ProgressState {
  lessons: ReadonlyMap<string, LessonProgress>;
  courses: ReadonlyMap<string, CourseProgress>;
  /** 保存できなかった。開いている間は使えるが、閉じると消える */
  unsaved: boolean;
}
export const useProgress = create<ProgressState>(() => ({
  lessons: new Map(),
  courses: new Map(),
  unsaved: false,
}));
const set = useProgress.setState;

export async function initProgress(): Promise<void> {
  try {
    const { lessons, courses } = await loadProgress();
    set({
      lessons: new Map(lessons.map((l) => [l.lessonId, l])),
      courses: new Map(courses.map((c) => [c.courseId, c])),
    });
  } catch {
    set({ unsaved: true });
  }
}

const putLesson = (p: LessonProgress) => set((s) => ({ lessons: new Map(s.lessons).set(p.lessonId, p) }));
const putCourse = (p: CourseProgress) => set((s) => ({ courses: new Map(s.courses).set(p.courseId, p) }));

/** 画面にはすぐ反映し、保存は後ろで行う。 */
export function recordLesson(lessonId: string, stepIndex: number, completed: boolean): void {
  const old = useProgress.getState().lessons.get(lessonId);
  putLesson({
    lessonId,
    stepIndex: Math.max(old?.stepIndex ?? 0, stepIndex),
    completedAt: old?.completedAt ?? (completed ? new Date().toISOString() : null),
  });
  saveLesson(lessonId, stepIndex, completed).catch(() => set({ unsaved: true }));
}

export function recordFinal(courseId: string, kind: FinalKind, score: number, passed: boolean): void {
  const old = useProgress.getState().courses.get(courseId) ?? emptyCourse(courseId);
  putCourse({ ...old, [kind]: updateTask(old[kind], score, passed, new Date().toISOString()) });
  saveFinal(courseId, kind, score, passed).catch(() => set({ unsaved: true }));
}

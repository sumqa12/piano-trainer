import list from "../../content/courses/courses.json";
import type { Course, Lesson } from "../course/types.ts";

export const courses = list as Course[];

const files = import.meta.glob<Lesson[]>("../../content/courses/*/lessons.json", { import: "default" });

/** レッスンの中身は、開いたときに読む。見つからなければ null */
export async function loadLesson(lessonId: string): Promise<{ course: Course; lesson: Lesson } | null> {
  const course = courses.find((c) => c.lessons.some((l) => l.id === lessonId));
  if (!course) return null;
  const folder = `/${String(course.number).padStart(2, "0")}-`;
  const load = Object.entries(files).find(([path]) => path.includes(folder))?.[1];
  const lesson = (await load?.())?.find((l) => l.id === lessonId);
  return lesson ? { course, lesson } : null;
}

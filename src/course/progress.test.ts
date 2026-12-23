import { describe, expect, test } from "vitest";
import { type CourseProgress, emptyCourse, isCompleted, isOpen, nextStep, updateTask } from "./progress.ts";
import type { Course } from "./types.ts";

const course = (number: number, ready = true): Course => ({
  id: `c${number}`,
  number,
  title: "",
  summary: "",
  lessons: ready ? [1, 2].map((n) => ({ id: `c${number}-l${n}`, title: "" })) : [],
  final: ready ? { piece: "x", scoreOnly: false, theory: { kinds: ["noteValue"] } } : null,
});
const courses = [course(1), course(2), course(3, false)];
const AT = "2026-12-23T00:00:00.000Z";
const passed = (courseId: string, performance: boolean, theory: boolean): CourseProgress => ({
  courseId,
  performance: { bestScore: 90, passedAt: performance ? AT : null },
  theory: { bestScore: 9, passedAt: theory ? AT : null },
});
const progress = (...list: CourseProgress[]) => new Map(list.map((p) => [p.courseId, p]));
const lesson = (lessonId: string, done = true) =>
  [lessonId, { lessonId, completedAt: done ? AT : null, stepIndex: 1 }] as const;

describe("コースの解放", () => {
  test.each([
    [false, false, false],
    [true, false, false],
    [false, true, false],
    [true, true, true],
  ])("演奏の合格 %s、理論の合格 %s なら、次が開くのは %s", (performance, theory, open) => {
    const p = progress(passed("c1", performance, theory));
    expect(isCompleted("c1", p)).toBe(open);
    expect(isOpen(courses[1]!, courses, p)).toBe(open);
    expect(isOpen(courses[2]!, courses, p)).toBe(false);
  });
  test("最初のコースは、記録がなくても開いている", () => {
    expect(isOpen(courses[0]!, courses, new Map())).toBe(true);
  });
  test("合格したあとに点が下がっても、合格と最高点は残る", () => {
    let task = emptyCourse("c1").performance;
    task = updateTask(task, 70, false, "a");
    expect(task).toEqual({ bestScore: 70, passedAt: null });
    task = updateTask(task, 85, true, "b");
    task = updateTask(task, 40, false, "c");
    task = updateTask(task, 95, true, "d");
    expect(task).toEqual({ bestScore: 95, passedAt: "b" });
  });
});

test("続きからは、終えていない最初のレッスン、最終課題、次のコースの順に進む", () => {
  expect(nextStep(courses, new Map(), new Map())).toMatchObject({ lesson: { id: "c1-l1" }, started: false });
  const half = new Map([lesson("c1-l1"), lesson("c1-l2", false)]);
  expect(nextStep(courses, new Map(), half)).toMatchObject({ lesson: { id: "c1-l2" }, started: true });
  const all = new Map([lesson("c1-l1"), lesson("c1-l2")]);
  expect(nextStep(courses, new Map(), all)).toMatchObject({ kind: "final", course: { id: "c1" } });
  const one = progress(passed("c1", true, true));
  expect(nextStep(courses, one, new Map())).toMatchObject({ kind: "lesson", course: { id: "c2" } });
  const two = progress(passed("c1", true, true), passed("c2", true, true));
  expect(nextStep(courses, two, new Map())).toBeNull();
});

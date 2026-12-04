import { describe, expect, it } from "vitest";

import { applyPlanEdit } from "@/lib/plans/edit";
import { lesson, plan } from "../support/plan-fixtures";

const keys = (result: ReturnType<typeof applyPlanEdit>) =>
  "modules" in result ? result.modules.map((module) => module.lessons.map((item) => item._key)) : result.error;

describe("applyPlanEdit", () => {
  it("moves a lesson within its module and refuses past the edge", () => {
    const modules = plan([lesson("a", "v1"), lesson("b", "v2")]);
    expect(keys(applyPlanEdit(modules, { op: "moveLesson", lessonKey: "b", direction: "up" }))).toEqual([["b", "a"]]);
    expect(applyPlanEdit(modules, { op: "moveLesson", lessonKey: "a", direction: "up" })).toEqual({ error: "at_edge" });
  });

  it("moves a module", () => {
    const modules = plan([lesson("a", "v1")], [lesson("b", "v2")]);
    const result = applyPlanEdit(modules, { op: "moveModule", moduleKey: "m1", direction: "up" });
    expect("modules" in result && result.modules.map((module) => module._key)).toEqual(["m1", "m0"]);
  });

  it("removes a lesson, drops an emptied module, and keeps at least one lesson", () => {
    const modules = plan([lesson("a", "v1")], [lesson("b", "v2")]);
    expect(keys(applyPlanEdit(modules, { op: "removeLesson", lessonKey: "a" }))).toEqual([["b"]]);
    expect(applyPlanEdit(plan([lesson("a", "v1")]), { op: "removeLesson", lessonKey: "a" })).toEqual({ error: "last_lesson" });
  });

  it("swaps to the next alternate not already used, resets progress, and keeps the old video as an alternate", () => {
    const done = { ...lesson("a", "v1", ["v2", "v3"]), completedAt: "2026-01-01T00:00:00Z", quizScore: 3, quizTotal: 3 };
    const modules = plan([done, lesson("b", "v2")]);
    const result = applyPlanEdit(modules, { op: "swapVideo", lessonKey: "a" });
    if (!("modules" in result)) throw new Error(result.error);
    const swapped = result.modules[0].lessons[0];
    expect(swapped.videoId).toBe("v3");
    expect(swapped.videoUrl).toContain("v3");
    expect(swapped.alternates.map((item) => item.videoId)).toEqual(["v2", "v1"]);
    expect([swapped.completedAt, swapped.quizScore, swapped.quizTotal, swapped.quiz]).toEqual([null, null, null, null]);
  });

  it("refuses a swap when every alternate is already in the plan", () => {
    const modules = plan([lesson("a", "v1", ["v2"]), lesson("b", "v2")]);
    expect(applyPlanEdit(modules, { op: "swapVideo", lessonKey: "a" })).toEqual({ error: "no_alternate" });
  });

  it("reports an unknown lesson or module", () => {
    const modules = plan([lesson("a", "v1")]);
    expect(applyPlanEdit(modules, { op: "removeLesson", lessonKey: "zz" })).toEqual({ error: "not_found" });
    expect(applyPlanEdit(modules, { op: "moveModule", moduleKey: "zz", direction: "up" })).toEqual({ error: "not_found" });
  });

  it("never mutates its input", () => {
    const modules = plan([lesson("a", "v1", ["v9"]), lesson("b", "v2")]);
    const before = JSON.stringify(modules);
    applyPlanEdit(modules, { op: "swapVideo", lessonKey: "a" });
    applyPlanEdit(modules, { op: "moveLesson", lessonKey: "a", direction: "down" });
    applyPlanEdit(modules, { op: "removeLesson", lessonKey: "a" });
    expect(JSON.stringify(modules)).toBe(before);
  });
});

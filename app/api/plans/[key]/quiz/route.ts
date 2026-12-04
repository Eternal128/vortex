import { auth } from "@clerk/nextjs/server";
import { rejectCrossSite } from "@/lib/security/request";
import { z } from "zod";

import { captureServerEvent } from "@/lib/analytics/llm";
import { generatePlanQuiz } from "@/lib/plans/quiz";
import { changePlanLesson, findLesson, getPlan } from "@/lib/plans/store";
import { fetchTranscriptText } from "@/lib/plans/transcript";

/** Transcript fetch plus one LLM call, the first time a lesson is opened. */
export const maxDuration = 60;

const bodySchema = z.object({ lessonKey: z.string().max(20) });

/**
 * The lesson's quiz, generated on first request from the video's transcript and cached on the plan.
 * Later requests return the stored quiz. If two first requests race, the first stored quiz wins and
 * both return it, so the quiz a learner answers is always the one their answers are graded against.
 */
export async function POST(request: Request, { params }: RouteContext<"/api/plans/[key]/quiz">) {
  const refused = rejectCrossSite(request);
  if (refused) return refused;

  const { userId } = await auth();
  if (!userId) return Response.json({ error: "Sign in required" }, { status: 401 });

  const parsed = bodySchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: "Invalid request" }, { status: 400 });

  const { key } = await params;
  const plan = await getPlan(userId, key);
  const found = plan && findLesson(plan, parsed.data.lessonKey);
  if (!found) return Response.json({ error: "Not found" }, { status: 404 });
  if (found.lesson.quiz?.questions?.length) return Response.json({ quiz: found.lesson.quiz });

  const { lesson } = found;
  try {
    const transcript = await fetchTranscriptText(lesson.videoId);
    const quiz = await generatePlanQuiz({
      seed: `${key}:${lesson._key}`,
      lessonTitle: lesson.title,
      objective: lesson.objective,
      videoTitle: lesson.videoTitle,
      transcript,
      trace: { distinctId: userId },
    });
    // The caption endpoint is undocumented, so how often it fails is worth watching.
    captureServerEvent("plan_quiz_generated", userId, { transcript_source: transcript ? "captions" : "objective_only" });
    // Sanity arrays need keys; the quiz UI uses them too.
    const stored = {
      questions: quiz.questions.map((question, q) => ({
        _key: `q${q}`,
        _type: "planQuestion",
        prompt: question.prompt,
        options: question.options.map((option, o) => ({ _key: `q${q}o${o}`, _type: "planOption", ...option })),
      })),
    };
    const kept = await changePlanLesson(userId, key, lesson._key, (current) =>
      current.quiz?.questions?.length
        ? { fields: null, result: current.quiz }
        : { fields: { quiz: stored as never }, result: stored },
    );
    return Response.json({ quiz: kept ?? stored });
  } catch {
    return Response.json({ error: "We couldn't write a quiz for this video just now." }, { status: 502 });
  }
}

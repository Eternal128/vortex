import { auth } from "@clerk/nextjs/server";
import { AlertCircle, ArrowRight, CheckCircle2, Clock, PlayCircle } from "lucide-react";
import type { Metadata } from "next";
import Image from "next/image";
import Link from "next/link";
import { notFound } from "next/navigation";
import { PageFrame } from "@/components/layout/page-frame";
import { SiteHeader } from "@/components/layout/site-header";
import { Breadcrumbs } from "@/components/nav/breadcrumbs";
import { DeletePlanButton } from "@/components/plans/delete-plan-button";
import { PlanBuildProgress } from "@/components/plans/plan-build-progress";
import { PlanLessonActions, PlanModuleActions } from "@/components/plans/plan-edit-actions";
import { SharePlanButton } from "@/components/plans/share-plan-button";
import { buttonClasses } from "@/components/ui/button";
import { ProgressBar } from "@/components/ui/progress-bar";
import { formatDuration, pluralize } from "@/lib/format";
import { LEVEL_LABELS, PACE_LABELS, planHref } from "@/lib/plans/labels";
import { sharedPlanHref } from "@/lib/plans/share";
import { getPlan, type Plan } from "@/lib/plans/store";

export const metadata: Metadata = { title: "Your plan" };

/**
 * The learner's own plan. Owner-only by construction. While its videos are still being found it
 * shows the designed syllabus and the live build; once ready, the playable syllabus with editing and
 * sharing; if the build failed, why, and a way to clear it.
 */
export default async function PlanPage({ params }: PageProps<"/plans/[key]">) {
  const { userId } = await auth();
  if (!userId) notFound();
  const { key } = await params;
  const plan = await getPlan(userId, key);
  if (!plan) notFound();

  return (
    <PageFrame header={<SiteHeader activeHref="/my-learning" />}>
      <main id="main" className="flex flex-1 flex-col gap-10 px-6 pt-10 pb-20 sm:px-10 xl:px-12">
        <Breadcrumbs items={[{ label: "My Learning", href: "/my-learning" }, { label: plan.title }]} />
        {plan.status === "ready" ? <ReadyPlan plan={plan} /> : <UnfinishedPlan plan={plan} />}
      </main>
    </PageFrame>
  );
}

function PlanIntro({ plan, children }: { plan: Plan; children?: React.ReactNode }) {
  return (
    <section className="grid gap-8 rounded-lg bg-callout p-8 text-white lg:grid-cols-[minmax(0,1fr)_minmax(0,22rem)] lg:p-10">
      <div>
        <p className="line-clamp-2 text-action text-primary-300">Your plan · {plan.goal}</p>
        <h1 className="mt-3 text-display-1 text-white">{plan.title}</h1>
        <p className="mt-4 max-w-2xl text-body-lg text-white/80">{plan.summary}</p>
        <p className="mt-5 flex flex-wrap gap-x-5 gap-y-1 text-body text-white/70">
          <span>{LEVEL_LABELS[plan.level] ?? plan.level}</span>
          <span>{PACE_LABELS[plan.pace] ?? plan.pace}</span>
        </p>
      </div>
      {children}
    </section>
  );
}

/** Building or failed: the designed syllabus (no videos yet), with the live build or its failure. */
function UnfinishedPlan({ plan }: { plan: Plan }) {
  return (
    <>
      <PlanIntro plan={plan} />
      {plan.status === "building" ? (
        <PlanBuildProgress planKey={plan.key} initial={plan.build} />
      ) : (
        <section role="alert" className="flex flex-wrap items-start gap-4 rounded-lg border border-error bg-error-soft p-6">
          <AlertCircle className="mt-0.5 size-5 shrink-0 text-error" strokeWidth={2} aria-hidden />
          <div className="min-w-0 flex-1">
            <p className="text-heading-3 text-neutral-900">This plan couldn&rsquo;t be finished</p>
            <p className="mt-1 text-body text-neutral-700">{plan.build.error}</p>
          </div>
          <DeletePlanButton planKey={plan.key} title={plan.title} />
        </section>
      )}
      <div className="flex flex-col gap-6">
        {plan.outline.map((module, m) => (
          <section key={module._key} aria-labelledby={`module-${module._key}`} className="rounded-lg border border-neutral-200 bg-surface p-5 sm:p-6">
            <p className="text-small font-semibold text-neutral-500">Module {m + 1}</p>
            <h2 id={`module-${module._key}`} className="mt-1 text-heading-2 text-neutral-900">
              {module.title}
            </h2>
            <ol className="mt-4 divide-y divide-canvas-line">
              {module.lessons.map((lesson, l) => (
                <li key={lesson._key} className="flex items-start gap-4 py-4">
                  <span aria-hidden className="block aspect-video w-32 shrink-0 animate-pulse rounded-md bg-neutral-100 sm:w-40" />
                  <span className="min-w-0 flex-1">
                    <span className="text-small font-semibold text-neutral-500">
                      Lesson {m + 1}.{l + 1}
                    </span>
                    <span className="mt-0.5 block text-heading-3 text-neutral-900">{lesson.title}</span>
                    <span className="mt-1 block text-body text-neutral-700">{lesson.objective}</span>
                  </span>
                </li>
              ))}
            </ol>
          </section>
        ))}
      </div>
    </>
  );
}

function ReadyPlan({ plan }: { plan: Plan }) {
  const flat = plan.modules.flatMap((module) => module.lessons);
  const done = flat.filter((lesson) => lesson.completedAt).length;
  const percent = flat.length ? Math.round((done / flat.length) * 100) : 0;
  const next = flat.find((lesson) => !lesson.completedAt) ?? flat[0];
  const totalSeconds = flat.reduce((sum, lesson) => sum + (lesson.durationSeconds ?? 0), 0);
  const inUse = new Set(flat.map((lesson) => lesson.videoId));

  return (
    <>
      <PlanIntro plan={plan}>
        <div className="flex flex-col justify-center gap-4 rounded-md bg-white/5 p-6">
          <p className="text-body text-white/70">
            {done} of {flat.length} lessons done · {pluralize(flat.length, "video")}
            {totalSeconds > 0 && <> · {formatDuration(totalSeconds)}</>}
          </p>
          <div className="h-2 overflow-hidden rounded-full bg-white/15" role="progressbar" aria-valuenow={percent} aria-valuemin={0} aria-valuemax={100} aria-label="Plan progress">
            <div className="h-full rounded-full bg-primary-300" style={{ width: `${percent}%` }} />
          </div>
          {next && (
            <Link
              href={planHref(plan.key, next._key)}
              className={buttonClasses({ size: "xl", className: "w-full focus-visible:ring-offset-callout" })}
            >
              {done === 0 ? "Start the plan" : done === flat.length ? "Review the plan" : "Continue"}
              <ArrowRight className="size-5" strokeWidth={2} aria-hidden />
            </Link>
          )}
        </div>
      </PlanIntro>

      <div className="flex flex-col gap-6">
        {plan.modules.map((module, m) => (
          <section key={module._key} aria-labelledby={`module-${module._key}`} className="rounded-lg border border-neutral-200 bg-surface p-5 sm:p-6">
            <div className="flex items-start justify-between gap-4">
              <div>
                <p className="text-small font-semibold text-neutral-500">Module {m + 1}</p>
                <h2 id={`module-${module._key}`} className="mt-1 text-heading-2 text-neutral-900">
                  {module.title}
                </h2>
              </div>
              <PlanModuleActions
                planKey={plan.key}
                moduleKey={module._key}
                title={module.title}
                canMoveUp={m > 0}
                canMoveDown={m < plan.modules.length - 1}
              />
            </div>
            <ol className="mt-4 divide-y divide-canvas-line">
              {module.lessons.map((lesson, l) => (
                <li key={lesson._key} className="flex items-start gap-2">
                  <Link
                    href={planHref(plan.key, lesson._key)}
                    className="group flex min-w-0 flex-1 items-start gap-4 py-4 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500"
                  >
                    <span className="relative block aspect-video w-32 shrink-0 overflow-hidden rounded-md bg-neutral-100 sm:w-40">
                      {lesson.thumbnailUrl && (
                        <Image src={lesson.thumbnailUrl} alt="" fill sizes="160px" className="object-cover" />
                      )}
                      <PlayCircle className="absolute right-2 bottom-2 size-6 text-white drop-shadow" strokeWidth={1.75} aria-hidden />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="text-small font-semibold text-neutral-500">
                        Lesson {m + 1}.{l + 1}
                      </span>
                      <span className="mt-0.5 flex items-center gap-2 text-heading-3 text-neutral-900 underline-offset-4 group-hover:underline">
                        {lesson.title}
                        {lesson.completedAt && (
                          <CheckCircle2 className="size-4 shrink-0 text-success" strokeWidth={2.25} aria-label="Completed" />
                        )}
                      </span>
                      <span className="mt-1 block text-body text-neutral-700">{lesson.objective}</span>
                      <span className="mt-1.5 flex flex-wrap items-center gap-x-3 text-small text-neutral-500">
                        <span>Video by {lesson.channel}</span>
                        <span className="inline-flex items-center gap-1">
                          <Clock className="size-3.5" strokeWidth={2} aria-hidden />
                          {formatDuration(lesson.durationSeconds)}
                        </span>
                        {lesson.quizTotal ? <span>Quiz {lesson.quizScore}/{lesson.quizTotal}</span> : null}
                      </span>
                    </span>
                  </Link>
                  <div className="pt-4">
                    <PlanLessonActions
                      planKey={plan.key}
                      lessonKey={lesson._key}
                      title={lesson.title}
                      canMoveUp={l > 0}
                      canMoveDown={l < module.lessons.length - 1}
                      canSwap={lesson.alternates.some((video) => !inUse.has(video.videoId))}
                      canRemove={flat.length > 1}
                    />
                  </div>
                </li>
              ))}
            </ol>
          </section>
        ))}
      </div>

      <div className="flex flex-wrap items-start justify-between gap-6 border-t border-canvas-line pt-6">
        <ProgressBar value={percent} className="max-w-md flex-1" />
        <div className="flex flex-wrap items-start gap-4">
          <SharePlanButton planKey={plan.key} initialPath={plan.shared && plan.shareId ? sharedPlanHref(plan.shareId) : null} />
          <DeletePlanButton planKey={plan.key} title={plan.title} />
        </div>
      </div>
    </>
  );
}

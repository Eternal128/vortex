import { Clock, PlayCircle, Sparkles } from "lucide-react";
import type { Metadata } from "next";
import Image from "next/image";
import Link from "next/link";
import { notFound } from "next/navigation";
import { PageFrame } from "@/components/layout/page-frame";
import { SiteHeader } from "@/components/layout/site-header";
import { CopyPlanButton } from "@/components/plans/copy-plan-button";
import { buttonClasses } from "@/components/ui/button";
import { formatDuration, pluralize } from "@/lib/format";
import { LEVEL_LABELS, PACE_LABELS } from "@/lib/plans/labels";
import { newPlanHrefFor } from "@/lib/plans/limits";
import { getSharedPlan, sharedPlanHref } from "@/lib/plans/share";

/** Shared links are for the people they're sent to, not for search engines. */
const robots = { index: false, follow: false };

export async function generateMetadata({ params }: PageProps<"/shared/[shareId]">): Promise<Metadata> {
  const plan = await getSharedPlan((await params).shareId);
  return { title: plan ? `${plan.title} · a shared plan` : "Shared plan", robots };
}

/**
 * A plan someone shared: its syllabus and videos, read-only and public. It shows display fields only
 * (`lib/plans/share.ts`): never the owner, their goal text, progress or quiz answers.
 */
export default async function SharedPlanPage({ params }: PageProps<"/shared/[shareId]">) {
  const { shareId } = await params;
  const plan = await getSharedPlan(shareId);
  if (!plan) notFound();

  const flat = plan.modules.flatMap((module) => module.lessons);
  const totalSeconds = flat.reduce((sum, lesson) => sum + (lesson.durationSeconds ?? 0), 0);

  return (
    <PageFrame header={<SiteHeader />}>
      <main id="main" className="flex flex-1 flex-col gap-10 px-6 pt-10 pb-20 sm:px-10 xl:px-12">
        <section className="grid gap-8 rounded-lg bg-callout p-8 text-white lg:grid-cols-[minmax(0,1fr)_minmax(0,22rem)] lg:p-10">
          <div>
            <p className="eyebrow text-primary-300">A shared Vortex plan</p>
            <h1 className="mt-3 text-display-1 text-white">{plan.title}</h1>
            <p className="mt-4 max-w-2xl text-body-lg text-white/80">{plan.summary}</p>
            <p className="mt-5 flex flex-wrap gap-x-5 gap-y-1 text-body text-white/70">
              <span>{pluralize(flat.length, "video")}</span>
              {totalSeconds > 0 && <span>{formatDuration(totalSeconds)} of video</span>}
              <span>{LEVEL_LABELS[plan.level] ?? plan.level}</span>
              <span>{PACE_LABELS[plan.pace] ?? plan.pace}</span>
            </p>
          </div>
          <div className="flex flex-col justify-center gap-4 rounded-md bg-white/5 p-6">
            <p className="text-body text-white/80">Learn it with progress tracking and a quiz after every lesson.</p>
            <CopyPlanButton shareId={shareId} />
            <Link href={newPlanHrefFor("")} className="inline-flex items-center gap-2 text-body text-white/80 underline-offset-4 hover:underline">
              <Sparkles className="size-4" strokeWidth={2} aria-hidden />
              Or build your own plan
            </Link>
          </div>
        </section>

        <div className="flex flex-col gap-6">
          {plan.modules.map((module, m) => (
            <section key={module._key} aria-labelledby={`module-${module._key}`} className="rounded-lg border border-neutral-200 bg-surface p-5 sm:p-6">
              <p className="text-small font-semibold text-neutral-500">Module {m + 1}</p>
              <h2 id={`module-${module._key}`} className="mt-1 text-heading-2 text-neutral-900">
                {module.title}
              </h2>
              <ol className="mt-4 divide-y divide-canvas-line">
                {module.lessons.map((lesson, l) => (
                  <li key={lesson._key}>
                    <Link
                      href={sharedPlanHref(shareId, lesson._key)}
                      className="group flex items-start gap-4 py-4 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500"
                    >
                      <span className="relative block aspect-video w-32 shrink-0 overflow-hidden rounded-md bg-neutral-100 sm:w-40">
                        {lesson.thumbnailUrl && <Image src={lesson.thumbnailUrl} alt="" fill sizes="160px" className="object-cover" />}
                        <PlayCircle className="absolute right-2 bottom-2 size-6 text-white drop-shadow" strokeWidth={1.75} aria-hidden />
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="text-small font-semibold text-neutral-500">
                          Lesson {m + 1}.{l + 1}
                        </span>
                        <span className="mt-0.5 block text-heading-3 text-neutral-900 underline-offset-4 group-hover:underline">{lesson.title}</span>
                        <span className="mt-1 block text-body text-neutral-700">{lesson.objective}</span>
                        <span className="mt-1.5 flex flex-wrap items-center gap-x-3 text-small text-neutral-500">
                          <span>Video by {lesson.channel}</span>
                          <span className="inline-flex items-center gap-1">
                            <Clock className="size-3.5" strokeWidth={2} aria-hidden />
                            {formatDuration(lesson.durationSeconds)}
                          </span>
                        </span>
                      </span>
                    </Link>
                  </li>
                ))}
              </ol>
            </section>
          ))}
        </div>

        <p className="text-center">
          <Link href="/courses" className={buttonClasses({ variant: "text", size: "md" })}>
            Browse Vortex courses
          </Link>
        </p>
      </main>
    </PageFrame>
  );
}

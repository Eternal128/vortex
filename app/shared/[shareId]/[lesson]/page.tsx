import { ArrowLeft, ArrowRight } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { PageFrame } from "@/components/layout/page-frame";
import { SiteHeader } from "@/components/layout/site-header";
import { LessonVideo } from "@/components/lesson/lesson-video";
import { Breadcrumbs } from "@/components/nav/breadcrumbs";
import { CopyPlanButton } from "@/components/plans/copy-plan-button";
import { buttonClasses } from "@/components/ui/button";
import { getSharedPlan, sharedPlanHref } from "@/lib/plans/share";
import { parseVideoUrl } from "@/lib/video";

export const metadata: Metadata = { title: "Shared lesson", robots: { index: false, follow: false } };

/** One lesson of a shared plan: the creator's video on-site and credited, read-only, no quiz. */
export default async function SharedPlanLessonPage({ params }: PageProps<"/shared/[shareId]/[lesson]">) {
  const { shareId, lesson: lessonKey } = await params;
  const plan = await getSharedPlan(shareId);
  if (!plan) notFound();

  const flat = plan.modules.flatMap((module) => module.lessons);
  const index = flat.findIndex((lesson) => lesson._key === lessonKey);
  if (index < 0) notFound();
  const lesson = flat[index];
  const previous = flat[index - 1] ?? null;
  const next = flat[index + 1] ?? null;
  const moduleIndex = plan.modules.findIndex((module) => module.lessons.some((entry) => entry._key === lessonKey));
  const label = `${moduleIndex + 1}.${plan.modules[moduleIndex].lessons.findIndex((entry) => entry._key === lessonKey) + 1}`;

  return (
    <PageFrame header={<SiteHeader />}>
      <main id="main" className="mx-auto flex w-full max-w-5xl flex-1 flex-col gap-8 px-6 pt-8 pb-16 sm:px-8">
        <Breadcrumbs items={[{ label: plan.title, href: sharedPlanHref(shareId) }, { label: lesson.title }]} />
        <header>
          <p className="text-small font-semibold text-neutral-500">Lesson {label}</p>
          <h1 className="mt-1 text-heading-1 text-neutral-900">{lesson.title}</h1>
          <p className="mt-3 max-w-3xl text-body-lg text-neutral-700">{lesson.objective}</p>
        </header>

        <LessonVideo
          lessonId={`shared:${shareId}:${lesson._key}`}
          saveProgress={false}
          lessonTitle={lesson.title}
          lessonSlug={`shared-${shareId}-${lesson._key}`}
          courseSlug={null}
          lessonLabel={label}
          video={parseVideoUrl(lesson.videoUrl)}
          posterUrl={lesson.thumbnailUrl}
          posterAlt=""
          startSeconds={0}
          durationSeconds={lesson.durationSeconds}
          nextHref={next ? sharedPlanHref(shareId, next._key) : null}
        />
        <p className="-mt-4 text-body text-neutral-500">
          Video by <span className="font-semibold text-neutral-700">{lesson.channel}</span> · YouTube · &ldquo;{lesson.videoTitle}&rdquo;
        </p>

        <section className="flex flex-wrap items-center justify-between gap-4 rounded-lg border border-canvas-line bg-surface p-5">
          <p className="max-w-md text-body text-neutral-700">Save this plan to track your progress and take a quiz after each lesson.</p>
          <div className="w-full sm:w-auto">
            <CopyPlanButton shareId={shareId} />
          </div>
        </section>

        <nav aria-label="Lesson navigation" className="flex flex-wrap justify-between gap-4 border-t border-canvas-line pt-6">
          {previous ? (
            <Link href={sharedPlanHref(shareId, previous._key)} className={buttonClasses({ variant: "tertiary", size: "md" })}>
              <ArrowLeft className="size-4" strokeWidth={2} aria-hidden />
              {previous.title}
            </Link>
          ) : (
            <span />
          )}
          {next ? (
            <Link href={sharedPlanHref(shareId, next._key)} className={buttonClasses({ size: "md" })}>
              Next: {next.title}
              <ArrowRight className="size-4" strokeWidth={2} aria-hidden />
            </Link>
          ) : (
            <Link href={sharedPlanHref(shareId)} className={buttonClasses({ size: "md" })}>
              Back to the plan
            </Link>
          )}
        </nav>
      </main>
    </PageFrame>
  );
}

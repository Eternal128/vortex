"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { BuildSteps } from "@/components/plans/build-steps";
import { VortexLoader } from "@/components/ui/vortex-loader";

interface Build {
  stage: "finding" | "choosing" | null;
  done: number;
  total: number;
}

const POLL_MS = 1500;
/** Past the server's stale cut-off; by then the page has its final state. */
const GIVE_UP_MS = 4 * 60 * 1000;

/**
 * The live part of a plan that is still building: the real stage and lesson count from
 * `GET /api/plans/[key]`, polled until the build ends, then the page refreshes into the finished plan
 * (or its failure). The learner can leave at any point; the build carries on without this page.
 */
export function PlanBuildProgress({ planKey, initial }: { planKey: string; initial: Build }) {
  const router = useRouter();
  const [build, setBuild] = useState(initial);

  useEffect(() => {
    const started = Date.now();
    let timer: number | undefined;
    let cancelled = false;

    async function poll() {
      try {
        const response = await fetch(`/api/plans/${planKey}`, { cache: "no-store" });
        if (response.ok) {
          const data = (await response.json()) as { status: string; build: Build };
          if (cancelled) return;
          if (data.status !== "building") {
            router.refresh();
            return;
          }
          setBuild(data.build);
        }
      } catch {
        // A dropped poll is retried on the next tick.
      }
      if (!cancelled && Date.now() - started < GIVE_UP_MS) timer = window.setTimeout(poll, POLL_MS);
    }

    timer = window.setTimeout(poll, POLL_MS);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [planKey, router]);

  const current = build.stage === "choosing" ? 2 : 1;
  const detail = build.stage === "choosing" ? null : `${Math.min(build.done, build.total)} of ${build.total} lessons searched`;

  return (
    <section aria-label="Building your plan" className="flex gap-4 rounded-lg border border-canvas-line bg-surface p-6 sm:gap-5">
      <VortexLoader size={36} className="shrink-0" />
      <div className="min-w-0 flex-1">
        <p className="text-heading-3 text-neutral-900">Building your plan</p>
        <div className="mt-4">
          <BuildSteps current={current} detail={detail} />
        </div>
        <p className="mt-5 text-small text-neutral-500">
          You can leave this page. Your plan keeps building and will be in My Learning.
        </p>
      </div>
    </section>
  );
}

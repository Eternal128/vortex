import { Check } from "lucide-react";
import { cn } from "@/lib/utils";

/** The three stages of building a plan, in order. Each one is reported by the server as it happens. */
export const BUILD_STEPS = ["Designing your syllabus", "Finding a video for every lesson", "Choosing the best one for each lesson"] as const;

/**
 * The build checklist: steps before `current` are done, `current` pulses, later ones wait. An
 * optional detail line (for example "7 of 12 lessons") sits under the current step.
 */
export function BuildSteps({ current, detail }: { current: number; detail?: string | null }) {
  return (
    <>
      <ol className="flex flex-col gap-3">
        {BUILD_STEPS.map((label, i) => {
          const state = i < current ? "done" : i === current ? "current" : "next";
          return (
            <li
              key={label}
              className={cn(
                "flex items-start gap-3 text-body transition-colors duration-500",
                state === "next" ? "text-neutral-400" : "text-neutral-900",
              )}
              aria-current={state === "current" ? "step" : undefined}
            >
              <span
                aria-hidden
                className={cn(
                  "mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-full border transition-colors duration-500",
                  state === "done" && "border-neutral-900 bg-neutral-900 text-canvas",
                  state === "current" && "border-brand-500",
                  state === "next" && "border-neutral-300",
                )}
              >
                {state === "done" ? <Check className="size-3" strokeWidth={3} /> : null}
                {state === "current" ? <span className="size-2 animate-pulse rounded-full bg-brand-500" /> : null}
              </span>
              <span>
                {label}
                {state === "current" && detail ? <span className="block text-small text-neutral-500 tabular">{detail}</span> : null}
              </span>
            </li>
          );
        })}
      </ol>
      <p className="sr-only" aria-live="polite">
        {BUILD_STEPS[Math.min(current, BUILD_STEPS.length - 1)]}
        {detail ? `, ${detail}` : ""}
      </p>
    </>
  );
}

"use client";

import { ArrowDown, ArrowUp, Shuffle, Trash2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import type { Direction, PlanEdit } from "@/lib/plans/edit";
import { cn } from "@/lib/utils";

async function sendEdit(planKey: string, edit: PlanEdit): Promise<string | null> {
  try {
    const response = await fetch(`/api/plans/${planKey}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(edit),
    });
    if (response.ok) return null;
    const data = await response.json().catch(() => ({}));
    return data.error ?? "That change didn't save. Please try again.";
  } catch {
    return "We couldn't reach Vortex. Check your connection and try again.";
  }
}

function useEdit(planKey: string) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  function run(edit: PlanEdit, confirmText?: string) {
    if (confirmText && !window.confirm(confirmText)) return;
    setError(null);
    startTransition(async () => {
      const failure = await sendEdit(planKey, edit);
      if (failure) setError(failure);
      else router.refresh();
    });
  }
  return { run, pending, error };
}

const iconButton =
  "flex size-8 items-center justify-center rounded-full text-neutral-500 transition-colors hover:bg-neutral-100 hover:text-neutral-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500 disabled:pointer-events-none disabled:opacity-40";

/** Move, swap and remove for one lesson of the learner's plan. */
export function PlanLessonActions({
  planKey,
  lessonKey,
  title,
  canMoveUp,
  canMoveDown,
  canSwap,
  canRemove,
}: {
  planKey: string;
  lessonKey: string;
  title: string;
  canMoveUp: boolean;
  canMoveDown: boolean;
  canSwap: boolean;
  canRemove: boolean;
}) {
  const { run, pending, error } = useEdit(planKey);
  const move = (direction: Direction) => run({ op: "moveLesson", lessonKey, direction });

  return (
    <div className="flex flex-col items-end gap-1">
      <div className={cn("flex items-center", pending && "opacity-60")} aria-busy={pending}>
        <button type="button" className={iconButton} disabled={pending || !canMoveUp} onClick={() => move("up")} aria-label={`Move “${title}” up`}>
          <ArrowUp className="size-4" strokeWidth={2} aria-hidden />
        </button>
        <button type="button" className={iconButton} disabled={pending || !canMoveDown} onClick={() => move("down")} aria-label={`Move “${title}” down`}>
          <ArrowDown className="size-4" strokeWidth={2} aria-hidden />
        </button>
        {canSwap && (
          <button
            type="button"
            className={iconButton}
            disabled={pending}
            onClick={() => run({ op: "swapVideo", lessonKey }, `Swap the video for “${title}”? Its progress and quiz score reset.`)}
            aria-label={`Swap the video for “${title}”`}
          >
            <Shuffle className="size-4" strokeWidth={2} aria-hidden />
          </button>
        )}
        <button
          type="button"
          className={iconButton}
          disabled={pending || !canRemove}
          onClick={() => run({ op: "removeLesson", lessonKey }, `Remove “${title}” from your plan?`)}
          aria-label={`Remove “${title}”`}
        >
          <Trash2 className="size-4" strokeWidth={2} aria-hidden />
        </button>
      </div>
      {error && (
        <p role="alert" className="max-w-56 text-right text-small text-error">
          {error}
        </p>
      )}
    </div>
  );
}

/** Move a whole module up or down the plan. */
export function PlanModuleActions({
  planKey,
  moduleKey,
  title,
  canMoveUp,
  canMoveDown,
}: {
  planKey: string;
  moduleKey: string;
  title: string;
  canMoveUp: boolean;
  canMoveDown: boolean;
}) {
  const { run, pending, error } = useEdit(planKey);
  if (!canMoveUp && !canMoveDown) return null;
  return (
    <div className="flex flex-col items-end gap-1">
      <div className={cn("flex items-center", pending && "opacity-60")} aria-busy={pending}>
        <button
          type="button"
          className={iconButton}
          disabled={pending || !canMoveUp}
          onClick={() => run({ op: "moveModule", moduleKey, direction: "up" })}
          aria-label={`Move module “${title}” up`}
        >
          <ArrowUp className="size-4" strokeWidth={2} aria-hidden />
        </button>
        <button
          type="button"
          className={iconButton}
          disabled={pending || !canMoveDown}
          onClick={() => run({ op: "moveModule", moduleKey, direction: "down" })}
          aria-label={`Move module “${title}” down`}
        >
          <ArrowDown className="size-4" strokeWidth={2} aria-hidden />
        </button>
      </div>
      {error && (
        <p role="alert" className="max-w-56 text-right text-small text-error">
          {error}
        </p>
      )}
    </div>
  );
}

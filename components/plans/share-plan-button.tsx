"use client";

import { Check, Copy, Link2, Link2Off } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";

/**
 * Turns the plan's public read-only link on or off, and copies it. The link shows the syllabus and
 * videos only: no progress, quiz answers or the goal text the learner typed.
 */
export function SharePlanButton({ planKey, initialPath }: { planKey: string; initialPath: string | null }) {
  const [path, setPath] = useState(initialPath);
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function setShared(shared: boolean) {
    setBusy(true);
    setError(null);
    try {
      const response = await fetch(`/api/plans/${planKey}/share`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ shared }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error();
      setPath(data.path ?? null);
      setCopied(false);
    } catch {
      setError("Sharing didn't change. Please try again.");
    }
    setBusy(false);
  }

  async function copy() {
    if (!path) return;
    try {
      await navigator.clipboard.writeText(new URL(path, window.location.origin).toString());
      setCopied(true);
    } catch {
      setError("Copy failed. Select the link and copy it instead.");
    }
  }

  return (
    <div className="flex flex-col gap-2">
      {path ? (
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="tertiary" size="md" onClick={copy} disabled={busy}>
            {copied ? <Check className="size-4" strokeWidth={2} aria-hidden /> : <Copy className="size-4" strokeWidth={2} aria-hidden />}
            {copied ? "Link copied" : "Copy share link"}
          </Button>
          <Button variant="text" size="md" onClick={() => setShared(false)} disabled={busy}>
            <Link2Off className="size-4" strokeWidth={2} aria-hidden />
            Stop sharing
          </Button>
        </div>
      ) : (
        <Button variant="tertiary" size="md" onClick={() => setShared(true)} disabled={busy}>
          <Link2 className="size-4" strokeWidth={2} aria-hidden />
          {busy ? "Sharing…" : "Share plan"}
        </Button>
      )}
      {path && (
        <p className="text-small break-all text-neutral-500">
          Anyone with <a href={path} className="underline underline-offset-2">this link</a> can view the syllabus and videos. Your
          progress stays private.
        </p>
      )}
      {error && (
        <p role="alert" className="text-small text-error">
          {error}
        </p>
      )}
    </div>
  );
}

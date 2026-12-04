"use client";

import { useAuth, useClerk } from "@clerk/nextjs";
import { BookmarkPlus } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button } from "@/components/ui/button";

/** Saves a shared plan into the learner's own plans. Signed-out visitors get Clerk's sign-in first. */
export function CopyPlanButton({ shareId }: { shareId: string }) {
  const { isSignedIn } = useAuth();
  const clerk = useClerk();
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function save() {
    if (!isSignedIn) {
      clerk.openSignIn({ forceRedirectUrl: window.location.href });
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const response = await fetch("/api/plans/copy", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ shareId }),
      });
      const data = await response.json().catch(() => ({}));
      if (response.ok && data.key) {
        router.push(`/plans/${data.key}`);
        return;
      }
      setError(data.error ?? "We couldn't save a copy. Please try again.");
    } catch {
      setError("We couldn't reach Vortex. Check your connection and try again.");
    }
    setBusy(false);
  }

  return (
    <div className="flex flex-col gap-2">
      <Button size="xl" onClick={save} disabled={busy} className="w-full">
        <BookmarkPlus className="size-5" strokeWidth={2} aria-hidden />
        {busy ? "Saving…" : "Save a copy to My Learning"}
      </Button>
      {error && (
        <p role="alert" className="text-small text-error">
          {error}
        </p>
      )}
    </div>
  );
}

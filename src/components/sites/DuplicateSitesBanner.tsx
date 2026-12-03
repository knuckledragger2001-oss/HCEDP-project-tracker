"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { useToast } from "@/components/ui/Toast";

// The "likely duplicates" warning at the top of the Sites page. Dismissing it
// hides it for this user until a new likely duplicate is detected.
export default function DuplicateSitesBanner({
  siteCount,
  groupCount,
}: {
  siteCount: number;
  groupCount: number;
}) {
  const router = useRouter();
  const toast = useToast();
  const [hidden, setHidden] = useState(false);
  const [busy, setBusy] = useState(false);

  async function dismiss() {
    setBusy(true);
    try {
      const res = await fetch("/api/sites/duplicates/acknowledge", { method: "POST" });
      if (!res.ok) throw new Error("Could not dismiss the warning.");
      setHidden(true);
      router.refresh();
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  if (hidden) return null;
  return (
    <div
      role="status"
      className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-amber-300 bg-amber-50 px-4 py-3"
    >
      <Link href="/sites/duplicates" className="group text-sm text-amber-900">
        <span className="font-semibold">
          {siteCount} sites are likely duplicates
        </span>{" "}
        ({groupCount} set{groupCount === 1 ? "" : "s"} of possible matches).{" "}
        <span className="font-semibold underline group-hover:no-underline">
          Review them
        </span>
      </Link>
      <button
        className="text-xs font-medium text-amber-900 underline hover:no-underline disabled:opacity-50"
        onClick={dismiss}
        disabled={busy}
        title="Hide this warning until a new likely duplicate is found"
      >
        Dismiss
      </button>
    </div>
  );
}

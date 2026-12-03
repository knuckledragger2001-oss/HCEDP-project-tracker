import Link from "next/link";
import { requireInternal } from "@/lib/auth/session";
import { duplicateGroups } from "@/lib/sites/duplicates";
import DuplicateReview from "@/components/sites/DuplicateReview";

export const dynamic = "force-dynamic";
export const metadata = { title: "Likely duplicate sites · HCEDP Tracker" };

export default async function DuplicateSitesPage() {
  await requireInternal();
  const groups = await duplicateGroups();

  return (
    <div className="space-y-4">
      <div>
        <Link href="/sites" className="text-xs text-muted hover:text-brand">
          ← Back to Sites
        </Link>
        <h1 className="mt-1 text-lg font-semibold text-foreground">
          Likely duplicate sites
        </h1>
        <p className="text-sm text-muted">
          Sites whose names or addresses look like the same place. For each set,
          merge them into one record or mark them as not duplicates. The most
          complete record is selected to keep by default.
        </p>
      </div>
      <DuplicateReview groups={groups} />
    </div>
  );
}

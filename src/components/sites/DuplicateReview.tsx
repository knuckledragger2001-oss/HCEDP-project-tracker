"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { formatCurrency, formatNumber, REAL_ESTATE_TYPE_LABELS } from "@/lib/format";
import { useToast } from "@/components/ui/Toast";
import { useConfirm } from "@/components/ui/ConfirmDialog";
import type { DuplicateGroupDetail, DuplicateSiteDetail } from "@/lib/sites/duplicates";

const COUNTY_LABELS: Record<string, string> = {
  HAYS: "Hays",
  CALDWELL: "Caldwell",
  TRAVIS: "Travis",
};

// The rows of the side-by-side comparison. `fill` marks fields a merge copies
// onto the kept record when it is blank there; `combine` gives the kept
// record's value after a merge (its own plus the merged sites').
const FIELDS: {
  label: string;
  value: (s: DuplicateSiteDetail) => string | null;
  fill?: boolean;
  combine?: (all: DuplicateSiteDetail[]) => string | null;
}[] = [
  { label: "Community", value: (s) => s.communityName, fill: true },
  { label: "County", value: (s) => (s.county ? COUNTY_LABELS[s.county] ?? s.county : null), fill: true },
  { label: "Address", value: (s) => s.address, fill: true },
  { label: "Acreage", value: (s) => (s.acreage != null ? formatNumber(s.acreage) : null), fill: true },
  { label: "Type", value: (s) => (s.realEstateType ? REAL_ESTATE_TYPE_LABELS[s.realEstateType] ?? s.realEstateType : null), fill: true },
  { label: "Sq ft", value: (s) => (s.squareFeet != null ? formatNumber(s.squareFeet) : null), fill: true },
  { label: "$/sq ft", value: (s) => (s.pricePerSqFt != null ? formatCurrency(s.pricePerSqFt) : null), fill: true },
  { label: "Current MW", value: (s) => (s.currentElectricMw != null ? formatNumber(s.currentElectricMw) : null), fill: true },
  { label: "Projected MW", value: (s) => (s.projectedElectricMw != null ? formatNumber(s.projectedElectricMw) : null), fill: true },
  { label: "Electric", value: (s) => s.electricProviderName, fill: true },
  { label: "Water", value: (s) => s.waterProviderName, fill: true },
  { label: "Sewer", value: (s) => s.sewerProviderName, fill: true },
  { label: "Gas", value: (s) => s.gasProviderName, fill: true },
  { label: "Notes", value: (s) => s.notes },
  {
    label: "Projects",
    value: (s) => (s.projects.length ? s.projects.join(", ") : null),
    combine: (all) => {
      const names = [...new Set(all.flatMap((s) => s.projects))].sort();
      return names.length ? names.join(", ") : null;
    },
  },
  {
    label: "Site visits",
    value: (s) => (s.siteVisitCount ? String(s.siteVisitCount) : null),
    combine: (all) => {
      const n = all.reduce((sum, s) => sum + s.siteVisitCount, 0);
      return n ? String(n) : null;
    },
  },
];

export default function DuplicateReview({
  groups: initialGroups,
}: {
  groups: DuplicateGroupDetail[];
}) {
  const [groups, setGroups] = useState(initialGroups);
  const router = useRouter();

  function done(key: string) {
    setGroups((cur) => cur.filter((g) => g.key !== key));
    router.refresh();
  }

  if (!groups.length) {
    return (
      <div className="card p-6 text-sm text-muted">
        No likely duplicates right now.{" "}
        <Link href="/sites" className="font-medium text-brand underline">
          Back to Sites
        </Link>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <p className="text-sm text-muted">
        {groups.length} set{groups.length === 1 ? "" : "s"} to review
      </p>
      {groups.map((g) => (
        <GroupCard key={g.key} group={g} onDone={() => done(g.key)} />
      ))}
    </div>
  );
}

function GroupCard({
  group,
  onDone,
}: {
  group: DuplicateGroupDetail;
  onDone: () => void;
}) {
  const toast = useToast();
  const confirm = useConfirm();
  const [keepId, setKeepId] = useState(group.sites[0].id);
  const [included, setIncluded] = useState<Set<string>>(
    () => new Set(group.sites.map((s) => s.id)),
  );
  const [busy, setBusy] = useState(false);

  const keeper = group.sites.find((s) => s.id === keepId)!;
  // Merged-away sites, most complete first: the order a merge fills blanks in.
  const donors = group.sites.filter((s) => s.id !== keepId && included.has(s.id));
  const excluded = group.sites.filter((s) => !included.has(s.id));
  const suggestedId = group.sites[0].id;

  function toggle(id: string) {
    if (id === keepId) return;
    setIncluded((cur) => {
      const n = new Set(cur);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });
  }
  function pickKeeper(id: string) {
    setKeepId(id);
    setIncluded((cur) => new Set(cur).add(id));
  }

  async function post(url: string, body: unknown) {
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(json.error ?? "Something went wrong.");
    return json;
  }

  async function merge() {
    if (!donors.length) return;
    const ok = await confirm({
      title: `Merge into "${keeper.name}"?`,
      description: (
        <>
          {donors.length} site{donors.length === 1 ? "" : "s"} (
          {donors.map((d) => `"${d.name}"`).join(", ")}) will be removed from the
          catalog. Their submissions, site visits and won-project links move to{" "}
          &quot;{keeper.name}&quot;, and blank fields on it are filled in from them.
          {excluded.length > 0 &&
            ` Unticked sites stay separate and won't be suggested as duplicates of "${keeper.name}" again.`}
        </>
      ),
      confirmLabel: "Merge sites",
    });
    if (!ok) return;
    setBusy(true);
    try {
      const json = await post("/api/sites/merge", {
        keepId,
        mergeIds: donors.map((d) => d.id),
      });
      for (const ex of excluded) {
        await post("/api/sites/duplicates/ignore", { siteIds: [keepId, ex.id] });
      }
      toast.success(
        `Merged ${donors.length} site${donors.length === 1 ? "" : "s"} into ${json.keepName}. ` +
          `${json.moved} submission${json.moved === 1 ? "" : "s"} moved` +
          (json.dropped ? `, ${json.dropped} combined` : "") +
          (json.fieldsFilled ? `, ${json.fieldsFilled} field${json.fieldsFilled === 1 ? "" : "s"} filled in` : "") +
          ".",
      );
      onDone();
    } catch (e) {
      toast.error((e as Error).message);
      setBusy(false);
    }
  }

  async function ignore() {
    const ok = await confirm({
      title: "Mark these as not duplicates?",
      description:
        "These sites will stay separate and won't be suggested as duplicates of one another again. A new site that looks like one of them will still be flagged.",
      confirmLabel: "Not duplicates",
    });
    if (!ok) return;
    setBusy(true);
    try {
      await post("/api/sites/duplicates/ignore", {
        siteIds: group.sites.map((s) => s.id),
      });
      toast.success("Marked as not duplicates.");
      onDone();
    } catch (e) {
      toast.error((e as Error).message);
      setBusy(false);
    }
  }

  // The kept record's value for a row, or the value a merge would fill in.
  function keeperCell(f: (typeof FIELDS)[number]) {
    const own = f.value(keeper);
    if (f.combine) {
      const all = f.combine([keeper, ...donors]);
      // Flag it only when the merge adds something.
      return { text: all, from: all !== own ? "merged sites" : null };
    }
    if (own || !f.fill) return { text: own, from: null as string | null };
    const donor = donors.find((d) => f.value(d));
    return donor ? { text: f.value(donor), from: donor.name } : { text: null, from: null };
  }

  return (
    <div className="card p-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h3 className="text-sm font-semibold text-foreground">
            {group.sites.length} sites that look like &quot;{group.sites[0].name}&quot;
          </h3>
          <p className="text-xs text-muted">
            {group.sameAddress ? "Same address" : "Similar names"}. Choose the
            record to keep and untick any site that is actually different.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button className="btn-secondary text-xs" onClick={ignore} disabled={busy}>
            Not duplicates
          </button>
          <button
            className="btn-primary text-xs"
            onClick={merge}
            disabled={busy || donors.length === 0}
          >
            {busy
              ? "Working…"
              : `Merge ${donors.length + 1} into "${keeper.name}"`}
          </button>
        </div>
      </div>

      <div className="mt-3 overflow-x-auto">
        <table className="w-full min-w-[560px] text-sm">
          <thead>
            <tr className="align-top text-left">
              <th className="w-28 py-2 pr-3 text-xs font-medium text-muted">Site</th>
              {group.sites.map((s) => {
                const isKeep = s.id === keepId;
                return (
                  <th
                    key={s.id}
                    className={`px-3 py-2 ${isKeep ? "rounded-t-md bg-green-tint" : ""} ${included.has(s.id) ? "" : "opacity-50"}`}
                  >
                    <div className="font-semibold text-foreground">{s.name}</div>
                    <div className="mt-0.5 text-xs font-normal text-muted">
                      {s.completeness} of 14 fields · {s.submissionCount} submission
                      {s.submissionCount === 1 ? "" : "s"}
                    </div>
                    {s.id === suggestedId && (
                      <span className="badge mt-1 bg-brand/10 text-brand">Most complete</span>
                    )}
                    <div className="mt-2 flex flex-col gap-1 text-xs font-normal">
                      <label className="flex items-center gap-1.5">
                        <input
                          type="radio"
                          name={`keep-${group.key}`}
                          checked={isKeep}
                          onChange={() => pickKeeper(s.id)}
                        />
                        Keep this record
                      </label>
                      <label className="flex items-center gap-1.5">
                        <input
                          type="checkbox"
                          checked={included.has(s.id)}
                          disabled={isKeep}
                          onChange={() => toggle(s.id)}
                        />
                        Same site
                      </label>
                    </div>
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody>
            {FIELDS.map((f) => {
              const kc = keeperCell(f);
              return (
                <tr key={f.label} className="border-t border-line align-top">
                  <td className="py-1.5 pr-3 text-xs text-muted">{f.label}</td>
                  {group.sites.map((s) => {
                    const isKeep = s.id === keepId;
                    const text = isKeep ? kc.text : f.value(s);
                    return (
                      <td
                        key={s.id}
                        className={`px-3 py-1.5 ${isKeep ? "bg-green-tint" : ""} ${included.has(s.id) ? "" : "opacity-50"}`}
                      >
                        {text ? (
                          <span
                            className={`whitespace-pre-line ${isKeep && kc.from ? "italic text-muted" : "text-foreground"}`}
                          >
                            {text}
                            {isKeep && kc.from && (
                              <span className="block text-[11px] not-italic text-muted-2">
                                {f.combine
                                  ? "after merge, including the other sites"
                                  : <>filled in from &quot;{kc.from}&quot;</>}
                              </span>
                            )}
                          </span>
                        ) : (
                          <span className="text-muted-2">—</span>
                        )}
                      </td>
                    );
                  })}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}

import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { requireInternalApi } from "@/lib/auth/api";
import { COMPLETENESS_FIELDS, completeness } from "@/lib/sites/duplicateMatch";

export const runtime = "nodejs";

// Merge one or more duplicate sites into a single "keeper". Every submission on
// a merged site is re-pointed at the keeper; a submission that would collide
// with one the keeper already has for the same project (the unique
// [projectId, siteId]) is folded into the keeper's: it keeps the earlier
// submission date, the further-along status and any outcome note. Site visits
// and a project's "won site" follow the merge too, and any field left blank on
// the keeper is filled in from the merged sites (most complete first). The
// merged sites are then soft-deleted, so they vanish from the catalog and
// pickers but the rows survive.
const MergeSchema = z.object({
  keepId: z.string().min(1),
  mergeIds: z.array(z.string().min(1)).min(1),
});

// How far along a submission is, for folding two into one. A decided outcome
// beats an open one; WON beats everything.
const STATUS_RANK: Record<string, number> = {
  SUBMITTED: 0,
  UNDER_REVIEW: 1,
  SHORTLISTED: 2,
  SITE_VISIT: 3,
  WITHDRAWN: 4,
  LOST: 5,
  WON: 6,
};

export async function POST(req: NextRequest) {
  const gate = await requireInternalApi();
  if (gate.error) return gate.error;

  const body = await req.json().catch(() => null);
  const parsed = MergeSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Invalid merge request", details: z.treeifyError(parsed.error) },
      { status: 400 },
    );
  }
  const { keepId } = parsed.data;
  // The keeper can't also be one of the sites being merged away.
  const mergeIds = [...new Set(parsed.data.mergeIds)].filter((id) => id !== keepId);
  if (mergeIds.length === 0) {
    return NextResponse.json(
      { error: "Select at least one other site to merge into the one you keep." },
      { status: 400 },
    );
  }

  const ids = [keepId, ...mergeIds];
  const sites = await prisma.site.findMany({
    where: { id: { in: ids }, deletedAt: null },
  });
  if (sites.length !== ids.length) {
    return NextResponse.json(
      { error: "One or more of the selected sites no longer exists." },
      { status: 404 },
    );
  }

  const keeper = sites.find((s) => s.id === keepId)!;
  // Merged sites, most complete first, so blank keeper fields take the best value.
  const donors = sites
    .filter((s) => s.id !== keepId)
    .sort((a, b) => completeness(b) - completeness(a));

  // Fill every blank field on the keeper from the first donor that has it.
  // Notes from donors are appended rather than lost.
  const fill: Prisma.SiteUncheckedUpdateInput = {};
  const blank = (v: unknown) => v === null || v === undefined || String(v).trim() === "";
  for (const f of COMPLETENESS_FIELDS) {
    if (f === "notes" || !blank(keeper[f])) continue;
    const donor = donors.find((d) => !blank(d[f]));
    if (donor) (fill as Record<string, unknown>)[f] = donor[f];
  }
  const keeperNotes = keeper.notes?.trim() ?? "";
  const noteParts = keeperNotes ? [keeperNotes] : [];
  for (const d of donors) {
    const n = d.notes?.trim();
    if (!n || noteParts.some((p) => p.includes(n))) continue;
    noteParts.push(`From "${d.name}": ${n}`);
  }
  const mergedNotes = noteParts.join("\n\n");
  if (mergedNotes !== keeperNotes) fill.notes = mergedNotes;
  // Ad-hoc attributes: combine, the keeper's values winning on conflicts.
  const attrs = [...donors].reverse().concat(keeper).reduce<Record<string, unknown>>(
    (acc, s) =>
      s.attributes && typeof s.attributes === "object" && !Array.isArray(s.attributes)
        ? { ...acc, ...(s.attributes as Record<string, unknown>) }
        : acc,
    {},
  );
  if (Object.keys(attrs).length && JSON.stringify(attrs) !== JSON.stringify(keeper.attributes)) {
    fill.attributes = attrs as Prisma.InputJsonValue;
  }

  const pendingUpdates = new Map<string, Prisma.SubmissionUpdateInput>();
  const result = await prisma.$transaction(async (tx) => {
    // The keeper's submissions, by project — these define collisions.
    const keepSubs = await tx.submission.findMany({
      where: { siteId: keepId },
      select: { id: true, projectId: true, submissionDate: true, status: true, outcomeNote: true },
    });
    const keepByProject = new Map(keepSubs.map((s) => [s.projectId, s]));

    const mergeSubs = await tx.submission.findMany({
      where: { siteId: { in: mergeIds } },
      select: { id: true, projectId: true, submissionDate: true, status: true, outcomeNote: true },
    });

    const moveIds: string[] = [];
    const dropIds: string[] = [];
    for (const s of mergeSubs) {
      const kept = keepByProject.get(s.projectId);
      if (!kept) {
        moveIds.push(s.id);
        keepByProject.set(s.projectId, s); // guard against two merged sites, same project
        continue;
      }
      // Same project on both: fold this one into the surviving submission.
      dropIds.push(s.id);
      const update: Prisma.SubmissionUpdateInput = {};
      if (s.submissionDate < kept.submissionDate) {
        update.submissionDate = kept.submissionDate = s.submissionDate;
      }
      if ((STATUS_RANK[s.status] ?? 0) > (STATUS_RANK[kept.status] ?? 0)) {
        update.status = kept.status = s.status;
      }
      if (!kept.outcomeNote?.trim() && s.outcomeNote?.trim()) {
        update.outcomeNote = kept.outcomeNote = s.outcomeNote;
      }
      if (Object.keys(update).length) {
        // Deferred: `kept` may itself be a merged submission not yet moved.
        pendingUpdates.set(kept.id, { ...pendingUpdates.get(kept.id), ...update });
      }
    }

    if (dropIds.length) {
      await tx.submission.deleteMany({ where: { id: { in: dropIds } } });
    }
    if (moveIds.length) {
      await tx.submission.updateMany({
        where: { id: { in: moveIds } },
        data: { siteId: keepId },
      });
    }
    for (const [id, data] of pendingUpdates) {
      await tx.submission.update({ where: { id }, data });
    }

    // Site visits and won-site links follow the merge.
    const visits = await tx.siteVisit.updateMany({
      where: { siteId: { in: mergeIds } },
      data: { siteId: keepId },
    });
    await tx.project.updateMany({
      where: { wonSiteId: { in: mergeIds } },
      data: { wonSiteId: keepId },
    });

    if (Object.keys(fill).length) {
      await tx.site.update({ where: { id: keepId }, data: fill });
    }
    await tx.site.updateMany({
      where: { id: { in: mergeIds } },
      data: { deletedAt: new Date() },
    });

    const keep = await tx.site.findUniqueOrThrow({
      where: { id: keepId },
      select: { id: true, name: true, _count: { select: { submissions: true } } },
    });
    return {
      keep,
      moved: moveIds.length,
      dropped: dropIds.length,
      visitsMoved: visits.count,
      fieldsFilled: Object.keys(fill).length,
    };
  });

  return NextResponse.json({
    keepId,
    mergedIds: mergeIds,
    keepName: result.keep.name,
    submissionCount: result.keep._count.submissions,
    moved: result.moved,
    dropped: result.dropped,
    visitsMoved: result.visitsMoved,
    fieldsFilled: result.fieldsFilled,
  });
}

import "server-only";
import { prisma } from "@/lib/prisma";
import {
  completeness,
  findDuplicatePairs,
  groupPairs,
  pairKey,
  type DuplicatePair,
} from "@/lib/sites/duplicateMatch";

// The duplicate check runs live whenever the Sites page or the review page
// loads (this app has no background scheduler), so it always reflects the
// current catalog: a newly added or renamed site is picked up on the next visit.

export interface DuplicateSiteDetail {
  id: string;
  name: string;
  communityName: string | null;
  county: string | null;
  acreage: number | null;
  address: string | null;
  notes: string | null;
  realEstateType: string | null;
  squareFeet: number | null;
  pricePerSqFt: number | null;
  currentElectricMw: number | null;
  projectedElectricMw: number | null;
  electricProviderName: string | null;
  waterProviderName: string | null;
  sewerProviderName: string | null;
  gasProviderName: string | null;
  createdAt: string;
  completeness: number;
  submissionCount: number;
  siteVisitCount: number;
  projects: string[]; // codenames of projects this site was submitted for
}

export interface DuplicateGroupDetail {
  key: string;
  sites: DuplicateSiteDetail[]; // suggested keeper (most complete) first
  sameAddress: boolean;
}

async function loadPairs(): Promise<DuplicatePair[]> {
  const [sites, ignoredRows] = await Promise.all([
    prisma.site.findMany({
      where: { deletedAt: null },
      select: {
        id: true,
        name: true,
        address: true,
        communityId: true,
        county: true,
        community: { select: { name: true } },
      },
    }),
    prisma.siteDuplicateIgnore.findMany({ select: { siteAId: true, siteBId: true } }),
  ]);
  const ignored = new Set(ignoredRows.map((r) => pairKey(r.siteAId, r.siteBId)));
  return findDuplicatePairs(
    sites.map((s) => ({
      id: s.id,
      name: s.name,
      address: s.address,
      communityId: s.communityId,
      communityName: s.community?.name ?? null,
      county: s.county,
    })),
    ignored,
  );
}

// What the Sites page warning needs: how many sites are likely duplicates, and
// whether this user has already dismissed the warning for every current pair.
export async function duplicateSummary(userId: string): Promise<{
  siteCount: number;
  groupCount: number;
  hiddenForUser: boolean;
}> {
  const [pairs, user] = await Promise.all([
    loadPairs(),
    prisma.user.findUnique({
      where: { id: userId },
      select: { siteDuplicateAckPairs: true },
    }),
  ]);
  const groups = groupPairs(pairs);
  const acked = new Set(user?.siteDuplicateAckPairs ?? []);
  return {
    siteCount: groups.reduce((n, g) => n + g.siteIds.length, 0),
    groupCount: groups.length,
    hiddenForUser: pairs.every((p) => acked.has(pairKey(p.a, p.b))),
  };
}

// Dismiss the warning for this user until a new likely duplicate turns up.
export async function acknowledgeDuplicates(userId: string): Promise<void> {
  const pairs = await loadPairs();
  await prisma.user.update({
    where: { id: userId },
    data: { siteDuplicateAckPairs: pairs.map((p) => pairKey(p.a, p.b)) },
  });
}

// Everything the review page shows, one entry per group of likely duplicates.
export async function duplicateGroups(): Promise<DuplicateGroupDetail[]> {
  const groups = groupPairs(await loadPairs());
  if (!groups.length) return [];

  const ids = groups.flatMap((g) => g.siteIds);
  const rows = await prisma.site.findMany({
    where: { id: { in: ids } },
    include: {
      community: { select: { name: true } },
      electricProvider: { select: { name: true } },
      waterProvider: { select: { name: true } },
      sewerProvider: { select: { name: true } },
      gasProvider: { select: { name: true } },
      submissions: { select: { project: { select: { codename: true } } } },
      _count: { select: { siteVisits: true } },
    },
  });
  const byId = new Map(
    rows.map((s): [string, DuplicateSiteDetail] => [
      s.id,
      {
        id: s.id,
        name: s.name,
        communityName: s.community?.name ?? null,
        county: s.county,
        acreage: s.acreage,
        address: s.address,
        notes: s.notes,
        realEstateType: s.realEstateType,
        squareFeet: s.squareFeet,
        pricePerSqFt: s.pricePerSqFt ? Number(s.pricePerSqFt.toString()) : null,
        currentElectricMw: s.currentElectricMw,
        projectedElectricMw: s.projectedElectricMw,
        electricProviderName: s.electricProvider?.name ?? null,
        waterProviderName: s.waterProvider?.name ?? null,
        sewerProviderName: s.sewerProvider?.name ?? null,
        gasProviderName: s.gasProvider?.name ?? null,
        createdAt: s.createdAt.toISOString(),
        completeness: completeness(s),
        submissionCount: s.submissions.length,
        siteVisitCount: s._count.siteVisits,
        projects: [...new Set(s.submissions.map((x) => x.project.codename))].sort(),
      },
    ]),
  );

  return groups
    .map((g) => ({
      key: [...g.siteIds].sort().join("|"),
      sites: g.siteIds
        .map((id) => byId.get(id)!)
        .filter(Boolean)
        .sort(compareKeeper),
      sameAddress: g.pairs.some((p) => p.reason === "address"),
    }))
    .sort((a, b) => a.sites[0].name.localeCompare(b.sites[0].name));
}

// Which record to suggest keeping: the most complete one, then the one with
// the most submissions, then the oldest.
function compareKeeper(a: DuplicateSiteDetail, b: DuplicateSiteDetail): number {
  return (
    b.completeness - a.completeness ||
    b.submissionCount - a.submissionCount ||
    a.createdAt.localeCompare(b.createdAt)
  );
}

// Record "not duplicates" for every pair among these sites.
export async function ignoreDuplicates(
  siteIds: string[],
  userId: string,
): Promise<void> {
  const rows: { siteAId: string; siteBId: string; createdById: string }[] = [];
  const ids = [...new Set(siteIds)];
  for (let i = 0; i < ids.length; i++) {
    for (let j = i + 1; j < ids.length; j++) {
      const [a, b] = ids[i] < ids[j] ? [ids[i], ids[j]] : [ids[j], ids[i]];
      rows.push({ siteAId: a, siteBId: b, createdById: userId });
    }
  }
  if (rows.length) {
    await prisma.siteDuplicateIgnore.createMany({ data: rows, skipDuplicates: true });
  }
}

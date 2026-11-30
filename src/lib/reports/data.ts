import { prisma } from "@/lib/prisma";
import type { Prisma } from "@prisma/client";
import { leadSourceLabel } from "@/lib/format";
import { describeLocation } from "@/lib/location/normalize";

// County roll-up. A county's activity is every submitted site that carries that
// county on the Site record itself. County and city are set independently when a
// site is entered (a site can have both, either, or neither), so reporting rolls
// up by exactly what was designated — a city is NOT auto-mapped to a county.
export const COUNTY_LABELS: Record<string, string> = {
  HAYS: "Hays County",
  CALDWELL: "Caldwell County",
  TRAVIS: "Travis County",
};

// Shown on every county-filtered report (screen, PDF and Excel), because a site
// whose County field is blank silently drops out of county reporting.
export const COUNTY_REPORT_NOTE =
  "County reports include only sites with the County field filled in on the Sites page. Sites with a blank County field are not counted.";

// A county is the primary region when it is chosen without a specific
// community. The community-grouped reports then collapse into a single
// county-level group instead of listing each community separately.
function isCountyRollup(f: ReportFilters): boolean {
  return !!f.county && !f.communityId;
}

// How to order projects within a group in the exportable reports.
export type ReportSort = "date" | "status" | "name";

// Filters shared by the reports. All optional; absent = no constraint.
export interface ReportFilters {
  communityId?: string | null;
  county?: string | null; // "HAYS" | "CALDWELL" | "TRAVIS"
  from?: Date | null; // inclusive lower bound on submissionDate
  to?: Date | null; // inclusive upper bound on submissionDate
  naicsCode?: string | null;
  stage?: string | null; // PipelineStage value
  electricProviderId?: string | null;
  waterProviderId?: string | null;
  sort?: ReportSort | null;
}

export interface ReportFilterLabels {
  community: string;
  county: string;
  period: string;
  naics: string;
  stage: string;
  electricProvider?: string;
  waterProvider?: string;
  // Reminder that blank-County sites are excluded. Set only when a county is
  // selected.
  countyNote?: string;
}

// Build the Prisma `where` for Submission rows that satisfy the filters.
function submissionWhere(f: ReportFilters): Prisma.SubmissionWhereInput {
  const where: Prisma.SubmissionWhereInput = {};

  if (f.from || f.to) {
    where.submissionDate = {};
    if (f.from) where.submissionDate.gte = f.from;
    if (f.to) where.submissionDate.lte = f.to;
  }
  const siteWhere: Prisma.SiteWhereInput = {};
  if (f.communityId) siteWhere.communityId = f.communityId;
  if (f.county) {
    // Roll up strictly by the site's own county designation — no city→county
    // inference. Sites are tagged with a county at input when it applies.
    siteWhere.county = f.county as Prisma.SiteWhereInput["county"];
  }
  if (f.electricProviderId) siteWhere.electricProviderId = f.electricProviderId;
  if (f.waterProviderId) siteWhere.waterProviderId = f.waterProviderId;
  if (Object.keys(siteWhere).length > 0) where.site = siteWhere;

  // Archived projects are excluded from all reporting.
  const projectWhere: Prisma.ProjectWhereInput = { archivedAt: null, deletedAt: null };
  if (f.naicsCode) projectWhere.naicsCode = f.naicsCode;
  if (f.stage) projectWhere.stage = f.stage as Prisma.ProjectWhereInput["stage"];
  where.project = projectWhere;

  return where;
}

// Human-readable echo of the applied filters, for report headers.
export async function describeFilters(
  f: ReportFilters,
): Promise<ReportFilterLabels> {
  let community = "All communities";
  if (f.communityId) {
    const c = await prisma.community.findUnique({
      where: { id: f.communityId },
      select: { name: true },
    });
    community = c?.name ?? "Unknown community";
  }

  const county = f.county ? COUNTY_LABELS[f.county] ?? f.county : "All counties";

  let period = "All dates";
  const fmt = (d: Date) => d.toISOString().slice(0, 10);
  if (f.from && f.to) period = `${fmt(f.from)} – ${fmt(f.to)}`;
  else if (f.from) period = `From ${fmt(f.from)}`;
  else if (f.to) period = `Through ${fmt(f.to)}`;

  const providerName = async (id: string | null | undefined) => {
    if (!id) return undefined;
    const p = await prisma.utilityProvider.findUnique({
      where: { id },
      select: { name: true },
    });
    return p?.name ?? "Unknown provider";
  };

  return {
    community,
    county,
    period,
    naics: f.naicsCode ? f.naicsCode : "All",
    stage: f.stage ? f.stage.replace(/_/g, " ") : "All",
    electricProvider: await providerName(f.electricProviderId),
    waterProvider: await providerName(f.waterProviderId),
    countyNote: f.county ? COUNTY_REPORT_NOTE : undefined,
  };
}

// ---------------------------------------------------------------------------
// Report 1 — City Activity
// Projects that submitted at least one site in a community, grouped by
// community then by project, with the submitted sites listed under each.
// ---------------------------------------------------------------------------

export interface CityActivitySite {
  siteName: string;
  acreage: number | null;
  submissionDate: string; // ISO
  status: string;
  outcomeNote: string | null;
}
export interface CityActivityProject {
  projectId: string;
  codename: string;
  stage: string;
  naicsCode: string | null;
  industryDescription: string | null;
  // "Active date" — when we received the RFI (project-level).
  rfiReceivedDate: string | null;
  capexTotal: number | null;
  jobs: number | null;
  avgWage: number | null;
  sites: CityActivitySite[];
}

// Order projects within a group per the requested sort (default: codename).
function sortProjects(projects: CityActivityProject[], sort?: ReportSort | null) {
  const stageRank = (s: string) => {
    const i = STAGE_ORDER.indexOf(s);
    return i === -1 ? STAGE_ORDER.length : i;
  };
  const byName = (a: CityActivityProject, b: CityActivityProject) =>
    a.codename.localeCompare(b.codename);
  if (sort === "name") return projects.sort(byName);
  if (sort === "status")
    return projects.sort(
      (a, b) => stageRank(a.stage) - stageRank(b.stage) || byName(a, b),
    );
  if (sort === "date")
    return projects.sort((a, b) => {
      const at = a.rfiReceivedDate ? Date.parse(a.rfiReceivedDate) : 0;
      const bt = b.rfiReceivedDate ? Date.parse(b.rfiReceivedDate) : 0;
      return bt - at || byName(a, b); // most recent first
    });
  return projects;
}

// Stage progression order, for the "status" sort.
const STAGE_ORDER = [
  "RFI_RECEIVED",
  "PENDING_INFORMATION",
  "RFI_SUBMITTED",
  "SHORTLISTED",
  "SITE_VISIT",
  "IN_NEGOTIATIONS",
  "WON",
  "LOST",
  "NO_SUBMISSION",
];

// Prisma Decimal | null -> number | null.
function dec(v: { toString(): string } | null | undefined): number | null {
  return v == null ? null : Number(v.toString());
}
export interface CityActivityCommunity {
  communityId: string;
  communityName: string;
  projectCount: number;
  submissionCount: number;
  projects: CityActivityProject[];
}
export interface CityActivityReport {
  kind: "city-activity";
  // "county" when a county was chosen as the primary region: `communities`
  // then holds a single entry for the whole county.
  groupBy: "community" | "county";
  filters: ReportFilterLabels;
  communities: CityActivityCommunity[];
  totals: { communities: number; projects: number; submissions: number };
}

export async function cityActivityReport(
  f: ReportFilters,
): Promise<CityActivityReport> {
  const submissions = await prisma.submission.findMany({
    where: submissionWhere(f),
    orderBy: [
      { site: { community: { order: "asc" } } },
      { project: { codename: "asc" } },
      { submissionDate: "desc" },
    ],
    include: {
      project: {
        select: {
          id: true,
          codename: true,
          stage: true,
          naicsCode: true,
          industryDescription: true,
          rfiReceivedDate: true,
          capexTotal: true,
          jobs: true,
          avgWage: true,
          wonSiteId: true,
        },
      },
      site: {
        select: {
          name: true,
          acreage: true,
          community: { select: { id: true, name: true, order: true } },
        },
      },
    },
  });

  const rollup = isCountyRollup(f);
  const countyGroup = rollup
    ? {
        id: `county:${f.county}`,
        order: 0,
        name: COUNTY_LABELS[f.county!] ?? f.county!,
      }
    : null;

  // community (or the single county group) -> project -> sites
  const communities = new Map<
    string,
    {
      order: number;
      name: string;
      projects: Map<string, CityActivityProject>;
      submissionCount: number;
    }
  >();

  for (const s of submissions) {
    // A won project rolls up under a single community: only its chosen site.
    if (
      s.project.stage === "WON" &&
      s.project.wonSiteId &&
      s.siteId !== s.project.wonSiteId
    ) {
      continue;
    }

    // Sites outside any city's limits have no community — bucket them together.
    const c = countyGroup ??
      s.site.community ?? { id: "__none", order: 9999, name: "Outside city limits" };
    let cEntry = communities.get(c.id);
    if (!cEntry) {
      cEntry = {
        order: c.order,
        name: c.name,
        projects: new Map(),
        submissionCount: 0,
      };
      communities.set(c.id, cEntry);
    }
    cEntry.submissionCount += 1;

    let pEntry = cEntry.projects.get(s.project.id);
    if (!pEntry) {
      pEntry = {
        projectId: s.project.id,
        codename: s.project.codename,
        stage: s.project.stage,
        naicsCode: s.project.naicsCode,
        industryDescription: s.project.industryDescription,
        rfiReceivedDate: s.project.rfiReceivedDate?.toISOString() ?? null,
        capexTotal: dec(s.project.capexTotal),
        jobs: s.project.jobs,
        avgWage: dec(s.project.avgWage),
        sites: [],
      };
      cEntry.projects.set(s.project.id, pEntry);
    }
    pEntry.sites.push({
      siteName: s.site.name,
      acreage: s.site.acreage,
      submissionDate: s.submissionDate.toISOString(),
      status: s.status,
      outcomeNote: s.outcomeNote,
    });
  }

  const communityRows: CityActivityCommunity[] = [...communities.entries()]
    .sort((a, b) => a[1].order - b[1].order)
    .map(([id, c]) => ({
      communityId: id,
      communityName: c.name,
      projectCount: c.projects.size,
      submissionCount: c.submissionCount,
      // Rows arrive in community order; in a county roll-up that order means
      // nothing, so default to alphabetical.
      projects: sortProjects(
        [...c.projects.values()],
        f.sort ?? (rollup ? "name" : null),
      ),
    }));

  return {
    kind: "city-activity",
    groupBy: rollup ? "county" : "community",
    filters: await describeFilters(f),
    communities: communityRows,
    totals: {
      communities: communityRows.length,
      projects: communityRows.reduce((n, c) => n + c.projectCount, 0),
      submissions: submissions.length,
    },
  };
}

// ---------------------------------------------------------------------------
// Report — Provider Activity
// Same shape as City Activity but grouped by the submitted site's utility
// provider (electric or water) instead of community. Sites with no provider in
// the chosen dimension fall under an "Unassigned" group.
// ---------------------------------------------------------------------------

export interface ProviderActivityGroup {
  providerId: string | null;
  providerName: string;
  projectCount: number;
  submissionCount: number;
  projects: CityActivityProject[];
}
export interface ProviderActivityReport {
  kind: "provider-activity";
  dimension: "electric" | "water";
  filters: ReportFilterLabels;
  groups: ProviderActivityGroup[];
  totals: { providers: number; projects: number; submissions: number };
}

export async function providerActivityReport(
  f: ReportFilters,
  dimension: "electric" | "water",
): Promise<ProviderActivityReport> {
  const submissions = await prisma.submission.findMany({
    where: submissionWhere(f),
    orderBy: [{ project: { codename: "asc" } }, { submissionDate: "desc" }],
    include: {
      project: {
        select: {
          id: true,
          codename: true,
          stage: true,
          naicsCode: true,
          industryDescription: true,
          rfiReceivedDate: true,
          capexTotal: true,
          jobs: true,
          avgWage: true,
        },
      },
      site: {
        select: {
          name: true,
          acreage: true,
          electricProvider: { select: { id: true, name: true } },
          waterProvider: { select: { id: true, name: true } },
        },
      },
    },
  });

  const groups = new Map<
    string,
    { name: string; projects: Map<string, CityActivityProject>; submissionCount: number }
  >();

  for (const s of submissions) {
    const provider =
      dimension === "electric" ? s.site.electricProvider : s.site.waterProvider;
    const key = provider?.id ?? "__none__";
    const name =
      provider?.name ?? `(No ${dimension} provider)`;

    let g = groups.get(key);
    if (!g) {
      g = { name, projects: new Map(), submissionCount: 0 };
      groups.set(key, g);
    }
    g.submissionCount += 1;

    let p = g.projects.get(s.project.id);
    if (!p) {
      p = {
        projectId: s.project.id,
        codename: s.project.codename,
        stage: s.project.stage,
        naicsCode: s.project.naicsCode,
        industryDescription: s.project.industryDescription,
        rfiReceivedDate: s.project.rfiReceivedDate?.toISOString() ?? null,
        capexTotal: dec(s.project.capexTotal),
        jobs: s.project.jobs,
        avgWage: dec(s.project.avgWage),
        sites: [],
      };
      g.projects.set(s.project.id, p);
    }
    p.sites.push({
      siteName: s.site.name,
      acreage: s.site.acreage,
      submissionDate: s.submissionDate.toISOString(),
      status: s.status,
      outcomeNote: s.outcomeNote,
    });
  }

  // Real providers first (alphabetical), Unassigned last.
  const groupRows: ProviderActivityGroup[] = [...groups.entries()]
    .sort((a, b) => {
      if (a[0] === "__none__") return 1;
      if (b[0] === "__none__") return -1;
      return a[1].name.localeCompare(b[1].name);
    })
    .map(([key, g]) => ({
      providerId: key === "__none__" ? null : key,
      providerName: g.name,
      projectCount: g.projects.size,
      submissionCount: g.submissionCount,
      projects: [...g.projects.values()],
    }));

  return {
    kind: "provider-activity",
    dimension,
    filters: await describeFilters(f),
    groups: groupRows,
    totals: {
      providers: groupRows.length,
      projects: groupRows.reduce((n, g) => n + g.projectCount, 0),
      submissions: submissions.length,
    },
  };
}

// ---------------------------------------------------------------------------
// Report 2 — Quarterly Submission Summary
// Per-community counts: submissions, distinct projects, and win/loss outcomes.
// ---------------------------------------------------------------------------

export interface QuarterlyRow {
  communityId: string;
  communityName: string;
  submissions: number;
  projects: number;
  won: number;
  lost: number;
  active: number; // neither won nor lost
}
export interface QuarterlyReport {
  kind: "quarterly-summary";
  // "county" when a county was chosen as the primary region: `rows` then holds
  // a single row for the whole county.
  groupBy: "community" | "county";
  filters: ReportFilterLabels;
  rows: QuarterlyRow[];
  totals: Omit<QuarterlyRow, "communityId" | "communityName">;
}

const WON_STATUSES = new Set(["WON"]);
const LOST_STATUSES = new Set(["LOST", "WITHDRAWN"]);

export async function quarterlySummaryReport(
  f: ReportFilters,
): Promise<QuarterlyReport> {
  const submissions = await prisma.submission.findMany({
    where: submissionWhere(f),
    include: {
      site: {
        select: {
          community: { select: { id: true, name: true, order: true } },
        },
      },
    },
  });

  const rollup = isCountyRollup(f);
  const countyGroup = rollup
    ? {
        id: `county:${f.county}`,
        order: 0,
        name: COUNTY_LABELS[f.county!] ?? f.county!,
      }
    : null;

  const map = new Map<
    string,
    {
      order: number;
      name: string;
      submissions: number;
      projects: Set<string>;
      won: number;
      lost: number;
      active: number;
    }
  >();

  for (const s of submissions) {
    // Sites outside any city's limits have no community — bucket them together.
    const c = countyGroup ??
      s.site.community ?? { id: "__none", order: 9999, name: "Outside city limits" };
    let entry = map.get(c.id);
    if (!entry) {
      entry = {
        order: c.order,
        name: c.name,
        submissions: 0,
        projects: new Set(),
        won: 0,
        lost: 0,
        active: 0,
      };
      map.set(c.id, entry);
    }
    entry.submissions += 1;
    entry.projects.add(s.projectId);
    if (WON_STATUSES.has(s.status)) entry.won += 1;
    else if (LOST_STATUSES.has(s.status)) entry.lost += 1;
    else entry.active += 1;
  }

  const rows: QuarterlyRow[] = [...map.entries()]
    .sort((a, b) => a[1].order - b[1].order)
    .map(([id, e]) => ({
      communityId: id,
      communityName: e.name,
      submissions: e.submissions,
      projects: e.projects.size,
      won: e.won,
      lost: e.lost,
      active: e.active,
    }));

  const totals = rows.reduce(
    (acc, r) => ({
      submissions: acc.submissions + r.submissions,
      projects: acc.projects + r.projects,
      won: acc.won + r.won,
      lost: acc.lost + r.lost,
      active: acc.active + r.active,
    }),
    { submissions: 0, projects: 0, won: 0, lost: 0, active: 0 },
  );

  return {
    kind: "quarterly-summary",
    groupBy: rollup ? "county" : "community",
    filters: await describeFilters(f),
    rows,
    totals,
  };
}

// ---------------------------------------------------------------------------
// Report 4 — Site Visit Activity
// Projects that had one or more site visits within the date range, with the
// visit dates and notes. The date filter applies to the visit date.
// ---------------------------------------------------------------------------

export interface SiteVisitEntry {
  date: string; // ISO
  note: string | null;
}
export interface SiteVisitRow {
  projectId: string;
  codename: string;
  stage: string;
  naicsCode: string | null;
  industryDescription: string | null;
  companyLocation: string | null;
  visits: SiteVisitEntry[];
}
export interface SiteVisitReport {
  kind: "site-visits";
  filters: ReportFilterLabels;
  rows: SiteVisitRow[];
  totals: { projects: number; visits: number };
}

export async function siteVisitReport(
  f: ReportFilters,
): Promise<SiteVisitReport> {
  // Date filter applies to the visit date.
  const visitWhere: Prisma.SiteVisitWhereInput = {};
  if (f.from || f.to) {
    visitWhere.visitDate = {};
    if (f.from) visitWhere.visitDate.gte = f.from;
    if (f.to) visitWhere.visitDate.lte = f.to;
  }

  const projectWhere: Prisma.ProjectWhereInput = {
    archivedAt: null,
    deletedAt: null,
    siteVisits: { some: visitWhere },
  };
  if (f.naicsCode) projectWhere.naicsCode = f.naicsCode;
  if (f.stage) projectWhere.stage = f.stage as Prisma.ProjectWhereInput["stage"];

  const projects = await prisma.project.findMany({
    where: projectWhere,
    orderBy: { codename: "asc" },
    select: {
      id: true,
      codename: true,
      stage: true,
      naicsCode: true,
      industryDescription: true,
      companyLocationRaw: true,
      companyState: true,
      companyCountry: true,
      siteVisits: {
        where: visitWhere,
        orderBy: { visitDate: "asc" },
        select: { visitDate: true, note: true },
      },
    },
  });

  const rows: SiteVisitRow[] = projects.map((p) => ({
    projectId: p.id,
    codename: p.codename,
    stage: p.stage,
    naicsCode: p.naicsCode,
    industryDescription: p.industryDescription,
    companyLocation:
      p.companyLocationRaw ??
      (describeLocation({
        city: null,
        state: p.companyState,
        country: p.companyCountry,
      }) ||
        null),
    visits: p.siteVisits.map((v) => ({
      date: v.visitDate.toISOString(),
      note: v.note,
    })),
  }));

  return {
    kind: "site-visits",
    filters: await describeFilters(f),
    rows,
    totals: {
      projects: rows.length,
      visits: rows.reduce((n, r) => n + r.visits.length, 0),
    },
  };
}

// Parse query-string filters into a typed ReportFilters.
export function parseFilters(params: URLSearchParams): ReportFilters {
  const communityId = params.get("communityId");
  const countyRaw = params.get("county");
  const county =
    countyRaw && countyRaw in COUNTY_LABELS
      ? countyRaw
      : null;
  const naicsCode = params.get("naics");
  const stage = params.get("stage");
  const electricProviderId = params.get("electricProviderId");
  const waterProviderId = params.get("waterProviderId");
  const sortRaw = params.get("sort");
  const sort: ReportSort | null =
    sortRaw === "date" || sortRaw === "status" || sortRaw === "name"
      ? sortRaw
      : null;
  const fromStr = params.get("from");
  const toStr = params.get("to");
  const quarter = params.get("quarter"); // format: YYYY-Qn

  let from: Date | null = fromStr ? new Date(fromStr) : null;
  let to: Date | null = toStr ? new Date(toStr) : null;

  if (quarter) {
    const m = /^(\d{4})-Q([1-4])$/.exec(quarter);
    if (m) {
      const year = Number(m[1]);
      const q = Number(m[2]);
      const startMonth = (q - 1) * 3;
      from = new Date(Date.UTC(year, startMonth, 1));
      to = new Date(Date.UTC(year, startMonth + 3, 0, 23, 59, 59, 999));
    }
  }
  // Make `to` inclusive of the whole day when only a date was given.
  if (to && toStr && !quarter) {
    to = new Date(`${toStr}T23:59:59.999Z`);
  }

  return {
    communityId: communityId || null,
    county,
    naicsCode: naicsCode || null,
    stage: stage || null,
    electricProviderId: electricProviderId || null,
    waterProviderId: waterProviderId || null,
    sort,
    from: from && !isNaN(from.getTime()) ? from : null,
    to: to && !isNaN(to.getTime()) ? to : null,
  };
}

// ---------------------------------------------------------------------------
// Report 3 — Lead Source Summary
// Project-level performance grouped by lead source: win rate, average time
// from RFI receipt to response submission, and rolled-up scale (jobs, acreage,
// distinct industries). Date filter applies to rfiReceivedDate.
// ---------------------------------------------------------------------------

export interface LeadSourceRow {
  leadSource: string;
  leadSourceLabel: string;
  projects: number;
  won: number;
  lost: number;
  active: number;
  successRate: number | null; // won / decided (won+lost), as a fraction 0..1
  avgDaysToSubmit: number | null;
  peakJobs: number;
  avgAcreage: number | null;
  industries: number;
}
export interface LeadSourceReport {
  kind: "lead-source";
  filters: ReportFilterLabels;
  rows: LeadSourceRow[];
  totals: {
    projects: number;
    won: number;
    lost: number;
    active: number;
    peakJobs: number;
  };
}

export async function leadSourceReport(
  f: ReportFilters,
): Promise<LeadSourceReport> {
  const where: Prisma.ProjectWhereInput = { archivedAt: null, deletedAt: null };
  if (f.naicsCode) where.naicsCode = f.naicsCode;
  if (f.stage) where.stage = f.stage as Prisma.ProjectWhereInput["stage"];
  if (f.from || f.to) {
    where.rfiReceivedDate = {};
    if (f.from) where.rfiReceivedDate.gte = f.from;
    if (f.to) where.rfiReceivedDate.lte = f.to;
  }

  const projects = await prisma.project.findMany({
    where,
    select: {
      leadSource: true,
      stage: true,
      naicsCode: true,
      minAcreage: true,
      rfiReceivedDate: true,
      responseSubmittedDate: true,
      jobs: true,
    },
  });

  type Acc = {
    projects: number;
    won: number;
    lost: number;
    active: number;
    daysSum: number;
    daysCount: number;
    peakJobs: number;
    acreageSum: number;
    acreageCount: number;
    industries: Set<string>;
  };
  const map = new Map<string, Acc>();
  const get = (k: string): Acc => {
    let a = map.get(k);
    if (!a) {
      a = {
        projects: 0,
        won: 0,
        lost: 0,
        active: 0,
        daysSum: 0,
        daysCount: 0,
        peakJobs: 0,
        acreageSum: 0,
        acreageCount: 0,
        industries: new Set(),
      };
      map.set(k, a);
    }
    return a;
  };

  for (const p of projects) {
    const a = get(p.leadSource);
    a.projects += 1;
    if (p.stage === "WON") a.won += 1;
    else if (p.stage === "LOST") a.lost += 1;
    else a.active += 1;

    if (p.rfiReceivedDate && p.responseSubmittedDate) {
      const days =
        (p.responseSubmittedDate.getTime() - p.rfiReceivedDate.getTime()) /
        86_400_000;
      if (days >= 0) {
        a.daysSum += days;
        a.daysCount += 1;
      }
    }
    a.peakJobs += p.jobs ?? 0;
    if (p.minAcreage != null) {
      a.acreageSum += p.minAcreage;
      a.acreageCount += 1;
    }
    if (p.naicsCode) a.industries.add(p.naicsCode);
  }

  const rows: LeadSourceRow[] = [...map.entries()]
    .map(([leadSource, a]) => {
      const decided = a.won + a.lost;
      return {
        leadSource,
        leadSourceLabel: leadSourceLabel(leadSource),
        projects: a.projects,
        won: a.won,
        lost: a.lost,
        active: a.active,
        successRate: decided > 0 ? a.won / decided : null,
        avgDaysToSubmit: a.daysCount > 0 ? a.daysSum / a.daysCount : null,
        peakJobs: a.peakJobs,
        avgAcreage: a.acreageCount > 0 ? a.acreageSum / a.acreageCount : null,
        industries: a.industries.size,
      };
    })
    .sort((x, y) => y.projects - x.projects);

  const totals = rows.reduce(
    (acc, r) => ({
      projects: acc.projects + r.projects,
      won: acc.won + r.won,
      lost: acc.lost + r.lost,
      active: acc.active + r.active,
      peakJobs: acc.peakJobs + r.peakJobs,
    }),
    { projects: 0, won: 0, lost: 0, active: 0, peakJobs: 0 },
  );

  return {
    kind: "lead-source",
    filters: await describeFilters(f),
    rows,
    totals,
  };
}

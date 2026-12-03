// Rough duplicate detection for the Sites catalog. Pure functions only (no
// database), so the matching rules are easy to reason about and test.
//
// Two sites are flagged as a likely duplicate when:
//   - their addresses normalize to the same text, or
//   - their names say the same thing once the noise is stripped out: case,
//     punctuation, the site's own city/county names ("San Marcos Shallow Bay"
//     vs "Shallow Bay"), and filler like "site", "tract" or "the".
// Names are compared two ways and either can trigger a match: every
// distinctive word in the shorter name also appears in the longer one
// (tolerating a one-letter typo in longer words), or the names are nearly
// identical letter for letter. Sites in two different named communities, or
// whose names carry different numbers ("Phase 1" vs "Phase 2"), need a much
// closer match. This is deliberately rough: staff review every suggestion
// before anything is merged.

export interface MatchableSite {
  id: string;
  name: string;
  address: string | null;
  communityId: string | null;
  communityName: string | null;
  county: string | null;
}

export interface DuplicatePair {
  a: string;
  b: string;
  reason: "address" | "name";
}

export interface DuplicateGroup {
  siteIds: string[];
  pairs: DuplicatePair[];
}

// Stable key for an unordered pair of site ids.
export function pairKey(a: string, b: string): string {
  return a < b ? `${a}|${b}` : `${b}|${a}`;
}

// Words that carry no identity on their own. Dropped before comparing names.
const FILLER = new Set([
  "the", "a", "an", "of", "at", "on", "in", "and",
  "site", "sites", "tract", "tracts", "property", "parcel", "land", "lot",
  "acres", "acre", "ac", "tx", "texas", "city", "county", "co",
]);

// Common in many different sites' names, so sharing only these proves nothing.
// They still count toward the letter-by-letter comparison.
const GENERIC = new Set([
  "industrial", "business", "commerce", "commercial", "park", "center",
  "centre", "tech", "technology", "logistics", "distribution", "corporate",
  "development", "district", "campus", "ranch", "farm", "road", "rd", "highway",
  "hwy", "north", "south", "east", "west", "n", "s", "e", "w",
]);

function words(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/(\d)\s*(ac|acres?)\b/g, "$1") // "150ac" -> "150"
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .split(/\s+/)
    .filter(Boolean);
}

const COUNTY_WORDS: Record<string, string[]> = {
  HAYS: ["hays"],
  CALDWELL: ["caldwell"],
  TRAVIS: ["travis"],
};

// The comparable words of a site's name: lowercased, punctuation gone, filler
// and the site's own place names removed. Falls back to the raw words if
// stripping would leave nothing.
export function nameTokens(site: MatchableSite): string[] {
  const raw = words(site.name);
  const place = new Set<string>([
    ...(site.communityName ? words(site.communityName) : []),
    ...(site.county ? COUNTY_WORDS[site.county] ?? [] : []),
  ]);
  const kept = raw.filter((w) => !FILLER.has(w) && !place.has(w));
  return kept.length ? kept : raw;
}

export function normalizeAddress(address: string | null): string | null {
  if (!address) return null;
  const abbrev: Record<string, string> = {
    street: "st", avenue: "ave", road: "rd", drive: "dr", highway: "hwy",
    boulevard: "blvd", lane: "ln", parkway: "pkwy", suite: "ste",
    north: "n", south: "s", east: "e", west: "w", texas: "tx",
  };
  const w = words(address).map((x) => abbrev[x] ?? x);
  // An address needs a number and a street word to be worth matching on.
  if (w.length < 2 || !w.some((x) => /\d/.test(x))) return null;
  return w.join(" ");
}

// Levenshtein distance, capped: returns early once it exceeds `max`.
function editDistance(a: string, b: string, max: number): number {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    let rowMin = i;
    for (let j = 1; j <= b.length; j++) {
      const v = Math.min(
        prev[j] + 1,
        cur[j - 1] + 1,
        prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1),
      );
      cur.push(v);
      if (v < rowMin) rowMin = v;
    }
    if (rowMin > max) return max + 1;
    prev = cur;
  }
  return prev[b.length];
}

function sameWord(a: string, b: string): boolean {
  if (a === b) return true;
  // Allow a one-letter typo in longer words ("shallow"/"shalow"), and plurals.
  if (a.length >= 5 && b.length >= 5) return editDistance(a, b, 1) <= 1;
  return a + "s" === b || b + "s" === a;
}

// Dice coefficient over letter pairs of the joined name (0..1).
function letterSimilarity(a: string, b: string): number {
  const grams = (s: string) => {
    const m = new Map<string, number>();
    for (let i = 0; i < s.length - 1; i++) {
      const g = s.slice(i, i + 2);
      m.set(g, (m.get(g) ?? 0) + 1);
    }
    return m;
  };
  if (a === b) return 1;
  if (a.length < 2 || b.length < 2) return 0;
  const ga = grams(a);
  const gb = grams(b);
  let overlap = 0;
  for (const [g, n] of ga) overlap += Math.min(n, gb.get(g) ?? 0);
  return (2 * overlap) / (a.length - 1 + (b.length - 1));
}

const isNumber = (w: string) => /^\d+$/.test(w);

export function namesMatch(a: MatchableSite, b: MatchableSite): boolean {
  const ta = nameTokens(a);
  const tb = nameTokens(b);

  // Different numbers in both names usually mean different phases or tracts.
  const na = ta.filter(isNumber);
  const nb = tb.filter(isNumber);
  const numbersConflict =
    na.length > 0 && nb.length > 0 && !na.some((n) => nb.includes(n));

  // Two different named communities: only a near-exact name counts.
  const differentCommunities =
    !!a.communityId && !!b.communityId && a.communityId !== b.communityId;
  const strict = numbersConflict || differentCommunities;

  // Distinctive words: not generic, not numbers, at least 3 letters. A name
  // made only of generic words ("Business Park" once "Kyle" is stripped) says
  // nothing about which site it is, so it never matches on spelling alone.
  const distinct = (t: string[]) =>
    t.filter((w) => !GENERIC.has(w) && !isNumber(w) && w.length >= 3);
  const da = distinct(ta);
  const db = distinct(tb);
  if (!da.length || !db.length) return false;

  const letters = letterSimilarity(ta.join(""), tb.join(""));
  if (letters >= (strict ? 0.95 : 0.85)) return true;
  if (strict) return false;
  const [short, long] = da.length <= db.length ? [da, db] : [db, da];
  const contained = short.every((w) => long.some((x) => sameWord(w, x)));
  // Require enough shared substance that one common word can't trigger it.
  const sharedLetters = short.join("").length;
  return contained && (short.length >= 2 || sharedLetters >= 6);
}

// Every likely-duplicate pair among the sites, minus pairs staff have already
// marked "not duplicates" (by pairKey).
export function findDuplicatePairs(
  sites: MatchableSite[],
  ignored: Set<string> = new Set(),
): DuplicatePair[] {
  const addr = sites.map((s) => normalizeAddress(s.address));
  const pairs: DuplicatePair[] = [];
  for (let i = 0; i < sites.length; i++) {
    for (let j = i + 1; j < sites.length; j++) {
      const a = sites[i];
      const b = sites[j];
      if (ignored.has(pairKey(a.id, b.id))) continue;
      if (addr[i] && addr[i] === addr[j]) {
        pairs.push({ a: a.id, b: b.id, reason: "address" });
      } else if (namesMatch(a, b)) {
        pairs.push({ a: a.id, b: b.id, reason: "name" });
      }
    }
  }
  return pairs;
}

// Join pairs that share a site into groups (A~B and B~C -> one group A,B,C).
export function groupPairs(pairs: DuplicatePair[]): DuplicateGroup[] {
  const parent = new Map<string, string>();
  const find = (x: string): string => {
    let r = x;
    while (parent.get(r) !== r) r = parent.get(r)!;
    parent.set(x, r);
    return r;
  };
  for (const p of pairs) {
    for (const id of [p.a, p.b]) if (!parent.has(id)) parent.set(id, id);
    parent.set(find(p.a), find(p.b));
  }
  const groups = new Map<string, DuplicateGroup>();
  for (const p of pairs) {
    const root = find(p.a);
    let g = groups.get(root);
    if (!g) {
      g = { siteIds: [], pairs: [] };
      groups.set(root, g);
    }
    g.pairs.push(p);
    for (const id of [p.a, p.b]) if (!g.siteIds.includes(id)) g.siteIds.push(id);
  }
  return [...groups.values()];
}

// Fields that make a site record "complete". Used to suggest which record to
// keep, and listed on the review page.
export const COMPLETENESS_FIELDS = [
  "communityId",
  "county",
  "acreage",
  "address",
  "notes",
  "realEstateType",
  "squareFeet",
  "pricePerSqFt",
  "currentElectricMw",
  "projectedElectricMw",
  "electricProviderId",
  "waterProviderId",
  "sewerProviderId",
  "gasProviderId",
] as const;
export type CompletenessField = (typeof COMPLETENESS_FIELDS)[number];

export function completeness(site: Partial<Record<CompletenessField, unknown>>): number {
  return COMPLETENESS_FIELDS.filter((f) => {
    const v = site[f];
    return v !== null && v !== undefined && String(v).trim() !== "";
  }).length;
}

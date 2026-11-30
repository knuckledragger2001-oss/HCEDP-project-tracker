import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requireInternalApi } from "@/lib/auth/api";
import { ignoreDuplicates } from "@/lib/sites/duplicates";

export const runtime = "nodejs";

// POST /api/sites/duplicates/ignore — mark a set of sites "not duplicates" of
// one another, so none of those pairs is suggested again.
const IgnoreSchema = z.object({ siteIds: z.array(z.string().min(1)).min(2) });

export async function POST(req: NextRequest) {
  const gate = await requireInternalApi();
  if (gate.error) return gate.error;

  const parsed = IgnoreSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: "Pick at least two sites." }, { status: 400 });
  }
  await ignoreDuplicates(parsed.data.siteIds, gate.user.id);
  return NextResponse.json({ ok: true });
}

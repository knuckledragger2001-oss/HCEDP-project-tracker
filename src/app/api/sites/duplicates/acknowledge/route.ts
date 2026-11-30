import { NextResponse } from "next/server";
import { requireInternalApi } from "@/lib/auth/api";
import { acknowledgeDuplicates } from "@/lib/sites/duplicates";

export const runtime = "nodejs";

// POST /api/sites/duplicates/acknowledge — hide the "likely duplicates" warning
// for the current user until a new likely duplicate turns up.
export async function POST() {
  const gate = await requireInternalApi();
  if (gate.error) return gate.error;
  await acknowledgeDuplicates(gate.user.id);
  return NextResponse.json({ ok: true });
}

// POST /api/pdf/notices-link {propertyId, min, room} → a 10-minute link the PDF route can open.
// Only a member of the property gets one (Firebase ID token in Authorization: Bearer).
import { NextResponse } from "next/server";
import { memberRole } from "@/lib/server/admin";
import { signNoticeLink } from "@/lib/server/print-token";

export async function POST(req: Request) {
  const body = (await req.json().catch(() => null)) as { propertyId?: string; min?: number; room?: string } | null;
  if (!body?.propertyId) return NextResponse.json({ error: "missing property" }, { status: 400 });
  if (!(await memberRole(req, body.propertyId))) return NextResponse.json({ error: "forbidden" }, { status: 403 });
  const token = await signNoticeLink({ pid: body.propertyId, min: Math.max(0, Number(body.min) || 0), room: String(body.room ?? "") });
  return NextResponse.json({ href: `/api/pdf/notices/${token}` });
}

// POST /api/pdf/html {html, name} → that page as a PDF. For owner print pages whose data only the
// signed-in browser can read (payment reminders); the invoice uses GET /api/pdf/invoice/<token>.
// Needs a signed-in user (Firebase ID token) — no service account, the HTML comes from their screen.
import { NextResponse } from "next/server";
import { verifyIdToken } from "@/lib/server/admin";
import { renderHtmlPdf } from "@/lib/server/pdf";

export const maxDuration = 30;
const MAX = 3_000_000;

export async function POST(req: Request) {
  if (!(await verifyIdToken(req.headers.get("authorization")?.replace(/^Bearer\s+/i, "")))) {
    return NextResponse.json({ error: "forbidden" }, { status: 403 });
  }
  const body = (await req.json().catch(() => null)) as { html?: string; name?: string } | null;
  if (!body?.html || body.html.length > MAX) return NextResponse.json({ error: "bad html" }, { status: 400 });
  const name = (body.name ?? "document").replace(/[^\w-]/g, "").slice(0, 40) || "document";
  try {
    const pdf = await renderHtmlPdf(body.html, new URL(req.url).origin);
    return new NextResponse(Buffer.from(pdf), {
      headers: { "Content-Type": "application/pdf", "Content-Disposition": `inline; filename="${name}.pdf"`, "Cache-Control": "no-store" },
    });
  } catch (e) {
    console.error("pdf/html", e);
    return NextResponse.json({ error: "pdf failed" }, { status: 500 });
  }
}

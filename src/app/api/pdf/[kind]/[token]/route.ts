// GET /api/pdf/invoice/<publicToken> → the A4 invoice (same layout as V3) as a PDF.
import { NextResponse, connection } from "next/server";
import { renderPdf } from "@/lib/server/pdf";

export const maxDuration = 30;

// GET /api/pdf/notices/<signed link> → the owner's payment reminders as a PDF (link from /api/pdf/notices-link).
const PAGES: Record<string, { valid: RegExp; path: (t: string) => string; ready: string; file: (t: string) => string }> = {
  invoice: { valid: /^[a-z0-9]{24,64}$/i, path: (t) => `/print/invoice/${t}`, ready: ".doc", file: (t) => `invoice-${t.slice(0, 8)}.pdf` },
  notices: { valid: /^[\w-]+\.[\w-]+\.[\w-]+$/, path: (t) => `/print/notices-pdf/${t}`, ready: ".page, .empty", file: () => "notices.pdf" },
};

export async function GET(req: Request, ctx: RouteContext<"/api/pdf/[kind]/[token]">) {
  await connection();
  const { kind, token } = await ctx.params;
  const doc = PAGES[kind];
  if (!doc || !doc.valid.test(token) || token.length > 2048) return NextResponse.json({ error: "not found" }, { status: 404 });
  const origin = new URL(req.url).origin;
  try {
    const pdf = await renderPdf(`${origin}${doc.path(token)}`, doc.ready);
    return new NextResponse(Buffer.from(pdf), {
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `inline; filename="${doc.file(token)}"`,
        "Cache-Control": "private, max-age=60",
      },
    });
  } catch (e) {
    console.error("pdf", e);
    // the browser can still print the web version
    return NextResponse.redirect(`${origin}${doc.path(token)}`, 302);
  }
}

// AI meter reading: one photo of one meter (electric or water) → the number on its dial.
// Needs ANTHROPIC_API_KEY in Vercel (sensitive). Not set → 501 and the app keeps manual typing.
import { NextResponse } from "next/server";
import Anthropic from "@anthropic-ai/sdk";
import { verifyIdToken } from "@/lib/server/admin";
import type { AiRead, SheetRow } from "@/lib/meter-ai";

export const maxDuration = 60;

const SYSTEM = `You read utility meters in Thai apartment buildings from phone photos. Each photo shows one meter.

Electric meters (มิเตอร์ไฟ, kWh). Most rooms have an old mechanical meter (Mahajak, Fuji, Mitsubishi…) behind a
curved glass cover. The reading is the counter window just below the printed word "kWh", near the top of the
faceplate: four black drums with white digits, then a fifth drum in a separate silver or white frame on the right —
that fifth drum is tenths, never part of the reading. Some meters are digital LCDs instead.
These numbers on the same meter are NOT the reading: the 6–8 digit serial number on the nameplate (e.g. 8947836),
ratings such as 220 V, 5(15) A, 50 Hz, 1200 rev/kWh, the year (e.g. 1997), CLASS and TYPE. Large stuck-on or painted
numbers on the glass or the case (e.g. 203) are an equipment number — ignore them too.
Through the curved glass and at an angle, drums can look squashed, mirrored or caught half-way between two digits.
Read each drum on its own, left to right.

Water meters (มิเตอร์น้ำ, m³): black-on-white rolling digits for cubic metres, then red digits and/or small red dials for litres. Labels such as m³, การประปา, a glass dome, a brass or plastic body on a pipe.

Report the whole-number reading only:
- Electric: the black drums only — not the fifth drum in its own frame (tenths).
- Water: the black (cubic metre) digits only. Ignore red digits and the small dials.
- Keep leading zeros as printed.
- A rolling digit caught between two numbers: take the lower one, unless the digit to its right already shows 0–2 (it has just rolled over).
- Never invent a digit you cannot see. If any digit of the whole-number part is unreadable, set reading to null.

When the request gives a previous reading, use it only to settle a digit that sits between two numbers. Do not copy it, and do not make the new reading fit it.

confidence: "high" when every digit is sharp; "medium" when one digit needed judgment; "low" when the photo is blurred, dark, glared or cut off.
problem: null when all is clear; otherwise one short sentence in Thai for a building owner, e.g. "รูปเบลอ ถ่ายใหม่ใกล้ขึ้น" or "เลขหลักสุดท้ายอยู่ระหว่าง 3 กับ 4".`;

const SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["meter", "reading", "confidence", "problem"],
  properties: {
    meter: { type: "string", enum: ["electric", "water", "unknown"] },
    reading: { type: ["string", "null"], description: "whole-number digits only" },
    confidence: { type: "string", enum: ["high", "medium", "low"] },
    problem: { type: ["string", "null"] },
  },
};

// A photo of the owner's handwritten logbook: many rooms on one page.
const SHEET_SYSTEM = `You read handwritten meter logbooks from Thai apartment buildings. A page lists room numbers
(e.g. 101, 102, 201) down the left, each followed by one or two meter readings on the same line.

- Read every row from top to bottom, including rows written below a gap.
- room: the room number exactly as written.
- When a number is crossed out and another is written beside it, use the one that is NOT crossed out.
- Ignore pale, mirrored numbers showing through from the other side of the paper, page headings, dates and totals.
- Handwriting: tell 1 from 7, 4 from 9, 5 from 6, 0 from 6 by comparing with the same writer's digits elsewhere on the page.
- Readings are digits only. If a reading cannot be read, give null.
- unclear: true when any digit of that row needed a guess; note: one short Thai sentence saying which digit, else null.`;

const SHEET_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["rows"],
  properties: {
    rows: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["room", "elec", "water", "unclear", "note"],
        properties: {
          room: { type: "string" },
          elec: { type: ["string", "null"] },
          water: { type: ["string", "null"] },
          unclear: { type: "boolean" },
          note: { type: ["string", "null"] },
        },
      },
    },
  },
};
const SHEET_KIND = {
  elec: "This page is the electricity readings: put each row's reading in elec and set water to null.",
  water: "This page is the water readings: put each row's reading in water and set elec to null.",
  both: "Each row has an electricity and a water reading. Follow column headings (ไฟ / น้ำ / kWh / ลบ.ม.) if there are any; otherwise the first reading is electricity and the second is water.",
};

type Body = { propertyId?: string; image?: string; mediaType?: string; kind?: "elec" | "water"; prev?: number; mode?: "meter" | "sheet"; sheetKind?: "elec" | "water" | "both" };

export async function POST(req: Request) {
  if (!process.env.ANTHROPIC_API_KEY) return NextResponse.json({ error: "AI ยังไม่ได้ตั้งค่า" }, { status: 501 });
  const b = (await req.json().catch(() => ({}))) as Body;
  if (!b.propertyId || !b.image || b.image.length > 6_000_000) return NextResponse.json({ error: "bad request" }, { status: 400 });
  const media: "image/jpeg" | "image/png" | "image/webp" = b.mediaType === "image/png" || b.mediaType === "image/webp" ? b.mediaType : "image/jpeg";
  // signed-in users only (each photo costs money). Anyone can open a building, so a membership check would add
  // nothing here, and it needs FIREBASE_SERVICE_ACCOUNT; the ID token alone is checked against Google's keys.
  const uid = await verifyIdToken(req.headers.get("authorization")?.replace(/^Bearer\s+/i, ""));
  if (!uid) {
    console.warn("meter-read: rejected token", req.headers.get("authorization") ? "invalid" : "missing");
    return NextResponse.json({ error: "กรุณาออกจากระบบแล้วเข้าใหม่" }, { status: 401 });
  }

  if (b.mode === "sheet") return readSheet(b, media);

  const hint = [
    b.kind ? `This photo should be the ${b.kind === "elec" ? "electric" : "water"} meter.` : "This photo may be either meter.",
    Number.isFinite(b.prev) ? `Previous reading of this meter: ${b.prev}.` : "",
  ].filter(Boolean).join(" ");

  const client = new Anthropic();
  try {
    const res = await client.beta.messages.create({
      model: "claude-opus-5-5",
      max_tokens: 4000,
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      system: SYSTEM,
      output_config: { effort: "high", format: { type: "json_schema", schema: SCHEMA } },
      messages: [{ role: "user", content: [
        { type: "image", source: { type: "base64", media_type: media, data: b.image } },
        { type: "text", text: `Read this meter. ${hint}` },
      ] }],
    });
    if (res.stop_reason === "refusal") return NextResponse.json({ error: "AI อ่านรูปนี้ไม่ได้" }, { status: 422 });
    const text = res.content.flatMap((c) => (c.type === "text" ? [c.text] : [])).join("");
    const j = JSON.parse(text) as { meter: string; reading: string | null; confidence: AiRead["confidence"]; problem: string | null };
    const reading = j.reading?.replace(/\D/g, "") || null;
    const out: AiRead = {
      meter: j.meter === "electric" ? "elec" : j.meter === "water" ? "water" : "unknown",
      reading, confidence: reading ? j.confidence : "low",
      problem: j.problem?.trim() || (reading ? null : "อ่านเลขไม่ได้ ถ่ายใหม่อีกครั้ง"),
    };
    return NextResponse.json(out);
  } catch (e) {
    if (e instanceof Anthropic.RateLimitError) return NextResponse.json({ error: "AI ทำงานหนัก ลองใหม่อีกครั้ง" }, { status: 429 });
    if (e instanceof Anthropic.APIError) return NextResponse.json({ error: `AI ${e.status ?? "error"}` }, { status: 502 });
    if (e instanceof SyntaxError) return NextResponse.json({ error: "AI ตอบไม่ครบ ลองใหม่" }, { status: 502 });
    throw e;
  }
}

async function readSheet(b: Body, media: "image/jpeg" | "image/png" | "image/webp") {
  const client = new Anthropic();
  try {
    const res = await client.beta.messages.create({
      model: "claude-opus-5-5",
      max_tokens: 16000,
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      system: SHEET_SYSTEM,
      output_config: { effort: "high", format: { type: "json_schema", schema: SHEET_SCHEMA } },
      messages: [{ role: "user", content: [
        { type: "image", source: { type: "base64", media_type: media, data: b.image! } },
        { type: "text", text: `Read every row of this logbook page. ${SHEET_KIND[b.sheetKind ?? "elec"]}` },
      ] }],
    });
    if (res.stop_reason === "refusal") return NextResponse.json({ error: "AI อ่านรูปนี้ไม่ได้" }, { status: 422 });
    const text = res.content.flatMap((c) => (c.type === "text" ? [c.text] : [])).join("");
    const j = JSON.parse(text) as { rows: { room: string; elec: string | null; water: string | null; unclear: boolean; note: string | null }[] };
    const clean = (v: string | null) => v?.replace(/\D/g, "") || null;
    const rows: SheetRow[] = j.rows.map((r) => ({ room: r.room.trim(), elec: clean(r.elec), water: clean(r.water), unclear: r.unclear, note: r.note?.trim() || null }));
    return NextResponse.json({ rows });
  } catch (e) {
    if (e instanceof Anthropic.RateLimitError) return NextResponse.json({ error: "AI ทำงานหนัก ลองใหม่อีกครั้ง" }, { status: 429 });
    if (e instanceof Anthropic.APIError) return NextResponse.json({ error: `AI ${e.status ?? "error"}` }, { status: 502 });
    if (e instanceof SyntaxError) return NextResponse.json({ error: "AI ตอบไม่ครบ ลองใหม่" }, { status: 502 });
    throw e;
  }
}

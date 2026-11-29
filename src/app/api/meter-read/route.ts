// AI meter reading: one photo of one meter (electric or water) → the number on its dial.
// Needs ANTHROPIC_API_KEY in Vercel (sensitive). Not set → 501 and the app keeps manual typing.
import { NextResponse } from "next/server";
import Anthropic from "@anthropic-ai/sdk";
import { memberRole } from "@/lib/server/admin";
import type { AiRead } from "@/lib/meter-ai";

export const maxDuration = 60;

const SYSTEM = `You read utility meters in Thai apartment buildings from phone photos. Each photo shows one meter.

Electric meters (มิเตอร์ไฟ, kWh). Most rooms have an old mechanical meter (Mahajak, Fuji, Mitsubishi…) behind a
curved glass cover. The reading is the counter window just below the printed word "kWh", near the top of the
faceplate: four black drums with white digits, then a fifth drum in a separate silver or white frame on the right —
that fifth drum is tenths, never part of the reading. Some meters are digital LCDs instead.
These numbers on the same meter are NOT the reading: the 6–8 digit serial number on the nameplate (e.g. 8947836),
ratings such as 220 V, 5(15) A, 50 Hz, 1200 rev/kWh, the year (e.g. 1997), CLASS and TYPE. Large stuck-on or painted
numbers on the glass or the case (e.g. 203) are the room number — report them as room_label.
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
room_label: a room number written on or right beside the meter (sticker, marker, plate), else null. Never use the meter's serial number.
problem: null when all is clear; otherwise one short sentence in Thai for a building owner, e.g. "รูปเบลอ ถ่ายใหม่ใกล้ขึ้น" or "เลขหลักสุดท้ายอยู่ระหว่าง 3 กับ 4".`;

const SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["meter", "reading", "confidence", "room_label", "problem"],
  properties: {
    meter: { type: "string", enum: ["electric", "water", "unknown"] },
    reading: { type: ["string", "null"], description: "whole-number digits only" },
    confidence: { type: "string", enum: ["high", "medium", "low"] },
    room_label: { type: ["string", "null"] },
    problem: { type: ["string", "null"] },
  },
};

type Body = { propertyId?: string; image?: string; mediaType?: string; kind?: "elec" | "water"; prev?: number };

export async function POST(req: Request) {
  if (!process.env.ANTHROPIC_API_KEY) return NextResponse.json({ error: "AI ยังไม่ได้ตั้งค่า" }, { status: 501 });
  const b = (await req.json().catch(() => ({}))) as Body;
  if (!b.propertyId || !b.image || b.image.length > 6_000_000) return NextResponse.json({ error: "bad request" }, { status: 400 });
  const media = b.mediaType === "image/png" || b.mediaType === "image/webp" ? b.mediaType : "image/jpeg";
  // members of this building only (each photo costs money)
  if (!(await memberRole(req, b.propertyId).catch(() => null))) return NextResponse.json({ error: "unauthorized" }, { status: 401 });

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
    const j = JSON.parse(text) as { meter: string; reading: string | null; confidence: AiRead["confidence"]; room_label: string | null; problem: string | null };
    const reading = j.reading?.replace(/\D/g, "") || null;
    const out: AiRead = {
      meter: j.meter === "electric" ? "elec" : j.meter === "water" ? "water" : "unknown",
      reading, confidence: reading ? j.confidence : "low",
      roomLabel: j.room_label?.trim() || null, problem: j.problem?.trim() || (reading ? null : "อ่านเลขไม่ได้ ถ่ายใหม่อีกครั้ง"),
    };
    return NextResponse.json(out);
  } catch (e) {
    if (e instanceof Anthropic.RateLimitError) return NextResponse.json({ error: "AI ทำงานหนัก ลองใหม่อีกครั้ง" }, { status: 429 });
    if (e instanceof Anthropic.APIError) return NextResponse.json({ error: `AI ${e.status ?? "error"}` }, { status: 502 });
    if (e instanceof SyntaxError) return NextResponse.json({ error: "AI ตอบไม่ครบ ลองใหม่" }, { status: 502 });
    throw e;
  }
}

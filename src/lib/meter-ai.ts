// Reading meters from photos: shared types, and the pure logic that puts each photo on the right room.
// The AI call itself lives in src/app/api/meter-read/route.ts.

export type MeterKind = "elec" | "water";
export type AiRead = {
  /** what the photo shows, as the AI saw it */
  meter: MeterKind | "unknown";
  /** whole-number part of the reading, digits only (leading zeros kept); null = could not read */
  reading: string | null;
  confidence: "high" | "medium" | "low";
  /** short Thai note when something is off (blurry, glare, digit between two numbers…) */
  problem: string | null;
};

export type RoomPrev = { id: string; number: string; elecPrev: number; waterPrev: number };
export type Placed = { photo: number; roomId: string; kind: MeterKind };

/** Highest believable use in one month; above this the photo is not matched by number. */
export const MAX_USE: Record<MeterKind, number> = { elec: 1500, water: 150 };
const ROLL = 100000; // 5-digit meters roll over to 00000

/** Units used since the previous reading, allowing for a meter that rolled over. */
export const used = (prev: number, curr: number) => (curr >= prev ? curr - prev : curr + ROLL - prev);

/**
 * Put photos taken in any order on rooms: each photo goes to the room whose previous reading it follows most
 * closely (meter numbers differ a lot between rooms, so "smallest believable use" is a strong match). Numbers
 * stuck on the meters are not room numbers, so they are not used. Photos that fit nowhere are left for the owner.
 */
export function placePhotos(rooms: RoomPrev[], reads: (AiRead | null)[]): Placed[] {
  const out: Placed[] = [];
  const taken = new Set<string>(); // `${roomId}:${kind}`
  const done = new Set<number>();
  type Cand = { photo: number; roomId: string; kind: MeterKind; use: number };
  const cands: Cand[] = [];
  reads.forEach((r, i) => {
    if (!r || r.reading === null || done.has(i)) return;
    const curr = Number(r.reading);
    for (const kind of r.meter === "unknown" ? (["elec", "water"] as const) : [r.meter]) {
      for (const room of rooms) {
        const prev = kind === "elec" ? room.elecPrev : room.waterPrev;
        if (!Number.isFinite(prev)) continue;
        const u = used(prev, curr);
        if (u <= MAX_USE[kind]) cands.push({ photo: i, roomId: room.id, kind, use: u });
      }
    }
  });
  cands.sort((a, b) => a.use - b.use);
  for (const c of cands) {
    if (done.has(c.photo) || taken.has(`${c.roomId}:${c.kind}`)) continue;
    done.add(c.photo); taken.add(`${c.roomId}:${c.kind}`);
    out.push({ photo: c.photo, roomId: c.roomId, kind: c.kind });
  }
  return out.sort((a, b) => a.photo - b.photo);
}

/** Why a reading needs a second look, or null when it looks fine. */
export function checkReading(kind: MeterKind, prev: number, curr: number, ai?: AiRead | null): string | null {
  if (ai?.confidence === "low") return ai.problem || "รูปไม่ชัด ตรวจเลขอีกครั้ง";
  if (Number.isFinite(prev)) {
    if (curr < prev && prev - curr < ROLL / 2) return "น้อยกว่าเลขครั้งก่อน";
    if (used(prev, curr) > MAX_USE[kind]) return "ใช้เยอะผิดปกติ";
  }
  if (ai?.confidence === "medium") return ai.problem || "ตรวจเลขอีกครั้ง";
  return null;
}

/** One line of a handwritten logbook page, as the AI read it. */
export type SheetRow = { room: string; elec: string | null; water: string | null; unclear: boolean; note: string | null };

const roomKey = (s: string) => s.replace(/\D/g, "").replace(/^0+(?=\d)/, "");
/** Find the room each logbook line belongs to ("ห้อง 101", "101." and "101" all match room 101). */
export function matchSheet<R extends { id: string; number: string }>(rooms: R[], rows: SheetRow[]): { row: SheetRow; room: R | null }[] {
  const by = new Map(rooms.map((r) => [roomKey(r.number), r]));
  return rows.map((row) => ({ row, room: by.get(roomKey(row.room)) ?? null }));
}

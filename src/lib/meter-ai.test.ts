import { test } from "node:test";
import assert from "node:assert/strict";
import { placePhotos, checkReading, used, matchSheet, type AiRead } from "./meter-ai.ts";

const r = (meter: AiRead["meter"], reading: string | null, confidence: AiRead["confidence"] = "high"): AiRead =>
  ({ meter, reading, confidence, problem: null });
const rooms = [
  { id: "a", number: "101", elecPrev: 4520, waterPrev: 312 },
  { id: "b", number: "102", elecPrev: 8810, waterPrev: 95 },
  { id: "c", number: "103", elecPrev: 1203, waterPrev: 640 },
];

test("photos in any order land on the room whose previous reading they follow", () => {
  const got = placePhotos(rooms, [r("water", "0651"), r("elec", "08950"), r("elec", "4601"), r("water", "320"), r("elec", "1290"), r("water", "101")]);
  assert.deepEqual(got.map((p) => [p.photo, p.roomId, p.kind]), [[0, "c", "water"], [1, "b", "elec"], [2, "a", "elec"], [3, "a", "water"], [4, "c", "elec"], [5, "b", "water"]]);
});


test("unreadable or unbelievable photos are left for the owner", () => {
  assert.deepEqual(placePhotos(rooms, [r("elec", null), r("elec", "99999"), null]), []);
});

test("unknown meter type tries both kinds", () => {
  assert.deepEqual(placePhotos(rooms, [r("unknown", "100")]).map((p) => [p.roomId, p.kind]), [["b", "water"]]);
});

test("meter rollover counts as small use", () => {
  assert.equal(used(99990, 15), 25);
  assert.equal(checkReading("elec", 99990, 15), null);
});

test("checkReading flags going backwards, huge use and unsure reads", () => {
  assert.equal(checkReading("elec", 4520, 4400), "น้อยกว่าเลขครั้งก่อน");
  assert.equal(checkReading("water", 312, 900), "ใช้เยอะผิดปกติ");
  assert.equal(checkReading("elec", 4520, 4600, r("elec", "4600", "low")), "รูปไม่ชัด ตรวจเลขอีกครั้ง");
  assert.equal(checkReading("elec", 4520, 4600, r("elec", "4600")), null);
});

test("logbook lines find their room however the number is written", () => {
  const row = (room: string) => ({ room, elec: "1", water: null, unclear: false, note: null });
  const got = matchSheet(rooms, [row("101"), row("102."), row("ห้อง 103"), row("504")]);
  assert.deepEqual(got.map((g) => g.room?.id ?? null), ["a", "b", "c", null]);
});

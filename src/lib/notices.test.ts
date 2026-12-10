import { test } from "node:test";
import assert from "node:assert/strict";
import { buildNotices, noticeTotals, paginateNotices, type Notice } from "./notices.ts";

const bill = (over: Partial<{ id: string; roomId: string; roomNumber: string; dueDate: string; period: string; periodStart: string; total: number; paid: number }>) => ({
  id: "b", roomId: "r1", roomNumber: "101", dueDate: "2026-10-05", period: "2026-09", periodStart: "2026-09-01", total: 5000, paid: 0, ...over,
});
const today = new Date("2026-10-20T00:00:00Z");

test("several open bills of one room go on one notice, tone from the oldest", () => {
  const notices = buildNotices([
    bill({ id: "a", period: "2026-08", dueDate: "2026-09-05" }),
    bill({ id: "b", period: "2026-09", dueDate: "2026-10-05", paid: 2000 }),
  ], today);
  assert.equal(notices.length, 1);
  assert.deepEqual(notices[0].bills.map((b) => b.id), ["a", "b"]);
  assert.equal(notices[0].total, 8000);
  assert.equal(notices[0].tone, "formal");
});

test("default includes bills not yet due; such a notice only states the amount", () => {
  const notices = buildNotices([bill({ id: "x", roomId: "r2", roomNumber: "102", dueDate: "2026-10-30" })], today);
  assert.equal(notices[0].tone, "upcoming");
  assert.equal(buildNotices([bill({ dueDate: "2026-10-30" })], today, 1).length, 0);
});

test("totals split past-due from not-yet-due", () => {
  const [n] = buildNotices([bill({ id: "a", dueDate: "2026-10-05" }), bill({ id: "b", period: "2026-10", dueDate: "2026-11-05" })], today);
  assert.deepEqual(noticeTotals(n), { overdue: 5000, notYetDue: 5000, total: 10000 });
});

test("formal letters get a whole page, the rest pair up two per sheet", () => {
  const n = (roomNo: string, tone: Notice["tone"]) => ({ roomNo, tone }) as Notice;
  const pages = paginateNotices([n("101", "formal"), n("102", "firm"), n("103", "gentle"), n("104", "formal"), n("105", "upcoming")]);
  assert.deepEqual(pages.map((p) => p.map((x) => x.roomNo)), [["101"], ["102", "103"], ["104"], ["105"]]);
});

import { test } from "node:test";
import assert from "node:assert/strict";
import { buildNotices, noticeMessage, paginateNotices, printedDueDate, type Notice } from "./notices.ts";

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

test("a future due date is not printed: tenants pay as soon as the bill is issued", () => {
  assert.equal(printedDueDate({ dueDate: "2027-01-05", days: 0 }), null);
  assert.equal(printedDueDate({ dueDate: "2026-11-05", days: 35 }), "2026-11-05");
});

test("formal letters get a whole page, the rest pair up two per sheet", () => {
  const n = (roomNo: string, tone: Notice["tone"]) => ({ roomNo, tone }) as Notice;
  const pages = paginateNotices([n("101", "formal"), n("102", "firm"), n("103", "gentle"), n("104", "formal"), n("105", "upcoming")]);
  assert.deepEqual(pages.map((p) => p.map((x) => x.roomNo)), [["101"], ["102", "103"], ["104"], ["105"]]);
});

test("reminder message: สวัสดีครับ, every open bill, the total and the account — no links", () => {
  const [n] = buildNotices([
    bill({ id: "a", period: "2026-10", periodStart: "2026-10-01", dueDate: "2026-10-01" }),
    bill({ id: "b", period: "2026-11", periodStart: "2026-11-01", dueDate: "2026-11-01", paid: 1000 }),
  ], today);
  const text = noticeMessage({ ...n, tenantName: "นายสมชาย ใจดี" },
    { name: "อาคาร A", lineId: "@abc", payMethod: "กสิกรไทย", accountNo: "123-4-56789-0", accountName: "สมศรี" });
  assert.match(text, /^สวัสดีครับ คุณสมชาย ใจดี/);
  assert.match(text, /ตุลาคม 2569 5,000 บาท/);
  assert.match(text, /รวม 9,000 บาท/);
  assert.match(text, /กรุณาชำระได้เลยผ่าน กสิกรไทย 123-4-56789-0 \(สมศรี\)/);
  assert.doesNotMatch(text, /https?:|ค่ะ/);
});

test("reminder message falls back to PromptPay when there is no bank account", () => {
  const [n] = buildNotices([bill({})], today);
  const text = noticeMessage({ ...n, tenantName: "" }, { name: "อาคาร A", promptpayId: "0812345678" });
  assert.match(text, /^สวัสดีครับ\n/);
  assert.match(text, /กรุณาชำระได้เลยผ่าน พร้อมเพย์ 0812345678/);
});

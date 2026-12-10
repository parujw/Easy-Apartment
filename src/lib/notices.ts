// Payment reminders for tenants (/print/notices) — group open bills by room, pure logic, no Firestore.
// Same wording and rules as Wilai Communities V3 (src/lib/notices.ts) so both apps send the same letter.
//
// Carried bills never reach here (openBills holds unpaid/partial only), so a debt that moved into a
// newer bill is counted once — V3 needed extra code for that, this app's carry model already does it.
import { cycleLabel, cycleOf, daysOverdue, reminderTone, type ReminderTone } from "./thai-format.ts";

/** "upcoming" = nothing is past due yet, the notice only states what to pay */
export type NoticeTone = ReminderTone | "upcoming";

type NoticeBill = { id: string; roomId: string; roomNumber: string; dueDate: string; period: string; periodStart: string; total: number; paid: number };

export type Notice = {
  roomId: string; roomNo: string; total: number; maxDays: number; tone: NoticeTone;
  bills: { id: string; period: string; periodStart: string; dueDate: string; balance: number; days: number }[];
};

/** Filters on the page: 0 = every unpaid bill (not yet due included), else days past due at least. */
export const NOTICE_FILTERS = [
  { days: 0, label: "รอชำระทั้งหมด" },
  { days: 1, label: "เลยกำหนดแล้ว" },
  { days: 8, label: "เกิน 7 วัน" },
  { days: 31, label: "เกิน 30 วัน" },
];

/**
 * Deadline in the formal letter, counted from the day the tenant receives it. The owner chose 7 days.
 * Before using the letter as evidence ahead of ending a lease, check the law: the Civil and Commercial
 * Code s.560 needs at least 15 days for monthly rent, and the 2568 residential-lease control notice 30 days.
 */
export const NOTICE_DEADLINE_DAYS = 7;

/** Polite at every level — no "ทวงถาม", to keep the relationship with the tenant. */
export const NOTICE_TITLE: Record<NoticeTone, string> = {
  upcoming: "แจ้งยอดค่าเช่าที่ต้องชำระ",
  gentle: "แจ้งเตือนการชำระค่าเช่า",
  firm: "แจ้งค่าเช่าเกินกำหนดชำระ",
  formal: "หนังสือแจ้งเตือนการชำระค่าเช่า",
};

/** Paragraphs. The formal one is the owner's own wording. */
export const NOTICE_BODY: Record<NoticeTone, string[]> = {
  upcoming: ["ทางอาคารขอแจ้งยอดค่าเช่าตามรายละเอียดด้านล่าง กรุณาชำระโดยเร็ว"],
  gentle: ["ทางอาคารขอแจ้งยอดค่าเช่าที่ครบกำหนดชำระแล้วตามรายละเอียดด้านล่าง เผื่อท่านอาจหลงลืม กรุณาชำระเมื่อสะดวก"],
  firm: [
    "ยอดค่าเช่าตามรายละเอียดด้านล่างเกินกำหนดชำระแล้ว ทางอาคารขอความร่วมมือให้ท่านชำระโดยเร็ว " +
      "หากมีข้อขัดข้อง สามารถติดต่อผู้ดูแลอาคารเพื่อแจ้งกำหนดวันชำระได้",
  ],
  formal: [
    "ตามที่ท่านได้เช่าห้องพักกับทางอาคารนั้น จากการตรวจสอบพบว่าท่านมียอดค่าเช่าที่เกินกำหนดชำระ ตามรายละเอียดด้านล่าง",
    `ทางอาคารจึงขอความร่วมมือให้ท่านดำเนินการชำระยอดค้างภายใน ${NOTICE_DEADLINE_DAYS} วัน นับแต่วันที่ได้รับหนังสือฉบับนี้`,
    "หากพ้นกำหนดดังกล่าวและยังไม่ได้รับการชำระเงิน ทางอาคารขอสงวนสิทธิในการดำเนินการตามเงื่อนไขของสัญญาเช่าต่อไป",
  ],
};

const round2 = (n: number) => Math.round(n * 100) / 100;

/** One notice per room; several open bills of a room go on the same notice. */
export function buildNotices(bills: NoticeBill[], today = new Date(), minDays = 0): Notice[] {
  const byRoom = new Map<string, Notice>();
  for (const b of bills) {
    const balance = round2(b.total - b.paid);
    if (balance <= 0) continue;
    const days = daysOverdue(b.dueDate, today);
    if (days < minDays) continue;
    const n = byRoom.get(b.roomId) ?? { roomId: b.roomId, roomNo: b.roomNumber, bills: [], total: 0, maxDays: 0, tone: "gentle" };
    n.bills.push({ id: b.id, period: b.period, periodStart: b.periodStart, dueDate: b.dueDate, balance, days });
    n.total = round2(n.total + balance);
    n.maxDays = Math.max(n.maxDays, days);
    byRoom.set(b.roomId, n);
  }
  return [...byRoom.values()]
    .map((n) => ({ ...n, tone: n.maxDays === 0 ? ("upcoming" as const) : reminderTone(n.maxDays),
      bills: n.bills.sort((a, b) => a.period.localeCompare(b.period) || a.dueDate.localeCompare(b.dueDate)) }))
    .sort((a, b) => a.roomNo.localeCompare(b.roomNo, "th", { numeric: true }));
}

/**
 * Due date printed on the notice — only one already past. Tenants pay as soon as the bill is issued,
 * but dueDate is a day of the next month (a December bill is due 5 January); printing that tells the
 * tenant there is no hurry. So a future due date is left blank and the total is not split.
 */
export function printedDueDate(bill: { dueDate: string; days: number }): string | null {
  return bill.days > 0 ? bill.dueDate : null;
}

/**
 * Sheets: a formal letter gets a whole A4 page (longer text + a signed-receipt line, kept as evidence),
 * the others pair up two per sheet in room order, cut along the dashed line.
 */
export function paginateNotices(notices: Notice[]): Notice[][] {
  const pages: Notice[][] = [];
  let half: Notice[] = [];
  for (const n of notices) {
    if (n.tone === "formal") { pages.push([n]); continue; }
    half.push(n);
    if (half.length === 2) { pages.push(half); half = []; }
  }
  if (half.length > 0) pages.push(half);
  return pages;
}

/**
 * Reminder text for one room (LINE / SMS): every open bill, the same total as the notice, and the
 * account to pay into. Sent to the tenant only, so the name is used — unlike the printed notice.
 * No links: the owner wants a plain message, paid straight to the account.
 */
export function noticeMessage(
  n: Notice & { tenantName: string },
  property: { name: string; lineId?: string; payMethod?: string; accountNo?: string; accountName?: string; promptpayId?: string },
): string {
  const late = n.maxDays > 0;
  const name = n.tenantName.trim().replace(/^(คุณ|นาย|นางสาว|นาง|น\.ส\.)\s*/, "");
  const account = property.accountNo
    ? [property.payMethod, property.accountNo, property.accountName ? `(${property.accountName})` : ""].filter(Boolean).join(" ")
    : property.promptpayId
      ? `พร้อมเพย์ ${property.promptpayId}${property.accountName ? ` (${property.accountName})` : ""}`
      : "";
  const lines = [
    name ? `สวัสดีครับ คุณ${name}` : "สวัสดีครับ",
    `${property.name} ขอแจ้งยอดค่าเช่าห้อง ${n.roomNo}${late ? " ที่เกินกำหนดชำระ" : ""}`,
    ...n.bills.map((b) => `• ${cycleLabel(cycleOf(b.periodStart), "full")} ${b.balance.toLocaleString("th-TH")} บาท`),
    `รวม ${n.total.toLocaleString("th-TH")} บาท`,
    account ? `กรุณาชำระได้เลยผ่าน ${account}` : "กรุณาชำระได้เลยครับ",
  ];
  if (property.lineId) lines.push(`โอนแล้วส่งสลิปทางไลน์ ${property.lineId}`);
  lines.push("หากชำระแล้ว ขออภัยและขอบคุณมากครับ 🙏");
  return lines.join("\n");
}

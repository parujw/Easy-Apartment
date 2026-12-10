// Server-rendered payment reminders, the page the PDF is made from (/api/pdf/notices/<link>).
// The headless browser is not signed in, so the data comes from the signed link + the Admin SDK.
import { Suspense } from "react";
import QRCode from "qrcode";
import { connection } from "next/server";
import { adminDb } from "@/lib/server/admin";
import { readNoticeLink } from "@/lib/server/print-token";
import { buildNotices, paginateNotices } from "@/lib/notices";
import { promptPayPayload } from "@/lib/promptpay";
import { todayBkk } from "@/lib/dates";
import NoticeSheets, { type NoticeProperty } from "../../notice-sheets";
import "../../slips.css";
import "../../notices.css";

export const metadata = { title: "ใบแจ้งเตือนชำระค่าเช่า", robots: { index: false, follow: false } };

type BillDoc = { roomId: string; roomNumber: string; dueDate: string; period: string; periodStart: string; total: number; paid: number };

// Request-time data (the link, Firestore) must sit inside Suspense with Cache Components.
export default function NoticesPdfPage({ params }: PageProps<"/print/notices-pdf/[token]">) {
  return <Suspense fallback={<p style={{ padding: 24 }}>กำลังโหลด…</p>}><Sheets params={params} /></Suspense>;
}

async function Sheets({ params }: { params: Promise<{ token: string }> }) {
  await connection();
  const { token } = await params;
  const link = await readNoticeLink(token);
  if (!link) return <main className="slips"><div className="empty"><p className="empty-title">ลิงก์หมดอายุ</p><p>กลับไปกดพิมพ์ใหม่อีกครั้ง</p></div></main>;

  const db = adminDb();
  const [prop, snap] = await Promise.all([
    db.doc(`properties/${link.pid}`).get(),
    db.collection(`properties/${link.pid}/bills`).where("status", "in", ["unpaid", "partial"]).get(),
  ]);
  const property = prop.data() as NoticeProperty;
  const bills = snap.docs.map((d) => ({ id: d.id, ...(d.data() as BillDoc) }));
  const notices = buildNotices(bills, new Date(), link.min).filter((n) => !link.room || n.roomNo === link.room);
  const qr: Record<string, string> = {};
  if (property.promptpayId) {
    for (const n of notices) qr[n.roomId] = await QRCode.toDataURL(promptPayPayload(property.promptpayId, n.total), { margin: 1, width: 320 });
  }

  return (
    <main className="slips">
      {notices.length === 0
        ? <div className="empty"><p className="empty-title">ไม่มีห้องค้างชำระ</p></div>
        : <NoticeSheets pages={paginateNotices(notices)} property={property} qr={qr} issued={todayBkk()} />}
    </main>
  );
}

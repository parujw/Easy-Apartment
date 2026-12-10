"use client";

// Payment reminders — A4, one per room (several open bills on one notice). A formal letter (over 30 days)
// gets a whole page with a signed-receipt line; the others go 2 per sheet. Same wording as Wilai V3.
// Hand them to the tenant or slip them under the door — never post debts in a shared area — so the
// tenant's name is not printed: a dropped notice does not say whose debt it is.
import { useEffect, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import QRCode from "qrcode";
import { useProperty } from "@/components/property-provider";
import { useData } from "@/components/data-provider";
import PrintBar from "@/components/print-bar";
import { todayBkk } from "@/lib/dates";
import { NOTICE_FILTERS, buildNotices, paginateNotices } from "@/lib/notices";
import { promptPayPayload } from "@/lib/promptpay";
import { auth } from "@/lib/firebase";
import NoticeSheets from "../../notice-sheets";

export default function Notices() {
  const sp = useSearchParams();
  const { property } = useProperty();
  const { openBills } = useData();
  const min = sp.get("min");
  const room = sp.get("room");
  const minDays = /^\d{1,3}$/.test(min ?? "") ? Number(min) : 0;
  const issued = todayBkk();

  const notices = buildNotices(openBills, new Date(), minDays).filter((n) => !room || n.roomNo === room);
  const pages = paginateNotices(notices);
  const sum = notices.reduce((s, n) => s + n.total, 0);
  const overdueRooms = notices.filter((n) => n.maxDays > 0).length;

  // Like the invoice: the PDF is made on the server, so "พิมพ์" works in home-screen apps and LINE too
  // (window.print does not). The server page is not signed in, so ask for a short-lived signed link.
  // a link belongs to one filter/room; switching shows no PDF button until the new link arrives
  const linkFor = `${property.id}|${minDays}|${room ?? ""}`;
  const [pdfLink, setPdfLink] = useState<{ for: string; href: string } | null>(null);
  const pdfHref = pdfLink?.for === linkFor ? pdfLink.href : undefined;
  useEffect(() => {
    let alive = true;
    (async () => {
      const token = await auth().currentUser?.getIdToken();
      if (!token) return;
      const res = await fetch("/api/pdf/notices-link", {
        method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({ propertyId: property.id, min: minDays, room: room ?? "" }),
      });
      const json = (await res.json().catch(() => ({}))) as { href?: string };
      if (alive && json.href) setPdfLink({ for: linkFor, href: json.href });
    })().catch(() => {});
    return () => { alive = false; };
  }, [linkFor, property.id, minDays, room]);

  // PromptPay QR with each room's exact total — scan and pay from the door, no amount to type.
  const [qr, setQr] = useState<Record<string, string>>({});
  const qrKey = notices.map((n) => `${n.roomId}:${n.total}`).join("|");
  useEffect(() => {
    if (!property.promptpayId) return;
    let alive = true;
    Promise.all(
      notices.map(async (n) => [n.roomId, await QRCode.toDataURL(promptPayPayload(property.promptpayId, n.total), { margin: 1, width: 320 })] as const),
    ).then((pairs) => { if (alive) setQr(Object.fromEntries(pairs)); });
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [qrKey, property.promptpayId]);

  return (
    <main className="slips">
      {/* key: remount when the PDF link arrives, so the iPhone share sheet prepares the right file */}
      <PrintBar key={pdfHref ?? "none"} backHref="/rooms" pdfHref={pdfHref} />
      <nav className="notice-filter">
        {NOTICE_FILTERS.map((f) => (
          <Link key={f.days} href={`/print/notices?min=${f.days}`} className={f.days === minDays ? "on" : ""}>{f.label}</Link>
        ))}
      </nav>

      {notices.length > 0 ? (
        <div className="notice-summary">
          <p className="notice-tip">ส่งถึงมือผู้เช่าหรือใส่ซองสอดใต้ประตู ไม่ติดประกาศ · ฉบับทางการให้ผู้รับเซ็นรับแล้วเก็บสำเนาไว้เป็นหลักฐาน</p>
          <p>
            <strong>{notices.length} ห้อง</strong> · รวม <strong>{sum.toLocaleString("th-TH")} บาท</strong>
            {overdueRooms < notices.length ? ` · เลยกำหนดแล้ว ${overdueRooms} ห้อง` : ""} · {pages.length} แผ่น
          </p>
          <p className="notice-rooms">
            {room ? (
              <Link href={`/print/notices?min=${minDays}`}>‹ ทุกห้อง</Link>
            ) : (
              notices.map((n) => (
                <Link key={n.roomId} href={`/print/notices?min=${minDays}&room=${encodeURIComponent(n.roomNo)}`}>{n.roomNo}</Link>
              ))
            )}
          </p>
        </div>
      ) : null}

      {notices.length === 0 ? (
        <div className="empty">
          <p className="empty-title">ไม่มีห้องค้างชำระ</p>
          <p>ไม่มีบิลที่ยังไม่ชำระตามเงื่อนไขนี้</p>
          <Link href="/rooms" className="empty-link">กลับไปหน้าห้อง</Link>
        </div>
      ) : (
        <NoticeSheets pages={pages} property={property} qr={qr} issued={issued} />
      )}
    </main>
  );
}

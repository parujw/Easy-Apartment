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
import { NOTICE_BODY, NOTICE_FILTERS, NOTICE_TITLE, buildNotices, noticeTotals, paginateNotices } from "@/lib/notices";
import { promptPayPayload } from "@/lib/promptpay";
import { cycleLabel, cycleOf, localPhone, thaiDate } from "@/lib/thai-format";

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
  const phone = localPhone(property.phone);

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
      <PrintBar backHref="/rooms" />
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
        pages.map((page, i) => (
          <section className="page" key={i}>
            {page.map((n) => {
              const totals = noticeTotals(n);
              return (
                <article className={`slip notice ${n.tone === "formal" ? "full" : ""}`} key={n.roomId}>
                  <p className="title">{NOTICE_TITLE[n.tone]}</p>
                  <p className="org">{property.name}{phone ? ` · โทร ${phone}` : ""}</p>
                  <div className="meta">
                    <div>
                      <p className="room">ห้อง {n.roomNo}</p>
                      <p>เรียน ผู้เช่าห้องพัก</p>
                    </div>
                    <p>วันที่ {thaiDate(issued, "full")}</p>
                  </div>
                  <div className="body">
                    {NOTICE_BODY[n.tone].map((p) => <p key={p}>{p}</p>)}
                  </div>
                  <table>
                    <thead>
                      <tr><th>รอบ</th><th>ครบกำหนด</th><th className="num">เกินกำหนดชำระ</th><th className="num">ยอดค้างชำระ (บาท)</th></tr>
                    </thead>
                    <tbody>
                      {n.bills.map((b) => (
                        <tr key={b.id}>
                          <td>{cycleLabel(cycleOf(b.periodStart), "full")}</td>
                          <td>{thaiDate(b.dueDate)}</td>
                          <td className="num">{b.days > 0 ? `${b.days} วัน` : "ยังไม่เลย"}</td>
                          <td className="num">{b.balance.toLocaleString("th-TH")}</td>
                        </tr>
                      ))}
                    </tbody>
                    <tfoot>
                      {totals.overdue > 0 && totals.notYetDue > 0 ? (
                        <>
                          <tr className="sub"><td colSpan={3}>ยอดค้างชำระที่เกินกำหนด</td><td className="num">{totals.overdue.toLocaleString("th-TH")}</td></tr>
                          <tr className="sub"><td colSpan={3}>ยอดที่ยังไม่ถึงกำหนดชำระ</td><td className="num">{totals.notYetDue.toLocaleString("th-TH")}</td></tr>
                        </>
                      ) : null}
                      <tr>
                        <td colSpan={3}>{totals.overdue === 0 ? "ยอดที่ต้องชำระ" : totals.notYetDue === 0 ? "ยอดค้างชำระที่เกินกำหนด" : "ยอดเรียกเก็บรวม"}</td>
                        <td className="num">{totals.total.toLocaleString("th-TH")}</td>
                      </tr>
                    </tfoot>
                  </table>

                  {property.promptpayId || property.accountNo ? (
                    <div className="notice-pay">
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      {qr[n.roomId] ? <img src={qr[n.roomId]} alt="QR พร้อมเพย์" className="qr" /> : null}
                      <div>
                        <p className="notice-pay-title">
                          {property.promptpayId ? `สแกนจ่ายพร้อมเพย์ ${totals.total.toLocaleString("th-TH")} บาท` : `ชำระได้ที่ ${property.payMethod ?? ""}`}
                        </p>
                        {property.accountNo ? <p>{property.payMethod ? `${property.payMethod} ` : ""}{property.accountNo}{property.accountName ? ` · ${property.accountName}` : ""}</p>
                          : property.accountName ? <p>{property.accountName}</p> : null}
                        {property.lineId ? <p>โอนแล้วส่งสลิปทางไลน์ <strong className="line-id">{property.lineId}</strong></p>
                          : property.payNote ? <p>{property.payNote}</p> : null}
                      </div>
                    </div>
                  ) : null}

                  <div className="foot">
                    <span>หากท่านได้ชำระเงินเรียบร้อยแล้ว ขออภัยในความคลาดเคลื่อน และขอขอบคุณสำหรับความร่วมมือ</span>
                    <span className="sign">ด้วยความนับถือ<br />ผู้ดูแลอาคาร</span>
                  </div>

                  {/* the formal deadline counts from the day the tenant receives it — keep proof of that day */}
                  {n.tone === "formal" ? (
                    <p className="receipt">ลงชื่อผู้รับหนังสือ <span className="rule" /> วันที่รับ <span className="rule short" /></p>
                  ) : null}
                </article>
              );
            })}
          </section>
        ))
      )}
    </main>
  );
}

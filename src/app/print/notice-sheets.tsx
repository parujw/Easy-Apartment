// The printed payment reminders, shared by the owner's screen (/print/notices) and the server page the
// PDF is made from (/print/notices-pdf/<link>), so the PDF is exactly what the owner sees.
import { NOTICE_BODY, NOTICE_TITLE, printedDueDate, type Notice } from "@/lib/notices";
import { cycleLabel, cycleOf, localPhone, thaiDate } from "@/lib/thai-format";

export type NoticeProperty = {
  name: string; phone: string; promptpayId: string; accountName: string;
  payMethod?: string; accountNo?: string; payNote?: string; lineId?: string;
};

export default function NoticeSheets({ pages, property, qr, issued }: {
  pages: Notice[][]; property: NoticeProperty; qr: Record<string, string>; issued: string;
}) {
  const phone = localPhone(property.phone);
  return pages.map((page, i) => (
    <section className="page" key={i}>
      {page.map((n) => (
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
                  {/* due as soon as issued — a future due date would read as "no hurry yet" */}
                  <td>{printedDueDate(b) ? thaiDate(printedDueDate(b)!) : "—"}</td>
                  <td className="num">{b.days > 0 ? `${b.days} วัน` : "—"}</td>
                  <td className="num">{b.balance.toLocaleString("th-TH")}</td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr><td colSpan={3}>ยอดค้างชำระรวม</td><td className="num">{n.total.toLocaleString("th-TH")}</td></tr>
            </tfoot>
          </table>

          {property.promptpayId || property.accountNo ? (
            <div className="notice-pay">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              {qr[n.roomId] ? <img src={qr[n.roomId]} alt="QR พร้อมเพย์" className="qr" /> : null}
              <div>
                <p className="notice-pay-title">
                  {property.promptpayId ? `สแกนจ่ายพร้อมเพย์ ${n.total.toLocaleString("th-TH")} บาท` : `ชำระได้ที่ ${property.payMethod ?? ""}`}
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
      ))}
    </section>
  ));
}

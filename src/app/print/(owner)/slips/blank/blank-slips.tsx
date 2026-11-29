"use client";

// Blank meter slips (other buildings / spares) — same layout as V3 /meter/slips/blank.
import { useSearchParams } from "next/navigation";
import { useProperty } from "@/components/property-provider";
import PrintBar from "@/components/print-bar";
import SendToLine from "@/components/send-to-line";
import { chunk, cycleLabel, localPhone, METER_LABEL, parseSlipMeters, SLIP_METER_OPTIONS, slipDueDate, slipMeterKinds, slipTitle, thaiDate } from "@/lib/thai-format";

const SLIPS_PER_PAGE = 2;
const MAX_PAGES = 20;

export default function BlankSlips() {
  const sp = useSearchParams();
  const { property } = useProperty();
  const building = sp.get("building")?.trim() ?? "";
  const phone = sp.get("phone") === null ? localPhone(property.phone) : sp.get("phone")!.trim();
  const m = /^(\d{4})-(\d{2})$/.exec(sp.get("month") ?? "");
  const cycle = m && +m[2] >= 1 && +m[2] <= 12 ? `${m[1]}${m[2]}` : null;
  const dueDay = /^\d{1,2}$/.test(sp.get("due") ?? "") ? Number(sp.get("due")) : null;
  const dueDate = cycle && dueDay ? slipDueDate(cycle, dueDay) : null;
  const meters = parseSlipMeters(sp.get("meters"));
  const pagesParam = Number(sp.get("pages"));
  const pageCount = Number.isInteger(pagesParam) && pagesParam >= 1 ? Math.min(pagesParam, MAX_PAGES) : 1;
  const pages = chunk(Array.from({ length: pageCount * SLIPS_PER_PAGE }, (_, i) => i), SLIPS_PER_PAGE);

  return (
    <main className="slips">
      <PrintBar backHref="/meters" />
      <form className="blank-setup" method="get">
        <p className="blank-setup-title">ใบเปล่าสำหรับอาคารอื่น</p>
        <p className="blank-setup-note">ช่องที่เว้นว่างจะพิมพ์เป็นเส้นให้ผู้เช่าเขียนเอง · ฟอร์มนี้ไม่ติดไปกับกระดาษ</p>
        <div className="blank-setup-grid">
          <label>ชื่ออาคาร<input name="building" defaultValue={building} placeholder="เว้นว่างให้เขียนเอง" /></label>
          <label>เบอร์โทร<input name="phone" defaultValue={phone} inputMode="tel" placeholder="ไม่ใส่ก็ได้" /></label>
          <label>รอบเดือน<input name="month" type="month" defaultValue={cycle ? `${cycle.slice(0, 4)}-${cycle.slice(4, 6)}` : ""} /></label>
          <label>ส่งคืนภายในวันที่<input name="due" type="number" min={1} max={31} defaultValue={dueDay ?? ""} placeholder="ต้องเลือกเดือน" /></label>
          <label>มิเตอร์ที่ให้จด
            <select name="meters" defaultValue={meters}>
              {SLIP_METER_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
            </select>
          </label>
          <label>จำนวนแผ่น (แผ่นละ {SLIPS_PER_PAGE} ใบ)<input name="pages" type="number" min={1} max={MAX_PAGES} defaultValue={pageCount} /></label>
        </div>
        <button type="submit">อัปเดตใบ</button>
      </form>

      {pages.map((page, pageIndex) => (
        <section className="page" key={pageIndex}>
          {page.map((slipIndex) => (
            <article className="slip" key={slipIndex}>
              <header className="slip-head">
                <div className="head-main">
                  <p className="title">{slipTitle(meters)}</p>
                  {building ? (
                    <p className="org">{building}{phone ? ` · โทร ${phone}` : ""}</p>
                  ) : (
                    <p className="org blank-line">อาคาร <span className="rule" />{phone ? <span className="org-phone">โทร {phone}</span> : null}</p>
                  )}
                </div>
                <div className="cycle">
                  <p className="cycle-label">รอบเดือน</p>
                  {cycle ? <p className="cycle-value">{cycleLabel(cycle, "full")}</p> : <p className="cycle-value"><span className="rule cycle-rule" /></p>}
                </div>
              </header>
              <div className="who blank-who">
                <span className="field room-field"><span className="room">ห้อง</span> <span className="rule" /></span>
                <span className="field">ชื่อผู้เช่า <span className="rule" /></span>
                {dueDate ? <p className="due">ส่งคืนภายใน <strong>{thaiDate(dueDate, "full")}</strong></p> : null}
              </div>
              <table className="reads blank-reads">
                <thead>
                  <tr><th className="what">มิเตอร์</th><th className="now">เลขบนหน้าปัดวันนี้ — เขียนทุกหลัก</th></tr>
                </thead>
                <tbody>
                  {slipMeterKinds(meters).map((kind) => (
                    <tr key={kind}>
                      <td className="what">{METER_LABEL[kind]} <span className="unit">(หน่วย)</span></td>
                      <td className="now"><span className="box" /></td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <div className="fill">
                <span className="field">วันที่จด <span className="rule short" /></span>
                <span className="field">ผู้จด <span className="rule" /></span>
                <span className="field">โทร <span className="rule" /></span>
              </div>
              <div className="sign-row">
                <span className="sign"><span className="sign-line" /><span className="sign-label">ลงชื่อผู้เช่า</span></span>
                <span className="check"><span className="tick" /> มิเตอร์ชำรุด / อ่านเลขไม่ได้</span>
              </div>
              <SendToLine lineId={property.lineId} lineUrl={property.lineUrl} />
            </article>
          ))}
        </section>
      ))}
    </main>
  );
}

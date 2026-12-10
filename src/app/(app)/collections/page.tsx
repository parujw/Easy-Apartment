"use client";

// ติดตามค่าชำระ — every room that has not paid, one card each, longest overdue first, with what to do
// next: call · copy a reminder (with each bill's link and its PromptPay QR) · print that room's notice ·
// open the room to take the payment. Amounts come from the same buildNotices as the printed notice,
// so the call, the chat and the paper all show the same number.
import { useState } from "react";
import Link from "next/link";
import { useProperty } from "@/components/property-provider";
import { useData } from "@/components/data-provider";
import { useShell } from "@/components/shell";
import { toast } from "@/components/toast";
import { hardGo } from "@/lib/nav";
import { NOTICE_FILTERS, buildNotices, noticeMessage } from "@/lib/notices";
import { cycleLabel, cycleOf, localPhone } from "@/lib/thai-format";
import { thb } from "@/lib/model";

export default function CollectionsPage() {
  const { property } = useProperty();
  const { openBills, activeLease, tenants } = useData();
  const { openRoom } = useShell();
  const [minDays, setMinDays] = useState(0);
  const [shown, setShown] = useState<string | null>(null);

  const notices = buildNotices(openBills, new Date(), minDays)
    .sort((a, b) => b.maxDays - a.maxDays || a.roomNo.localeCompare(b.roomNo, "th", { numeric: true }));
  const total = notices.reduce((s, n) => s + n.total, 0);
  const lateRooms = notices.filter((n) => n.maxDays > 0).length;
  const tokenOf = new Map(openBills.map((b) => [b.id, b.publicToken]));
  // the tenant living in the room now; the bill's own name if the room has no active lease
  const tenantOf = (roomId: string) => { const l = activeLease.get(roomId); return l ? tenants.get(l.tenantId) : undefined; };
  const billName = (roomId: string) => openBills.find((b) => b.roomId === roomId)?.tenantName ?? "";

  async function copy(text: string, roomId: string) {
    try {
      await navigator.clipboard.writeText(text);
      toast("คัดลอกแล้ว วางส่งใน LINE ได้เลย");
    } catch {
      setShown(roomId); // clipboard blocked (some in-app browsers): show the text to copy by hand
    }
  }

  return (
    <>
      <header>
        <p className="text-sm text-muted">{notices.length} ห้อง · รวม ฿{thb(total)}{lateRooms ? ` · เลยกำหนด ${lateRooms} ห้อง` : ""}</p>
        <h1 className="text-[28px] font-bold leading-tight tracking-tight">ติดตามค่าชำระ</h1>
      </header>

      <div className="no-scrollbar -mx-4 mt-3 flex gap-2 overflow-x-auto px-4">
        {NOTICE_FILTERS.map((f) => (
          <button key={f.days} onClick={() => setMinDays(f.days)}
            className={`min-h-11 shrink-0 rounded-full px-4 text-[14px] font-semibold ${f.days === minDays ? "bg-ink text-white" : "bg-surface ring-1 ring-line"}`}>
            {f.label}
          </button>
        ))}
      </div>

      {notices.length > 0 && (
        <button onClick={() => hardGo(`/print/notices?min=${minDays}`)} className="mt-3 min-h-11 font-semibold text-brand">
          พิมพ์ใบแจ้งเตือน {notices.length} ห้อง ›
        </button>
      )}

      <div className="mt-2 space-y-2.5">
        {notices.length === 0 && <p className="mt-6 text-muted">ไม่มีห้องค้างชำระตามเงื่อนไขนี้</p>}
        {notices.map((n) => {
          const tenant = tenantOf(n.roomId);
          const name = tenant?.fullName || billName(n.roomId);
          const phone = localPhone(tenant?.phone);
          const text = noticeMessage({ ...n, tenantName: name }, property, (id) => `${window.location.origin}/b/${tokenOf.get(id) ?? ""}`);
          return (
            <article key={n.roomId} className="rounded-[20px] bg-surface p-4 ring-1 ring-line">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="num text-xl font-bold">ห้อง {n.roomNo}</p>
                  <p className="truncate text-sm text-muted">{name || "ผู้เช่า"}</p>
                </div>
                <div className="shrink-0 text-right">
                  <p className="num text-xl font-bold">฿{thb(n.total)}</p>
                  <p className={`text-[13px] font-semibold ${n.maxDays > 30 ? "text-bad-ink" : n.maxDays > 0 ? "text-warn-ink" : "text-muted"}`}>
                    {n.maxDays > 0 ? `เลยกำหนด ${n.maxDays} วัน` : "รอจ่าย"}
                  </p>
                </div>
              </div>
              <p className="mt-2 text-[13px] text-muted">
                {n.bills.map((b) => `${cycleLabel(cycleOf(b.periodStart))} ฿${thb(b.balance)}`).join(" · ")}
              </p>
              <div className="mt-3 grid grid-cols-2 gap-2">
                {phone ? <a href={`tel:${phone.replace(/[^\d]/g, "")}`} className="flex min-h-11 items-center justify-center rounded-xl bg-brand font-semibold text-white">โทร {phone}</a> : null}
                <button onClick={() => copy(text, n.roomId)} className="min-h-11 rounded-xl bg-background font-semibold ring-1 ring-line">คัดลอกข้อความทวง</button>
                <button onClick={() => hardGo(`/print/notices?min=0&room=${encodeURIComponent(n.roomNo)}`)} className="min-h-11 rounded-xl bg-background font-semibold ring-1 ring-line">พิมพ์ใบเตือน</button>
                <button onClick={() => openRoom(n.roomId)} className="min-h-11 rounded-xl bg-background font-semibold ring-1 ring-line">รับเงิน</button>
              </div>
              {shown === n.roomId && <textarea readOnly value={text} rows={8} className="mt-2 w-full rounded-xl bg-background p-2 text-sm ring-1 ring-line" />}
            </article>
          );
        })}
      </div>
      <p className="mt-6 text-center text-[13px] text-muted"><Link href="/rooms" className="font-semibold text-brand">‹ กลับหน้าแรก</Link></p>
    </>
  );
}

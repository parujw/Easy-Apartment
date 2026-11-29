"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { SLIP_METER_OPTIONS, type SlipMeters } from "@/lib/thai-format";

/**
 * Which boxes the slip prints (V3 MeterChoice). On screen only — .meter-choice is hidden when printing.
 * Changing it rewrites ?meters= and keeps the other choices (month, room).
 */
export default function MeterChoice({ current }: { current: SlipMeters }) {
  const router = useRouter(), path = usePathname(), sp = useSearchParams();
  const pick = (m: SlipMeters) => {
    const q = new URLSearchParams(sp.toString());
    if (m === "both") q.delete("meters"); else q.set("meters", m);
    router.replace(`${path}${q.size ? `?${q}` : ""}`, { scroll: false });
  };
  return (
    <nav className="meter-choice" aria-label="เลือกมิเตอร์ที่จะพิมพ์" style={{ fontFamily: "var(--app-font)" }}>
      <span className="meter-choice-label">พิมพ์ช่องจด</span>
      {SLIP_METER_OPTIONS.map((o) => (
        <button key={o.value} type="button" onClick={() => pick(o.value)} aria-pressed={o.value === current} className={o.value === current ? "active" : undefined}>{o.label}</button>
      ))}
    </nav>
  );
}

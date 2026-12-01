"use client";

import { useState, useSyncExternalStore } from "react";

// Opened inside LINE's own browser, the app works but cannot print, and anything handed to Safari is not
// signed in. Suggest Safari + "Add to Home Screen" once; the owner can hide the tip for good.
const KEY = "ea-line-tip-hidden";
const read = () => {
  if (!/\bLine\//i.test(navigator.userAgent)) return false;
  try { return localStorage.getItem(KEY) !== "1"; } catch { return true; }
};

export default function LineTip() {
  const show = useSyncExternalStore(() => () => {}, read, () => false);
  const [hidden, setHidden] = useState(false);
  if (!show || hidden) return null;
  const hide = () => { try { localStorage.setItem(KEY, "1"); } catch { /* private mode */ } setHidden(true); };
  const openOutside = () => {
    const u = new URL(window.location.href);
    u.searchParams.set("openExternalBrowser", "1");
    window.location.href = u.toString();
  };
  return (
    <div role="note" className="mb-3 rounded-[20px] bg-warn-soft p-4 text-[15px] text-ink ring-1 ring-warn/40">
      <p className="font-semibold">กำลังเปิดแอปใน LINE</p>
      <p className="mt-1 text-ink-2">ใน LINE สั่งพิมพ์ไม่ได้ และบางครั้งต้องเข้าสู่ระบบใหม่ แนะนำเปิดใน Safari/Chrome แล้วกด แชร์ → “เพิ่มไปยังหน้าจอโฮม” จะได้ไอคอนแอปไว้ใช้ทุกวัน (เข้าสู่ระบบครั้งเดียว)</p>
      <div className="mt-3 grid grid-cols-2 gap-2">
        <button onClick={openOutside} className="min-h-12 rounded-2xl bg-brand font-semibold text-white">เปิดในเบราว์เซอร์</button>
        <button onClick={hide} className="min-h-12 rounded-2xl bg-surface font-semibold ring-1 ring-line-2">ไม่ต้องแสดงอีก</button>
      </div>
    </div>
  );
}

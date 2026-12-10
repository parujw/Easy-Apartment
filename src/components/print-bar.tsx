"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { RETURN_KEY } from "@/lib/nav";

// Browsers inside apps (LINE, Facebook, Messenger, Instagram, …) silently ignore window.print().
// LINE can hand the page to the phone's real browser with ?openExternalBrowser=1. For any other
// in-app browser we can't rely on the user agent, so we call print() and watch for the browser's
// "beforeprint" event: if no print dialog started, we show ways to open the page in Safari/Chrome.
const inLine = (ua: string) => /\bLine\//i.test(ua);
const isIOS = (ua: string) => /iPhone|iPad|iPod/i.test(ua) || (/Macintosh/.test(ua) && typeof document !== "undefined" && "ontouchend" in document);
const isAndroid = (ua: string) => /Android/i.test(ua);
const useUA = () => useSyncExternalStore(() => () => {}, () => navigator.userAgent, () => "");
// This page was handed from LINE to Safari/Chrome for printing. That browser is not signed in to the app,
// so "back" must not lead into the app (it would ask to log in): the owner goes back to LINE instead.
const useFromLine = () => useSyncExternalStore(() => () => {}, () => { const q = new URLSearchParams(location.search); return q.has("openExternalBrowser") || q.has("handoff"); }, () => false);

/** Top bar on print pages, styled like the app; hidden when printing (.print-bar is display:none in print CSS). */
/**
 * pdfHref: a GET link to a server-made PDF (invoice). pdfFetch: for owner pages the server cannot read
 * (no service account needed), the page sends what is on screen and gets the PDF back. Either one turns
 * "พิมพ์" into the PDF + share-sheet flow that works in home-screen apps and LINE.
 */
export default function PrintBar({ backHref, pdfHref, pdfFetch }: { backHref: string; pdfHref?: string; pdfFetch?: () => Promise<Response> }) {
  const canPdf = !!pdfHref || !!pdfFetch;
  const ua = useUA();
  const fromLine = useFromLine() && !inLine(ua);
  const [doneMsg, setDoneMsg] = useState(false);
  const [stuck, setStuck] = useState(false);
  const [copied, setCopied] = useState(false);
  // PDF: made on the server, then handed to the phone's share sheet (Print · Save to Files · LINE).
  // Opening the PDF itself inside a home-screen app leaves the owner on a page with no buttons at all.
  // Two taps on purpose: iOS only opens the share sheet straight from a tap, and making the PDF takes seconds.
  const [pdf, setPdf] = useState<"idle" | "making" | "error" | File>("idle");

  // iPhone/iPad: Safari's print does not report back, and home-screen apps cannot print at all. So the main
  // button hands a ready PDF to the share sheet (Print is in it). The PDF is made as the page opens, so one tap
  // opens the share sheet straight away.
  const iosShare = isIOS(ua) && canPdf && !inLine(ua);
  const prepared = useRef(false);
  useEffect(() => {
    if (!iosShare || prepared.current) return;
    prepared.current = true;
    void makePdf(true);
  });

  async function makePdf(quiet = false) {
    if (!canPdf) return;
    setPdf("making");
    try {
      const res = pdfFetch ? await pdfFetch() : await fetch(pdfHref!);
      if (!res.ok || !res.headers.get("content-type")?.includes("pdf")) throw new Error(String(res.status));
      const name = decodeURIComponent(res.headers.get("content-disposition")?.match(/filename\*?=(?:UTF-8'')?"?([^";]+)/i)?.[1] ?? "invoice.pdf");
      const file = new File([await res.blob()], name.endsWith(".pdf") ? name : `${name}.pdf`, { type: "application/pdf" });
      if (navigator.canShare?.({ files: [file] })) { setPdf(file); return; }
      if (quiet) { setPdf("idle"); return; } // no share sheet here: keep the normal buttons
      // computers: just download it
      const a = document.createElement("a");
      a.href = URL.createObjectURL(file); a.download = file.name; a.click();
      setPdf("idle");
    } catch {
      setPdf("error");
    }
  }
  async function sharePdf(file: File) {
    try { await navigator.share({ files: [file], title: file.name }); } catch { /* closed the share sheet */ }
    if (!iosShare) setPdf("idle"); // on iPhone keep it ready: the next tap opens the share sheet again
  }

  function back() {
    if (fromLine) { window.close(); setDoneMsg(true); return; }
    // Opened from an app screen: go straight back to it (works in home-screen apps, which have no back button).
    let ret: string | null = null;
    try { ret = sessionStorage.getItem(RETURN_KEY); sessionStorage.removeItem(RETURN_KEY); } catch { /* storage blocked */ }
    if (ret?.startsWith("/")) { window.location.href = ret; return; }
    // Return to where the user came from (keeps their place); a shared link opened directly goes to backHref.
    if (document.referrer.startsWith(window.location.origin) && window.history.length > 1) window.history.back();
    else window.location.href = backHref;
  }

  function print() {
    if (iosShare && pdf instanceof File) { void sharePdf(pdf); return; }
    // Inside LINE: printing is not possible, and Safari would ask to log in. The PDF opens right here in LINE,
    // and its share button prints or saves it; the owner stays signed in.
    if (inLine(ua) && pdfHref) { window.location.href = pdfHref; return; }
    if (inLine(ua) && pdfFetch) { void makePdf(); return; }
    if (inLine(ua)) {
      const url = new URL(window.location.href);
      url.searchParams.set("openExternalBrowser", "1");
      window.location.href = url.toString();
      return;
    }
    let started = false;
    const mark = () => { started = true; };
    window.addEventListener("beforeprint", mark, { once: true });
    window.print();
    setTimeout(() => {
      window.removeEventListener("beforeprint", mark);
      if (!started && !isIOS(ua)) { setStuck(true); if (canPdf && pdf === "idle") makePdf(); } // get the PDF ready for the share sheet
    }, 1200);
  }

  function openInBrowser() {
    const u = new URL(window.location.href);
    u.searchParams.set("handoff", "1"); // the browser it lands in is not signed in: its "back" must not go into the app
    const { host, pathname, search } = u;
    window.location.href = isAndroid(ua)
      ? `intent://${host}${pathname}${search}#Intent;scheme=https;end`
      : `x-safari-https://${host}${pathname}${search}`; // iOS 17+: opens the page in Safari
  }

  async function copy() {
    await navigator.clipboard.writeText(window.location.href).catch(() => {});
    setCopied(true);
  }

  return (
    <div className="print-bar fixed inset-x-0 top-0 z-10 border-b border-black/10 bg-background/95 backdrop-blur" style={{ fontFamily: "var(--app-font)" }}>
      <div className="mx-auto flex max-w-3xl items-center justify-between gap-2 px-4 py-2">
        <button type="button" onClick={back} className="min-h-12 rounded-xl bg-surface px-4 font-semibold text-foreground ring-1 ring-black/15">{fromLine ? "เสร็จแล้ว" : "‹ กลับ"}</button>
        <div className="flex gap-2">
          {canPdf && !inLine(ua) && !iosShare && (
            pdf instanceof File
              ? <button type="button" onClick={() => sharePdf(pdf)} className="min-h-12 rounded-xl bg-ink px-4 font-semibold text-white">แชร์ / บันทึก PDF</button>
              : <button type="button" onClick={() => makePdf()} disabled={pdf === "making"} className="min-h-12 rounded-xl bg-surface px-4 font-semibold text-foreground ring-1 ring-black/15 disabled:opacity-60">
                  {pdf === "making" ? "กำลังทำ PDF…" : "PDF"}
                </button>
          )}
          <button type="button" onClick={print} className="min-h-12 rounded-xl bg-[var(--app-brand)] px-5 font-semibold text-white">
            {iosShare ? (pdf === "making" ? "กำลังเตรียม…" : pdf instanceof File ? "พิมพ์ / บันทึก PDF" : "พิมพ์") : inLine(ua) ? (canPdf ? "PDF สำหรับพิมพ์" : "เปิดในเบราว์เซอร์เพื่อพิมพ์") : "พิมพ์"}
          </button>
        </div>
      </div>
      {inLine(ua) && !canPdf && (
        <p className="mx-auto max-w-3xl px-4 pb-2 text-[13px] text-muted">LINE สั่งพิมพ์ไม่ได้ ปุ่มนี้จะเปิดหน้านี้ใน Safari/Chrome ซึ่งอาจให้เข้าสู่ระบบครั้งแรก พิมพ์เสร็จแล้วกลับมาที่ LINE ได้เลย</p>
      )}
      {pdf instanceof File && !iosShare && (
        <p role="status" className="mx-auto max-w-3xl px-4 pb-2 text-sm text-foreground">PDF พร้อมแล้ว แตะ <b>แชร์ / บันทึก PDF</b> แล้วเลือก “พิมพ์”, “บันทึกลงไฟล์” หรือส่งทาง LINE</p>
      )}
      {pdf === "error" && (
        <p role="alert" className="mx-auto max-w-3xl px-4 pb-2 text-sm text-foreground">ทำ PDF ไม่สำเร็จ ลองอีกครั้ง หรือกด <b>พิมพ์</b></p>
      )}
      {doneMsg && (
        <p role="status" className="mx-auto max-w-3xl px-4 pb-3 text-sm font-semibold text-foreground">พิมพ์เสร็จแล้ว ปิดแท็บนี้ แล้วกลับไปที่แอปเดิมได้เลย (แอปเดิมยังเข้าสู่ระบบอยู่)</p>
      )}
      {stuck && (
        <div role="alert" className="mx-auto max-w-3xl space-y-2 px-4 pb-3 text-sm text-foreground">
          <p className="font-semibold">หน้านี้เปิดอยู่ในแอป ซึ่งสั่งพิมพ์ไม่ได้</p>
          {canPdf && <p>ทางที่ง่ายที่สุด: แตะ <b>PDF</b> ด้านบน รอสักครู่ แล้วแตะ <b>แชร์ / บันทึก PDF</b> เลือก “พิมพ์” หรือ “บันทึกลงไฟล์”</p>}
          <p>หรือเปิดใน{isAndroid(ua) ? " Chrome" : " Safari"} แล้วกดพิมพ์อีกครั้ง{isIOS(ua) ? " (หรือกดปุ่มเข็มทิศ 🧭 / เมนู ⋯ → “เปิดใน Safari”)" : " (หรือกดเมนู ⋮ → “เปิดในเบราว์เซอร์”)"}</p>
          <div className="grid grid-cols-2 gap-2">
            <button type="button" onClick={openInBrowser} className="min-h-12 rounded-xl bg-[var(--app-brand)] px-3 font-semibold text-white">
              เปิดใน{isAndroid(ua) ? " Chrome" : " Safari"}
            </button>
            <button type="button" onClick={copy} className="min-h-12 rounded-xl bg-surface px-3 font-semibold ring-1 ring-black/15">
              {copied ? "คัดลอกแล้ว ✓" : "คัดลอกลิงก์"}
            </button>
          </div>
          <button type="button" onClick={() => setStuck(false)} className="min-h-10 text-muted underline">ปิด</button>
        </div>
      )}
    </div>
  );
}

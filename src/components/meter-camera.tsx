"use client";

// AI meter reading. Two ways in:
//  · ถ่ายทีละห้อง — the app says which room and which meter, you take the photo, it moves on while AI reads.
//  · เลือกรูปจากเครื่อง — photos already taken, in any order; AI reads each one and the room is guessed from
//    the previous reading (see placePhotos). The owner confirms the room for each photo.
//  · ถ่ายรูปสมุด — a photo of the owner's handwritten logbook page (room + reading per line); AI reads every line.
// Nothing is saved here: the numbers go into the meter page, where the owner checks them and saves as usual.
import { useEffect, useRef, useState } from "react";
import { auth } from "@/lib/firebase";
import { Btn, Pill, Sheet } from "@/components/ui";
import { checkReading, matchSheet, placePhotos, used, type AiRead, type SheetRow, type MeterKind } from "@/lib/meter-ai";
import { thb } from "@/lib/model";

export type CamRoom = { id: string; number: string; name: string; elecPrev: number; waterPrev: number; elecDone: boolean; waterDone: boolean };
export type CamResult = { roomId: string; kind: MeterKind; value: string; note: string | null; photo: string };

type Shot = {
  key: number; url: string; status: "reading" | "done" | "error";
  ai: AiRead | null; error?: string; roomId: string; kind: MeterKind | ""; value: string; data: string;
};
const LABEL: Record<MeterKind, string> = { elec: "ไฟ", water: "น้ำ" };

/** Phone photos are 4000px+; the AI reads just as well at 1568px and the upload is ~10× smaller. */
async function shrink(file: File, max = 1568): Promise<{ data: string; url: string }> {
  let src: CanvasImageSource & { width: number; height: number };
  try { src = await createImageBitmap(file, { imageOrientation: "from-image" }); }
  catch {
    const img = new Image();
    img.src = URL.createObjectURL(file);
    await img.decode();
    src = img;
  }
  const s = Math.min(1, max / Math.max(src.width, src.height));
  const c = document.createElement("canvas");
  c.width = Math.round(src.width * s); c.height = Math.round(src.height * s);
  c.getContext("2d")!.drawImage(src, 0, 0, c.width, c.height);
  const blob = await new Promise<Blob>((ok, bad) => c.toBlob((b) => (b ? ok(b) : bad(new Error("แปลงรูปไม่ได้"))), "image/jpeg", 0.85));
  const data = await new Promise<string>((ok) => { const r = new FileReader(); r.onload = () => ok(String(r.result).split(",")[1]); r.readAsDataURL(blob); });
  return { data, url: URL.createObjectURL(blob) };
}

async function readPhoto(propertyId: string, data: string, kind?: MeterKind, prev?: number): Promise<AiRead> {
  const token = await auth().currentUser?.getIdToken();
  const res = await fetch("/api/meter-read", {
    method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
    body: JSON.stringify({ propertyId, image: data, mediaType: "image/jpeg", kind, prev: Number.isFinite(prev) ? prev : undefined }),
  });
  const j = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(res.status === 501 ? "ยังไม่ได้เปิดใช้ AI (ต้องตั้งค่า ANTHROPIC_API_KEY)" : j.error || "อ่านรูปไม่ได้ ลองใหม่");
  return j as AiRead;
}

/** One reading taken from a logbook page. */
type Line = { key: number; pageKey: number; roomText: string; roomId: string | null; kind: MeterKind; value: string; unclear: boolean; note: string | null; url: string };
type Page = { key: number; url: string; data: string; status: "reading" | "done" | "error"; error?: string; kind: "elec" | "water" | "both" };

async function readSheet(propertyId: string, data: string, sheetKind: Page["kind"]): Promise<SheetRow[]> {
  const token = await auth().currentUser?.getIdToken();
  const res = await fetch("/api/meter-read", {
    method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
    body: JSON.stringify({ propertyId, image: data, mediaType: "image/jpeg", mode: "sheet", sheetKind }),
  });
  const j = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(res.status === 501 ? "ยังไม่ได้เปิดใช้ AI (ต้องตั้งค่า ANTHROPIC_API_KEY)" : j.error || "อ่านรูปไม่ได้ ลองใหม่");
  return (j.rows ?? []) as SheetRow[];
}

export default function MeterCamera({ open, onClose, propertyId, rooms, onApply }: {
  open: boolean; onClose: () => void; propertyId: string; rooms: CamRoom[]; onApply: (r: CamResult[]) => void;
}) {
  const [mode, setMode] = useState<"walk" | "bulk" | "sheet">("walk");
  const [pages, setPages] = useState<Page[]>([]);
  const [lines, setLines] = useState<Line[]>([]);
  const [sheetKind, setSheetKind] = useState<Page["kind"]>("elec");
  const [shots, setShots] = useState<Shot[]>([]);
  const seq = useRef(0);
  // which meters to walk for: both, or only one (e.g. water meters are inside the rooms and done another day)
  const [only, setOnly] = useState<"both" | MeterKind>("both");
  const kinds = only === "both" ? (["elec", "water"] as const) : ([only] as const);
  const stepsFor = (ks: readonly MeterKind[]) => rooms.flatMap((r) => ks.map((kind) => ({ room: r, kind })));
  const firstOpen = (st: ReturnType<typeof stepsFor>) => Math.max(0, st.findIndex((s) => !(s.kind === "elec" ? s.room.elecDone : s.room.waterDone)));
  const steps = stepsFor(kinds);
  // mounted fresh each time it opens: start at the first meter that has no number yet
  const [step, setStep] = useState(() => firstOpen(steps));
  const chooseOnly = (o: "both" | MeterKind) => { setOnly(o); setStep(firstOpen(stepsFor(o === "both" ? ["elec", "water"] : [o]))); };

  const patch = (key: number, p: Partial<Shot>) => setShots((all) => all.map((s) => (s.key === key ? { ...s, ...p } : s)));
  const roomOf = (id: string) => rooms.find((r) => r.id === id);
  const prevOf = (id: string, kind: MeterKind | "") => { const r = roomOf(id); return !r || !kind ? NaN : kind === "elec" ? r.elecPrev : r.waterPrev; };

  async function run(key: number, data: string, kind?: MeterKind, prev?: number) {
    patch(key, { status: "reading", error: undefined });
    try {
      const ai = await readPhoto(propertyId, data, kind, prev);
      patch(key, { status: "done", ai, value: ai.reading ? String(Number(ai.reading)) : "" });
      return ai;
    } catch (e) {
      patch(key, { status: "error", error: (e as Error).message });
      return null;
    }
  }

  async function onWalkPhoto(file: File) {
    const { room, kind } = steps[step];
    const key = ++seq.current;
    const { data, url } = await shrink(file);
    setShots((all) => [{ key, url, data, status: "reading", ai: null, roomId: room.id, kind, value: "" }, ...all.filter((s) => !(s.roomId === room.id && s.kind === kind))]);
    setStep((i) => Math.min(i + 1, steps.length));
    run(key, data, kind, kind === "elec" ? room.elecPrev : room.waterPrev);
  }

  // Photos tenants send in a personal LINE chat: copy the picture in LINE, then paste it here.
  const [pasteMsg, setPasteMsg] = useState("");
  async function pasteImage() {
    setPasteMsg("");
    try {
      for (const item of await navigator.clipboard.read()) {
        const type = item.types.find((t) => t.startsWith("image/"));
        if (type) { onWalkPhoto(new File([await item.getType(type)], "paste", { type })); return; }
      }
      setPasteMsg("ยังไม่มีรูปที่คัดลอกไว้ ใน LINE กดค้างที่รูป แล้วเลือก “คัดลอก”");
    } catch {
      setPasteMsg("เครื่องนี้วางรูปไม่ได้ ใน LINE กดบันทึกรูปลงเครื่อง แล้วใช้ปุ่มอัปโหลดแทน");
    }
  }
  // Ctrl/⌘+V on a computer
  const walkPhoto = useRef(onWalkPhoto);
  useEffect(() => { walkPhoto.current = onWalkPhoto; });
  useEffect(() => {
    if (mode !== "walk") return;
    const onPaste = (e: ClipboardEvent) => {
      const f = [...(e.clipboardData?.files ?? [])].find((x) => x.type.startsWith("image/"));
      if (f) { e.preventDefault(); walkPhoto.current(f); }
    };
    window.addEventListener("paste", onPaste);
    return () => window.removeEventListener("paste", onPaste);
  }, [mode]);
  /** Jump straight to a room (photos from tenants arrive in any order). */
  function jumpTo(roomId: string) {
    const i = steps.findIndex((s) => s.room.id === roomId && !(s.kind === "elec" ? s.room.elecDone : s.room.waterDone));
    setStep(i >= 0 ? i : Math.max(0, steps.findIndex((s) => s.room.id === roomId)));
  }

  async function onBulk(files: FileList) {
    const list = [...files];
    const made = await Promise.all(list.map(async (f) => ({ key: ++seq.current, ...(await shrink(f)) })));
    setShots(made.map((m) => ({ ...m, status: "reading" as const, ai: null, roomId: "", kind: "" as const, value: "" })));
    const reads: (AiRead | null)[] = new Array(made.length).fill(null);
    let next = 0;
    // three at a time: quick, and kind to the AI rate limit
    await Promise.all(Array.from({ length: Math.min(3, made.length) }, async () => {
      while (next < made.length) { const i = next++; reads[i] = await run(made[i].key, made[i].data); }
    }));
    const placed = placePhotos(rooms.map((r) => ({ id: r.id, number: r.number, elecPrev: r.elecPrev, waterPrev: r.waterPrev })), reads);
    setShots((all) => all.map((s, i) => {
      const p = placed.find((x) => x.photo === i);
      const k = reads[i]?.meter;
      return p ? { ...s, roomId: p.roomId, kind: p.kind } : { ...s, kind: k === "elec" || k === "water" ? k : "" };
    }));
  }

  async function runPage(pg: Page) {
    setPages((all) => all.map((x) => (x.key === pg.key ? { ...x, status: "reading", error: undefined } : x)));
    try {
      const rows = await readSheet(propertyId, pg.data, pg.kind);
      const found: Line[] = matchSheet(rooms, rows).flatMap(({ row, room }) => (["elec", "water"] as const)
        .filter((k) => row[k] !== null)
        .map((k) => ({ key: ++seq.current, pageKey: pg.key, roomText: row.room, roomId: room?.id ?? null, kind: k,
          value: String(Number(row[k])), unclear: row.unclear, note: row.note, url: pg.url })));
      // a later page wins over an earlier one for the same room and meter
      setLines((all) => [...all.filter((l) => l.pageKey !== pg.key && !found.some((f) => f.roomId && f.roomId === l.roomId && f.kind === l.kind)), ...found]);
      setPages((all) => all.map((x) => (x.key === pg.key ? { ...x, status: "done" } : x)));
    } catch (e) {
      setPages((all) => all.map((x) => (x.key === pg.key ? { ...x, status: "error", error: (e as Error).message } : x)));
    }
  }
  async function onPage(file: File) {
    const { data, url } = await shrink(file);
    const pg: Page = { key: ++seq.current, url, data, status: "reading", kind: sheetKind };
    setPages((all) => [...all, pg]);
    runPage(pg);
  }
  const lineReady = lines.filter((l) => l.roomId && l.value.trim() !== "" && Number.isFinite(Number(l.value)));
  const lineNote = (l: Line) => checkReading(l.kind, prevOf(l.roomId ?? "", l.kind), Number(l.value), { meter: l.kind, reading: l.value, confidence: l.unclear ? "medium" : "high", problem: l.note });

  const ready = shots.filter((s) => s.roomId && s.kind && s.value.trim() !== "" && Number.isFinite(Number(s.value)));
  function finish() {
    onApply(ready.map((s) => ({
      roomId: s.roomId, kind: s.kind as MeterKind, value: s.value.trim(), photo: s.url,
      note: checkReading(s.kind as MeterKind, prevOf(s.roomId, s.kind), Number(s.value), s.ai),
    })).concat(lineReady.map((l) => ({ roomId: l.roomId!, kind: l.kind, value: l.value.trim(), photo: l.url, note: lineNote(l) }))));
    onClose();
  }
  const reading = shots.filter((s) => s.status === "reading").length + pages.filter((p) => p.status === "reading").length;

  const current = steps[step];
  const count = ready.length + lineReady.length;
  const footer = !shots.length && !pages.length ? undefined : (
    <Btn className="w-full" disabled={!count} onClick={finish}>
      {reading ? `AI กำลังอ่าน ${reading} รูป · ` : ""}ใส่เลข {count} ค่า
    </Btn>
  );

  return (
    <Sheet open={open} onClose={onClose} title="AI จดมิเตอร์" footer={footer}
      back={mode !== "walk" && !shots.length && !pages.length ? { label: "กลับ", onClick: () => setMode("walk") } : undefined}>
      {mode === "walk" && (
        <div className="mb-2 grid grid-cols-3 gap-1 rounded-2xl bg-line/60 p-1" role="radiogroup" aria-label="จดมิเตอร์อะไร">
          {([["both", "ไฟ + น้ำ"], ["elec", "ไฟอย่างเดียว"], ["water", "น้ำอย่างเดียว"]] as const).map(([k, t]) => (
            <button key={k} role="radio" aria-checked={only === k} onClick={() => chooseOnly(k)}
              className={`min-h-11 rounded-xl text-[15px] font-semibold ${only === k ? "bg-surface text-ink shadow-sm" : "text-muted"}`}>{t}</button>
          ))}
        </div>
      )}
      {mode === "walk" && (
        current ? (
          <div className="rounded-[24px] bg-surface p-5 text-center ring-1 ring-line">
            <p className="text-sm text-muted">{step + 1} / {steps.length}</p>
            <label className="relative mx-auto mt-1 flex w-fit items-center gap-1">
              <span className="text-[40px] font-bold leading-none">{current.room.number}</span>
              <span className="text-muted" aria-hidden="true">▾</span>
              <select aria-label="เปลี่ยนห้อง" className="absolute inset-0 opacity-0" value={current.room.id} onChange={(e) => jumpTo(e.target.value)}>
                {rooms.map((r) => <option key={r.id} value={r.id}>{r.number} {r.name}</option>)}
              </select>
            </label>
            <p className="mt-1 text-muted">{current.room.name}</p>
            <p className="mt-3 text-xl font-bold">{current.kind === "elec" ? "⚡ มิเตอร์ไฟ" : "💧 มิเตอร์น้ำ"}</p>
            {Number.isFinite(current.kind === "elec" ? current.room.elecPrev : current.room.waterPrev) && (
              <p className="num text-sm text-muted">ครั้งก่อน {thb(current.kind === "elec" ? current.room.elecPrev : current.room.waterPrev)}</p>
            )}
            <p className="mt-2 text-[13px] text-muted">{current.kind === "elec"
              ? "ถ่ายใกล้ๆ ให้ช่องตัวเลขใต้คำว่า kWh ชัด"
              : "ถ่ายตรงหน้าปัด ให้เห็นเลขสีดำชัด ไม่มีเงาหรือแสงสะท้อน"} แตะจอให้โฟกัสก่อนกดถ่าย</p>
            <label className="mt-3 flex min-h-16 cursor-pointer items-center justify-center gap-2 rounded-2xl bg-brand text-lg font-bold text-white active:bg-brand-dark">
              <CamIcon /> ถ่ายรูป{LABEL[current.kind]}
              <input type="file" accept="image/*" capture="environment" className="sr-only"
                onChange={(e) => { const f = e.target.files?.[0]; if (f) onWalkPhoto(f); e.target.value = ""; }} />
            </label>
            <div className="mt-2 grid grid-cols-2 gap-2">
              <label className="flex min-h-12 cursor-pointer items-center justify-center gap-2 rounded-2xl bg-surface font-semibold text-ink ring-1 ring-line-2">
                <GalleryIcon /> อัปโหลด
                <input type="file" accept="image/*" className="sr-only" aria-label={`อัปโหลดรูปมิเตอร์${LABEL[current.kind]} ห้อง ${current.room.number}`}
                  onChange={(e) => { const f = e.target.files?.[0]; if (f) onWalkPhoto(f); e.target.value = ""; }} />
              </label>
              <button type="button" onClick={pasteImage} className="flex min-h-12 items-center justify-center gap-2 rounded-2xl bg-surface font-semibold text-ink ring-1 ring-line-2">
                <PasteIcon /> วางรูปที่คัดลอก
              </button>
            </div>
            {pasteMsg && <p role="status" className="mt-1 text-[13px] text-warn-ink">{pasteMsg}</p>}
            <div className="mt-2 grid grid-cols-2 gap-2">
              <Btn kind="ghost" disabled={step === 0} onClick={() => setStep(step - 1)}>‹ ก่อนหน้า</Btn>
              <Btn kind="ghost" onClick={() => setStep(step + 1)}>ข้าม ›</Btn>
            </div>
          </div>
        ) : (
          <div className="rounded-[24px] bg-surface p-5 text-center ring-1 ring-line">
            <p className="text-xl font-bold">ถ่ายครบทุกห้องแล้ว</p>
            <p className="text-muted">ตรวจเลขด้านล่าง แล้วกด “ใส่เลข”</p>
            <label className="relative mt-2 inline-flex min-h-12 items-center gap-1 font-semibold text-brand">
              เลือกห้องเพื่อถ่าย/วางรูปใหม่ ▾
              <select aria-label="เลือกห้อง" className="absolute inset-0 opacity-0" value="" onChange={(e) => jumpTo(e.target.value)}>
                <option value="" disabled>เลือกห้อง</option>
                {rooms.map((r) => <option key={r.id} value={r.id}>{r.number} {r.name}</option>)}
              </select>
            </label>
          </div>
        )
      )}

      {mode === "walk" && !shots.length && (
        <button className="mt-2 flex min-h-12 w-full items-center justify-center gap-2 font-semibold text-brand" onClick={() => setMode("sheet")}>
          <BookIcon /> จดลงสมุดไว้แล้ว ถ่ายรูปสมุด
        </button>
      )}
      {mode === "walk" && !shots.length && (
        <label className="mt-2 flex min-h-12 cursor-pointer items-center justify-center gap-2 font-semibold text-brand">
          <GalleryIcon /> มีรูปถ่ายไว้แล้ว เลือกจากเครื่อง
          <input type="file" accept="image/*" multiple className="sr-only" onChange={(e) => { if (e.target.files?.length) { setMode("bulk"); onBulk(e.target.files); } e.target.value = ""; }} />
        </label>
      )}
      {mode === "sheet" && (
        <div className="rounded-[24px] bg-surface p-5 ring-1 ring-line">
          <p className="font-semibold">หน้านี้จดมิเตอร์อะไร</p>
          <div className="mt-2 grid grid-cols-3 gap-1 rounded-2xl bg-background p-1" role="radiogroup" aria-label="หน้านี้จดมิเตอร์อะไร">
            {([["elec", "ไฟ"], ["water", "น้ำ"], ["both", "ไฟ + น้ำ"]] as const).map(([k, t]) => (
              <button key={k} role="radio" aria-checked={sheetKind === k} onClick={() => setSheetKind(k)}
                className={`min-h-11 rounded-xl font-semibold ${sheetKind === k ? "bg-surface text-ink shadow-sm ring-1 ring-line-2" : "text-muted"}`}>{t}</button>
            ))}
          </div>
          <p className="mt-2 text-[13px] text-muted">{sheetKind === "both" ? "แต่ละบรรทัดมีเลขห้อง ตามด้วยเลขไฟ แล้วเลขน้ำ" : "แต่ละบรรทัดมีเลขห้อง ตามด้วยเลขมิเตอร์"} · ถ่ายตรงๆ ให้เห็นทั้งหน้า เลขที่ขีดฆ่า AI จะใช้เลขที่เขียนใหม่</p>
          <div className="mt-3 grid grid-cols-2 gap-2">
            <label className="flex min-h-14 cursor-pointer items-center justify-center gap-2 rounded-2xl bg-brand font-bold text-white active:bg-brand-dark">
              <CamIcon /> ถ่ายรูปสมุด
              <input type="file" accept="image/*" capture="environment" className="sr-only" onChange={(e) => { const f = e.target.files?.[0]; if (f) onPage(f); e.target.value = ""; }} />
            </label>
            <label className="flex min-h-14 cursor-pointer items-center justify-center gap-2 rounded-2xl bg-surface font-semibold ring-1 ring-line-2">
              <GalleryIcon /> อัปโหลด
              <input type="file" accept="image/*" multiple aria-label="อัปโหลดรูปสมุดจดมิเตอร์" className="sr-only" onChange={(e) => { for (const f of e.target.files ?? []) onPage(f); e.target.value = ""; }} />
            </label>
          </div>
          {pages.map((pg, i) => (
            <div key={pg.key} className="mt-3 flex items-center gap-3 text-sm">
              <a href={pg.url} target="_blank" rel="noreferrer" className="shrink-0">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={pg.url} alt={`รูปสมุดหน้า ${i + 1}`} className="h-14 w-11 rounded-lg object-cover" />
              </a>
              {pg.status === "reading" && <span className="flex items-center gap-2 text-muted"><span className="ea-spin h-4 w-4 rounded-full border-2 border-brand border-t-transparent" /> AI กำลังอ่านทั้งหน้า…</span>}
              {pg.status === "done" && <span className="text-brand">อ่านได้ {lines.filter((l) => l.pageKey === pg.key).length} ค่า</span>}
              {pg.status === "error" && <span className="text-bad-ink">{pg.error} <button className="min-h-10 font-semibold text-brand underline" onClick={() => runPage(pg)}>ลองใหม่</button></span>}
            </div>
          ))}
        </div>
      )}

      {lines.length > 0 && (
        <ul className="mt-3 divide-y divide-line overflow-hidden rounded-[20px] bg-surface ring-1 ring-line">
          {[...lines].sort((a, b) => a.roomText.localeCompare(b.roomText, "th", { numeric: true }) || a.kind.localeCompare(b.kind)).map((l) => {
            const prev = prevOf(l.roomId ?? "", l.kind);
            const warn = l.roomId && l.value ? lineNote(l) : null;
            return (
              <li key={l.key} className={`flex items-center gap-3 px-3 py-2 ${l.roomId ? "" : "opacity-55"}`}>
                <span className="w-16 shrink-0"><b className="block leading-tight">{l.roomText}</b><span className="text-[13px] text-muted">{LABEL[l.kind]}</span></span>
                <div className="min-w-0 flex-1">
                  <input aria-label={`${LABEL[l.kind]} ห้อง ${l.roomText}`} inputMode="numeric" disabled={!l.roomId}
                    className="num block min-h-11 w-full rounded-xl bg-background px-3 text-lg font-bold text-ink outline-none focus:ring-2 focus:ring-brand"
                    value={l.value} onChange={(e) => setLines((all) => all.map((x) => (x.key === l.key ? { ...x, value: e.target.value, unclear: false, note: null } : x)))} />
                  <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[13px]">
                    {!l.roomId && <span className="text-muted">ไม่มีในรายการที่ต้องจด (ห้องว่าง หรือออกบิลแล้ว)</span>}
                    {l.roomId && Number.isFinite(prev) && l.value && <span className="num text-muted">ครั้งก่อน {thb(prev)} · ใช้ {thb(used(prev, Number(l.value)))}</span>}
                    {warn && <Pill tone="warn">{warn}</Pill>}
                  </div>
                </div>
              </li>
            );
          })}
        </ul>
      )}

      {shots.length > 0 && (
        <ul className="mt-3 space-y-2">
          {shots.map((s) => {
            const prev = prevOf(s.roomId, s.kind);
            const warn = s.status === "done" && s.roomId && s.kind && s.value ? checkReading(s.kind, prev, Number(s.value), s.ai) : null;
            return (
              <li key={s.key} className="flex gap-3 rounded-[20px] bg-surface p-3 ring-1 ring-line">
                <a href={s.url} target="_blank" rel="noreferrer" className="shrink-0">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={s.url} alt="รูปมิเตอร์" className="h-20 w-20 rounded-xl object-cover" />
                </a>
                <div className="min-w-0 flex-1">
                  {mode === "bulk" ? (
                    <div className="flex gap-1.5">
                      <select aria-label="ห้อง" className="min-h-10 min-w-0 flex-1 rounded-xl bg-background px-2 font-semibold" value={s.roomId} onChange={(e) => patch(s.key, { roomId: e.target.value })}>
                        <option value="">เลือกห้อง</option>
                        {rooms.map((r) => <option key={r.id} value={r.id}>{r.number}</option>)}
                      </select>
                      <select aria-label="มิเตอร์" className="min-h-10 rounded-xl bg-background px-2 font-semibold" value={s.kind} onChange={(e) => patch(s.key, { kind: e.target.value as MeterKind })}>
                        <option value="">ไฟ/น้ำ?</option><option value="elec">ไฟ</option><option value="water">น้ำ</option>
                      </select>
                    </div>
                  ) : (
                    <p className="font-semibold">{roomOf(s.roomId)?.number} · {s.kind && LABEL[s.kind]}</p>
                  )}
                  {s.status === "reading" && <p className="mt-2 flex items-center gap-2 text-sm text-muted"><span className="ea-spin h-4 w-4 rounded-full border-2 border-brand border-t-transparent" /> AI กำลังอ่าน…</p>}
                  {s.status === "error" && (
                    <p className="mt-1 text-sm text-bad-ink">{s.error} <button className="min-h-10 font-semibold text-brand underline" onClick={() => run(s.key, s.data, s.kind || undefined, prev)}>ลองใหม่</button></p>
                  )}
                  {s.status === "done" && (
                    <>
                      <input aria-label="เลขที่อ่านได้" inputMode="numeric" className="num mt-1.5 block min-h-11 w-full rounded-xl bg-background px-3 text-lg font-bold text-ink outline-none focus:ring-2 focus:ring-brand"
                        value={s.value} placeholder="พิมพ์เลขเอง" onChange={(e) => patch(s.key, { value: e.target.value })} />
                      <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[13px]">
                        {Number.isFinite(prev) && s.value && <span className="num text-muted">ใช้ {thb(used(prev, Number(s.value)))} หน่วย</span>}
                        {warn ? <Pill tone="warn">{warn}</Pill> : s.value ? <Pill tone="ok">อ่านชัด</Pill> : <Pill tone="bad">{s.ai?.problem ?? "อ่านเลขไม่ได้"}</Pill>}
                        {mode === "bulk" && !s.roomId && s.value && <Pill tone="muted">เลือกห้องเอง</Pill>}
                      </div>
                    </>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </Sheet>
  );
}

function CamIcon() {
  return <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M4 8h3l2-3h6l2 3h3v11H4z" /><circle cx="12" cy="13" r="3.5" /></svg>;
}
function PasteIcon() {
  return <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><rect x="6" y="4" width="12" height="17" rx="2" /><path d="M9 4V3h6v1M9 11h6M9 15h4" /></svg>;
}
function BookIcon() {
  return <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M5 4h11a2 2 0 0 1 2 2v14H7a2 2 0 0 1-2-2z" /><path d="M9 8h5M9 12h5M5 18a2 2 0 0 1 2-2h11" /></svg>;
}
function GalleryIcon() {
  return <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="2" /><circle cx="9" cy="10" r="1.8" /><path d="M21 16l-5-5-9 9" /></svg>;
}

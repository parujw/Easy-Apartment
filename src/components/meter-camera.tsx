"use client";

// AI meter reading. Two ways in:
//  · ถ่ายทีละห้อง — the app says which room and which meter, you take the photo, it moves on while AI reads.
//  · เลือกรูปจากเครื่อง — photos already taken, in any order; AI reads each one and finds its room from the
//    room number in the picture or from the previous reading (see placePhotos).
// Nothing is saved here: the numbers go into the meter page, where the owner checks them and saves as usual.
import { useRef, useState } from "react";
import { auth } from "@/lib/firebase";
import { Btn, Pill, Sheet } from "@/components/ui";
import { checkReading, placePhotos, used, type AiRead, type MeterKind } from "@/lib/meter-ai";
import { thb } from "@/lib/model";

export type CamRoom = { id: string; number: string; name: string; elecPrev: number; waterPrev: number; elecDone: boolean; waterDone: boolean };
export type CamResult = { roomId: string; kind: MeterKind; value: string; note: string | null; photo: string };

type Shot = {
  key: number; url: string; status: "reading" | "done" | "error";
  ai: AiRead | null; error?: string; roomId: string; kind: MeterKind | ""; value: string; data: string;
};
const LABEL: Record<MeterKind, string> = { elec: "ไฟ", water: "น้ำ" };

/** Phone photos are 4000px+; the AI reads just as well at 1568px and the upload is ~10× smaller. */
async function shrink(file: File): Promise<{ data: string; url: string }> {
  let src: CanvasImageSource & { width: number; height: number };
  try { src = await createImageBitmap(file, { imageOrientation: "from-image" }); }
  catch {
    const img = new Image();
    img.src = URL.createObjectURL(file);
    await img.decode();
    src = img;
  }
  const s = Math.min(1, 1568 / Math.max(src.width, src.height));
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

export default function MeterCamera({ open, onClose, propertyId, rooms, onApply }: {
  open: boolean; onClose: () => void; propertyId: string; rooms: CamRoom[]; onApply: (r: CamResult[]) => void;
}) {
  const [mode, setMode] = useState<"pick" | "walk" | "bulk">("pick");
  const [shots, setShots] = useState<Shot[]>([]);
  const seq = useRef(0);
  const steps = rooms.flatMap((r) => (["elec", "water"] as const).map((kind) => ({ room: r, kind })));
  // mounted fresh each time it opens: start at the first meter that has no number yet
  const [step, setStep] = useState(() => Math.max(0, steps.findIndex((s) => !(s.kind === "elec" ? s.room.elecDone : s.room.waterDone))));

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

  const ready = shots.filter((s) => s.roomId && s.kind && s.value.trim() !== "" && Number.isFinite(Number(s.value)));
  function finish() {
    onApply(ready.map((s) => ({
      roomId: s.roomId, kind: s.kind as MeterKind, value: s.value.trim(), photo: s.url,
      note: checkReading(s.kind as MeterKind, prevOf(s.roomId, s.kind), Number(s.value), s.ai),
    })));
    onClose();
  }
  const reading = shots.filter((s) => s.status === "reading").length;

  const current = steps[step];
  const footer = mode === "pick" ? undefined : (
    <Btn className="w-full" disabled={!ready.length} onClick={finish}>
      {reading ? `AI กำลังอ่าน ${reading} รูป · ` : ""}ใส่เลข {ready.length} ค่า
    </Btn>
  );

  return (
    <Sheet open={open} onClose={onClose} title="AI จดมิเตอร์" footer={footer}
      back={mode !== "pick" && !shots.length ? { label: "กลับ", onClick: () => setMode("pick") } : undefined}>
      {mode === "pick" && (
        <div className="space-y-2.5">
          <p className="text-muted">ถ่ายรูปหน้าปัดมิเตอร์ แล้ว AI อ่านเลขให้ รูปไฟกับรูปน้ำแยกกันได้เลย เลขจะเข้าไปในหน้าจดมิเตอร์ให้ตรวจก่อนบันทึก</p>
          <button className="flex w-full items-center gap-3 rounded-[20px] bg-surface p-4 text-left ring-1 ring-line" onClick={() => setMode("walk")}>
            <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-brand-soft text-brand"><CamIcon /></span>
            <span><b className="block text-[17px]">ถ่ายทีละห้อง</b><span className="text-sm text-muted">เดินจดตอนนี้ แอปบอกว่าห้องไหน มิเตอร์อะไร</span></span>
          </button>
          <label className="flex w-full cursor-pointer items-center gap-3 rounded-[20px] bg-surface p-4 ring-1 ring-line">
            <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-brand-soft text-brand"><GalleryIcon /></span>
            <span><b className="block text-[17px]">เลือกรูปจากเครื่อง</b><span className="text-sm text-muted">ถ่ายไว้แล้ว เลือกได้หลายรูป ไม่ต้องเรียง AI หาห้องให้</span></span>
            <input type="file" accept="image/*" multiple className="sr-only" onChange={(e) => { if (e.target.files?.length) { setMode("bulk"); onBulk(e.target.files); } e.target.value = ""; }} />
          </label>
          <p className="px-1 pt-1 text-[13px] text-muted">ถ่ายให้เห็นตัวเลขชัด ไม่มีแสงสะท้อน ถ้าแปะเลขห้องไว้ข้างมิเตอร์ ให้ติดเลขห้องมาในรูปด้วย AI จะจับคู่ได้แม่นขึ้น</p>
        </div>
      )}

      {mode === "walk" && (
        current ? (
          <div className="rounded-[24px] bg-surface p-5 text-center ring-1 ring-line">
            <p className="text-sm text-muted">{step + 1} / {steps.length}</p>
            <p className="mt-1 text-[40px] font-bold leading-none">{current.room.number}</p>
            <p className="mt-1 text-muted">{current.room.name}</p>
            <p className="mt-3 text-xl font-bold">{current.kind === "elec" ? "⚡ มิเตอร์ไฟ" : "💧 มิเตอร์น้ำ"}</p>
            {Number.isFinite(current.kind === "elec" ? current.room.elecPrev : current.room.waterPrev) && (
              <p className="num text-sm text-muted">ครั้งก่อน {thb(current.kind === "elec" ? current.room.elecPrev : current.room.waterPrev)}</p>
            )}
            <p className="mt-2 text-[13px] text-muted">{current.kind === "elec"
              ? "ถ่ายใกล้ๆ ให้ช่องตัวเลขใต้คำว่า kWh ชัด ถ้ามีเลขห้องติดที่ตัวมิเตอร์ ให้ติดมาในรูปด้วย"
              : "ถ่ายตรงหน้าปัด ให้เห็นเลขสีดำชัด ไม่มีเงาหรือแสงสะท้อน"} แตะจอให้โฟกัสก่อนกดถ่าย</p>
            <label className="mt-3 flex min-h-16 cursor-pointer items-center justify-center gap-2 rounded-2xl bg-brand text-lg font-bold text-white active:bg-brand-dark">
              <CamIcon /> ถ่ายรูป{LABEL[current.kind]}
              <input type="file" accept="image/*" capture="environment" className="sr-only"
                onChange={(e) => { const f = e.target.files?.[0]; if (f) onWalkPhoto(f); e.target.value = ""; }} />
            </label>
            <div className="mt-2 grid grid-cols-2 gap-2">
              <Btn kind="ghost" disabled={step === 0} onClick={() => setStep(step - 1)}>‹ ก่อนหน้า</Btn>
              <Btn kind="ghost" onClick={() => setStep(step + 1)}>ข้าม ›</Btn>
            </div>
          </div>
        ) : (
          <div className="rounded-[24px] bg-surface p-5 text-center ring-1 ring-line">
            <p className="text-xl font-bold">ถ่ายครบทุกห้องแล้ว</p>
            <p className="text-muted">ตรวจเลขด้านล่าง แล้วกด “ใส่เลข”</p>
            <Btn kind="text" onClick={() => setStep(0)}>กลับไปห้องแรก</Btn>
          </div>
        )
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
                        {mode === "bulk" && !s.roomId && s.value && <Pill tone="muted">หาห้องไม่เจอ เลือกเอง</Pill>}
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
function GalleryIcon() {
  return <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="2" /><circle cx="9" cy="10" r="1.8" /><path d="M21 16l-5-5-9 9" /></svg>;
}

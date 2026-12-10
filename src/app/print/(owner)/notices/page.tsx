import { Suspense } from "react";
import Notices from "./notices";
import "../../slips.css";
import "../../notices.css";

export const metadata = { title: "ใบแจ้งเตือนชำระค่าเช่า" };

export default function NoticesPage() {
  return <Suspense fallback={<p style={{ padding: 24 }}>กำลังโหลด…</p>}><Notices /></Suspense>;
}

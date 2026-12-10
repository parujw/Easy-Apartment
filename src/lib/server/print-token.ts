// Short-lived signed links for owner print pages rendered to PDF on the server.
// The invoice PDF can open a public page; owner pages (notices) need a link that proves who asked,
// because the headless browser making the PDF is not signed in. The key is derived from the
// service-account secret, so no extra setting is needed and it never reaches the browser.
import { createHash } from "node:crypto";
import { SignJWT, jwtVerify } from "jose";

const key = () => {
  const raw = process.env.FIREBASE_SERVICE_ACCOUNT;
  if (!raw) throw new Error("FIREBASE_SERVICE_ACCOUNT is not set");
  return createHash("sha256").update(`print-link:${(JSON.parse(raw) as { private_key?: string }).private_key ?? raw}`).digest();
};

export type NoticeLink = { pid: string; min: number; room: string };

export async function signNoticeLink(link: NoticeLink): Promise<string> {
  return new SignJWT({ ...link }).setProtectedHeader({ alg: "HS256" }).setIssuedAt().setExpirationTime("10m").setSubject("notices").sign(key());
}

/** The link's content, or null when it is forged, for something else, or expired. */
export async function readNoticeLink(token: string): Promise<NoticeLink | null> {
  try {
    const { payload } = await jwtVerify(token, key(), { algorithms: ["HS256"], subject: "notices" });
    if (typeof payload.pid !== "string") return null;
    return { pid: payload.pid, min: Number(payload.min) || 0, room: typeof payload.room === "string" ? payload.room : "" };
  } catch {
    return null;
  }
}

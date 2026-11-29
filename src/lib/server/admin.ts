// firebase-admin for server routes only. Credentials come from the FIREBASE_SERVICE_ACCOUNT env var
// (the service-account JSON, set as a sensitive variable in Vercel) — never from a file in the repo.
import { cert, getApps, initializeApp, type App } from "firebase-admin/app";
import { createRemoteJWKSet, jwtVerify } from "jose";
import { getFirestore } from "firebase-admin/firestore";

function app(): App {
  if (getApps().length) return getApps()[0];
  const raw = process.env.FIREBASE_SERVICE_ACCOUNT;
  if (!raw) throw new Error("FIREBASE_SERVICE_ACCOUNT is not set");
  return initializeApp({ credential: cert(JSON.parse(raw)) });
}
export const adminDb = () => getFirestore(app());

// Firebase ID tokens are checked with jose instead of firebase-admin/auth: on Vercel that module fails to load
// (its jwks-rsa dependency require()s the ES-module-only jose), which broke every signed-in API route.
const googleKeys = createRemoteJWKSet(new URL("https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com"));
const projectId = () => (JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT ?? "{}") as { project_id?: string }).project_id
  ?? process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID ?? "easy-apartment";
/** The user id in a Firebase ID token, or null when the token is missing, expired or not from this project. */
export async function verifyIdToken(token: string | null | undefined): Promise<string | null> {
  if (!token) return null;
  const pid = projectId();
  try {
    const { payload } = await jwtVerify(token, googleKeys, { issuer: `https://securetoken.google.com/${pid}`, audience: pid, algorithms: ["RS256"] });
    return typeof payload.sub === "string" && payload.sub ? payload.sub : null;
  } catch (e) {
    console.warn("verifyIdToken:", (e as Error).message, "project", pid);
    return null;
  }
}

/** The signed-in user (Firebase ID token in Authorization: Bearer) and their role in a property. */
export async function memberRole(req: Request, propertyId: string): Promise<{ uid: string; role: string } | null> {
  const uid = await verifyIdToken(req.headers.get("authorization")?.replace(/^Bearer\s+/i, ""));
  if (!uid) return null;
  const p = await adminDb().doc(`properties/${propertyId}`).get();
  const role = (p.data()?.members as Record<string, string> | undefined)?.[uid];
  return role ? { uid, role } : null;
}

/** Subscription still active (paid until + 3 days grace) — same rule as firestore.rules. */
export function activeProperty(data: FirebaseFirestore.DocumentData | undefined): boolean {
  const until = data?.paidUntil?.toMillis?.() as number | undefined;
  return !!until && until + 3 * 864e5 > Date.now();
}

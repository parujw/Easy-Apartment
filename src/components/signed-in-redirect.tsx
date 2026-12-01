"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { onAuthStateChanged } from "firebase/auth";
import { auth } from "@/lib/firebase";

/** Already signed in → go to the app. A home-screen icon saved on the landing or login page used to stop
 *  there every time the phone restarted the app, which looked like being logged out. */
export default function SignedInRedirect() {
  const router = useRouter();
  useEffect(() => onAuthStateChanged(auth(), (user) => { if (user) router.replace("/rooms"); }), [router]);
  return null;
}

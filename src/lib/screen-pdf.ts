// "พิมพ์" on owner print pages (payment notices, meter slips): window.print does nothing in iPhone
// home-screen apps and LINE, so — like the invoice — the print bar hands over a PDF made on the server.
// Only the signed-in screen can read the data, so it sends the sheets it shows (POST /api/pdf/html).
import { auth } from "./firebase";

/** Screen-only parts of print pages; print CSS hides them too, this keeps them out of the upload. */
const SCREEN_ONLY = ".print-bar, .notice-filter, .notice-summary, .blank-setup, .meter-choice";

export async function screenPdf(name: string): Promise<Response> {
  // LINE QR codes are drawn a moment after the page shows: wait (up to 3 s) until none is pending
  for (let i = 0; i < 30 && document.querySelector("main.slips [data-qr-pending]"); i++) {
    await new Promise((r) => setTimeout(r, 100));
  }
  const main = document.querySelector("main.slips")?.cloneNode(true) as HTMLElement | undefined;
  if (!main) throw new Error("no sheets");
  main.querySelectorAll(SCREEN_ONLY).forEach((el) => el.remove());
  const head = [...document.head.querySelectorAll('link[rel="stylesheet"], style')].map((el) => el.outerHTML).join("");
  const html = `<!doctype html><html lang="th"><head><meta charset="utf-8"><base href="${location.origin}/">${head}</head>` +
    `<body><div class="print-screen" style="font-family: Sarabun, sans-serif">${main.outerHTML}</div></body></html>`;
  const token = await auth().currentUser?.getIdToken();
  return fetch("/api/pdf/html", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${token ?? ""}` },
    body: JSON.stringify({ html, name }),
  });
}

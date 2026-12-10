// Renders one of our own print pages to a real PDF on the server, so "พิมพ์" works everywhere:
// inside LINE, home-screen apps and any browser (they can't all print, but every phone opens a PDF).
import type { Browser } from "puppeteer-core";

let shared: Promise<Browser> | null = null;

async function browser(): Promise<Browser> {
  const puppeteer = (await import("puppeteer-core")).default;
  if (process.env.VERCEL || process.env.AWS_LAMBDA_FUNCTION_NAME) {
    const chromium = (await import("@sparticuz/chromium")).default;
    return puppeteer.launch({ args: chromium.args, executablePath: await chromium.executablePath(), headless: true });
  }
  // local development: any Chrome/Chromium on the machine
  const executablePath = process.env.CHROME_PATH ?? "/opt/pw-browsers/chromium-1243/chrome-linux64/chrome";
  return puppeteer.launch({ executablePath, headless: true, args: ["--no-sandbox"] });
}

/** url must be one of our print pages; `ready` is a CSS selector that appears once its data has loaded. */
export async function renderPdf(url: string, ready: string): Promise<Uint8Array> {
  shared ??= browser();
  let b: Browser;
  try { b = await shared; if (!b.connected) throw new Error("closed"); } catch { shared = browser(); b = await shared; }
  const page = await b.newPage();
  try {
    await page.emulateMediaType("print");
    await page.goto(url, { waitUntil: "domcontentloaded", timeout: 20_000 }); // Firestore keeps a connection open: never "idle"
    await page.waitForSelector(ready, { timeout: 15_000 });
    await page.evaluate(() => document.fonts.ready.then(() => undefined));
    await new Promise((r) => setTimeout(r, 400)); // QR image settles
    return await page.pdf({ format: "A4", printBackground: true, preferCSSPageSize: true });
  } finally {
    await page.close().catch(() => {});
  }
}

/**
 * A PDF of HTML the owner's own screen sent (pages the server cannot read itself, like the payment
 * reminders). Only this app's own files and inline data load: any other address in the HTML is
 * blocked, so posted HTML cannot make the server fetch other sites or internal addresses.
 */
export async function renderHtmlPdf(html: string, origin: string): Promise<Uint8Array> {
  shared ??= browser();
  let b: Browser;
  try { b = await shared; if (!b.connected) throw new Error("closed"); } catch { shared = browser(); b = await shared; }
  const page = await b.newPage();
  // The HTML is served to the page under this app's own address (answered right here, the server is never
  // asked), so its stylesheets and fonts load as same-origin. A blank page (setContent) has no origin and
  // Chrome refuses to load them, which printed the reminders with no styling.
  const self = `${origin}/__pdf__/${Date.now()}`;
  try {
    await page.setJavaScriptEnabled(false);
    await page.setRequestInterception(true);
    page.on("request", (r) => {
      const url = r.url();
      if (url === self) void r.respond({ status: 200, contentType: "text/html; charset=utf-8", body: html });
      else if (url.startsWith("data:") || url.startsWith(`${origin}/_next/static/`)) void r.continue();
      else void r.abort();
    });
    await page.emulateMediaType("print");
    await page.goto(self, { waitUntil: "load", timeout: 20_000 });
    await page.evaluate(() => document.fonts.ready.then(() => undefined));
    return await page.pdf({ format: "A4", printBackground: true, preferCSSPageSize: true });
  } finally {
    await page.close().catch(() => {});
  }
}

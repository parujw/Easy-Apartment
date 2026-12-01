/** Full page load in the same tab. Print/PDF pages use this: pop-ups and new tabs are blocked inside LINE and home-screen apps. */
export const hardGo = (url: string) => {
  // Remember where we came from: in a home-screen app there is no browser back button and the referrer is
  // often empty, so the print page's "‹ กลับ" uses this to return to the same app screen.
  try { sessionStorage.setItem(RETURN_KEY, location.pathname + location.search); } catch { /* storage blocked */ }
  window.location.href = url;
};
export const RETURN_KEY = "ea-return";

/** The page's window. Tests replace it with a fake one. */
export type Browser = Window & typeof globalThis;

/** Without them the SDK can't work, so it does nothing. */
export function isSupported(win: Browser): boolean {
  return !!win.fetch && !!win.URL && !!win.crypto?.getRandomValues && !!win.TextEncoder;
}

const ROBOTS =
  /bot|crawl|spider|slurp|headless|lighthouse|phantomjs|facebookexternalhit|google-inspectiontool|googleother/i;

/** Search engines, link previews and automated tests, which would count as visitors. */
export function isRobot({ navigator }: Browser): boolean {
  // Cubot is a brand of phones.
  return !!navigator.webdriver || ROBOTS.test(navigator.userAgent.replace(/cubot/gi, ''));
}

/** A random UUID v4. `crypto.randomUUID` doesn't exist in `http://` pages or in Safari before 15.4. */
export function newId(win: Browser): string {
  const bytes = win.crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6]! & 0x0f) | 0x40;
  bytes[8] = (bytes[8]! & 0x3f) | 0x80;
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
  return hex.replace(/^(.{8})(.{4})(.{4})(.{4})/, '$1-$2-$3-$4-');
}

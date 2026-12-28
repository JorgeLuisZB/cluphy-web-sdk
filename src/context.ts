import type { Browser } from './browser.ts';
import type { JsonObject } from './values.ts';
import { VERSION } from './version.ts';

export const LIBRARY = 'uxtracker-web';

/** In order: most browsers also say they are another one. */
const BROWSERS: [name: string, version: RegExp][] = [
  ['Facebook', /FBAV\/([\d.]+)/],
  ['Instagram', /Instagram ([\d.]+)/],
  ['TikTok', /(?:musical_ly|trill|BytedanceWebview)[_/]([\w.]+)/],
  ['Edge', /Edg(?:A|iOS)?\/([\d.]+)/],
  ['Opera', /(?:OPR|OPiOS|OPT)\/([\d.]+)/],
  ['Samsung Internet', /SamsungBrowser\/([\d.]+)/],
  ['Firefox', /(?:Firefox|FxiOS)\/([\d.]+)/],
  ['Chrome', /(?:Chrome|CriOS)\/([\d.]+)/],
  ['Safari', /Version\/([\d.]+).*Safari/],
];

/** What goes with every event, besides the page. The user agent itself is never sent. */
export function contextOf(win: Browser): JsonObject {
  const { navigator, screen } = win;
  const os = osOf(navigator);
  const context: JsonObject = {
    library: { name: LIBRARY, version: VERSION },
    os: { name: os },
    device: { type: deviceOf(os, navigator.userAgent) },
    screen: { width: screen.width, height: screen.height, density: win.devicePixelRatio },
  };
  const browser = browserOf(navigator.userAgent);
  if (browser) {
    context.browser = browser;
  }
  if (navigator.language) {
    context.locale = navigator.language;
  }
  const { timeZone } = new Intl.DateTimeFormat().resolvedOptions();
  if (timeZone) {
    context.timezone = timeZone;
  }
  return context;
}

function browserOf(userAgent: string): JsonObject | null {
  for (const [name, version] of BROWSERS) {
    const match = version.exec(userAgent);
    if (match) {
      return { name, version: match[1]!.split('.').slice(0, 2).join('.') };
    }
  }
  return null;
}

function osOf({ userAgent, maxTouchPoints }: Navigator): string {
  if (/iPhone|iPod/.test(userAgent)) return 'iOS';
  // An iPad says it is a Mac, but no Mac has a touch screen.
  if (/iPad/.test(userAgent) || (/Macintosh/.test(userAgent) && maxTouchPoints > 1)) return 'iPadOS';
  if (/Android/.test(userAgent)) return 'Android';
  if (/CrOS/.test(userAgent)) return 'ChromeOS';
  if (/Windows/.test(userAgent)) return 'Windows';
  if (/Macintosh/.test(userAgent)) return 'macOS';
  if (/Linux/.test(userAgent)) return 'Linux';
  return 'other';
}

function deviceOf(os: string, userAgent: string): string {
  if (/\bTV\b|SmartTV|Tizen.*TV|Web0S/i.test(userAgent)) return 'tv';
  if (os === 'iOS') return 'phone';
  if (os === 'iPadOS') return 'tablet';
  if (os === 'Android') return /Mobile/.test(userAgent) ? 'phone' : 'tablet';
  return os === 'other' ? 'other' : 'desktop';
}

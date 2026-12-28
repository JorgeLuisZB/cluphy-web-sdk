import type { Browser } from './browser.ts';
import type { Logger } from './logger.ts';

export interface KeyValues {
  get(key: string): string | null;
  /** Null removes it. */
  set(key: string, value: string | null): void;
}

const PREFIX = 'uxtracker_';

/** The site's `localStorage`. What doesn't fit there, or all of it when it is blocked, lasts as long as the page. */
export class LocalValues implements KeyValues {
  private readonly storage: Storage | null;
  private readonly memory = new Map<string, string>();

  constructor(win: Browser) {
    this.storage = storageOf(win);
  }

  get(key: string): string | null {
    return this.memory.get(key) ?? this.storage?.getItem(PREFIX + key) ?? null;
  }

  set(key: string, value: string | null): void {
    this.memory.delete(key);
    try {
      if (value !== null && this.storage) {
        this.storage.setItem(PREFIX + key, value);
        return;
      }
    } catch {
      // Full. An old value must not come back when the page closes.
    }
    this.storage?.removeItem(PREFIX + key);
    if (value !== null) {
      this.memory.set(key, value);
    }
  }

  /** Those that start with `start`, in order. */
  keys(start: string): string[] {
    const stored = Object.keys(this.storage ?? {})
      .filter((key) => key.startsWith(PREFIX + start))
      .map((key) => key.slice(PREFIX.length));
    return [...stored, ...[...this.memory.keys()].filter((key) => key.startsWith(start))].sort();
  }
}

/** Reading `localStorage` throws when the browser blocks it. */
function storageOf(win: Browser): Storage | null {
  try {
    const storage = win.localStorage;
    storage.setItem(`${PREFIX}test`, '1');
    storage.removeItem(`${PREFIX}test`);
    return storage;
  } catch {
    return null;
  }
}

const COOKIE = 'uxtracker';
const COOKIE_SECONDS = 365 * 24 * 60 * 60;

/** One cookie that every subdomain reads. Without it yet, or once it expires, what this subdomain remembers. */
export class SharedValues implements KeyValues {
  private readonly win: Browser;
  private readonly domain: string;
  private readonly local: KeyValues;
  private readonly names: string[];

  constructor(win: Browser, domain: string, local: KeyValues, names: string[], logger: Logger) {
    this.win = win;
    this.domain = domain;
    this.local = local;
    this.names = names;
    const shared = this.read();
    if (shared) {
      names.forEach((name) => local.set(name, shared[name] ?? null));
    } else if (!this.canWrite()) {
      logger.warn(
        `The browser refuses cookies for cookieDomain '${domain}'; the visitor isn't shared between subdomains`,
      );
    }
  }

  get(key: string): string | null {
    const shared = this.read();
    return shared ? (shared[key] ?? null) : this.local.get(key);
  }

  set(key: string, value: string | null): void {
    const values = this.read() ?? Object.fromEntries(this.names.map((name) => [name, this.local.get(name)]));
    this.local.set(key, value);
    values[key] = value;
    this.write(JSON.stringify(values), COOKIE_SECONDS);
  }

  private read(): Record<string, string | null> | null {
    const cookie = this.win.document.cookie.split('; ').find((text) => text.startsWith(`${COOKIE}=`));
    try {
      return cookie ? JSON.parse(decodeURIComponent(cookie.slice(COOKIE.length + 1))) : null;
    } catch {
      return null;
    }
  }

  private canWrite(): boolean {
    this.write('{}', 60);
    const written = !!this.read();
    this.write('', 0);
    return written;
  }

  private write(value: string, seconds: number): void {
    const secure = this.win.location.protocol === 'https:' ? '; Secure' : '';
    this.win.document.cookie = `${COOKIE}=${encodeURIComponent(value)}; Domain=${this.domain}; Path=/; Max-Age=${seconds}; SameSite=Lax${secure}`;
  }
}

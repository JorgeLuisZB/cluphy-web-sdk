import type { UxTrackerClient, UxTrackerConfig } from '../src/api.ts';
import type { Browser } from '../src/browser.ts';
import { createClient } from '../src/client.ts';

export const CHROME =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/129.0.6668.59 Safari/537.36';
export const CONFIG: UxTrackerConfig = { writeKey: 'uxt_pk_test_mx_key', serverUrl: 'https://i.test/mx' };

/** What the SDK sends. Tests read it as it is. */
export type SentEvent = Record<string, any>;

export interface FakeRequest {
  url: string;
  events: SentEvent[];
  sentAt: string;
  init: RequestInit;
}

type FakeAnswer = { status: number; body?: unknown; headers?: Record<string, string> } | 'no network';

const ACCEPTED = (events: unknown[]) => ({ status: 200, body: { accepted: events.length, rejected: [] } });

/** Gives its keys like the real one, and has a size. */
class FakeStorage {
  static capacity = Infinity;

  getItem(key: string): string | null {
    return Object.keys(this).includes(key) ? (this as any)[key] : null;
  }
  setItem(key: string, value: string): void {
    const size = Object.entries({ ...this, [key]: value }).reduce(
      (total, [name, text]) => total + name.length + `${text}`.length,
      0,
    );
    if (size > FakeStorage.capacity) {
      throw new Error('QuotaExceededError');
    }
    (this as any)[key] = value;
  }
  removeItem(key: string): void {
    delete (this as any)[key];
  }
}

/** A browser with its clock, its storage and its tabs, and the server that answers it. */
export class FakeBrowser {
  now = Date.parse('2026-12-27T18:00:00.000Z');
  requests: FakeRequest[] = [];
  /** What the server answers. By default it accepts everything. */
  answer: (events: SentEvent[]) => FakeAnswer = ACCEPTED;
  readonly cookies = new Map<string, string>();
  readonly storages = new Map<string, FakeStorage>();
  readonly locks = new Set<string>();
  userAgent = CHROME;
  storageBlocked = false;
  onLine = true;

  set capacity(value: number) {
    FakeStorage.capacity = value;
  }

  open(url = 'https://shop.test/', options: Partial<FakePageOptions> = {}): FakePage {
    return new FakePage(this, url, { referrer: '', title: 'Title', ...options });
  }

  storage(origin = 'https://shop.test'): Record<string, string> {
    return this.storages.get(origin) as unknown as Record<string, string>;
  }

  /** The events that arrived, without the repeated ones, as the server stores them. */
  get received(): SentEvent[] {
    const events = this.requests.flatMap((request) => request.events);
    return [...new Map(events.map((event) => [event.event_id, event])).values()];
  }

  get names(): string[] {
    return this.received.map(({ name, type }) => name ?? type);
  }
}

interface FakePageOptions {
  referrer: string;
  title: string;
  window: Partial<Record<string, unknown>>;
}

interface Timer {
  id: number;
  at: number;
  every: number | null;
  run: () => void;
}

/** A tab with a page and its SDK. */
export class FakePage {
  readonly browser: FakeBrowser;
  readonly win: Browser;
  readonly tracker: UxTrackerClient;
  readonly logs: string[] = [];
  readonly document: EventTarget & { title: string; referrer: string; visibilityState: string; prerendering?: boolean };
  private url: URL;
  private timers: Timer[] = [];
  private nextTimer = 1;
  private closed = false;

  constructor(browser: FakeBrowser, url: string, options: Partial<FakePageOptions>) {
    this.browser = browser;
    this.url = new URL(url);
    const page = this;
    const origin = this.url.origin;
    const document = Object.assign(new EventTarget(), {
      title: options.title!,
      referrer: options.referrer!,
      visibilityState: 'visible',
    });
    Object.defineProperty(document, 'cookie', {
      get: () => page.cookies(),
      set: (text: string) => page.setCookie(text),
    });
    this.document = document;
    const log = (level: string) => (message: string) => void this.logs.push(`${level} ${message}`);
    const goTo = (_: unknown, __: string, to?: string | URL | null) => void (this.url = new URL(to ?? '', this.url));
    const win = Object.assign(new EventTarget(), {
      document,
      history: { pushState: goTo, replaceState: goTo },
      navigator: {
        userAgent: browser.userAgent,
        language: 'es-MX',
        maxTouchPoints: 0,
        webdriver: false,
        sendBeacon: (to: string, body: string) => {
          void this.fetch(to, { body, method: 'beacon' }).catch(() => undefined);
          return true;
        },
        locks: {
          request: async (name: string, _: unknown, task: (lock: unknown) => unknown) => {
            if (browser.locks.has(name)) return task(null);
            browser.locks.add(name);
            try {
              return await task({});
            } finally {
              browser.locks.delete(name);
            }
          },
        },
      },
      screen: { width: 1512, height: 982 },
      devicePixelRatio: 2,
      console: { debug: log('debug'), warn: log('warn'), error: log('error') },
      crypto: globalThis.crypto,
      Date: { now: () => browser.now },
      Math: { random: () => 0.5 },
      URL,
      TextEncoder,
      Request: class {
        get keepalive() {
          return false;
        }
      },
      fetch: (to: string, init: RequestInit) => this.fetch(to, init),
      setTimeout: (run: () => void, wait: number) => this.schedule(run, wait, null),
      setInterval: (run: () => void, wait: number) => this.schedule(run, wait, wait),
      clearTimeout: (id: number) => void (this.timers = this.timers.filter((timer) => timer.id !== id)),
      ...options.window,
    });
    Object.defineProperty(win, 'location', { get: () => page.url });
    Object.defineProperty(win.navigator, 'onLine', { get: () => browser.onLine });
    Object.defineProperty(win, 'localStorage', {
      get: () => {
        if (browser.storageBlocked) throw new Error('SecurityError');
        if (!browser.storages.has(origin)) browser.storages.set(origin, new FakeStorage());
        return browser.storages.get(origin);
      },
    });
    this.win = win as unknown as Browser;
    this.tracker = createClient(this.win);
  }

  /** Starts the SDK. The first page view is recorded when the title is ready. */
  start(config: Partial<UxTrackerConfig> = {}): UxTrackerClient {
    this.tracker.initialize({ ...CONFIG, ...config });
    return this.tracker;
  }

  /** As a single-page app does. */
  navigate(url: string, title = `Title of ${url}`): void {
    this.win.history.pushState(null, '', url);
    this.document.title = title;
  }

  /** Lets time pass, and what was sent be answered. */
  async wait(seconds: number): Promise<void> {
    const end = this.browser.now + seconds * 1000;
    for (;;) {
      await answers();
      const next = this.timers.filter(({ at }) => at <= end).sort((one, other) => one.at - other.at)[0];
      if (!next) break;
      this.browser.now = Math.max(this.browser.now, next.at);
      if (next.every) next.at += next.every;
      else this.timers = this.timers.filter((timer) => timer !== next);
      next.run();
    }
    this.browser.now = end;
    await answers();
  }

  hide(): void {
    this.document.visibilityState = 'hidden';
    this.document.dispatchEvent(new Event('visibilitychange'));
  }

  /** Nobody is left to read the answers. */
  async close(): Promise<void> {
    this.hide();
    this.win.dispatchEvent(new Event('pagehide'));
    this.closed = true;
    this.timers = [];
    await answers();
    this.browser.locks.clear();
  }

  private schedule(run: () => void, wait: number, every: number | null): number {
    this.timers.push({ id: this.nextTimer, at: this.browser.now + wait, every, run });
    return this.nextTimer++;
  }

  private async fetch(url: string, init: RequestInit): Promise<Response> {
    const { sent_at: sentAt, events } = JSON.parse(init.body as string);
    const answer = this.browser.answer(events);
    if (answer !== 'no network') {
      this.browser.requests.push({ url, events, sentAt, init });
    }
    await answers(1);
    if (this.closed) {
      return new Promise(() => undefined);
    }
    if (answer === 'no network') {
      throw new TypeError('Failed to fetch');
    }
    const body = typeof answer.body === 'string' ? answer.body : JSON.stringify(answer.body ?? {});
    return new Response(body, { status: answer.status, headers: answer.headers });
  }

  private cookies(): string {
    return [...this.browser.cookies].map(([name, value]) => `${name}=${value}`).join('; ');
  }

  private setCookie(text: string): void {
    const [pair, ...attributes] = text.split('; ');
    const [name, value] = pair!.split('=') as [string, string];
    const domain = attributes.find((attribute) => attribute.startsWith('Domain='))!.slice(7);
    if (!`.${this.url.hostname}`.endsWith(domain)) {
      return;
    }
    if (attributes.includes('Max-Age=0')) this.browser.cookies.delete(name);
    else this.browser.cookies.set(name, value);
  }
}

async function answers(turns = 6): Promise<void> {
  for (let turn = 0; turn < turns; turn++) {
    await new Promise((resolve) => setImmediate(resolve));
  }
}

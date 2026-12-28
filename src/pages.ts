import type { Browser } from './browser.ts';
import type { Logger } from './logger.ts';
import type { Settings } from './settings.ts';
import { cut, type JsonObject } from './values.ts';

/** Apps change the title some time after the address. */
const TITLE_WAIT_MS = 200;
const CAMPAIGN = ['utm_source', 'utm_medium', 'utm_campaign', 'utm_term', 'utm_content'];
/** The longest value a report can filter by. */
const MAX_CAMPAIGN_LENGTH = 255;

interface Address {
  url: string;
  /** How the site calls the page. */
  path: string;
  /** Changes with the page, also between two that are called the same. */
  page: string;
}

/** The page the person is on, and when it changes. */
export class Pages {
  private readonly win: Browser;
  private readonly settings: Settings;
  private readonly logger: Logger;
  private readonly seen: (at: number) => void;
  private address: Address | null;
  private referrer: string | undefined;
  /** The page whose view was recorded last. */
  private recorded: Address | null = null;
  /** A page view whose title may not be ready. */
  private waiting: { at: number; timer: number } | null = null;

  /** @param seen records a view of `current()` */
  constructor(win: Browser, settings: Settings, logger: Logger, seen: (at: number) => void) {
    this.win = win;
    this.settings = settings;
    this.logger = logger;
    this.seen = seen;
    this.address = this.here();
    this.referrer = this.arrivedFrom();
  }

  /** The `utm_*` of the address the page opened with. */
  campaign(): JsonObject {
    const parameters = new this.win.URL(this.win.location.href).searchParams;
    const values = CAMPAIGN.map((name) => [name, cut(parameters.get(name) ?? '', MAX_CAMPAIGN_LENGTH)] as const);
    return Object.fromEntries(values.filter(([, value]) => value));
  }

  /** Null in the pages that the site skips. */
  current(): { url: string; path: string; referrer?: string; title?: string } | null {
    const { title } = this.win.document;
    return (
      this.address && {
        url: cut(this.address.url),
        path: cut(this.address.path),
        ...(this.referrer && { referrer: cut(this.referrer) }),
        ...(title && { title: cut(title) }),
      }
    );
  }

  /** Follows the changes of address, and records the pages unless the site does it by hand. */
  watch(at: number): void {
    const { history } = this.win;
    for (const name of ['pushState', 'replaceState'] as const) {
      const change = history[name];
      history[name] = (...args: Parameters<History['pushState']>) => {
        change.apply(history, args);
        this.check();
      };
    }
    this.win.addEventListener('popstate', () => this.check());
    this.win.addEventListener('hashchange', () => this.check());
    this.wait(at);
  }

  /** Records the view that was waiting for its title, if there is one. */
  settle(): boolean {
    if (!this.waiting) {
      return false;
    }
    const { at, timer } = this.waiting;
    this.win.clearTimeout(timer);
    this.waiting = null;
    this.record(at);
    return true;
  }

  record(at: number): void {
    if (this.address) {
      this.recorded = this.address;
      this.seen(at);
    }
  }

  /** The address may have changed, and the page with it. */
  private check(): void {
    try {
      const address = this.here();
      if (address?.page === this.address?.page) {
        return;
      }
      if (!this.waiting) {
        this.referrer = this.address?.url;
      }
      this.address = address;
      // Going through a page that sends the person back to where they were isn't a view.
      if (this.waiting && address?.page === this.recorded?.page) {
        this.win.clearTimeout(this.waiting.timer);
        this.waiting = null;
        return;
      }
      this.wait(this.win.Date.now());
    } catch (error) {
      this.logger.debug(`The change of page wasn't recorded: ${error}`);
    }
  }

  private wait(at: number): void {
    if (!this.settings.trackPageviews) {
      return;
    }
    this.win.clearTimeout(this.waiting?.timer);
    this.waiting = { at, timer: this.win.setTimeout(() => this.settle(), TITLE_WAIT_MS) };
  }

  private here(): Address | null {
    return this.toAddress(this.win.location.href);
  }

  /** The page of this site, or of another one, where the person comes from. */
  private arrivedFrom(): string | undefined {
    const { referrer } = this.win.document;
    if (!referrer) {
      return undefined;
    }
    const url = new this.win.URL(referrer);
    return url.origin === this.win.location.origin
      ? this.toAddress(referrer)?.url
      : originOf(url) + url.pathname + this.rest(url, url.hash);
  }

  private toAddress(href: string): Address | null {
    const url = new this.win.URL(href);
    let path: string | null;
    try {
      path = this.settings.pagePath(url);
    } catch (error) {
      this.logger.warn(`pagePath failed, so the page isn't recorded: ${error}`);
      return null;
    }
    if (!path) {
      return null;
    }
    // An address after the `#` can have parameters too.
    path = this.settings.captureQueryParams ? path : path.split('?')[0]!;
    const isAfterHash = path.includes('#');
    return {
      path,
      url: `${originOf(url)}${path.startsWith('/') ? '' : '/'}${path}${this.rest(url, isAfterHash ? '' : url.hash)}`,
      page: `${url.pathname}${isAfterHash ? url.hash.split('?')[0] : ''} ${path}`,
    };
  }

  /** What follows the path. Without the parameters, except the campaign, because they often carry personal data. */
  private rest({ searchParams, search }: URL, hash: string): string {
    if (this.settings.captureQueryParams) {
      return search + hash;
    }
    const campaign = [...searchParams].filter(([name]) => CAMPAIGN.includes(name));
    return campaign.length ? `?${new URLSearchParams(campaign)}` : '';
  }
}

/** `URL.origin` is 'null' in `android-app://com.example`, which is what a page opened from an app receives. */
function originOf({ protocol, host }: URL): string {
  return `${protocol}//${host}`;
}

import type { Browser } from './browser.ts';
import { LIBRARY } from './context.ts';
import type { Logger } from './logger.ts';
import type { EventQueue, QueuedEvent } from './queue.ts';
import type { Settings } from './settings.ts';
import type { KeyValues } from './storage.ts';
import { VERSION } from './version.ts';

const MAX_BATCH_EVENTS = 100;
const MAX_BATCH_BYTES = 900_000;
/** Browsers refuse more than 64 KB when the page closes. */
const MAX_LEAVING_BYTES = 60_000;
const MAX_BACKOFF_SECONDS = 300;
const DEFAULT_RETRY_AFTER_SECONDS = 60;
const MAX_RETRY_AFTER_SECONDS = 3600;
const TIMEOUT_MS = 30_000;
const REFUSED = 'refused';
const REFUSED_MS = 60 * 60 * 1000;

interface Answer {
  status: number;
  /** Null when it isn't JSON. */
  body: AnswerBody | null;
  text: string;
  retryAfter: string | null;
}

interface AnswerBody {
  accepted?: unknown;
  error?: { code?: string };
  rejected?: { event_id?: string; code?: string; message?: string }[];
}

/**
 * Sends the queue in order and applies the rules for the answers and the retries. Events leave the queue only when
 * UxTracker itself says so: any other answer keeps them for a later try.
 */
export class Uploader {
  private readonly win: Browser;
  private readonly settings: Settings;
  private readonly queue: EventQueue;
  private readonly values: KeyValues;
  private readonly logger: Logger;
  private readonly url: string;
  private sending: Promise<void> | null = null;
  private leaving = false;
  private attempt = 0;
  private notBefore = 0;
  private retry: number | undefined;
  private maxBatchEvents = MAX_BATCH_EVENTS;

  constructor(win: Browser, settings: Settings, queue: EventQueue, values: KeyValues, logger: Logger) {
    this.win = win;
    this.settings = settings;
    this.queue = queue;
    this.values = values;
    this.logger = logger;
    // The key goes in the address and the body as text, so the browser doesn't ask for permission first.
    const query = `key=${encodeURIComponent(settings.writeKey)}&lib=${LIBRARY}/${VERSION}`;
    this.url = `${settings.serverUrl}/v1/batch?${query}`;
  }

  /** Sends batches until the queue is empty or one can't be sent now. Resolves when it stops. */
  flush(): Promise<void> {
    const end = () => {
      this.sending = null;
    };
    this.sending ??= this.exclusively(() => this.sendAll()).then(end, end);
    return this.sending;
  }

  /** When the page may be closing: one request that the browser finishes without it. */
  flushOnLeave(): void {
    // Hiding and closing the page come together, and the limit is for both requests.
    const events = !this.leaving && this.canSend() ? this.queue.peekNew(MAX_BATCH_EVENTS, MAX_LEAVING_BYTES) : [];
    if (!events.length) {
      return;
    }
    if ('keepalive' in this.win.Request.prototype) {
      this.queue.markAsLeft(events);
      this.leaving = true;
      void this.send(events, true).then(() => (this.leaving = false));
    } else if (this.win.navigator.sendBeacon(this.url, this.envelope(events))) {
      this.queue.markAsLeft(events);
    }
  }

  /**
   * One tab at a time, or two would send the same events. The one that is sending also sends the events of the others.
   */
  private async exclusively(task: () => Promise<void>): Promise<void> {
    const { locks } = this.win.navigator;
    if (!locks) {
      return task();
    }
    let started = false;
    const start = () => {
      started = true;
      return task();
    };
    try {
      await locks.request('uxtracker', { ifAvailable: true }, (lock) => (lock ? start() : undefined));
    } catch {
      // Some frames can't use locks.
      if (!started) {
        await task();
      }
    }
  }

  private async sendAll(): Promise<void> {
    while (this.canSend()) {
      const events = this.queue.peek(this.maxBatchEvents, MAX_BATCH_BYTES);
      if (!events.length) {
        this.maxBatchEvents = MAX_BATCH_EVENTS;
        return;
      }
      if (!(await this.send(events, false))) {
        return;
      }
    }
  }

  private canSend(): boolean {
    const now = this.win.Date.now();
    if (this.isRefused(now)) {
      return false;
    }
    const left = this.notBefore - now;
    // More than that means that the clock was changed.
    if (left > 0 && left <= MAX_RETRY_AFTER_SECONDS * 1000) {
      this.retryIn(left);
      return false;
    }
    return this.win.navigator.onLine !== false;
  }

  /** Whether to go on with the next batch. */
  private async send(events: QueuedEvent[], keepalive: boolean): Promise<boolean> {
    try {
      return this.handle(await this.post(events, keepalive), events);
    } catch (error) {
      this.logger.debug(`Could not send ${events.length} events to ${this.settings.serverUrl}: ${error}`);
      this.backOff();
      return false;
    }
  }

  private async post(events: QueuedEvent[], keepalive: boolean): Promise<Answer> {
    const abort = new AbortController();
    const timeout = this.win.setTimeout(() => abort.abort(), TIMEOUT_MS);
    try {
      const response = await this.win.fetch(this.url, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain' },
        body: this.envelope(events),
        cache: 'no-store',
        credentials: 'omit',
        keepalive,
        redirect: 'error',
        referrerPolicy: 'no-referrer',
        signal: abort.signal,
      });
      const text = await response.text();
      return { status: response.status, text, body: toJson(text), retryAfter: response.headers.get('Retry-After') };
    } finally {
      this.win.clearTimeout(timeout);
    }
  }

  /** `sent_at` is new in every attempt. */
  private envelope(events: QueuedEvent[]): string {
    const sentAt = new Date(this.win.Date.now()).toISOString();
    return `{"sent_at":"${sentAt}","events":[${events.map(({ json }) => json).join(',')}]}`;
  }

  /** Whether to go on with the next batch. */
  private handle({ status, body, text, retryAfter }: Answer, events: QueuedEvent[]): boolean {
    const refused = !!body?.error?.code;
    if (status === 200 && typeof body?.accepted === 'number') {
      this.queue.remove(events);
      this.attempt = 0;
      // After a 413 the batches grow back, or a long queue would go one event at a time.
      this.maxBatchEvents = Math.min(MAX_BATCH_EVENTS, this.maxBatchEvents * 2);
      body.rejected?.forEach((event) =>
        this.logger.warn(`Server rejected event ${event.event_id}: ${event.code} (${event.message})`),
      );
      return true;
    }
    if (status === 413 && events.length > 1) {
      this.maxBatchEvents = Math.floor(events.length / 2);
      return true;
    }
    if (refused && [400, 413, 415].includes(status)) {
      this.logger.error(`Server refused ${events.length} events, which are dropped (${status}): ${text}`);
      this.queue.remove(events);
      return true;
    }
    if (refused && [401, 403].includes(status)) {
      this.refuse(`${status}: ${text}`);
    } else if (status === 429) {
      const seconds = Math.min(MAX_RETRY_AFTER_SECONDS, Math.max(1, Number(retryAfter) || DEFAULT_RETRY_AFTER_SECONDS));
      this.logger.debug(`Rate limited; retrying in ${seconds} s`);
      this.waitFor(seconds * 1000);
    } else {
      if (status < 500 && this.attempt === 0) {
        // A wrong serverUrl, or a proxy that answered instead. Logged once, not in every retry.
        this.logger.error(
          `The answer (${status}) isn't from UxTracker. Check serverUrl: ${this.settings.serverUrl}. Events are kept.`,
        );
      }
      this.backOff();
    }
    return false;
  }

  /**
   * Trying again in every page would fail too, and the server blocks an address with many refusals, which many phones
   * can share.
   */
  private refuse(answer: string): void {
    this.logger.error(`Server refused the write key (${answer}). Nothing is sent for an hour; events are kept.`);
    this.values.set(REFUSED, `${this.win.Date.now() + REFUSED_MS} ${this.settings.writeKey}`);
  }

  private isRefused(now: number): boolean {
    const [until, writeKey] = this.values.get(REFUSED)?.split(' ') ?? [];
    const left = Number(until) - now;
    return writeKey === this.settings.writeKey && left > 0 && left <= REFUSED_MS;
  }

  /** Exponential, with full jitter: random(0, min(300, 2^attempt)) seconds. */
  private backOff(): void {
    this.attempt++;
    const seconds = Math.min(MAX_BACKOFF_SECONDS, 2 ** this.attempt) * this.win.Math.random();
    this.logger.debug(`Retrying in ${seconds.toFixed(1)} s (attempt ${this.attempt})`);
    this.waitFor(seconds * 1000);
  }

  private waitFor(milliseconds: number): void {
    this.notBefore = this.win.Date.now() + milliseconds;
    this.retryIn(milliseconds);
  }

  private retryIn(milliseconds: number): void {
    this.win.clearTimeout(this.retry);
    this.retry = this.win.setTimeout(() => void this.flush(), milliseconds);
  }
}

function toJson(text: string): AnswerBody | null {
  try {
    const body: unknown = JSON.parse(text);
    return typeof body === 'object' ? (body as AnswerBody) : null;
  } catch {
    return null;
  }
}

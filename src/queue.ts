import type { Browser } from './browser.ts';
import type { LocalValues } from './storage.ts';

export interface QueuedEvent {
  id: string;
  json: string;
}

const EVENT = 'event_';
const LEFT = 'left';

/**
 * The events that UxTracker hasn't confirmed, of every tab and earlier page. Each one has its own entry, so two tabs
 * writing at the same time lose nothing. Their names put them in order.
 */
export class EventQueue {
  private readonly win: Browser;
  private readonly values: LocalValues;
  private readonly page: string;
  private count = 0;

  constructor(win: Browser, values: LocalValues, page: string) {
    this.win = win;
    this.values = values;
    this.page = page;
  }

  add(json: string): void {
    const time = this.win.Date.now().toString(36).padStart(9, '0');
    this.values.set(`${EVENT}${time}_${(this.count++).toString(36).padStart(5, '0')}_${this.page}`, json);
  }

  get size(): number {
    return this.ids().length;
  }

  /** The oldest ones, as long as they fit. One alone always does. */
  peek(maxEvents: number, maxBytes: number): QueuedEvent[] {
    return this.read(this.ids(), maxEvents, maxBytes);
  }

  /** Those that no page has tried to send when it closed. */
  peekNew(maxEvents: number, maxBytes: number): QueuedEvent[] {
    const left = this.values.get(LEFT) ?? '';
    return this.read(
      this.ids().filter((id) => id > left),
      maxEvents,
      maxBytes,
    );
  }

  /**
   * They were sent when the page closed, and nobody will read the answer. They wait for a page that can, but the next
   * one doesn't send them again when it closes too.
   */
  markAsLeft(events: QueuedEvent[]): void {
    this.values.set(LEFT, events[events.length - 1]!.id);
  }

  remove(events: QueuedEvent[]): void {
    events.forEach(({ id }) => this.values.set(id, null));
  }

  /** Drops the oldest beyond `max`, and says how many. */
  trimTo(max: number): number {
    const ids = this.ids();
    const extra = ids.slice(0, Math.max(0, ids.length - max));
    extra.forEach((id) => this.values.set(id, null));
    return extra.length;
  }

  clear(): void {
    this.trimTo(0);
  }

  private ids(): string[] {
    return this.values.keys(EVENT);
  }

  private read(ids: string[], maxEvents: number, maxBytes: number): QueuedEvent[] {
    const events: QueuedEvent[] = [];
    let bytes = 0;
    for (const id of ids.slice(0, maxEvents)) {
      const json = this.values.get(id);
      if (json === null) {
        continue; // Another tab has just sent it.
      }
      bytes += byteLength(json) + 1; // Plus the comma.
      if (events.length && bytes > maxBytes) {
        break;
      }
      events.push({ id, json });
    }
    return events;
  }
}

export function byteLength(text: string): number {
  return new TextEncoder().encode(text).length;
}

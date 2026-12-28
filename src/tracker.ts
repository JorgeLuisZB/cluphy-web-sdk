import type { Properties } from './api.ts';
import { type Browser, newId } from './browser.ts';
import { contextOf } from './context.ts';
import type { Logger } from './logger.ts';
import { Pages } from './pages.ts';
import { EventQueue, byteLength } from './queue.ts';
import type { Settings } from './settings.ts';
import { SHARED_NAMES, State } from './state.ts';
import { LocalValues, SharedValues } from './storage.ts';
import { Uploader } from './uploader.ts';
import { type JsonObject, cut, toProperties, toText } from './values.ts';

const MAX_NAME_LENGTH = 200;
const MAX_ID_LENGTH = 255;
const MAX_EVENT_BYTES = 32 * 1024;
const MAX_GROUP_TYPES = 5;
const GROUP_TYPE = /^[a-z][a-z0-9_]{0,49}$/;
/** The time of the last event is written at most this often. */
const ACTIVITY_WRITE_MS = 5000;

/** What the SDK does, with the same rules as the Android and iOS ones. */
export class Tracker {
  private readonly win: Browser;
  private readonly settings: Settings;
  private readonly logger: Logger;
  private readonly state: State;
  private readonly queue: EventQueue;
  private readonly uploader: Uploader;
  private readonly pages: Pages;
  /** How the person arrived at this page. Kept here until the visit can be recorded. */
  private campaign: JsonObject;

  constructor(win: Browser, settings: Settings, logger: Logger) {
    this.win = win;
    this.settings = settings;
    this.logger = logger;
    const local = new LocalValues(win);
    const shared = settings.cookieDomain
      ? new SharedValues(win, settings.cookieDomain, local, SHARED_NAMES, logger)
      : local;
    this.state = new State(shared, local);
    this.queue = new EventQueue(win, local, newId(win).slice(0, 8));
    this.uploader = new Uploader(win, settings, this.queue, local, logger);
    this.pages = new Pages(win, settings, logger, (at) => this.recordPage(at));
    this.campaign = this.pages.campaign();
  }

  start(at: number): void {
    const { win, settings } = this;
    this.begin(at);
    this.pages.watch(at);
    win.setInterval(() => void this.flush(), settings.flushIntervalSeconds * 1000);
    win.addEventListener('online', () => void this.flush());
    win.document.addEventListener('visibilitychange', () => win.document.visibilityState === 'hidden' && this.leave());
    win.addEventListener('pagehide', () => this.leave());
    // The browser kept the page and shows it again, which would be a new load in others.
    win.addEventListener('pageshow', (event) => {
      if (event.persisted && settings.trackPageviews) {
        this.pages.record(win.Date.now());
      }
    });
    this.logger.debug(
      `Started: distinct_id=${this.distinctId()} opted_out=${this.isOptedOut()} waiting=${this.queue.size}`,
    );
  }

  // ─── Public API ───────────────────────────────────────────────────────────

  track(name: string, properties: Properties | undefined, at: number): void {
    if (typeof name !== 'string' || !name.trim() || name.length > MAX_NAME_LENGTH) {
      this.logger.warn(`track ignored: the name is empty or longer than ${MAX_NAME_LENGTH} characters`);
      return;
    }
    if (name.startsWith('$')) {
      this.logger.warn(`track ignored: names starting with $ are reserved (${name})`);
      return;
    }
    this.enqueueTrack(name, toProperties(properties, 'properties', this.logger), at);
  }

  screen(name: string, properties: Properties | undefined, at: number): void {
    const text = String(name ?? '');
    if (!text.trim()) {
      this.logger.warn('screen ignored: the name is empty');
      return;
    }
    const values = toProperties(properties, 'properties', this.logger);
    this.enqueueTrack('$screen', { ...values, $screen_name: cut(text) }, at);
  }

  pageview(at: number): void {
    this.pages.settle();
    this.pages.record(at);
  }

  identify(userId: string, traits: Properties | undefined, at: number): void {
    const id = String(userId ?? '').trim();
    if (!id || id.length > MAX_ID_LENGTH) {
      this.logger.warn(`identify ignored: userId must be 1..${MAX_ID_LENGTH} characters`);
      return;
    }
    const values = toProperties(traits, 'traits', this.logger);
    const hasTraits = Object.keys(values).length > 0;
    this.enqueue(at, () => {
      const { userId: current, anonymousId } = this.state;
      if (id === current && !hasTraits) {
        return null;
      }
      this.state.userId = id;
      return {
        ...this.baseEvent('identify', at),
        // Only for who was anonymous: two known users are never the same person.
        ...(current === null && { anonymous_id: anonymousId }),
        ...(hasTraits && { traits: values }),
      };
    });
  }

  group(type: string, key: string, traits: Properties | undefined, at: number): void {
    const groupKey = String(key ?? '');
    if (!GROUP_TYPE.test(type)) {
      this.logger.warn(`group ignored: groupType '${type}' must match ${GROUP_TYPE.source}`);
      return;
    }
    if (!groupKey || groupKey.length > MAX_ID_LENGTH) {
      this.logger.warn(`group ignored: groupKey must be 1..${MAX_ID_LENGTH} characters`);
      return;
    }
    const values = toProperties(traits, 'traits', this.logger);
    this.enqueue(at, () => {
      const groups = { ...this.state.groups, [type]: groupKey };
      if (Object.keys(groups).length > MAX_GROUP_TYPES) {
        this.logger.warn(`group ignored: at most ${MAX_GROUP_TYPES} group types`);
        return null;
      }
      this.state.groups = groups;
      return {
        ...this.baseEvent('group', at),
        group_type: type,
        group_key: groupKey,
        ...(Object.keys(values).length > 0 && { traits: values }),
      };
    });
  }

  unsetGroup(type: string): void {
    const { [type]: _, ...groups } = this.state.groups;
    this.state.groups = groups;
  }

  register(properties: Properties): void {
    if (!this.isOptedOut()) {
      const values = toProperties(properties, 'super properties', this.logger);
      this.state.superProperties = { ...this.state.superProperties, ...values };
    }
  }

  unregister(key: string): void {
    const { [key]: _, ...properties } = this.state.superProperties;
    this.state.superProperties = properties;
  }

  /** The events that are waiting keep the identity they were created with. */
  reset(at: number): void {
    this.pages.settle();
    this.state.userId = null;
    this.state.superProperties = {};
    this.state.groups = {};
    // There is none while nothing may be stored.
    if (this.state.anonymousId) {
      this.state.anonymousId = newId(this.win);
      this.newSession(at);
    }
  }

  async flush(): Promise<void> {
    if (this.isOptedOut()) {
      this.queue.clear();
      return;
    }
    this.pages.settle();
    await this.uploader.flush();
  }

  optOut(): void {
    this.state.optedOut = true;
    this.queue.clear();
  }

  optIn(at: number): void {
    if (!this.isOptedOut()) {
      return;
    }
    this.state.optedOut = false;
    this.begin(at);
    // The person is still on the page that couldn't be recorded.
    if (this.settings.trackPageviews && !this.pages.settle()) {
      this.pages.record(at);
    }
  }

  isOptedOut(): boolean {
    return this.state.optedOut ?? this.settings.optOutByDefault;
  }

  distinctId(): string | null {
    return this.state.distinctId;
  }

  // ─── Visits ───────────────────────────────────────────────────────────────

  /** Nothing is stored of who hasn't accepted. */
  private begin(at: number): void {
    if (this.isOptedOut()) {
      return;
    }
    this.continueVisit(at);
    if (Object.keys(this.campaign).length) {
      this.state.campaign = this.campaign;
      this.campaign = {};
    }
  }

  private continueVisit(at: number): void {
    const { anonymousId, sessionId, lastActivityAt } = this.state;
    if (!anonymousId) {
      this.state.anonymousId = newId(this.win);
    }
    // In both directions, because the clock can be changed.
    if (!sessionId || Math.abs(at - lastActivityAt) > this.settings.sessionTimeoutSeconds * 1000) {
      this.newSession(at);
    } else if (at - lastActivityAt > ACTIVITY_WRITE_MS) {
      this.state.lastActivityAt = at;
    }
  }

  private newSession(at: number): void {
    this.state.sessionId = newId(this.win);
    this.state.lastActivityAt = at;
    this.state.campaign = {};
  }

  private leave(): void {
    if (!this.isOptedOut()) {
      this.pages.settle();
      this.uploader.flushOnLeave();
    }
  }

  // ─── Events ───────────────────────────────────────────────────────────────

  private recordPage(at: number): void {
    const page = this.pages.current()!;
    const properties = Object.fromEntries(Object.entries(page).map(([name, value]) => [`$${name}`, value]));
    this.enqueueTrack('$pageview', properties, at);
  }

  private enqueueTrack(name: string, properties: JsonObject, at: number): void {
    this.enqueue(at, () => {
      const { campaign, superProperties, groups } = this.state;
      return {
        ...this.baseEvent('track', at),
        name,
        properties: { ...campaign, ...superProperties, ...properties },
        ...(Object.keys(groups).length > 0 && { groups }),
      };
    });
  }

  private baseEvent(type: string, at: number): JsonObject {
    const page = this.pages.current();
    return {
      event_id: newId(this.win),
      type,
      distinct_id: this.state.distinctId,
      timestamp: new Date(at).toISOString(),
      session_id: this.state.sessionId,
      context: { ...contextOf(this.win), ...(page && { page }) },
    };
  }

  /** @param create returns null when there is nothing to send */
  private enqueue(at: number, create: () => JsonObject | null): void {
    if (this.isOptedOut()) {
      return;
    }
    // The view of this page goes before what the person does in it.
    this.pages.settle();
    this.continueVisit(at);
    const event = create();
    if (!event) {
      return;
    }
    const json = toText(event);
    if (byteLength(json) > MAX_EVENT_BYTES) {
      this.logger.warn(`Event dropped: larger than ${MAX_EVENT_BYTES / 1024} KB`);
      return;
    }
    this.queue.add(json);
    this.logger.debug(`Queued ${event.type} ${event.name ?? ''}`);
    const { size } = this.queue;
    if (size > this.settings.maxQueueSize) {
      this.logger.warn(`Queue full; dropped the ${this.queue.trimTo(this.settings.maxQueueSize)} oldest events`);
    }
    if (size >= this.settings.flushAt) {
      void this.flush();
    }
  }
}

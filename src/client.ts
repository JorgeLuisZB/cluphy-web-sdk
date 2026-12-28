import type { UxTrackerClient, UxTrackerConfig } from './api.ts';
import { type Browser, isRobot, isSupported } from './browser.ts';
import { createLogger } from './logger.ts';
import { problemOf, toSettings } from './settings.ts';
import { Tracker } from './tracker.ts';
import { VERSION } from './version.ts';

const MAX_PENDING_CALLS = 1000;

/** @param win undefined on a server, where nothing is recorded */
export function createClient(win: Browser | undefined): UxTrackerClient {
  const isOff = !win || !isSupported(win) || isRobot(win);
  let tracker: Tracker | null = null;
  let starting = false;
  let pending: ((tracker: Tracker) => unknown)[] = [];

  /** Analytics must never break the page. */
  function safely<T>(action: () => T): T | undefined {
    try {
      return action();
    } catch (error) {
      win?.console.warn(`UxTracker: ${error}`);
      return undefined;
    }
  }

  function call(action: (tracker: Tracker, at: number) => unknown): void {
    if (isOff) {
      return;
    }
    const at = win.Date.now();
    if (tracker) {
      const ready = tracker;
      safely(() => action(ready, at));
    } else if (pending.length < MAX_PENDING_CALLS) {
      pending.push((ready) => action(ready, at));
    }
  }

  function start(page: Browser, config: UxTrackerConfig): void {
    const settings = toSettings(config);
    const logger = createLogger(page.console, settings.debug);
    const problem = problemOf(settings);
    if (problem) {
      logger.error(`Not started: ${problem}`);
      return;
    }
    if (starting) {
      logger.debug('initialize called more than once; ignoring');
      return;
    }
    starting = true;
    const run = () => {
      const ready = new Tracker(page, settings, logger);
      ready.start(page.Date.now());
      tracker = ready;
      pending.forEach((action) => safely(() => action(ready)));
      pending = [];
    };
    // The browser can prepare a page that the person may never open.
    const document = page.document as Document & { prerendering?: boolean };
    if (document.prerendering) {
      document.addEventListener('prerenderingchange', () => safely(run), { once: true });
    } else {
      run();
    }
  }

  return {
    version: VERSION,
    initialize: (config) => {
      if (!isOff) {
        safely(() => start(win, config));
      } else if (win && config?.debug) {
        win.console.debug('UxTracker: nothing is recorded in old or automated browsers');
      }
    },
    track: (name, properties) => call((ready, at) => ready.track(name, properties, at)),
    pageview: () => call((ready, at) => ready.pageview(at)),
    screen: (name, properties) => call((ready, at) => ready.screen(name, properties, at)),
    identify: (userId, traits) => call((ready, at) => ready.identify(userId, traits, at)),
    group: (type, key, traits) => call((ready, at) => ready.group(type, key, traits, at)),
    unsetGroup: (type) => call((ready) => ready.unsetGroup(type)),
    register: (properties) => call((ready) => ready.register(properties)),
    unregister: (key) => call((ready) => ready.unregister(key)),
    reset: () => call((ready, at) => ready.reset(at)),
    // It always ends, also when there is nothing to send because the SDK didn't start: the page may be waiting for it.
    flush: async () => {
      await safely(() => tracker?.flush());
    },
    optOut: () => call((ready) => ready.optOut()),
    optIn: () => call((ready, at) => ready.optIn(at)),
    isOptedOut: () => safely(() => tracker?.isOptedOut()) ?? false,
    distinctId: () => safely(() => tracker?.distinctId()) ?? null,
  };
}

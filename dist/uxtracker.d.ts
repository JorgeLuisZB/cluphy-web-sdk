/** Strings, numbers, booleans, null, dates, and lists or objects of them. */
export type Properties = Record<string, unknown>;

export interface UxTrackerConfig {
  /** Project write key (`uxt_pk_…`). Public by design: it can only send data. */
  writeKey: string;
  /** Address of the project's region. `https://` is required unless `debug` is on. */
  serverUrl: string;
  /** Records a page view on load and when the address changes. On by default. */
  trackPageviews?: boolean;
  /** How a page is called in the reports, which is its path by default. Null skips the page. */
  pagePath?: (url: URL) => string | null;
  /** Sends addresses whole, instead of without the parameters, which often carry personal data. */
  captureQueryParams?: boolean;
  /** Such as `.example.com`, to recognize the visitor in every subdomain, with a cookie. */
  cookieDomain?: string;
  /** Seconds between automatic sends. 30 by default, 5 at least. */
  flushIntervalSeconds?: number;
  /** Sends as soon as this many events are waiting. 20 by default, from 1 to 100. */
  flushAt?: number;
  /** The oldest events are dropped beyond it. 1,000 by default, 100 at least. */
  maxQueueSize?: number;
  /** Seconds without events that start a new session. 1,800 by default, 60 at least. */
  sessionTimeoutSeconds?: number;
  /** Sends and stores nothing until `optIn`, for sites that ask first. */
  optOutByDefault?: boolean;
  /** Verbose logs in the console, and allows `http://` servers for local development. */
  debug?: boolean;
}

/** Calls never throw, and those made before `initialize` are applied once it runs. */
export interface UxTrackerClient {
  /** The SDK version sent with every event. */
  readonly version: string;
  /** Starts the SDK. Only the first call counts, and a wrong `config` is logged as an error and starts nothing. */
  initialize(config: UxTrackerConfig): void;
  /** Records an action. Names have up to 200 characters, and those starting with `$` are reserved. */
  track(name: string, properties?: Properties): void;
  /** Records the current page, for sites that turn `trackPageviews` off. */
  pageview(): void;
  /** Records something that has no address of its own, such as a tab or a step. */
  screen(name: string, properties?: Properties): void;
  /** Links this browser to your user id (never an email or phone number) and sets profile traits. */
  identify(userId: string, traits?: Properties): void;
  /** Puts the user in a group (company, team, store…); later events carry the membership. */
  group(groupType: string, groupKey: string, traits?: Properties): void;
  /** Takes the user out of a group: later events don't carry it. */
  unsetGroup(groupType: string): void;
  /** Adds properties to every later event, also in later visits. */
  register(properties: Properties): void;
  /** Removes one of the properties that `register` added. */
  unregister(key: string): void;
  /** Call it on logout: new anonymous id and session, and what `register` and `group` kept is forgotten. */
  reset(): void;
  /** Sends the waiting events now. Resolves once it has been tried. */
  flush(): Promise<void>;
  /** Stops recording and deletes the waiting events. Remembered in later visits. */
  optOut(): void;
  /**
   * Starts recording again, or for the first time with `optOutByDefault`. What was called while opted out is lost: call
   * `identify`, `group` and `register` again.
   */
  optIn(): void;
  /** Whether nothing is being recorded because of `optOut` or `optOutByDefault`. False before `initialize`. */
  isOptedOut(): boolean;
  /** The user id after `identify`, otherwise the anonymous id. Null while there is none. */
  distinctId(): string | null;
}

export declare const UxTracker: UxTrackerClient;

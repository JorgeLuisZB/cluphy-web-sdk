// src/browser.ts
function isSupported(win) {
  var _a;
  return !!win.fetch && !!win.URL && !!((_a = win.crypto) == null ? void 0 : _a.getRandomValues) && !!win.TextEncoder;
}
var ROBOTS = /bot|crawl|spider|slurp|headless|lighthouse|phantomjs|facebookexternalhit|google-inspectiontool|googleother/i;
function isRobot({ navigator }) {
  return !!navigator.webdriver || ROBOTS.test(navigator.userAgent.replace(/cubot/gi, ""));
}
function newId(win) {
  const bytes = win.crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = bytes[6] & 15 | 64;
  bytes[8] = bytes[8] & 63 | 128;
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
  return hex.replace(/^(.{8})(.{4})(.{4})(.{4})/, "$1-$2-$3-$4-");
}

// src/logger.ts
function createLogger(console, debug) {
  return {
    debug: (message) => debug && console.debug(`UxTracker: ${message}`),
    warn: (message) => console.warn(`UxTracker: ${message}`),
    error: (message) => console.error(`UxTracker: ${message}`)
  };
}

// src/settings.ts
function toSettings(config) {
  return {
    writeKey: String(config.writeKey ?? "").trim(),
    serverUrl: String(config.serverUrl ?? "").trim().replace(/\/+$/, ""),
    trackPageviews: config.trackPageviews ?? true,
    pagePath: config.pagePath ?? ((url) => url.pathname),
    captureQueryParams: config.captureQueryParams ?? false,
    cookieDomain: config.cookieDomain,
    flushIntervalSeconds: between(5, config.flushIntervalSeconds, 30),
    flushAt: between(1, config.flushAt, 20, 100),
    maxQueueSize: between(100, config.maxQueueSize, 1e3),
    sessionTimeoutSeconds: between(60, config.sessionTimeoutSeconds, 1800),
    optOutByDefault: config.optOutByDefault ?? false,
    debug: config.debug ?? false
  };
}
function problemOf({ writeKey, serverUrl, debug }) {
  if (!writeKey.startsWith("uxt_pk_")) {
    return "writeKey must be a project write key (uxt_pk_…)";
  }
  if (!serverUrl.startsWith("https://") && !(debug && serverUrl.startsWith("http://"))) {
    return "serverUrl must start with https:// (http:// is only allowed with debug)";
  }
  return null;
}
function between(min, value, byDefault, max = Infinity) {
  return Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : byDefault;
}

// src/version.ts
var VERSION = "1.0.0-beta.1";

// src/context.ts
var LIBRARY = "uxtracker-web";
var BROWSERS = [
  ["Facebook", /FBAV\/([\d.]+)/],
  ["Instagram", /Instagram ([\d.]+)/],
  ["TikTok", /(?:musical_ly|trill|BytedanceWebview)[_/]([\w.]+)/],
  ["Edge", /Edg(?:A|iOS)?\/([\d.]+)/],
  ["Opera", /(?:OPR|OPiOS|OPT)\/([\d.]+)/],
  ["Samsung Internet", /SamsungBrowser\/([\d.]+)/],
  ["Firefox", /(?:Firefox|FxiOS)\/([\d.]+)/],
  ["Chrome", /(?:Chrome|CriOS)\/([\d.]+)/],
  ["Safari", /Version\/([\d.]+).*Safari/]
];
function contextOf(win) {
  const { navigator, screen } = win;
  const os = osOf(navigator);
  const context = {
    library: { name: LIBRARY, version: VERSION },
    os: { name: os },
    device: { type: deviceOf(os, navigator.userAgent) },
    screen: { width: screen.width, height: screen.height, density: win.devicePixelRatio }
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
function browserOf(userAgent) {
  for (const [name, version] of BROWSERS) {
    const match = version.exec(userAgent);
    if (match) {
      return { name, version: match[1].split(".").slice(0, 2).join(".") };
    }
  }
  return null;
}
function osOf({ userAgent, maxTouchPoints }) {
  if (/iPhone|iPod/.test(userAgent)) return "iOS";
  if (/iPad/.test(userAgent) || /Macintosh/.test(userAgent) && maxTouchPoints > 1) return "iPadOS";
  if (/Android/.test(userAgent)) return "Android";
  if (/CrOS/.test(userAgent)) return "ChromeOS";
  if (/Windows/.test(userAgent)) return "Windows";
  if (/Macintosh/.test(userAgent)) return "macOS";
  if (/Linux/.test(userAgent)) return "Linux";
  return "other";
}
function deviceOf(os, userAgent) {
  if (/\bTV\b|SmartTV|Tizen.*TV|Web0S/i.test(userAgent)) return "tv";
  if (os === "iOS") return "phone";
  if (os === "iPadOS") return "tablet";
  if (os === "Android") return /Mobile/.test(userAgent) ? "phone" : "tablet";
  return os === "other" ? "other" : "desktop";
}

// src/values.ts
var MAX_PROPERTIES = 255;
var MAX_KEY_LENGTH = 255;
var MAX_STRING_LENGTH = 8192;
var MAX_DEPTH = 3;
var RESERVED_KEYS = ["$screen_name", "$url", "$path", "$referrer", "$title"];
function toProperties(values, where, logger) {
  const result = {};
  let count = 0;
  for (const [key, value] of Object.entries(values ?? {})) {
    if (count === MAX_PROPERTIES) {
      logger.warn(`${where} has more than ${MAX_PROPERTIES} keys; dropping the rest`);
      break;
    }
    if (key.startsWith("$") && !RESERVED_KEYS.includes(key)) {
      logger.warn(`${where}.${key} dropped: keys starting with $ are reserved`);
      continue;
    }
    if (put(result, key, value, 1, where, logger)) {
      count++;
    }
  }
  return result;
}
function cut(text, length = MAX_STRING_LENGTH) {
  return text.length > length ? text.slice(0, length).replace(/[\uD800-\uDBFF]$/, "") : text;
}
function toText(event) {
  return JSON.stringify(event, (_, value) => typeof value === "string" ? value.replace(/\0/g, "") : value);
}
function put(object, key, value, depth, where, logger) {
  if (!key || key.length > MAX_KEY_LENGTH || key.includes("\0")) {
    logger.warn(`A key in ${where} was dropped: keys must be 1..${MAX_KEY_LENGTH} characters, none of them null`);
    return false;
  }
  const json = convert(value, depth, `${where}.${key}`, logger);
  if (json === void 0) {
    return false;
  }
  Object.defineProperty(object, key, { value: json, enumerable: true, configurable: true, writable: true });
  return true;
}
function convert(value, depth, path, logger) {
  switch (typeof value) {
    case "string":
      return cut(value);
    case "boolean":
      return value;
    case "number":
      return Number.isFinite(value) ? value : drop("NaN and infinity can't be sent");
    case "undefined":
      return void 0;
  }
  if (value === null) {
    return null;
  }
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? drop("it is not a valid date") : value.toISOString();
  }
  if (value instanceof URL) {
    return cut(value.href);
  }
  const isList = Array.isArray(value);
  if (!isList && !isPlainObject(value)) {
    return drop("it can't be sent; use strings, numbers, booleans, dates, lists or objects");
  }
  if (depth > MAX_DEPTH) {
    return drop(`objects and lists can nest at most ${MAX_DEPTH} levels`);
  }
  if (isList) {
    return value.map((item, index) => convert(item, depth + 1, `${path}[${index}]`, logger)).filter((item) => item !== void 0);
  }
  const result = {};
  Object.entries(value).forEach(([key, child]) => put(result, key, child, depth + 1, path, logger));
  return result;
  function drop(reason) {
    logger.warn(`${path} dropped: ${reason}`);
  }
}
function isPlainObject(value) {
  if (typeof value !== "object") {
    return false;
  }
  const prototype = Object.getPrototypeOf(value);
  return prototype === null || Object.getPrototypeOf(prototype) === null;
}

// src/pages.ts
var TITLE_WAIT_MS = 200;
var CAMPAIGN = ["utm_source", "utm_medium", "utm_campaign", "utm_term", "utm_content"];
var MAX_CAMPAIGN_LENGTH = 255;
var Pages = class {
  /** @param seen records a view of `current()` */
  constructor(win, settings, logger, seen) {
    /** The page whose view was recorded last. */
    this.recorded = null;
    /** A page view whose title may not be ready. */
    this.waiting = null;
    this.win = win;
    this.settings = settings;
    this.logger = logger;
    this.seen = seen;
    this.address = this.here();
    this.referrer = this.arrivedFrom();
  }
  /** The `utm_*` of the address the page opened with. */
  campaign() {
    const parameters = new this.win.URL(this.win.location.href).searchParams;
    const values = CAMPAIGN.map((name) => [name, cut(parameters.get(name) ?? "", MAX_CAMPAIGN_LENGTH)]);
    return Object.fromEntries(values.filter(([, value]) => value));
  }
  /** Null in the pages that the site skips. */
  current() {
    const { title } = this.win.document;
    return this.address && {
      url: cut(this.address.url),
      path: cut(this.address.path),
      ...this.referrer && { referrer: cut(this.referrer) },
      ...title && { title: cut(title) }
    };
  }
  /** Follows the changes of address, and records the pages unless the site does it by hand. */
  watch(at) {
    const { history } = this.win;
    for (const name of ["pushState", "replaceState"]) {
      const change = history[name];
      history[name] = (...args) => {
        change.apply(history, args);
        this.check();
      };
    }
    this.win.addEventListener("popstate", () => this.check());
    this.win.addEventListener("hashchange", () => this.check());
    this.wait(at);
  }
  /** Records the view that was waiting for its title, if there is one. */
  settle() {
    if (!this.waiting) {
      return false;
    }
    const { at, timer } = this.waiting;
    this.win.clearTimeout(timer);
    this.waiting = null;
    this.record(at);
    return true;
  }
  record(at) {
    if (this.address) {
      this.recorded = this.address;
      this.seen(at);
    }
  }
  /** The address may have changed, and the page with it. */
  check() {
    var _a, _b, _c;
    try {
      const address = this.here();
      if ((address == null ? void 0 : address.page) === ((_a = this.address) == null ? void 0 : _a.page)) {
        return;
      }
      if (!this.waiting) {
        this.referrer = (_b = this.address) == null ? void 0 : _b.url;
      }
      this.address = address;
      if (this.waiting && (address == null ? void 0 : address.page) === ((_c = this.recorded) == null ? void 0 : _c.page)) {
        this.win.clearTimeout(this.waiting.timer);
        this.waiting = null;
        return;
      }
      this.wait(this.win.Date.now());
    } catch (error) {
      this.logger.debug(`The change of page wasn't recorded: ${error}`);
    }
  }
  wait(at) {
    var _a;
    if (!this.settings.trackPageviews) {
      return;
    }
    this.win.clearTimeout((_a = this.waiting) == null ? void 0 : _a.timer);
    this.waiting = { at, timer: this.win.setTimeout(() => this.settle(), TITLE_WAIT_MS) };
  }
  here() {
    return this.toAddress(this.win.location.href);
  }
  /** The page of this site, or of another one, where the person comes from. */
  arrivedFrom() {
    var _a;
    const { referrer } = this.win.document;
    if (!referrer) {
      return void 0;
    }
    const url = new this.win.URL(referrer);
    return url.origin === this.win.location.origin ? (_a = this.toAddress(referrer)) == null ? void 0 : _a.url : originOf(url) + url.pathname + this.rest(url, url.hash);
  }
  toAddress(href) {
    const url = new this.win.URL(href);
    let path;
    try {
      path = this.settings.pagePath(url);
    } catch (error) {
      this.logger.warn(`pagePath failed, so the page isn't recorded: ${error}`);
      return null;
    }
    if (!path) {
      return null;
    }
    path = this.settings.captureQueryParams ? path : path.split("?")[0];
    const isAfterHash = path.includes("#");
    return {
      path,
      url: `${originOf(url)}${path.startsWith("/") ? "" : "/"}${path}${this.rest(url, isAfterHash ? "" : url.hash)}`,
      page: `${url.pathname}${isAfterHash ? url.hash.split("?")[0] : ""} ${path}`
    };
  }
  /** What follows the path. Without the parameters, except the campaign, because they often carry personal data. */
  rest({ searchParams, search }, hash) {
    if (this.settings.captureQueryParams) {
      return search + hash;
    }
    const campaign = [...searchParams].filter(([name]) => CAMPAIGN.includes(name));
    return campaign.length ? `?${new URLSearchParams(campaign)}` : "";
  }
};
function originOf({ protocol, host }) {
  return `${protocol}//${host}`;
}

// src/queue.ts
var EVENT = "event_";
var LEFT = "left";
var EventQueue = class {
  constructor(win, values, page) {
    this.count = 0;
    this.win = win;
    this.values = values;
    this.page = page;
  }
  add(json) {
    const time = this.win.Date.now().toString(36).padStart(9, "0");
    this.values.set(`${EVENT}${time}_${(this.count++).toString(36).padStart(5, "0")}_${this.page}`, json);
  }
  get size() {
    return this.ids().length;
  }
  /** The oldest ones, as long as they fit. One alone always does. */
  peek(maxEvents, maxBytes) {
    return this.read(this.ids(), maxEvents, maxBytes);
  }
  /** Those that no page has tried to send when it closed. */
  peekNew(maxEvents, maxBytes) {
    const left = this.values.get(LEFT) ?? "";
    return this.read(
      this.ids().filter((id) => id > left),
      maxEvents,
      maxBytes
    );
  }
  /**
   * They were sent when the page closed, and nobody will read the answer. They wait for a page that can, but the next
   * one doesn't send them again when it closes too.
   */
  markAsLeft(events) {
    this.values.set(LEFT, events[events.length - 1].id);
  }
  remove(events) {
    events.forEach(({ id }) => this.values.set(id, null));
  }
  /** Drops the oldest beyond `max`, and says how many. */
  trimTo(max) {
    const ids = this.ids();
    const extra = ids.slice(0, Math.max(0, ids.length - max));
    extra.forEach((id) => this.values.set(id, null));
    return extra.length;
  }
  clear() {
    this.trimTo(0);
  }
  ids() {
    return this.values.keys(EVENT);
  }
  read(ids, maxEvents, maxBytes) {
    const events = [];
    let bytes = 0;
    for (const id of ids.slice(0, maxEvents)) {
      const json = this.values.get(id);
      if (json === null) {
        continue;
      }
      bytes += byteLength(json) + 1;
      if (events.length && bytes > maxBytes) {
        break;
      }
      events.push({ id, json });
    }
    return events;
  }
};
function byteLength(text) {
  return new TextEncoder().encode(text).length;
}

// src/state.ts
var SHARED_NAMES = ["anonymous_id", "user_id", "session_id", "last_activity_at", "campaign", "opted_out"];
var State = class {
  constructor(shared, local) {
    this.shared = shared;
    this.local = local;
  }
  get anonymousId() {
    return this.shared.get("anonymous_id");
  }
  set anonymousId(value) {
    this.shared.set("anonymous_id", value);
  }
  get userId() {
    return this.shared.get("user_id");
  }
  set userId(value) {
    this.shared.set("user_id", value);
  }
  get distinctId() {
    return this.userId ?? this.anonymousId;
  }
  get sessionId() {
    return this.shared.get("session_id");
  }
  set sessionId(value) {
    this.shared.set("session_id", value);
  }
  get lastActivityAt() {
    return Number(this.shared.get("last_activity_at"));
  }
  set lastActivityAt(value) {
    this.shared.set("last_activity_at", String(value));
  }
  /** The `utm_*` the visit arrived with. */
  get campaign() {
    return toObject(this.shared.get("campaign"));
  }
  set campaign(value) {
    this.shared.set("campaign", toText2(value));
  }
  /** Null until the site or the person decides. */
  get optedOut() {
    const value = this.shared.get("opted_out");
    return value === null ? null : value === "true";
  }
  set optedOut(value) {
    this.shared.set("opted_out", String(value));
  }
  get superProperties() {
    return toObject(this.local.get("super_properties"));
  }
  set superProperties(value) {
    this.local.set("super_properties", toText2(value));
  }
  get groups() {
    return toObject(this.local.get("groups"));
  }
  set groups(value) {
    this.local.set("groups", toText2(value));
  }
};
function toObject(text) {
  try {
    return text && JSON.parse(text) || {};
  } catch {
    return {};
  }
}
function toText2(value) {
  return Object.keys(value).length ? JSON.stringify(value) : null;
}

// src/storage.ts
var PREFIX = "uxtracker_";
var LocalValues = class {
  constructor(win) {
    this.memory = /* @__PURE__ */ new Map();
    this.storage = storageOf(win);
  }
  get(key) {
    var _a;
    return this.memory.get(key) ?? ((_a = this.storage) == null ? void 0 : _a.getItem(PREFIX + key)) ?? null;
  }
  set(key, value) {
    var _a;
    this.memory.delete(key);
    try {
      if (value !== null && this.storage) {
        this.storage.setItem(PREFIX + key, value);
        return;
      }
    } catch {
    }
    (_a = this.storage) == null ? void 0 : _a.removeItem(PREFIX + key);
    if (value !== null) {
      this.memory.set(key, value);
    }
  }
  /** Those that start with `start`, in order. */
  keys(start) {
    const stored = Object.keys(this.storage ?? {}).filter((key) => key.startsWith(PREFIX + start)).map((key) => key.slice(PREFIX.length));
    return [...stored, ...[...this.memory.keys()].filter((key) => key.startsWith(start))].sort();
  }
};
function storageOf(win) {
  try {
    const storage = win.localStorage;
    storage.setItem(`${PREFIX}test`, "1");
    storage.removeItem(`${PREFIX}test`);
    return storage;
  } catch {
    return null;
  }
}
var COOKIE = "uxtracker";
var COOKIE_SECONDS = 365 * 24 * 60 * 60;
var SharedValues = class {
  constructor(win, domain, local, names, logger) {
    this.win = win;
    this.domain = domain;
    this.local = local;
    this.names = names;
    const shared = this.read();
    if (shared) {
      names.forEach((name) => local.set(name, shared[name] ?? null));
    } else if (!this.canWrite()) {
      logger.warn(
        `The browser refuses cookies for cookieDomain '${domain}'; the visitor isn't shared between subdomains`
      );
    }
  }
  get(key) {
    const shared = this.read();
    return shared ? shared[key] ?? null : this.local.get(key);
  }
  set(key, value) {
    const values = this.read() ?? Object.fromEntries(this.names.map((name) => [name, this.local.get(name)]));
    this.local.set(key, value);
    values[key] = value;
    this.write(JSON.stringify(values), COOKIE_SECONDS);
  }
  read() {
    const cookie = this.win.document.cookie.split("; ").find((text) => text.startsWith(`${COOKIE}=`));
    try {
      return cookie ? JSON.parse(decodeURIComponent(cookie.slice(COOKIE.length + 1))) : null;
    } catch {
      return null;
    }
  }
  canWrite() {
    this.write("{}", 60);
    const written = !!this.read();
    this.write("", 0);
    return written;
  }
  write(value, seconds) {
    const secure = this.win.location.protocol === "https:" ? "; Secure" : "";
    this.win.document.cookie = `${COOKIE}=${encodeURIComponent(value)}; Domain=${this.domain}; Path=/; Max-Age=${seconds}; SameSite=Lax${secure}`;
  }
};

// src/uploader.ts
var MAX_BATCH_EVENTS = 100;
var MAX_BATCH_BYTES = 9e5;
var MAX_LEAVING_BYTES = 6e4;
var MAX_BACKOFF_SECONDS = 300;
var DEFAULT_RETRY_AFTER_SECONDS = 60;
var MAX_RETRY_AFTER_SECONDS = 3600;
var TIMEOUT_MS = 3e4;
var REFUSED = "refused";
var REFUSED_MS = 60 * 60 * 1e3;
var Uploader = class {
  constructor(win, settings, queue, values, logger) {
    this.sending = null;
    this.leaving = false;
    this.attempt = 0;
    this.notBefore = 0;
    this.maxBatchEvents = MAX_BATCH_EVENTS;
    this.win = win;
    this.settings = settings;
    this.queue = queue;
    this.values = values;
    this.logger = logger;
    const query = `key=${encodeURIComponent(settings.writeKey)}&lib=${LIBRARY}/${VERSION}`;
    this.url = `${settings.serverUrl}/v1/batch?${query}`;
  }
  /** Sends batches until the queue is empty or one can't be sent now. Resolves when it stops. */
  flush() {
    const end = () => {
      this.sending = null;
    };
    this.sending ?? (this.sending = this.exclusively(() => this.sendAll()).then(end, end));
    return this.sending;
  }
  /** When the page may be closing: one request that the browser finishes without it. */
  flushOnLeave() {
    const events = !this.leaving && this.canSend() ? this.queue.peekNew(MAX_BATCH_EVENTS, MAX_LEAVING_BYTES) : [];
    if (!events.length) {
      return;
    }
    if ("keepalive" in this.win.Request.prototype) {
      this.queue.markAsLeft(events);
      this.leaving = true;
      void this.send(events, true).then(() => this.leaving = false);
    } else if (this.win.navigator.sendBeacon(this.url, this.envelope(events))) {
      this.queue.markAsLeft(events);
    }
  }
  /**
   * One tab at a time, or two would send the same events. The one that is sending also sends the events of the others.
   */
  async exclusively(task) {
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
      await locks.request("uxtracker", { ifAvailable: true }, (lock) => lock ? start() : void 0);
    } catch {
      if (!started) {
        await task();
      }
    }
  }
  async sendAll() {
    while (this.canSend()) {
      const events = this.queue.peek(this.maxBatchEvents, MAX_BATCH_BYTES);
      if (!events.length) {
        this.maxBatchEvents = MAX_BATCH_EVENTS;
        return;
      }
      if (!await this.send(events, false)) {
        return;
      }
    }
  }
  canSend() {
    const now = this.win.Date.now();
    if (this.isRefused(now)) {
      return false;
    }
    const left = this.notBefore - now;
    if (left > 0 && left <= MAX_RETRY_AFTER_SECONDS * 1e3) {
      this.retryIn(left);
      return false;
    }
    return this.win.navigator.onLine !== false;
  }
  /** Whether to go on with the next batch. */
  async send(events, keepalive) {
    try {
      return this.handle(await this.post(events, keepalive), events);
    } catch (error) {
      this.logger.debug(`Could not send ${events.length} events to ${this.settings.serverUrl}: ${error}`);
      this.backOff();
      return false;
    }
  }
  async post(events, keepalive) {
    const abort = new AbortController();
    const timeout = this.win.setTimeout(() => abort.abort(), TIMEOUT_MS);
    try {
      const response = await this.win.fetch(this.url, {
        method: "POST",
        headers: { "Content-Type": "text/plain" },
        body: this.envelope(events),
        cache: "no-store",
        credentials: "omit",
        keepalive,
        redirect: "error",
        referrerPolicy: "no-referrer",
        signal: abort.signal
      });
      const text = await response.text();
      return { status: response.status, text, body: toJson(text), retryAfter: response.headers.get("Retry-After") };
    } finally {
      this.win.clearTimeout(timeout);
    }
  }
  /** `sent_at` is new in every attempt. */
  envelope(events) {
    const sentAt = new Date(this.win.Date.now()).toISOString();
    return `{"sent_at":"${sentAt}","events":[${events.map(({ json }) => json).join(",")}]}`;
  }
  /** Whether to go on with the next batch. */
  handle({ status, body, text, retryAfter }, events) {
    var _a, _b;
    const refused = !!((_a = body == null ? void 0 : body.error) == null ? void 0 : _a.code);
    if (status === 200 && typeof (body == null ? void 0 : body.accepted) === "number") {
      this.queue.remove(events);
      this.attempt = 0;
      this.maxBatchEvents = Math.min(MAX_BATCH_EVENTS, this.maxBatchEvents * 2);
      (_b = body.rejected) == null ? void 0 : _b.forEach(
        (event) => this.logger.warn(`Server rejected event ${event.event_id}: ${event.code} (${event.message})`)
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
      this.waitFor(seconds * 1e3);
    } else {
      if (status < 500 && this.attempt === 0) {
        this.logger.error(
          `The answer (${status}) isn't from UxTracker. Check serverUrl: ${this.settings.serverUrl}. Events are kept.`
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
  refuse(answer) {
    this.logger.error(`Server refused the write key (${answer}). Nothing is sent for an hour; events are kept.`);
    this.values.set(REFUSED, `${this.win.Date.now() + REFUSED_MS} ${this.settings.writeKey}`);
  }
  isRefused(now) {
    var _a;
    const [until, writeKey] = ((_a = this.values.get(REFUSED)) == null ? void 0 : _a.split(" ")) ?? [];
    const left = Number(until) - now;
    return writeKey === this.settings.writeKey && left > 0 && left <= REFUSED_MS;
  }
  /** Exponential, with full jitter: random(0, min(300, 2^attempt)) seconds. */
  backOff() {
    this.attempt++;
    const seconds = Math.min(MAX_BACKOFF_SECONDS, 2 ** this.attempt) * this.win.Math.random();
    this.logger.debug(`Retrying in ${seconds.toFixed(1)} s (attempt ${this.attempt})`);
    this.waitFor(seconds * 1e3);
  }
  waitFor(milliseconds) {
    this.notBefore = this.win.Date.now() + milliseconds;
    this.retryIn(milliseconds);
  }
  retryIn(milliseconds) {
    this.win.clearTimeout(this.retry);
    this.retry = this.win.setTimeout(() => void this.flush(), milliseconds);
  }
};
function toJson(text) {
  try {
    const body = JSON.parse(text);
    return typeof body === "object" ? body : null;
  } catch {
    return null;
  }
}

// src/tracker.ts
var MAX_NAME_LENGTH = 200;
var MAX_ID_LENGTH = 255;
var MAX_EVENT_BYTES = 32 * 1024;
var MAX_GROUP_TYPES = 5;
var GROUP_TYPE = /^[a-z][a-z0-9_]{0,49}$/;
var ACTIVITY_WRITE_MS = 5e3;
var Tracker = class {
  constructor(win, settings, logger) {
    this.win = win;
    this.settings = settings;
    this.logger = logger;
    const local = new LocalValues(win);
    const shared = settings.cookieDomain ? new SharedValues(win, settings.cookieDomain, local, SHARED_NAMES, logger) : local;
    this.state = new State(shared, local);
    this.queue = new EventQueue(win, local, newId(win).slice(0, 8));
    this.uploader = new Uploader(win, settings, this.queue, local, logger);
    this.pages = new Pages(win, settings, logger, (at) => this.recordPage(at));
    this.campaign = this.pages.campaign();
  }
  start(at) {
    const { win, settings } = this;
    this.begin(at);
    this.pages.watch(at);
    win.setInterval(() => void this.flush(), settings.flushIntervalSeconds * 1e3);
    win.addEventListener("online", () => void this.flush());
    win.document.addEventListener("visibilitychange", () => win.document.visibilityState === "hidden" && this.leave());
    win.addEventListener("pagehide", () => this.leave());
    win.addEventListener("pageshow", (event) => {
      if (event.persisted && settings.trackPageviews) {
        this.pages.record(win.Date.now());
      }
    });
    this.logger.debug(
      `Started: distinct_id=${this.distinctId()} opted_out=${this.isOptedOut()} waiting=${this.queue.size}`
    );
  }
  // ─── Public API ───────────────────────────────────────────────────────────
  track(name, properties, at) {
    if (typeof name !== "string" || !name.trim() || name.length > MAX_NAME_LENGTH) {
      this.logger.warn(`track ignored: the name is empty or longer than ${MAX_NAME_LENGTH} characters`);
      return;
    }
    if (name.startsWith("$")) {
      this.logger.warn(`track ignored: names starting with $ are reserved (${name})`);
      return;
    }
    this.enqueueTrack(name, toProperties(properties, "properties", this.logger), at);
  }
  screen(name, properties, at) {
    const text = String(name ?? "");
    if (!text.trim()) {
      this.logger.warn("screen ignored: the name is empty");
      return;
    }
    const values = toProperties(properties, "properties", this.logger);
    this.enqueueTrack("$screen", { ...values, $screen_name: cut(text) }, at);
  }
  pageview(at) {
    this.pages.settle();
    this.pages.record(at);
  }
  identify(userId, traits, at) {
    const id = String(userId ?? "").trim();
    if (!id || id.length > MAX_ID_LENGTH) {
      this.logger.warn(`identify ignored: userId must be 1..${MAX_ID_LENGTH} characters`);
      return;
    }
    const values = toProperties(traits, "traits", this.logger);
    const hasTraits = Object.keys(values).length > 0;
    this.enqueue(at, () => {
      const { userId: current, anonymousId } = this.state;
      if (id === current && !hasTraits) {
        return null;
      }
      this.state.userId = id;
      return {
        ...this.baseEvent("identify", at),
        // Only for who was anonymous: two known users are never the same person.
        ...current === null && { anonymous_id: anonymousId },
        ...hasTraits && { traits: values }
      };
    });
  }
  group(type, key, traits, at) {
    const groupKey = String(key ?? "");
    if (!GROUP_TYPE.test(type)) {
      this.logger.warn(`group ignored: groupType '${type}' must match ${GROUP_TYPE.source}`);
      return;
    }
    if (!groupKey || groupKey.length > MAX_ID_LENGTH) {
      this.logger.warn(`group ignored: groupKey must be 1..${MAX_ID_LENGTH} characters`);
      return;
    }
    const values = toProperties(traits, "traits", this.logger);
    this.enqueue(at, () => {
      const groups = { ...this.state.groups, [type]: groupKey };
      if (Object.keys(groups).length > MAX_GROUP_TYPES) {
        this.logger.warn(`group ignored: at most ${MAX_GROUP_TYPES} group types`);
        return null;
      }
      this.state.groups = groups;
      return {
        ...this.baseEvent("group", at),
        group_type: type,
        group_key: groupKey,
        ...Object.keys(values).length > 0 && { traits: values }
      };
    });
  }
  unsetGroup(type) {
    const { [type]: _, ...groups } = this.state.groups;
    this.state.groups = groups;
  }
  register(properties) {
    if (!this.isOptedOut()) {
      const values = toProperties(properties, "super properties", this.logger);
      this.state.superProperties = { ...this.state.superProperties, ...values };
    }
  }
  unregister(key) {
    const { [key]: _, ...properties } = this.state.superProperties;
    this.state.superProperties = properties;
  }
  /** The events that are waiting keep the identity they were created with. */
  reset(at) {
    this.pages.settle();
    this.state.userId = null;
    this.state.superProperties = {};
    this.state.groups = {};
    if (this.state.anonymousId) {
      this.state.anonymousId = newId(this.win);
      this.newSession(at);
    }
  }
  async flush() {
    if (this.isOptedOut()) {
      this.queue.clear();
      return;
    }
    this.pages.settle();
    await this.uploader.flush();
  }
  optOut() {
    this.state.optedOut = true;
    this.queue.clear();
  }
  optIn(at) {
    if (!this.isOptedOut()) {
      return;
    }
    this.state.optedOut = false;
    this.begin(at);
    if (this.settings.trackPageviews && !this.pages.settle()) {
      this.pages.record(at);
    }
  }
  isOptedOut() {
    return this.state.optedOut ?? this.settings.optOutByDefault;
  }
  distinctId() {
    return this.state.distinctId;
  }
  // ─── Visits ───────────────────────────────────────────────────────────────
  /** Nothing is stored of who hasn't accepted. */
  begin(at) {
    if (this.isOptedOut()) {
      return;
    }
    this.continueVisit(at);
    if (Object.keys(this.campaign).length) {
      this.state.campaign = this.campaign;
      this.campaign = {};
    }
  }
  continueVisit(at) {
    const { anonymousId, sessionId, lastActivityAt } = this.state;
    if (!anonymousId) {
      this.state.anonymousId = newId(this.win);
    }
    if (!sessionId || Math.abs(at - lastActivityAt) > this.settings.sessionTimeoutSeconds * 1e3) {
      this.newSession(at);
    } else if (at - lastActivityAt > ACTIVITY_WRITE_MS) {
      this.state.lastActivityAt = at;
    }
  }
  newSession(at) {
    this.state.sessionId = newId(this.win);
    this.state.lastActivityAt = at;
    this.state.campaign = {};
  }
  leave() {
    if (!this.isOptedOut()) {
      this.pages.settle();
      this.uploader.flushOnLeave();
    }
  }
  // ─── Events ───────────────────────────────────────────────────────────────
  recordPage(at) {
    const page = this.pages.current();
    const properties = Object.fromEntries(Object.entries(page).map(([name, value]) => [`$${name}`, value]));
    this.enqueueTrack("$pageview", properties, at);
  }
  enqueueTrack(name, properties, at) {
    this.enqueue(at, () => {
      const { campaign, superProperties, groups } = this.state;
      return {
        ...this.baseEvent("track", at),
        name,
        properties: { ...campaign, ...superProperties, ...properties },
        ...Object.keys(groups).length > 0 && { groups }
      };
    });
  }
  baseEvent(type, at) {
    const page = this.pages.current();
    return {
      event_id: newId(this.win),
      type,
      distinct_id: this.state.distinctId,
      timestamp: new Date(at).toISOString(),
      session_id: this.state.sessionId,
      context: { ...contextOf(this.win), ...page && { page } }
    };
  }
  /** @param create returns null when there is nothing to send */
  enqueue(at, create) {
    if (this.isOptedOut()) {
      return;
    }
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
    this.logger.debug(`Queued ${event.type} ${event.name ?? ""}`);
    const { size } = this.queue;
    if (size > this.settings.maxQueueSize) {
      this.logger.warn(`Queue full; dropped the ${this.queue.trimTo(this.settings.maxQueueSize)} oldest events`);
    }
    if (size >= this.settings.flushAt) {
      void this.flush();
    }
  }
};

// src/client.ts
var MAX_PENDING_CALLS = 1e3;
function createClient(win) {
  const isOff = !win || !isSupported(win) || isRobot(win);
  let tracker = null;
  let starting = false;
  let pending = [];
  function safely(action) {
    try {
      return action();
    } catch (error) {
      win == null ? void 0 : win.console.warn(`UxTracker: ${error}`);
      return void 0;
    }
  }
  function call(action) {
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
  function start(page, config) {
    const settings = toSettings(config);
    const logger = createLogger(page.console, settings.debug);
    const problem = problemOf(settings);
    if (problem) {
      logger.error(`Not started: ${problem}`);
      return;
    }
    if (starting) {
      logger.debug("initialize called more than once; ignoring");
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
    const document = page.document;
    if (document.prerendering) {
      document.addEventListener("prerenderingchange", () => safely(run), { once: true });
    } else {
      run();
    }
  }
  return {
    version: VERSION,
    initialize: (config) => {
      if (!isOff) {
        safely(() => start(win, config));
      } else if (win && (config == null ? void 0 : config.debug)) {
        win.console.debug("UxTracker: nothing is recorded in old or automated browsers");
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
      await safely(() => tracker == null ? void 0 : tracker.flush());
    },
    optOut: () => call((ready) => ready.optOut()),
    optIn: () => call((ready, at) => ready.optIn(at)),
    isOptedOut: () => safely(() => tracker == null ? void 0 : tracker.isOptedOut()) ?? false,
    distinctId: () => safely(() => tracker == null ? void 0 : tracker.distinctId()) ?? null
  };
}

// src/index.ts
var UxTracker = createClient(typeof window === "undefined" ? void 0 : window);
export {
  UxTracker
};

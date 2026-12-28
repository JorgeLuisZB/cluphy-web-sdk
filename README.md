# UxTracker Web SDK

UxTracker product analytics for websites and web apps. Events are kept in the browser, sent in order, retried with
backoff, and never break your page.

- **Dependencies:** none · **Types:** TypeScript included · **Browsers:** Chrome and Edge 80, Firefox 78, Safari 14.1,
  and later. In older ones, and on a server (SSR), it does nothing.

## Install

**With a tag**, for any website. This is all you need to record every page view:

```html
<script defer src="https://cdn.jsdelivr.net/gh/JorgeLuisZB/uxtracker-web-sdk@1.0.0-beta.1/dist/uxtracker.min.js"
  data-write-key="uxt_pk_live_mx_…"
  data-server-url="https://uxtracker.example.com/mx"></script>
```

**With npm**, for React, Angular, Vue and the like:

```bash
npm install github:JorgeLuisZB/uxtracker-web-sdk#1.0.0-beta.1
```

npm 12 and later only install from GitHub if your project's `.npmrc` has this line: `allow-git=root`.

```ts
import { UxTracker } from 'uxtracker-web-sdk';

UxTracker.initialize({
  writeKey: 'uxt_pk_live_mx_…',                   // project write key
  serverUrl: 'https://uxtracker.example.com/mx',  // your project's region
});
```

In Angular, call it in `main.ts` before `bootstrapApplication`, so the SDK's timers don't keep the app from being
stable.

If your site has a `Content-Security-Policy`, allow the server in `connect-src`, and the address of the tag in
`script-src`. If your key has a list of allowed sites, add this one.

## Use

```ts
UxTracker.track('Order completed', { order_number: 1234, total: 598.5 });

UxTracker.identify('user_98231', { plan: 'premium' });      // on login; never an email or phone
UxTracker.group('company', 'company_417', { name: 'Acme' });
UxTracker.unsetGroup('company');
UxTracker.register({ app_theme: 'dark' });                  // added to every later event
UxTracker.unregister('app_theme');

UxTracker.reset();                                          // on logout
await UxTracker.flush();                                    // send now (normally automatic)
UxTracker.distinctId();                                     // user or anonymous id; null if nothing may be stored yet
```

No call throws, and those made before `initialize` are kept and applied later. With the tag, write
`window.UxTracker?.track(…)`: an ad blocker may have stopped the file from loading, and your page must work anyway.

## Consent

```ts
UxTracker.optOut();      // stops recording and deletes what wasn't sent
UxTracker.optIn();       // records again
UxTracker.isOptedOut();
```

Both are remembered. If your site has to ask first, turn on `optOutByDefault`: nothing is stored or sent until `optIn()`,
which also records the page the person is on. What was called before is lost, so call `identify`, `group` and `register`
after it.

## Page views

Every page view is recorded as `$pageview`: on load, when a single-page app changes the address, and when the person
goes back to a page that the browser kept. A change of only the `?` or `#` part isn't a new page.

| Property | |
|---|---|
| `$url`, `$path`, `$title` | The page |
| `$referrer` | The page before, in your site or in another one |

The title is read a moment later, because apps change it after the address. If an app goes through a page that sends the
person to another one, like a login, only the last one counts.

- **Addresses with ids**, like `/orders/8431`, would make a different page of each order. `pagePath` gives them a name,
  and returning `null` skips the page. It also changes the address that is sent:

  ```ts
  pagePath: (url) => (url.pathname.startsWith('/orders/') ? '/orders/:id' : url.pathname)
  ```

- **Apps whose pages are after the `#`** can return `url.hash || '#/'`, with the ids replaced too.
- **By hand:** turn `trackPageviews` off and call `UxTracker.pageview()`. For something without an address, like a tab
  or a step, use `UxTracker.screen('Payment')`.

## Campaigns

When a visit starts at an address with `utm_source`, `utm_medium`, `utm_campaign`, `utm_term` or `utm_content`, every
event of that visit carries them. So you can see which campaign brings purchases, not only visits.

## Configuration

With the tag, write them in lowercase with hyphens, such as `data-flush-at="10"`. `pagePath` needs `initialize`.

| Option | Default | |
|---|---|---|
| `trackPageviews` | true | Record page views automatically |
| `pagePath` | the path | How each page is called, or `null` to skip it |
| `captureQueryParams` | false | Send addresses whole, instead of without their parameters |
| `cookieDomain` | none | `.example.com` shares the visitor between your subdomains, with a cookie |
| `sessionTimeoutSeconds` | 1,800 | Time without events that starts a new session |
| `flushIntervalSeconds` | 30 | Automatic send interval (min 5) |
| `flushAt` | 20 | Send when this many events are queued (1–100) |
| `maxQueueSize` | 1,000 | Oldest events are dropped beyond it |
| `optOutByDefault` | false | Send and store nothing until `optIn()`, for sites that ask first |
| `debug` | false | Verbose logs in the console; allows `http://` servers |

## What it collects

With every event: `library`, `browser` and `os` (name, and the version of the browser), `device` (phone, tablet or
desktop), `screen`, `page` (address, path, title and the page before), `locale` and `timezone`.

- **Addresses** lose their `?` and `#` parts, except `utm_*`, because they often carry personal data or access codes.
  The path and the title are sent as they are: use `pagePath` if a path has something private, and keep people's names
  out of titles.
- **Never collected:** what people type, clicks you don't record, the IP address, the whole browser identification (user
  agent), or anything to recognize the person in other sites.
- **Stored in the browser**, in your site's `localStorage`: a random id, the session, what you gave to `register` and
  `group`, and the events not sent yet. No cookies, unless you set `cookieDomain`.
- Search robots and automated browsers aren't recorded, and neither are your own automated tests.

Safari deletes what a site stores after 7 days of use without the person interacting with it, so whoever returns later
counts as a new visitor until `identify` is called.

## Behaviour

- Events are sent in batches of up to 100: every `flushIntervalSeconds`, when `flushAt` are queued, and when the person
  leaves or hides the page.
- Events leave the browser's queue only when UxTracker answers that it received or refused them. What couldn't be sent
  waits for the next page or visit. If something is sent twice, UxTracker counts it once.
- Server errors and network failures retry with exponential backoff (up to 5 minutes), and `429` waits for
  `Retry-After`.
- A refused key, or a site that the key doesn't allow, stops sending in that browser for an hour without deleting
  events.
- Invalid properties (unsupported types, NaN, keys starting with `$`, nesting deeper than 3) are dropped with a warning;
  strings over 8,192 characters are truncated. `Date` values are sent as ISO 8601 UTC strings.
- Names of events have up to 200 characters. Empty ones and those starting with `$` are ignored with a warning.
- Several tabs share the visitor, the session and the events that wait to be sent.
- Where `localStorage` is blocked or full, everything works from memory, for that page only.

## Development

Needs Node 22.18 or later.

```bash
npm install
npm run check    # types
npm run bundle   # writes dist, which is in the repository because both ways to install read it from there
npm test
npm run example  # a page that checks the SDK in a real browser, at http://localhost:4500
```

Open the page in each browser before a release, or `http://localhost:4500/?run` to start the checks at once. The results
also appear in the terminal. An iPhone simulator opens the same address, and an Android phone connected by USB does too
after `adb reverse tcp:4500 tcp:4500` and `adb reverse tcp:4501 tcp:4501`. For other phones in your network, start it with
`npm run example -- 0.0.0.0` and open the address of your computer.

Releases: write the changes in `CHANGELOG.md`, change the version in `package.json`, `src/version.ts` and this file, run
`npm install` and `npm run bundle`, and tag it (e.g. `1.0.0-beta.1`). Never move a tag: jsDelivr keeps the first files it
served, even if they are deleted here.

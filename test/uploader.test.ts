import assert from 'node:assert/strict';
import { test } from 'node:test';
import { FakeBrowser, type FakePage, type SentEvent } from './fakes.ts';

const accept = (events: SentEvent[]) => ({ status: 200, body: { accepted: events.length, rejected: [] } });
const refuse = (status: number, code: string) => () => ({ status, body: { error: { code, message: 'No' } } });

/** A page with events waiting, named by their number. */
function openWith(browser: FakeBrowser, count: number, config = {}): FakePage {
  const page = browser.open();
  page.start({ trackPageviews: false, flushAt: 100, ...config });
  for (let index = 1; index <= count; index++) {
    page.tracker.track(`${index}`);
  }
  return page;
}

const numbers = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, index) => `${from + index}`);
const waiting = (browser: FakeBrowser) =>
  Object.keys(browser.storage()).filter((key) => key.startsWith('uxtracker_event_')).length;
const sizes = (browser: FakeBrowser) => browser.requests.map(({ events }) => events.length);

test('sends in order, in batches of up to 100', async () => {
  const browser = new FakeBrowser();
  browser.answer = () => 'no network';
  const page = openWith(browser, 250);
  browser.answer = accept;
  await page.wait(60);
  assert.deepEqual(sizes(browser), [100, 100, 50]);
  assert.deepEqual(browser.names, numbers(1, 250));
  assert.equal(waiting(browser), 0);
});

test('sends as soon as enough events are waiting', async () => {
  const browser = new FakeBrowser();
  const page = openWith(browser, 4, { flushAt: 5 });
  await page.wait(1);
  assert.deepEqual(browser.requests, []);
  page.tracker.track('5');
  await page.wait(0);
  assert.deepEqual(sizes(browser), [5]);
});

test('keeps batches under the limit of the server', async () => {
  const browser = new FakeBrowser();
  const page = browser.open();
  page.start({ trackPageviews: false, flushAt: 100 });
  const text = 'ñ'.repeat(8000);
  numbers(1, 60).forEach((name) => page.tracker.track(name, { text }));
  await page.wait(60);
  assert.deepEqual(browser.names, numbers(1, 60));
  browser.requests.forEach(({ init }) => assert.ok(Buffer.byteLength(init.body as string) < 1024 * 1024));
  assert.equal(browser.requests.length, 2);
});

test('flush resolves when it has been tried, and nothing is sent twice', async () => {
  const browser = new FakeBrowser();
  const page = openWith(browser, 3);
  await Promise.all([page.tracker.flush(), page.tracker.flush()]);
  assert.deepEqual(sizes(browser), [3]);
  await page.tracker.flush();
  page.tracker.track('4');
  await page.tracker.flush();
  assert.deepEqual(sizes(browser), [3, 1]);
  browser.answer = () => 'no network';
  page.tracker.track('5');
  await page.tracker.flush();
  assert.equal(waiting(browser), 1);
});

test('failures keep the events and wait longer each time, up to five minutes', async () => {
  const browser = new FakeBrowser();
  const tries: number[] = [];
  browser.answer = () => {
    tries.push(browser.now);
    return tries.length % 2 ? 'no network' : { status: 503, body: {} };
  };
  const page = openWith(browser, 1);
  await page.tracker.flush();
  await page.wait(3600);
  // Half of 2, 4, 8… seconds, because the fake random number is 0.5.
  assert.deepEqual(
    tries.slice(1, 10).map((at, index) => (at - tries[index]!) / 1000),
    [1, 2, 4, 8, 16, 32, 64, 128, 150],
  );
  browser.answer = accept;
  await page.wait(300);
  assert.deepEqual([browser.names, waiting(browser)], [['1'], 0]);
});

test('every try says when it was sent', async () => {
  const browser = new FakeBrowser();
  browser.answer = () => ({ status: 500 });
  const page = openWith(browser, 1);
  await page.tracker.flush();
  await page.wait(1);
  const [first, second] = browser.requests;
  assert.equal(first!.events[0]!.event_id, second!.events[0]!.event_id);
  assert.equal(Date.parse(second!.sentAt) - Date.parse(first!.sentAt), 1000);
});

test('waits as long as the server asks, within reason', async () => {
  for (const [header, seconds] of [
    ['7', 7],
    [undefined, 60],
    ['soon', 60],
    ['-5', 1],
    ['99999999999', 3600],
  ] as const) {
    const browser = new FakeBrowser();
    browser.answer = () => ({ status: 429, body: {}, headers: header ? { 'Retry-After': header } : undefined });
    const page = openWith(browser, 1);
    await page.tracker.flush();
    browser.answer = accept;
    await page.wait(seconds - 0.1);
    assert.equal(browser.requests.length, 1, `${header}`);
    await page.wait(0.2);
    assert.equal(browser.requests.length, 2, `${header}`);
  }
});

test('a clock that goes back does not stop the sending', async () => {
  const browser = new FakeBrowser();
  browser.answer = () => 'no network';
  const page = openWith(browser, 1);
  await page.tracker.flush();
  browser.answer = accept;
  browser.now -= 60 * 24 * 3600 * 1000;
  await page.tracker.flush();
  assert.equal(waiting(browser), 0);
});

test('a refused key stops every page for an hour, and keeps the events', async () => {
  for (const [status, code] of [
    [401, 'invalid_write_key'],
    [403, 'origin_not_allowed'],
  ] as const) {
    const browser = new FakeBrowser();
    browser.answer = refuse(status, code);
    const page = openWith(browser, 1);
    await page.wait(50 * 60);
    await page.close();
    const next = openWith(browser, 1);
    await next.close();
    assert.equal(browser.requests.length, 1);
    assert.match(page.logs.join(), new RegExp(`error UxTracker: Server refused the write key \\(${status}: .*${code}`));

    browser.answer = accept;
    const other = openWith(browser, 1);
    await other.wait(11 * 60);
    assert.deepEqual([sizes(browser), waiting(browser)], [[1, 3], 0]);
  }
});

test('another key can send right away', async () => {
  const browser = new FakeBrowser();
  browser.answer = refuse(401, 'invalid_write_key');
  const page = openWith(browser, 1);
  await page.tracker.flush();
  await page.close();
  browser.answer = accept;
  const next = openWith(browser, 0, { writeKey: 'uxt_pk_test_mx_new' });
  await next.wait(30);
  assert.equal(waiting(browser), 0);
});

test('a batch that is too large is split, and only an event that never fits is dropped', async () => {
  const browser = new FakeBrowser();
  browser.answer = (events) =>
    events.length > 2 || events.some(({ name }) => name === '3') ? refuse(413, 'payload_too_large')() : accept(events);
  const page = openWith(browser, 6);
  await page.wait(60);
  const stored = browser.requests.filter(({ events }) => browser.answer(events) !== 'no network' && events.length <= 2);
  assert.deepEqual([...new Set(stored.flatMap(({ events }) => events.map(({ name }) => name)))].sort(), numbers(1, 6));
  assert.equal(waiting(browser), 0);
  assert.match(page.logs.join(), /Server refused 1 events, which are dropped \(413\)/);
});

test('after a batch that was too large, the next ones grow back', async () => {
  const browser = new FakeBrowser();
  let refusals = 2;
  browser.answer = (events) => (refusals-- > 0 ? refuse(413, 'payload_too_large')() : accept(events));
  browser.onLine = false;
  const page = openWith(browser, 230);
  browser.onLine = true;
  await page.wait(30);
  assert.deepEqual(sizes(browser), [100, 50, 25, 50, 100, 55]);
});

test('what the server will never accept is dropped', async () => {
  for (const [status, code] of [
    [400, 'malformed_batch'],
    [415, 'unsupported_media_type'],
  ] as const) {
    const browser = new FakeBrowser();
    browser.answer = refuse(status, code);
    const page = openWith(browser, 2);
    await page.wait(30);
    assert.deepEqual([sizes(browser), waiting(browser)], [[2], 0]);
    assert.equal(page.logs.length, 1);
  }
});

test('answers that are not from UxTracker keep the events, with one error', async () => {
  const strange = [
    { status: 200, body: '<html>Sign in to the Wi-Fi</html>' },
    { status: 200, body: {} },
    { status: 200, body: 'null' },
    { status: 204, body: null },
    { status: 400, body: 'Bad request' },
    { status: 403, body: { message: 'Forbidden' } },
    { status: 404, body: {} },
    { status: 413, body: 'Too large' },
  ];
  for (const answer of strange) {
    const browser = new FakeBrowser();
    browser.answer = () => (answer.status === 204 ? { status: 202, body: '' } : answer);
    const page = openWith(browser, 1);
    await page.wait(20 * 60);
    assert.ok(browser.requests.length > 5, JSON.stringify(answer));
    assert.equal(waiting(browser), 1, JSON.stringify(answer));
    assert.deepEqual(page.logs.length, 1, JSON.stringify(answer));
    assert.match(page.logs[0]!, /isn't from UxTracker. Check serverUrl: https:\/\/i.test\/mx/);
  }
});

test('refused events are not sent again', async () => {
  const browser = new FakeBrowser();
  browser.answer = () => ({
    status: 200,
    body: { accepted: 1, rejected: [{ index: 0, event_id: 'x', code: 'quota_exceeded', message: 'Full' }] },
  });
  const page = openWith(browser, 2);
  await page.wait(90);
  assert.deepEqual([sizes(browser), waiting(browser)], [[2], 0]);
  assert.deepEqual(page.logs, ['warn UxTracker: Server rejected event x: quota_exceeded (Full)']);
});

test('waits for the connection to come back', async () => {
  const browser = new FakeBrowser();
  browser.onLine = false;
  const page = openWith(browser, 1);
  await page.wait(120);
  await page.close();
  assert.deepEqual(browser.requests, []);

  const next = openWith(browser, 1);
  browser.onLine = true;
  next.win.dispatchEvent(new Event('online'));
  await next.wait(0);
  assert.deepEqual(sizes(browser), [2]);
});

test('a request that never ends is given up', async () => {
  const browser = new FakeBrowser();
  const page = browser.open('https://shop.test/', {
    window: {
      fetch: (_: string, { signal }: RequestInit) =>
        new Promise((_, reject) => signal!.addEventListener('abort', () => reject(new Error('aborted')))),
    },
  });
  page.start({ debug: true });
  await page.wait(62);
  assert.match(page.logs.join(), /Could not send 1 events to https:\/\/i.test\/mx: Error: aborted/);
});

test('leaving the page sends what is waiting, once', async () => {
  const browser = new FakeBrowser();
  const page = openWith(browser, 2);
  await page.close();
  assert.deepEqual(sizes(browser), [2]);
  assert.equal(browser.requests[0]!.init.keepalive, true);
});

test('what was sent when leaving is confirmed later, and never by a page that also leaves', async () => {
  const browser = new FakeBrowser();
  for (let visit = 0; visit < 4; visit++) {
    await openWith(browser, 2).close();
    browser.now += 5000;
  }
  assert.deepEqual(sizes(browser), [2, 2, 2, 2]);
  assert.equal(waiting(browser), 8);

  const last = openWith(browser, 1);
  await last.wait(30);
  assert.deepEqual(sizes(browser), [2, 2, 2, 2, 9]);
  assert.deepEqual([browser.received.length, waiting(browser)], [9, 0]);
});

test('hiding the tab sends, and the answer removes the events', async () => {
  const browser = new FakeBrowser();
  const page = openWith(browser, 2);
  page.hide();
  await page.wait(60);
  assert.deepEqual([sizes(browser), waiting(browser)], [[2], 0]);
});

test('what does not arrive when leaving is sent in the next visit', async () => {
  const browser = new FakeBrowser();
  browser.answer = () => 'no network';
  await openWith(browser, 2).close();
  browser.answer = accept;
  const next = openWith(browser, 0);
  await next.wait(30);
  assert.deepEqual([browser.names, waiting(browser)], [['1', '2'], 0]);
});

test('leaving never sends more than browsers allow', async () => {
  const browser = new FakeBrowser();
  const page = browser.open();
  page.start({ trackPageviews: false, flushAt: 100 });
  numbers(1, 12).forEach((name) => page.tracker.track(name, { text: 'x'.repeat(8000) }));
  await page.close();
  assert.equal(browser.requests.length, 1);
  assert.ok(Buffer.byteLength(browser.requests[0]!.init.body as string) < 64 * 1024);
  const next = openWith(browser, 0);
  await next.wait(30);
  assert.deepEqual(browser.names, numbers(1, 12));
});

test('browsers without keepalive use sendBeacon', async () => {
  const browser = new FakeBrowser();
  const page = browser.open('https://shop.test/', { window: { Request: class {} } });
  page.start({ trackPageviews: false }).track('A');
  await page.close();
  assert.deepEqual([browser.names, browser.requests[0]!.init.method], [['A'], 'beacon']);

  browser.now += 5000;
  const refused = browser.open('https://shop.test/', { window: { Request: class {} } });
  refused.win.navigator.sendBeacon = () => false;
  refused.start({ trackPageviews: false }).track('B');
  await refused.close();
  browser.now += 5000;
  await openWith(browser, 0).close();
  assert.deepEqual(browser.names, ['A', 'B']);
});

test('two tabs do not send the same events', async () => {
  const browser = new FakeBrowser();
  const one = openWith(browser, 3);
  const two = openWith(browser, 3);
  await Promise.all([one.tracker.flush(), two.tracker.flush()]);
  await one.wait(30);
  await two.wait(30);
  assert.equal(browser.requests.flatMap(({ events }) => events).length, 6);
  assert.equal(waiting(browser), 0);
});

test('works where locks do not', async () => {
  const locks = { request: () => Promise.reject(new Error('SecurityError')) };
  for (const value of [undefined, locks]) {
    const browser = new FakeBrowser();
    const page = browser.open();
    Object.assign(page.win.navigator, { locks: value });
    page.start().track('A');
    await page.wait(30);
    assert.deepEqual([browser.names, browser.requests.length], [['$pageview', 'A'], 1]);
  }
});

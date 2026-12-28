import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createClient } from '../src/client.ts';
import { VERSION } from '../src/version.ts';
import { CONFIG, FakeBrowser } from './fakes.ts';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

test('sends an event as the server expects it', async () => {
  const browser = new FakeBrowser();
  const page = browser.open('https://shop.test/plans?token=secret', {
    referrer: 'https://www.google.com/search?q=ana',
  });
  page.start().track('Order completed', { order_number: 1234, total: 598.5 });
  await page.wait(30);

  const [request] = browser.requests;
  assert.equal(request!.url, `https://i.test/mx/v1/batch?key=uxt_pk_test_mx_key&lib=uxtracker-web/${VERSION}`);
  assert.deepEqual(request!.init.headers, { 'Content-Type': 'text/plain' });
  assert.equal(request!.sentAt, '2026-12-27T18:00:30.000Z');
  const [view, event] = request!.events;
  assert.equal(view!.name, '$pageview');
  const { event_id, distinct_id, session_id, context, ...rest } = event!;
  [event_id, distinct_id, session_id].forEach((id) => assert.match(id, UUID));
  assert.deepEqual(rest, {
    type: 'track',
    name: 'Order completed',
    timestamp: '2026-12-27T18:00:00.000Z',
    properties: { order_number: 1234, total: 598.5 },
  });
  assert.deepEqual(context, {
    library: { name: 'uxtracker-web', version: VERSION },
    browser: { name: 'Chrome', version: '129.0' },
    os: { name: 'Windows' },
    device: { type: 'desktop' },
    screen: { width: 1512, height: 982, density: 2 },
    locale: 'es-MX',
    timezone: new Intl.DateTimeFormat().resolvedOptions().timeZone,
    page: { url: 'https://shop.test/plans', path: '/plans', referrer: 'https://www.google.com/search', title: 'Title' },
  });
});

test('calls made before initialize keep their order and their time', async () => {
  const browser = new FakeBrowser();
  const page = browser.open();
  page.tracker.track('First');
  page.tracker.identify('user_1');
  await page.wait(5);
  assert.equal(page.tracker.distinctId(), null);
  page.start({ trackPageviews: false });
  assert.equal(page.tracker.distinctId(), 'user_1');
  await page.wait(30);

  assert.deepEqual(browser.names, ['First', 'identify']);
  assert.equal(browser.received[0]!.timestamp, '2026-12-27T18:00:00.000Z');
});

test('identify links the anonymous id once, and another user is not linked', async () => {
  const browser = new FakeBrowser();
  const page = browser.open();
  const tracker = page.start({ trackPageviews: false });
  const anonymousId = tracker.distinctId();
  tracker.identify(' user_1 ', { plan: 'premium' });
  tracker.identify('user_1');
  tracker.identify('user_1', { plan: 'free' });
  tracker.identify('user_2');
  await page.wait(30);

  assert.deepEqual(
    browser.received.map((event) => [event.distinct_id, event.anonymous_id, event.traits]),
    [
      ['user_1', anonymousId, { plan: 'premium' }],
      ['user_1', undefined, { plan: 'free' }],
      ['user_2', undefined, undefined],
    ],
  );
});

test('reset forgets the person, and what was waiting keeps theirs', async () => {
  const browser = new FakeBrowser();
  const page = browser.open();
  const tracker = page.start({ trackPageviews: false });
  tracker.identify('user_1');
  tracker.register({ theme: 'dark' });
  tracker.group('company', 'c1');
  tracker.track('Before');
  tracker.reset();
  tracker.track('After');
  await page.wait(30);

  const [, , before, after] = browser.received;
  assert.deepEqual(
    [before!.distinct_id, before!.properties, before!.groups],
    ['user_1', { theme: 'dark' }, { company: 'c1' }],
  );
  assert.match(after!.distinct_id, UUID);
  assert.deepEqual([after!.properties, after!.groups], [{}, undefined]);
  assert.notEqual(after!.session_id, before!.session_id);
});

test('groups and registered properties go with later events, and the event wins', async () => {
  const browser = new FakeBrowser();
  const page = browser.open();
  const tracker = page.start({ trackPageviews: false });
  tracker.register({ theme: 'dark', shop: 1 });
  tracker.group('company', 'c1', { name: 'Acme' });
  tracker.track('One', { theme: 'light' });
  tracker.unregister('shop');
  tracker.unsetGroup('company');
  tracker.track('Two');
  await page.wait(30);

  const [group, one, two] = browser.received;
  assert.deepEqual([group!.group_type, group!.group_key, group!.traits], ['company', 'c1', { name: 'Acme' }]);
  assert.equal(group!.properties, undefined);
  assert.deepEqual([one!.properties, one!.groups], [{ theme: 'light', shop: 1 }, { company: 'c1' }]);
  assert.deepEqual([two!.properties, two!.groups], [{ theme: 'dark' }, undefined]);
});

test('a session ends after half an hour without events', async () => {
  const browser = new FakeBrowser();
  const page = browser.open();
  const tracker = page.start({ trackPageviews: false });
  tracker.track('A');
  await page.wait(29 * 60);
  tracker.track('B');
  await page.wait(29 * 60);
  tracker.track('C');
  await page.wait(31 * 60);
  tracker.track('D');
  await page.wait(30);

  const [a, b, c, d] = browser.received.map((event) => event.session_id);
  assert.deepEqual([a === b, b === c, c === d], [true, true, false]);
});

test('the visitor and the session go on in the next page and in other tabs', async () => {
  const browser = new FakeBrowser();
  const first = browser.open();
  first.start().track('A');
  await first.close();
  browser.now += 60_000;
  const second = browser.open('https://shop.test/cart');
  const third = browser.open('https://shop.test/help');
  second.start().track('B');
  third.start().track('C');
  second.tracker.identify('user_1');
  third.tracker.track('D');
  await third.wait(30);

  const events = browser.received;
  assert.equal(new Set(events.map((event) => event.session_id)).size, 1);
  assert.equal(events.find(({ name }) => name === 'D')!.distinct_id, 'user_1');
});

test('opting out deletes what was waiting and is remembered', async () => {
  const browser = new FakeBrowser();
  const page = browser.open();
  const tracker = page.start();
  tracker.track('A');
  tracker.optOut();
  tracker.track('B');
  assert.equal(tracker.isOptedOut(), true);
  await page.close();

  const next = browser.open();
  next.start().track('C');
  await next.wait(60);
  assert.equal(next.tracker.isOptedOut(), true);
  assert.deepEqual(browser.requests, []);

  next.tracker.optIn();
  next.tracker.track('D');
  await next.wait(30);
  assert.deepEqual(browser.names, ['$pageview', 'D']);
});

test('reset forgets the person also while opted out', async () => {
  const browser = new FakeBrowser();
  const page = browser.open();
  const tracker = page.start({ trackPageviews: false });
  const anonymousId = tracker.distinctId();
  tracker.identify('user_1');
  tracker.optOut();
  tracker.reset();
  tracker.optIn();
  tracker.identify('user_2');
  await page.wait(30);

  const [event] = browser.received;
  assert.match(event!.anonymous_id, UUID);
  assert.notEqual(event!.anonymous_id, anonymousId);
});

test('a tab stops when the person opts out in another one', async () => {
  const browser = new FakeBrowser();
  const page = browser.open();
  const other = browser.open();
  page.start().track('A');
  other.start().optOut();
  page.tracker.track('B');
  await page.wait(60);
  await page.close();
  assert.deepEqual(browser.requests, []);
});

test('stores nothing until the person accepts, and then records the page they are on', async () => {
  const browser = new FakeBrowser();
  const page = browser.open('https://shop.test/?utm_source=ads');
  const tracker = page.start({ optOutByDefault: true });
  tracker.track('A');
  tracker.register({ theme: 'dark' });
  tracker.reset();
  await page.wait(60);
  assert.deepEqual([Object.keys(browser.storage()), tracker.distinctId(), browser.requests], [[], null, []]);

  tracker.optIn();
  tracker.optIn();
  tracker.track('B');
  await page.wait(30);
  assert.deepEqual(browser.names, ['$pageview', 'B']);
  assert.equal(browser.received[1]!.properties.utm_source, 'ads');
});

test('invalid calls are ignored with a warning', async () => {
  const browser = new FakeBrowser();
  const page = browser.open();
  const tracker = page.start({ trackPageviews: false });
  tracker.track('');
  tracker.track('   ');
  tracker.screen(' ');
  tracker.screen(undefined as unknown as string);
  tracker.track('$pageview');
  tracker.track('x'.repeat(201));
  tracker.track(undefined as unknown as string);
  tracker.identify('  ');
  tracker.identify(undefined as unknown as string);
  tracker.identify('x'.repeat(256));
  tracker.group('Company', 'c1');
  tracker.group('company', '');
  tracker.track('Big', Object.fromEntries(Array.from({ length: 5 }, (_, index) => [`text${index}`, 'x'.repeat(8000)])));
  ['a', 'b', 'c', 'd', 'e', 'f'].forEach((type) => tracker.group(type, '1'));
  await page.wait(30);

  assert.equal(page.logs.filter((log) => log.startsWith('warn')).length, 14);
  assert.deepEqual(browser.names, Array(5).fill('group'));
});

test('null characters are removed, because the server cannot store them', async () => {
  const browser = new FakeBrowser();
  const page = browser.open();
  page.start({ trackPageviews: false }).track('Order\0 placed', { note: 'a\0b', list: ['\0'], path: 'C:\\u0000' });
  await page.wait(30);
  const { name, properties } = browser.received[0]!;
  assert.deepEqual([name, properties], ['Order placed', { note: 'ab', list: [''], path: 'C:\\u0000' }]);
});

test('a clock that goes back starts another session', async () => {
  const browser = new FakeBrowser();
  const page = browser.open();
  page.start({ trackPageviews: false }).track('A');
  browser.now -= 60 * 24 * 3600 * 1000;
  page.tracker.track('B');
  await page.tracker.flush();
  const [a, b] = ['A', 'B'].map((name) => browser.received.find((event) => event.name === name)!);
  assert.notEqual(a!.session_id, b!.session_id);
});

test('waiting for flush always ends', async () => {
  const page = new FakeBrowser().open();
  await page.tracker.flush();
  page.start({ writeKey: 'wrong' });
  await page.tracker.flush();
});

test('an error of the SDK never reaches the page', () => {
  const page = new FakeBrowser().open();
  const tracker = page.start();
  const broken = {
    get value() {
      throw new Error('boom');
    },
  };
  tracker.track('A', broken);
  page.tracker.track('B');
  assert.deepEqual(page.logs, ['warn UxTracker: Error: boom']);
});

test('a wrong configuration does not start', async () => {
  const browser = new FakeBrowser();
  for (const config of [
    { writeKey: 'secret' },
    { writeKey: undefined },
    { serverUrl: 'http://i.test' },
    { serverUrl: undefined },
  ]) {
    const page = browser.open();
    page.start(config as Partial<typeof CONFIG>).track('A');
    await page.wait(60);
    assert.match(page.logs[0]!, /^error UxTracker: Not started: (writeKey|serverUrl) must/);
  }
  assert.deepEqual(browser.requests, []);
});

test('starting twice does nothing the second time', async () => {
  const browser = new FakeBrowser();
  const page = browser.open();
  page.start();
  page.start().track('A');
  await page.wait(30);
  assert.deepEqual(browser.names, ['$pageview', 'A']);
});

test('robots and automated tests record nothing', async () => {
  const browser = new FakeBrowser();
  browser.userAgent = 'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)';
  const robot = browser.open();
  robot.start().track('A');
  await robot.tracker.flush();
  await robot.wait(60);
  assert.deepEqual([browser.requests, browser.storages.size], [[], 0]);

  browser.userAgent =
    'Mozilla/5.0 (Linux; Android 13; CUBOT P80) AppleWebKit/537.36 Chrome/129.0.0.0 Mobile Safari/537.36';
  const phone = browser.open();
  phone.start();
  await phone.wait(30);
  assert.deepEqual(browser.names, ['$pageview']);
});

test('on a server nothing happens', async () => {
  const tracker = createClient(undefined);
  tracker.initialize(CONFIG);
  tracker.track('A');
  await tracker.flush();
  assert.deepEqual([tracker.distinctId(), tracker.isOptedOut()], [null, false]);
});

test('a page the browser prepares starts when the person opens it', async () => {
  const browser = new FakeBrowser();
  const page = browser.open();
  page.document.prerendering = true;
  page.start().track('A');
  await page.wait(60);
  assert.deepEqual([browser.requests, browser.storages.size], [[], 0]);

  page.document.prerendering = false;
  page.document.dispatchEvent(new Event('prerenderingchange'));
  await page.wait(30);
  assert.deepEqual(browser.names, ['$pageview', 'A']);
});

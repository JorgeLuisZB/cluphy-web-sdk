import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { FakeBrowser } from './fakes.ts';

afterEach(() => void (new FakeBrowser().capacity = Infinity));

test('without storage everything works, for that page', async () => {
  const browser = new FakeBrowser();
  browser.storageBlocked = true;
  const page = browser.open();
  const tracker = page.start();
  tracker.identify('user_1');
  tracker.register({ theme: 'dark' });
  tracker.track('A');
  await page.wait(30);
  assert.deepEqual(browser.names, ['$pageview', 'identify', 'A']);
  assert.deepEqual([browser.received[2]!.distinct_id, browser.received[2]!.properties], ['user_1', { theme: 'dark' }]);
});

test('when the storage is full, events wait in memory', async () => {
  const browser = new FakeBrowser();
  const page = browser.open();
  const tracker = page.start({ trackPageviews: false, flushAt: 100 });
  tracker.track('A');
  browser.capacity = JSON.stringify(browser.storage()).length;
  tracker.track('B');
  tracker.identify('user_1'.repeat(40));
  tracker.track('C');
  assert.equal(tracker.distinctId(), 'user_1'.repeat(40));
  await page.wait(30);
  assert.deepEqual(browser.names, ['A', 'B', 'identify', 'C']);
  assert.equal(Object.keys(browser.storage()).filter((key) => key.includes('event')).length, 0);
});

test('what waits in the memory of a tab is not sent after opting out in another one', async () => {
  const browser = new FakeBrowser();
  const page = browser.open();
  page.start({ trackPageviews: false });
  browser.capacity = JSON.stringify(browser.storage()).length;
  page.tracker.track('A');
  browser.capacity = Infinity;
  browser.open().start().optOut();
  await page.wait(60);
  assert.deepEqual(browser.requests, []);
});

test('the queue keeps only the newest events', async () => {
  const browser = new FakeBrowser();
  browser.onLine = false;
  const page = browser.open();
  page.start({ trackPageviews: false, maxQueueSize: 100, debug: false });
  for (let index = 1; index <= 103; index++) page.tracker.track(`${index}`);
  browser.onLine = true;
  await page.wait(30);
  assert.deepEqual([browser.names.length, browser.names[0]], [100, '4']);
  assert.equal(page.logs.length, 3);
});

test('never touches what the site stores', async () => {
  const browser = new FakeBrowser();
  const page = browser.open();
  const events = Object.fromEntries(Array.from({ length: 30 }, (_, index) => [`event_${index}`, '{}']));
  const own = { ...events, left: 'z', cart: '[1]', user_id: '7', campaign: 'x' };
  const { localStorage } = page.win;
  Object.entries(own).forEach(([key, value]) => localStorage.setItem(key, value));
  page.start().track('A');
  page.tracker.reset();
  await page.wait(1);
  assert.deepEqual(browser.requests, []);
  await page.wait(30);
  page.tracker.optOut();
  assert.deepEqual(browser.names, ['$pageview', 'A']);
  const left = Object.entries(browser.storage()).filter(([key]) => !key.startsWith('uxtracker_'));
  assert.deepEqual(Object.fromEntries(left), own);
});

test('no cookies unless the site asks for them', async () => {
  const browser = new FakeBrowser();
  const page = browser.open();
  page.start().track('A');
  await page.wait(30);
  assert.equal(browser.cookies.size, 0);
});

test('subdomains share the visitor, the session and the campaign', async () => {
  const browser = new FakeBrowser();
  const config = { cookieDomain: '.shop.test' };
  const www = browser.open('https://www.shop.test/?utm_source=ads');
  www.start(config).track('A');
  await www.close();
  const app = browser.open('https://app.shop.test/');
  app.start(config).track('B');
  app.tracker.identify('user_1');
  await app.close();
  const back = browser.open('https://www.shop.test/');
  back.start(config).track('C');
  await back.wait(30);

  const [a, b, c] = ['A', 'B', 'C'].map((name) => browser.received.find((event) => event.name === name)!);
  assert.deepEqual(
    [b!.distinct_id, b!.session_id, b!.properties],
    [a!.distinct_id, a!.session_id, { utm_source: 'ads' }],
  );
  assert.deepEqual([c!.distinct_id, c!.session_id], ['user_1', a!.session_id]);
});

test('logging out in a subdomain logs out in the others, even without the cookie', async () => {
  const browser = new FakeBrowser();
  const config = { cookieDomain: 'shop.test' };
  const www = browser.open('https://www.shop.test/');
  www.start(config).identify('user_1');
  const app = browser.open('https://app.shop.test/');
  const anonymousId = (app.start(config).reset(), app.tracker.distinctId());
  assert.notEqual(anonymousId, 'user_1');
  assert.equal(www.tracker.distinctId(), anonymousId);
  await www.close();
  browser.open('https://www.shop.test/').start(config);
  browser.cookies.clear();
  assert.equal(browser.open('https://www.shop.test/').start(config).distinctId(), anonymousId);
});

test('a cookie domain that is not of the site is not used', async () => {
  const browser = new FakeBrowser();
  const page = browser.open();
  page.start({ cookieDomain: '.other.test' }).identify('user_1');
  assert.equal(page.tracker.distinctId(), 'user_1');
  assert.equal(browser.cookies.size, 0);
  assert.match(page.logs[0]!, /refuses cookies for cookieDomain '.other.test'/);
});

test('damaged data does not stop it', async () => {
  const browser = new FakeBrowser();
  const page = browser.open();
  page.win.localStorage.setItem('uxtracker_groups', '{broken');
  page.win.localStorage.setItem('uxtracker_last_activity_at', 'yesterday');
  browser.cookies.set('uxtracker', '%7Bbroken');
  page.start({ cookieDomain: '.shop.test' }).track('A');
  await page.wait(30);
  assert.deepEqual(browser.names, ['$pageview', 'A']);
});

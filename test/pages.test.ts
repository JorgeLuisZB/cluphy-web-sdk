import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { UxTrackerConfig } from '../src/api.ts';
import { FakeBrowser, type FakePage } from './fakes.ts';

/** The page views recorded, as [address, page before, title]. */
function views(browser: FakeBrowser): (string | undefined)[][] {
  return browser.received
    .filter(({ name }) => name === '$pageview')
    .map(({ properties: { $url, $referrer, $title } }) => [$url, $referrer, $title]);
}

async function openShop(browser: FakeBrowser, config: Partial<UxTrackerConfig> = {}): Promise<FakePage> {
  const page = browser.open('https://shop.test/');
  page.start(config);
  await page.wait(1);
  return page;
}

test('records the page and the ones the app changes to', async () => {
  const browser = new FakeBrowser();
  const page = await openShop(browser);
  page.navigate('/plans', 'Plans');
  await page.wait(1);
  page.win.history.replaceState(null, '', '/pay');
  page.document.title = 'Pay';
  await page.wait(30);

  assert.deepEqual(views(browser), [
    ['https://shop.test/', undefined, 'Title'],
    ['https://shop.test/plans', 'https://shop.test/', 'Plans'],
    ['https://shop.test/pay', 'https://shop.test/plans', 'Pay'],
  ]);
  const { properties, timestamp, context } = browser.received[1]!;
  assert.equal(properties.$path, '/plans');
  assert.equal(timestamp, '2026-12-27T18:00:01.000Z');
  assert.deepEqual(context.page, {
    url: 'https://shop.test/plans',
    path: '/plans',
    referrer: 'https://shop.test/',
    title: 'Plans',
  });
});

test('going back is a view, and changing only the parameters is not', async () => {
  const browser = new FakeBrowser();
  const page = await openShop(browser);
  page.navigate('/plans');
  await page.wait(1);
  page.navigate('/plans?order=price');
  page.navigate('/plans#top');
  page.win.dispatchEvent(new Event('hashchange'));
  await page.wait(1);
  page.navigate('/', 'Home');
  page.win.dispatchEvent(new Event('popstate'));
  await page.wait(30);

  assert.deepEqual(
    views(browser).map(([url]) => url),
    ['https://shop.test/', 'https://shop.test/plans', 'https://shop.test/'],
  );
});

test('only the page the person ends in counts', async () => {
  const browser = new FakeBrowser();
  const page = await openShop(browser);
  page.navigate('/account');
  page.navigate('/login', 'Login');
  await page.wait(1);
  page.navigate('/account');
  page.navigate('/login', 'Login');
  await page.wait(30);

  assert.deepEqual(views(browser).slice(1), [['https://shop.test/login', 'https://shop.test/', 'Login']]);
});

test('the view goes before what the person does in the page', async () => {
  const browser = new FakeBrowser();
  const page = await openShop(browser);
  page.navigate('/plans');
  page.tracker.track('Plan chosen');
  await page.wait(30);
  assert.deepEqual(browser.names, ['$pageview', '$pageview', 'Plan chosen']);
});

test('a view that was waiting is sent when the page closes', async () => {
  const browser = new FakeBrowser();
  const page = browser.open();
  page.start();
  await page.close();
  assert.deepEqual(browser.names, ['$pageview']);
});

test('addresses lose their parameters, except the campaign', async () => {
  const browser = new FakeBrowser();
  const page = browser.open('https://ana:pw@shop.test/reset?code=123&utm_source=mail#token', {
    referrer: 'https://shop.test/login?email=ana@example.com',
  });
  page.start();
  await page.wait(30);
  assert.deepEqual(views(browser), [['https://shop.test/reset?utm_source=mail', 'https://shop.test/login', 'Title']]);
});

test('addresses can be sent whole', async () => {
  const browser = new FakeBrowser();
  const page = browser.open('https://shop.test/search?q=shoes#top', { referrer: 'https://other.test/a?b=1' });
  page.start({ captureQueryParams: true });
  await page.wait(30);
  assert.deepEqual(views(browser), [['https://shop.test/search?q=shoes#top', 'https://other.test/a?b=1', 'Title']]);
});

test('the page before can be an app', async () => {
  const browser = new FakeBrowser();
  const page = browser.open('https://shop.test/', { referrer: 'android-app://com.google.android.gm/' });
  page.start();
  await page.wait(30);
  assert.equal(views(browser)[0]![1], 'android-app://com.google.android.gm/');
});

test('the site can name its pages or skip them', async () => {
  const browser = new FakeBrowser();
  const page = browser.open('https://shop.test/orders/1', { referrer: 'https://shop.test/orders/7' });
  page.start({
    pagePath: ({ pathname }) => {
      if (pathname === '/broken') throw new Error('boom');
      if (pathname === '/private') return null;
      return pathname.startsWith('/orders/') ? '/orders/:id' : pathname;
    },
  });
  await page.wait(1);
  for (const path of ['/orders/2', '/private', '/broken', '/plans']) {
    page.navigate(path);
    page.tracker.track(`At ${path}`);
    await page.wait(1);
  }
  await page.wait(30);

  assert.deepEqual(views(browser), [
    ['https://shop.test/orders/:id', 'https://shop.test/orders/:id', 'Title'],
    ['https://shop.test/orders/:id', 'https://shop.test/orders/:id', 'Title of /orders/2'],
    ['https://shop.test/plans', undefined, 'Title of /plans'],
  ]);
  assert.deepEqual(
    browser.received.filter(({ name }) => name.startsWith('At')).map(({ context }) => context.page?.path),
    ['/orders/:id', undefined, undefined, '/plans'],
  );
  assert.ok(!JSON.stringify(browser.received.filter(({ name }) => name === 'At /private')).includes('Title of'));
});

test('another order is another view, although it is called the same', async () => {
  const browser = new FakeBrowser();
  const page = browser.open('https://shop.test/orders/1');
  page.start({ pagePath: () => '/orders/:id' });
  await page.wait(1);
  page.navigate('/orders/2', 'Order 2');
  await page.wait(1);
  page.navigate('/orders/2?tab=notes', 'Notes');
  await page.wait(30);
  assert.deepEqual(views(browser), [
    ['https://shop.test/orders/:id', undefined, 'Title'],
    ['https://shop.test/orders/:id', 'https://shop.test/orders/:id', 'Order 2'],
  ]);
});

test('pages after the # work, without their parameters', async () => {
  const browser = new FakeBrowser();
  const page = browser.open('https://shop.test/app#/orders?email=ana@example.com');
  page.start({ pagePath: ({ hash }) => hash || '#/' });
  await page.wait(1);
  page.navigate('#/plans');
  page.win.dispatchEvent(new Event('hashchange'));
  await page.wait(30);
  assert.deepEqual(
    browser.received.map(({ properties: { $path, $url } }) => [$path, $url]),
    [
      ['#/orders', 'https://shop.test/#/orders'],
      ['#/plans', 'https://shop.test/#/plans'],
    ],
  );
});

test('another order after the # is another view too', async () => {
  const browser = new FakeBrowser();
  const page = browser.open('https://shop.test/#/orders/1');
  page.start({ pagePath: ({ hash }) => hash.replace(/\d+/, ':id') });
  await page.wait(1);
  page.navigate('#/orders/2', 'Order 2');
  await page.wait(1);
  page.navigate('#/orders/2?tab=notes', 'Notes');
  await page.wait(30);
  assert.deepEqual(views(browser), [
    ['https://shop.test/#/orders/:id', undefined, 'Title'],
    ['https://shop.test/#/orders/:id', 'https://shop.test/#/orders/:id', 'Order 2'],
  ]);
});

test('whole addresses do not repeat what follows the #', async () => {
  const browser = new FakeBrowser();
  const page = browser.open('https://shop.test/app?a=1#/orders?b=2');
  page.start({ pagePath: ({ hash }) => hash, captureQueryParams: true });
  await page.wait(30);
  assert.deepEqual(views(browser)[0]![0]!.match(/orders/g), ['orders']);
});

test('by hand, only what the site asks for', async () => {
  const browser = new FakeBrowser();
  const page = await openShop(browser, { trackPageviews: false });
  page.navigate('/plans');
  await page.wait(1);
  page.tracker.pageview();
  page.tracker.screen('Payment', { step: 2 });
  await page.wait(30);

  assert.deepEqual(browser.names, ['$pageview', '$screen']);
  assert.equal(browser.received[0]!.properties.$path, '/plans');
  assert.deepEqual(browser.received[1]!.properties, { step: 2, $screen_name: 'Payment' });
});

test('a page that the browser kept counts again when the person goes back to it', async () => {
  const browser = new FakeBrowser();
  const page = await openShop(browser);
  page.win.dispatchEvent(Object.assign(new Event('pageshow'), { persisted: false }));
  page.win.dispatchEvent(Object.assign(new Event('pageshow'), { persisted: true }));
  await page.wait(30);
  assert.equal(views(browser).length, 2);
});

test('the campaign goes with every event of the visit, in every page', async () => {
  const browser = new FakeBrowser();
  const landing = browser.open(
    `https://shop.test/?utm_source=facebook&utm_campaign=${'x'.repeat(300)}&utm_medium=&gclid=1`,
  );
  landing.start();
  await landing.close();
  const cart = browser.open('https://shop.test/cart');
  cart.start().track('Order placed', { utm_source: 'mine' });
  cart.tracker.identify('user_1');
  await cart.wait(31 * 60);
  cart.tracker.track('Later');
  await cart.wait(30);

  const campaign = { utm_source: 'facebook', utm_campaign: 'x'.repeat(255) };
  const [first, second, order, identify, later] = browser.received;
  assert.deepEqual(
    [first!.properties.utm_source, first!.properties.utm_medium, first!.properties.gclid],
    ['facebook', undefined, undefined],
  );
  assert.equal(second!.properties.utm_campaign, campaign.utm_campaign);
  assert.deepEqual(order!.properties, { ...campaign, utm_source: 'mine' });
  assert.equal(identify!.properties, undefined);
  assert.deepEqual(later!.properties, {});
});

test('another campaign during the visit replaces the first one', async () => {
  const browser = new FakeBrowser();
  const first = browser.open('https://shop.test/?utm_source=facebook&utm_medium=ad');
  first.start();
  await first.close();
  const second = browser.open('https://shop.test/?utm_source=mail');
  second.start().track('A');
  await second.wait(30);
  assert.deepEqual(browser.received.at(-1)!.properties, { utm_source: 'mail' });
});

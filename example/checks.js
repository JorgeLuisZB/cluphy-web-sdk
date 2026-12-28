const SERVER = `${location.protocol}//${location.hostname}:4501`;
const PAGE = '/';
const { UxTracker } = window;
const $ = (id) => document.getElementById(id);

// ─── The run ────────────────────────────────────────────────────────────────
// It goes through several pages, so what it knows is in the storage of the tab.

const memory = {
  get: (name, byDefault = null) => JSON.parse(sessionStorage.getItem(name)) ?? byDefault,
  set: (name, value) => sessionStorage.setItem(name, JSON.stringify(value)),
};
const key = () => `uxt_pk_test_${memory.get('run', 'by_hand')}`;
const api = (path, options) => fetch(`/api/${path}${path.includes('?') ? '&' : '?'}key=${key()}`, options);

function start() {
  memory.set('run', Math.random().toString(36).slice(2, 10));
  memory.set('checks', []);
  forget();
  go('first', `${PAGE}?utm_source=newsletter`);
}

function go(step, address) {
  memory.set('step', step);
  location.assign(address);
}

/** What the SDK keeps in this browser. */
const stored = () => Object.keys(localStorage).filter((name) => name.startsWith('uxtracker_'));
const forget = () => stored().forEach((name) => localStorage.removeItem(name));

function initialize(options) {
  UxTracker.initialize({ writeKey: key(), serverUrl: SERVER, debug: true, ...options });
}

// ─── What arrived ───────────────────────────────────────────────────────────

const run = async () => (await api('events')).json();
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const isView = (path) => ({ name, properties }) => name === '$pageview' && properties.$path === path;

/** Waits until `count` events like that arrive, and returns the last one. */
async function arrived(what, isIt, { count = 1, seconds = 8 } = {}) {
  for (const end = Date.now() + seconds * 1000; Date.now() < end; await wait(150)) {
    const found = (await run()).events.filter(isIt);
    if (found.length >= count) {
      return found.at(-1);
    }
  }
  throw new Error(`${what} didn't arrive in ${seconds} s`);
}

function expect(condition, problem) {
  if (!condition) {
    throw new Error(problem);
  }
}

async function check(name, action) {
  $('summary').textContent = `Checking: ${name}`;
  let result = { name, passed: true };
  try {
    result.note = await action();
  } catch (error) {
    result = { name, passed: false, note: error.message };
  }
  memory.set('checks', [...memory.get('checks', []), result]);
  show();
}

function show() {
  const items = memory.get('checks', []).map(({ name, passed, note }) => {
    const item = document.createElement('li');
    item.textContent = `${passed ? '✅' : '❌'} ${name}`;
    if (note) {
      item.append(Object.assign(document.createElement('small'), { textContent: note }));
    }
    return item;
  });
  $('checks').replaceChildren(...items);
}

// ─── The checks ─────────────────────────────────────────────────────────────

async function first() {
  initialize();

  await check('Page view on load, with its campaign', async () => {
    const view = await sent('The page view', isView(PAGE));
    expect(view.properties.utm_source === 'newsletter', 'It arrived without utm_source');
  });

  await check('Events, screens, people and groups', async () => {
    UxTracker.screen('Cart');
    UxTracker.identify('user_1', { plan: 'premium' });
    UxTracker.group('company', 'company_1', { name: 'Acme' });
    UxTracker.register({ app_theme: 'dark' });
    UxTracker.track('Order completed', { total: 598.5 });
    await UxTracker.flush();
    const { events } = await run();
    const order = events.find(({ name }) => name === 'Order completed');
    expect(order, "The event didn't arrive");
    expect(order.distinct_id === 'user_1' && order.groups?.company === 'company_1', 'It lost the person or the group');
    expect(order.properties.app_theme === 'dark' && order.properties.total === 598.5, 'It lost its properties');
    expect(events.some(({ properties }) => properties?.$screen_name === 'Cart'), "The screen didn't arrive");
    const { browser, os, device } = order.context;
    return `${browser?.name} ${browser?.version} on ${os?.name}, ${device?.type}`;
  });

  await check('Single-page app: new address and back button', async () => {
    history.pushState(null, '', '/cart');
    document.title = 'Cart';
    const cart = await sent('The page view of the cart', isView('/cart'));
    expect(cart.properties.$title === 'Cart', `It arrived with another title: ${cart.properties.$title}`);
    history.back();
    await sent('The page view after going back', isView(PAGE), 2);
  });

  await check('Without a connection, the events wait', async () => {
    await api('connection?is=down');
    UxTracker.track('Without a connection');
    await UxTracker.flush();
    const waiting = stored().length;
    await api('connection?is=up');
    const { events } = await run();
    expect(!events.some(({ name }) => name === 'Without a connection'), 'It arrived when it could not');
    expect(waiting, "It wasn't kept in the browser");
    await arrived('The event that was waiting', ({ name }) => name === 'Without a connection', { seconds: 15 });
  });

  await check('Two tabs that send at the same time', async () => {
    const tab = Object.assign(document.createElement('iframe'), { src: '/tab', hidden: true });
    document.body.append(tab);
    await new Promise((resolve) => addEventListener('message', resolve, { once: true }));
    const isFromTabs = ({ name }) => name === 'From two tabs';
    recordMany();
    tab.contentWindow.postMessage('send', '*');
    await UxTracker.flush();
    await arrived('Every event', isFromTabs, { count: 60, seconds: 15 });
    tab.remove();
    const repeated = (await run()).repeated.filter((name) => name === 'From two tabs').length;
    // Without them, UxTracker is who counts each event once.
    expect(!repeated || !navigator.locks, `${repeated} events arrived twice`);
    return navigator.locks ? undefined : `${repeated} arrived twice: this page can't use locks`;
  });

  UxTracker.track('Just before leaving');
  go('other', '/other');
}

async function other() {
  // Before the SDK starts here, or this page could be the one that sends it.
  await check('Leaving the page sends what was left', async () => {
    await arrived('The last event', ({ name }) => name === 'Just before leaving', { seconds: 4 });
  });
  initialize();
  await check('Next page, with the page before', async () => {
    const view = await sent('The page view', isView('/other'));
    expect(view.properties.$referrer?.startsWith(location.origin), `The page before was ${view.properties.$referrer}`);
  });
  memory.set('step', 'back');
  history.back();
}

async function back(wasKept) {
  await check('Going back to the page before', async () => {
    await sent('The page view', isView(PAGE), 3);
    return wasKept ? 'The browser had kept the page' : 'The browser loaded the page again';
  });

  await check('Opting out and in', async () => {
    const views = (await run()).events.filter(isView(PAGE)).length;
    UxTracker.optOut();
    UxTracker.track('After opting out');
    expect(UxTracker.isOptedOut(), 'It is still recording');
    UxTracker.optIn();
    await sent('The page view after accepting', isView(PAGE), views + 1);
    const { events } = await run();
    expect(!events.some(({ name }) => name === 'After opting out'), 'It recorded while opted out');
  });

  go('consent', '/consent');
}

async function consent() {
  forget();
  initialize({ optOutByDefault: true });
  await check('Asking first: nothing is stored or sent before accepting', async () => {
    UxTracker.track('Before accepting');
    await wait(1000);
    expect(!stored().length && !document.cookie && !UxTracker.distinctId(), `It stored ${stored()}`);
    expect(!(await run()).events.some(isView('/consent')), 'It sent the page view');
    UxTracker.optIn();
    await sent('The page view after accepting', isView('/consent'));
    expect(!(await run()).events.some(({ name }) => name === 'Before accepting'), 'It sent what came before');
  });
  await check('The browser never asks for permission to send', async () => {
    const { preflights } = await run();
    expect(!preflights, `It asked ${preflights} times`);
  });
  await finish();
}

async function finish() {
  const checks = memory.get('checks');
  const failed = checks.filter(({ passed }) => !passed);
  const text = `${checks.length - failed.length} of ${checks.length} checks passed`;
  await api('results', {
    method: 'POST',
    body: [text, ...failed.map(({ name, note }) => `  ✗ ${name}: ${note}`)].join('\n'),
  });
  memory.set('step', 'done');
  done();
}

function done() {
  // For the part by hand, when the person loads the page again.
  initialize();
  const checks = memory.get('checks', []);
  $('summary').textContent = `${checks.filter(({ passed }) => passed).length} of ${checks.length} checks passed`;
  $('run').disabled = false;
  $('by-hand').hidden = false;
}

/** Sends now instead of waiting for the next automatic time. */
async function sent(what, isIt, count) {
  // The SDK waits a moment for the title of the page.
  await wait(400);
  await UxTracker.flush();
  return arrived(what, isIt, { count });
}

function recordMany() {
  for (let i = 0; i < 30; i++) {
    UxTracker.track('From two tabs', { i });
  }
}

/** The other tab of its check. */
function tab() {
  initialize({ trackPageviews: false });
  addEventListener('message', () => {
    recordMany();
    void UxTracker.flush();
  });
  parent.postMessage('ready', '*');
}

function byHand() {
  initialize();
  $('run').disabled = false;
}

// ─── This page ──────────────────────────────────────────────────────────────

const steps = { first, other, back, consent, done };

function open() {
  const step = steps[memory.get('step')];
  $('run').disabled = true;
  $('by-hand').hidden = !!step;
  $('run').addEventListener('click', start);
  $('order').addEventListener('click', () => UxTracker.track('Order completed', { total: 598.5 }));
  show();
  if (navigator.webdriver) {
    $('summary').textContent = 'This browser is automated, and the SDK records nothing in those';
  } else if (location.search === '?run') {
    start();
  } else if (step) {
    if (step === back) {
      initialize();
    }
    void step();
  } else {
    byHand();
  }
}

// The browser kept the page and shows it again.
addEventListener('pageshow', ({ persisted }) => {
  if (persisted && memory.get('step') === 'back') {
    show();
    void back(true);
  }
});

if (location.pathname === '/tab') {
  tab();
} else {
  open();
}

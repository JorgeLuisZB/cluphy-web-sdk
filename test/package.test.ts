import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import vm from 'node:vm';
import { gzipSync } from 'node:zlib';
import { buildFiles } from '../scripts/build.ts';
import type { UxTrackerClient } from '../src/api.ts';
import { run, toConfig } from '../src/tag.ts';
import { VERSION } from '../src/version.ts';
import { FakeBrowser } from './fakes.ts';

const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n');

test('the version is the same everywhere', () => {
  assert.equal(JSON.parse(read('package.json')).version, VERSION);
  const versions = [...read('README.md').matchAll(/uxtracker-web-sdk[@#]([\w.-]+)/g)].map(([, version]) => version);
  assert.deepEqual(versions, [VERSION, VERSION]);
});

test('dist is built from this code', async () => {
  for (const [name, content] of Object.entries(await buildFiles())) {
    assert.ok(read(`dist/${name}`) === content, `${name} is old: run npm run bundle`);
  }
});

test('installing it from GitHub downloads nothing else', () => {
  const { scripts, dependencies } = JSON.parse(read('package.json'));
  // With any of these, npm also installs the tools of this repository in the computer of whoever installs the SDK.
  const preparing = ['build', 'prepare', 'prepack', 'preinstall', 'install', 'postinstall'];
  assert.deepEqual([preparing.filter((name) => name in scripts), dependencies], [[], undefined]);
});

test('the file of the tag stays small', () => {
  const kilobytes = gzipSync(read('dist/uxtracker.min.js'), { level: 9 }).length / 1024;
  assert.ok(kilobytes < 8, `${kilobytes.toFixed(1)} KB`);
});

test('reads the options of the tag', () => {
  const data = {
    writeKey: 'uxt_pk_1',
    serverUrl: 'https://i.test',
    flushAt: '10',
    debug: '',
    trackPageviews: 'false',
    cookieDomain: '.x.test',
  };
  assert.deepEqual(toConfig(data), {
    writeKey: 'uxt_pk_1',
    serverUrl: 'https://i.test',
    flushAt: 10,
    debug: true,
    trackPageviews: false,
    cookieDomain: '.x.test',
  });
});

test('the built tag records the page on its own', async () => {
  const browser = new FakeBrowser();
  const page = browser.open();
  const currentScript = { dataset: { writeKey: 'uxt_pk_test_mx_key', serverUrl: 'https://i.test/mx' } };
  Object.assign(page.document, { currentScript });
  const context = vm.createContext({ window: page.win, URL, URLSearchParams, TextEncoder, AbortController });
  vm.runInContext(read('dist/uxtracker.min.js'), context);
  const { UxTracker } = page.win as unknown as { UxTracker: UxTrackerClient };
  UxTracker.track('A');
  await page.wait(30);
  assert.deepEqual(browser.names, ['$pageview', 'A']);

  // Twice in the same page.
  vm.runInContext(read('dist/uxtracker.min.js'), context);
  assert.equal((page.win as unknown as { UxTracker: UxTrackerClient }).UxTracker, UxTracker);
});

test('without a key the tag waits for initialize', () => {
  const page = new FakeBrowser().open();
  Object.assign(page.document, { currentScript: { dataset: {} } });
  run(page.win, page.tracker);
  assert.deepEqual([page.logs, page.tracker.distinctId()], [[], null]);
  page.start();
  assert.ok(page.tracker.distinctId());
});

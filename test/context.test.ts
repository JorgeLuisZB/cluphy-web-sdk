import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Browser } from '../src/browser.ts';
import { contextOf } from '../src/context.ts';
import { CHROME } from './fakes.ts';

const ANDROID = 'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko)';
const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko)';
const MAC = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko)';

const CASES: [userAgent: string, browser: string | undefined, os: string, device: string, touch?: number][] = [
  [CHROME, 'Chrome 129.0', 'Windows', 'desktop'],
  [`${CHROME} Edg/129.0.2792.52`, 'Edge 129.0', 'Windows', 'desktop'],
  [`${CHROME} OPR/114.0.0.0`, 'Opera 114.0', 'Windows', 'desktop'],
  [`${ANDROID} Chrome/129.0.0.0 Mobile Safari/537.36`, 'Chrome 129.0', 'Android', 'phone'],
  [`${ANDROID} Chrome/129.0.0.0 Safari/537.36`, 'Chrome 129.0', 'Android', 'tablet'],
  [`${ANDROID} SamsungBrowser/26.0 Chrome/122.0.0.0 Mobile Safari/537.36`, 'Samsung Internet 26.0', 'Android', 'phone'],
  [
    `${ANDROID} Version/4.0 Chrome/129.0.0.0 Mobile Safari/537.36 [FB_IAB/FB4A;FBAV/485.0.0.70.77;]`,
    'Facebook 485.0',
    'Android',
    'phone',
  ],
  [`${IPHONE} Version/17.5 Mobile/15E148 Safari/604.1`, 'Safari 17.5', 'iOS', 'phone'],
  [`${IPHONE} CriOS/129.0.6668.46 Mobile/15E148 Safari/604.1`, 'Chrome 129.0', 'iOS', 'phone'],
  [`${IPHONE} Mobile/15E148 Instagram 350.0.0.30.95 (iPhone15,2; iOS 17_5)`, 'Instagram 350.0', 'iOS', 'phone'],
  [`${IPHONE} Mobile/15E148`, undefined, 'iOS', 'phone'],
  [`${MAC} Version/18.0 Safari/605.1.15`, 'Safari 18.0', 'macOS', 'desktop', 0],
  [`${MAC} Version/18.0 Safari/605.1.15`, 'Safari 18.0', 'iPadOS', 'tablet', 5],
  [
    'Mozilla/5.0 (X11; Ubuntu; Linux x86_64; rv:131.0) Gecko/20100101 Firefox/131.0',
    'Firefox 131.0',
    'Linux',
    'desktop',
  ],
  [
    'Mozilla/5.0 (X11; CrOS x86_64 14541.0.0) AppleWebKit/537.36 Chrome/129.0.0.0 Safari/537.36',
    'Chrome 129.0',
    'ChromeOS',
    'desktop',
  ],
  [
    'Mozilla/5.0 (SMART-TV; LINUX; Tizen 7.0) AppleWebKit/537.36 94.0.4606.31/7.0 TV Safari/537.36',
    undefined,
    'other',
    'tv',
  ],
  ['Something new', undefined, 'other', 'other'],
];

test('recognizes the browser, the system and the device', () => {
  for (const [userAgent, browser, os, device, maxTouchPoints = 0] of CASES) {
    const win = { navigator: { userAgent, maxTouchPoints }, screen: {}, devicePixelRatio: 1 } as unknown as Browser;
    const context = contextOf(win) as Record<string, Record<string, string>>;
    assert.deepEqual(
      [context.browser && `${context.browser.name} ${context.browser.version}`, context.os!.name, context.device!.type],
      [browser, os, device],
      userAgent,
    );
    assert.ok(!JSON.stringify(context).includes('Mozilla'));
    assert.ok(!('locale' in context));
  }
});

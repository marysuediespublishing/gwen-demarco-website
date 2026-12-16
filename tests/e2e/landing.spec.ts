import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import matter from 'gray-matter';
import { amazonDp, amazonSearch, doorLinks, marketOf, tagFor, withTag, type AttributionTags, type CtaKind, type DoorBase } from '../../src/utils/landing';
import type { LandingStrings } from '../../src/i18n/landing';
import { en } from '../../src/i18n/landing.en';
import { normalizeHtml } from '../lib/normalize-html.mjs';
import { KINDLE_PLUS, kindlePlusName, showFormerlyKU } from '../../src/utils/kindle-plus';

// The two ad landing pages: /series/sophie-feegle/box-set and the book landing
// template (/books/ward-breaker/landing). The pixel script is stubbed (its queue is
// what we read), and clicks on the buttons are kept from leaving for Amazon. The pixel
// sends only from site-config pixelHosts, so stubOutside adds localhost to them unless
// a test is walking a non-production host.

const BOX_SET = '/series/sophie-feegle/box-set/';
const WARD_BREAKER = '/books/ward-breaker/landing/';
const EVENTS = { ku: 'LandingClickKU', buy: 'LandingClickBuy', paperback: 'LandingClickPaperback' } as const;
const CTAS = ['ku', 'buy', 'paperback'] as const;
const DOORS = ['ward-breaker', 'series-start', 'sophie'] as const;
// The expected tags are site-config's, read here as the build reads them: a copy of a
// tag in this file goes stale the day the tags are reimported.
// Each button's tag door, written out here rather than taken from landing.ts's CTA_DOOR.
const CTA_DOOR = { ku: 'ku', buy: 'kindle', paperback: 'print' } as const;
const TAGS: AttributionTags = matter(readFileSync('src/content/settings/site-config.md', 'utf8')).data.attributionTags;
/** A button's expected link: its bare /dp page with its product's tag for the button's door, if any. */
const linkFor = (product: string, cta: CtaKind, href: string) => withTag(href, tagFor(TAGS, product, CTA_DOOR[cta], href));
/** The same, for a button that must have a tag: fails, rather than expecting the bare link, when site-config has none. */
const taggedLink = (product: string, cta: CtaKind, href: string) => {
  expect(tagFor(TAGS, product, CTA_DOOR[cta], href), `site-config attributionTags for ${product} · ${CTA_DOOR[cta]}`).toBeTruthy();
  return linkFor(product, cta, href);
};
// The Sophie box set (its own product, boxSetSlug) and book one in print.
const BOX_SET_KINDLE = 'https://www.amazon.com/dp/B0CK55M553';
const BOOK_ONE_PRINT = 'https://www.amazon.com/dp/B08CWM839H';
// Functions, so a missing tag fails the tests that need it, not the whole file.
const boxSetKu = () => taggedLink('sophie-boxset', 'ku', BOX_SET_KINDLE);
const boxSetBuy = () => taggedLink('sophie-boxset', 'buy', BOX_SET_KINDLE);
const bookOnePrint = () => taggedLink('sophie-and-the-odd-ones', 'paperback', BOOK_ONE_PRINT);
// A made-up tag for the pure tests.
// Ward Breaker's three doors: each button's bare page and the product it is.
const WB_DOORS: DoorBase[] = [
  { target: 'ward-breaker', kindleUrl: 'https://www.amazon.com/dp/B0HJGDMMLM', paperbackUrl: amazonSearch('Ward Breaker Gwen DeMarco paperback', true), product: 'ward-breaker', printProduct: 'ward-breaker' },
  { target: 'series-start', kindleUrl: 'https://www.amazon.com/dp/B0CT9ZX865', paperbackUrl: 'https://www.amazon.com/dp/1963906004', product: 'gideon-bean', printProduct: 'gideon-bean' },
  { target: 'sophie', kindleUrl: BOX_SET_KINDLE, paperbackUrl: BOOK_ONE_PRINT, product: 'sophie-boxset', printProduct: 'sophie-and-the-odd-ones' },
];
const bareOf = (door: DoorBase, cta: CtaKind) => (cta === 'paperback' ? door.paperbackUrl : door.kindleUrl);
const productOf = (door: DoorBase, cta: CtaKind) => (cta === 'paperback' ? door.printProduct : door.product);
const ANY_TAG = 'maas=maas_adg_0000_afap_abs&ref_=aa_maas&tag=maas';

const CTR = 'https://press.example.test/ctr';

/**
 * Stub the pixel script and the beacon, and rewrite each page's built-in landing config:
 * localhost becomes a production host (unless `production: false`), then `edit` runs
 * (Attribution rows, beacon endpoint).
 */
async function stubOutside(page: Page, { production = true, edit }: { production?: boolean; edit?: (config: any) => void } = {}) {
  await page.route('**/connect.facebook.net/**', (route) => route.fulfill({ body: '' }));
  await page.route(CTR, (route) => route.fulfill({ body: 'ok' }));
  await page.route('**/*', async (route) => {
    if (route.request().resourceType() !== 'document') return route.fallback();
    const response = await route.fetch();
    const html = (await response.text()).replace(/const landingConfig = (\{.*?\});\n/, (_, json) => {
      const config = JSON.parse(json);
      if (production) config.pixelHosts.push('localhost');
      edit?.(config);
      return `const landingConfig = ${JSON.stringify(config)};\n`;
    });
    await route.fulfill({ response, body: html });
  });
  await page.addInitScript(() => {
    document.addEventListener('click', (e) => {
      if ((e.target as Element).closest('a[data-landing-cta]')) e.preventDefault();
    });
  });
}

/** The page's `[pixel] …` console lines (the non-production path). */
function pixelLines(page: Page) {
  const lines: string[] = [];
  page.on('console', (msg) => {
    if (msg.text().startsWith('[pixel] ')) lines.push(msg.text());
  });
  return lines;
}

const fbqCalls = (page: Page) =>
  page.evaluate(() => ((window as any).fbq?.queue ?? []).map((args: IArguments) => Array.from(args)));

const customEvents = async (page: Page) => (await fbqCalls(page)).filter((call: unknown[]) => call[0] === 'trackCustom');

test.describe('attribution links (pure)', () => {
  test('withTag keeps only the query string of a whole Attribution URL', () => {
    expect(withTag('https://www.amazon.com/dp/B0HJGDMMLM', `https://www.amazon.com/dp/OTHER?${ANY_TAG}`)).toBe(
      `https://www.amazon.com/dp/B0HJGDMMLM?${ANY_TAG}`,
    );
    expect(withTag('https://www.amazon.com/dp/B0HJGDMMLM', '  ')).toBe('https://www.amazon.com/dp/B0HJGDMMLM');
  });

  test('a button takes its product\'s tag for its door, in its storefront, only for its own product page', () => {
    const tags = {
      US: {
        'ward-breaker': { ku: 'https://www.amazon.com/dp/B0HJGDMMLM?maas=ku', kindle: 'https://www.amazon.com/dp/B0HJGDMMLM?maas=kindle' },
        'sophie-boxset': { kindle: 'https://www.amazon.com/dp/OTHERASIN0?maas=wrong' },
      },
      UK: { 'ward-breaker': { ku: 'maas=uk' } },
    };
    expect(tagFor(tags, 'ward-breaker', 'ku', 'https://www.amazon.com/dp/B0HJGDMMLM')).toBe('https://www.amazon.com/dp/B0HJGDMMLM?maas=ku');
    expect(tagFor(tags, 'ward-breaker', 'ku', 'https://www.amazon.co.uk/dp/B0HJGDMMLM')).toBe('maas=uk');
    expect(tagFor(tags, 'ward-breaker', 'print', 'https://www.amazon.com/dp/1963906004')).toBeUndefined();
    // A tag for another product page is not this button's.
    expect(tagFor(tags, 'sophie-boxset', 'kindle', 'https://www.amazon.com/dp/B0CK55M553')).toBeUndefined();

    const door = { target: 'ward-breaker', kindleUrl: 'https://www.amazon.com/dp/B0HJGDMMLM', paperbackUrl: 'https://www.amazon.com/dp/1963906004', product: 'ward-breaker', printProduct: 'ward-breaker' };
    expect(doorLinks(door, tags)).toEqual({
      links: {
        ku: 'https://www.amazon.com/dp/B0HJGDMMLM?maas=ku',
        buy: 'https://www.amazon.com/dp/B0HJGDMMLM?maas=kindle',
        paperback: 'https://www.amazon.com/dp/1963906004',
      },
      missing: [{ product: 'ward-breaker', door: 'print', href: 'https://www.amazon.com/dp/1963906004' }],
    });
  });
});

test.describe('box-set page', () => {
  test.use({ timezoneId: 'America/Chicago' });

  test('the box set\'s tags on KU and Buy, book one\'s Print tag on the paperback, whatever the campaign; clicks carry the utm_* unchanged', async ({ page }) => {
    await stubOutside(page);
    await page.goto(`${BOX_SET}?utm_campaign=sophie-feegle-set-us-landing&utm_source=meta&utm_medium=paid&utm_content=ad-a`);
    await expect(page.locator('aside [data-landing-cta="ku"]')).toHaveAttribute('href', boxSetKu());
    await expect(page.locator('aside [data-landing-cta="buy"]')).toHaveAttribute('href', boxSetBuy());
    await expect(page.locator('aside [data-landing-cta="paperback"]')).toHaveAttribute('href', bookOnePrint());
    expect(await fbqCalls(page)).toContainEqual(['track', 'PageView', { campaign: 'sophie-feegle-set-us-landing' }]);

    for (const cta of CTAS) await page.locator(`aside [data-landing-cta="${cta}"]`).click();
    const utm = { utm_campaign: 'sophie-feegle-set-us-landing', utm_source: 'meta', utm_medium: 'paid', utm_content: 'ad-a' };
    expect(await customEvents(page)).toEqual(
      CTAS.map((cta) => ['trackCustom', EVENTS[cta], { page: 'sophie-feegle-box-set', market: 'US', cta, source: 'ad', campaign: 'sophie-feegle-set-us-landing', ...utm }]),
    );
  });

  test('another campaign, or none, gets the same tags', async ({ page }) => {
    await stubOutside(page);
    await page.goto(`${BOX_SET}?utm_campaign=x`);
    await expect(page.locator('aside [data-landing-cta="buy"]')).toHaveAttribute('href', boxSetBuy());
    await page.goto(BOX_SET);
    await expect(page.locator('aside [data-landing-cta="ku"]')).toHaveAttribute('href', boxSetKu());
    await expect(page.locator('aside [data-landing-cta="paperback"]')).toHaveAttribute('href', bookOnePrint());
    const config = JSON.parse((await page.content()).match(/const landingConfig = (\{.*?\});\n/)![1]);
    expect(config.missingTags).toEqual([]);
  });

  test('a stored "denied" blocks the pixel even in a US zone', async ({ page }) => {
    await stubOutside(page);
    await page.addInitScript(() => localStorage.setItem('gd_marketing_consent', 'denied'));
    await page.goto(BOX_SET);
    expect(await page.evaluate(() => typeof (window as any).fbq)).toBe('undefined');
    await expect(page.locator('#consent-bar')).toBeHidden();
  });
});

test.describe('box-set page outside the US', () => {
  test.use({ timezoneId: 'Europe/London' });

  test('the consent bar shows and no pixel loads until Allow', async ({ page }) => {
    await stubOutside(page);
    await page.goto(BOX_SET);
    await expect(page.locator('#consent-bar')).toBeVisible();
    expect(await page.evaluate(() => typeof (window as any).fbq)).toBe('undefined');
    await page.locator('[data-consent="granted"]').click();
    expect(await page.evaluate(() => typeof (window as any).fbq)).toBe('function');
  });
});

// Ruling #12109: a view and every press are counted for every visitor; outside a US time
// zone nothing is stored and nothing goes to Facebook until Allow. Each test walks the
// box set from the ad's link, opens the Ward Breaker page in the same tab with no utm_*,
// and presses a button on each, then reads: what Ad Desk was sent, what the browser holds
// (cookies, sessionStorage, localStorage) and what went to Facebook.
const AD_LINK = `${BOX_SET}?utm_campaign=sophie-feegle-set-us-landing&utm_source=meta&utm_medium=paid&utm_content=ad-a`;
const COUNTED = [
  { metric: 'press.landing.view', page: 'sophie-feegle-box-set', utm_campaign: 'sophie-feegle-set-us-landing' },
  { metric: 'press.landing.ctr', page: 'sophie-feegle-box-set', cta: 'ku', utm_campaign: 'sophie-feegle-set-us-landing' },
  // The second page's address carries no campaign, and the count never reads one from storage.
  { metric: 'press.landing.view', page: 'ward-breaker-landing' },
  { metric: 'press.landing.ctr', page: 'ward-breaker-landing', cta: 'buy', target: 'ward-breaker' },
];

async function walk(page: Page, answer: 'none' | 'denied' | 'granted' | 'us') {
  const beacons: unknown[] = [];
  const facebook: string[] = [];
  page.on('request', (req) => {
    if (req.url() === CTR) beacons.push(JSON.parse(req.postData() ?? '{}'));
    if (/facebook/.test(req.url())) facebook.push(req.url());
  });
  await stubOutside(page, { edit: (config) => (config.ctrEndpoint = CTR) });
  const held = async () => ({
    cookies: (await page.context().cookies()).map((c) => c.name),
    session: await page.evaluate(() => Object.fromEntries(Object.entries(sessionStorage))),
    local: await page.evaluate(() => Object.fromEntries(Object.entries(localStorage))),
  });
  const fbq = async () => (await page.evaluate(() => typeof (window as any).fbq)) === 'function';

  await page.goto(AD_LINK);
  if (answer === 'us') await expect(page.locator('#consent-bar')).toBeHidden();
  else await expect(page.locator('#consent-bar')).toBeVisible();
  const onLoad = { held: await held(), fbq: await fbq() };
  if (answer === 'denied' || answer === 'granted') await page.locator(`[data-consent="${answer}"]`).click();
  const afterAnswer = await fbq();
  await page.locator('aside [data-landing-cta="ku"]').click();
  const events1 = await customEvents(page);

  await page.goto(WARD_BREAKER);
  await page.locator('[data-door="ward-breaker"] [data-landing-cta="buy"]').click();
  const events2 = await customEvents(page);
  await expect.poll(() => beacons.length).toBe(4);
  return { beacons, facebook, onLoad, afterAnswer, events: [...events1, ...events2], end: await held() };
}

const NOTHING = { cookies: [], session: {}, local: {} };
const US_SESSION = {
  gd_landing_from_ad: '1',
  gd_landing_utm: JSON.stringify({ utm_campaign: 'sophie-feegle-set-us-landing', utm_source: 'meta', utm_medium: 'paid', utm_content: 'ad-a' }),
};
const UTM = { utm_campaign: 'sophie-feegle-set-us-landing', utm_source: 'meta', utm_medium: 'paid', utm_content: 'ad-a' };
const PIXEL_EVENTS = [
  ['trackCustom', 'LandingClickKU', { page: 'sophie-feegle-box-set', market: 'US', cta: 'ku', source: 'ad', campaign: 'sophie-feegle-set-us-landing', ...UTM }],
  ['trackCustom', 'LandingClickBuy', { page: 'ward-breaker-landing', market: 'US', cta: 'buy', source: 'ad', campaign: 'sophie-feegle-set-us-landing', target: 'ward-breaker', ...UTM }],
];

test.describe('ruling #12109: outside a US time zone', () => {
  test.use({ timezoneId: 'Europe/Berlin' });

  test('no answer: both views and presses counted; nothing stored; nothing to Facebook', async ({ page }) => {
    const r = await walk(page, 'none');
    expect(r.beacons).toEqual(COUNTED);
    expect(r.onLoad).toEqual({ held: NOTHING, fbq: false });
    expect(r.end).toEqual(NOTHING);
    expect(r.facebook).toEqual([]);
    expect(r.events).toEqual([]);
  });

  test('after No thanks: counted the same; nothing stored, not even the answer; nothing to Facebook', async ({ page }) => {
    const r = await walk(page, 'denied');
    expect(r.beacons).toEqual(COUNTED);
    expect(r.onLoad).toEqual({ held: NOTHING, fbq: false });
    expect(r.afterAnswer).toBe(false);
    expect(r.end).toEqual(NOTHING);
    expect(r.facebook).toEqual([]);
    expect(r.events).toEqual([]);
    // Nothing was kept, so the next page asks again.
    await expect(page.locator('#consent-bar')).toBeVisible();
  });

  test('after Allow: counted the same; the Allow and the ad\'s utm_* stored; the presses go to Facebook', async ({ page }) => {
    const r = await walk(page, 'granted');
    expect(r.beacons).toEqual(COUNTED);
    expect(r.onLoad).toEqual({ held: NOTHING, fbq: false });
    expect(r.afterAnswer).toBe(true);
    expect(r.end).toEqual({ cookies: [], session: US_SESSION, local: { gd_marketing_consent: 'granted' } });
    expect(r.facebook.length).toBeGreaterThan(0);
    expect(r.events).toEqual(PIXEL_EVENTS);
  });
});

test.describe('ruling #12109: in a US time zone (no change)', () => {
  test.use({ timezoneId: 'America/Los_Angeles' });

  test('no bar: counted; the ad\'s utm_* stored for the tab as before; the pixel and its events unasked', async ({ page }) => {
    const r = await walk(page, 'us');
    expect(r.beacons).toEqual(COUNTED);
    expect(r.onLoad).toEqual({ held: { cookies: [], session: US_SESSION, local: {} }, fbq: true });
    expect(r.end).toEqual({ cookies: [], session: US_SESSION, local: {} });
    expect(r.facebook.length).toBeGreaterThan(0);
    expect(r.events).toEqual(PIXEL_EVENTS);
  });
});

test.describe('Ward Breaker landing page', () => {
  test.use({ timezoneId: 'America/New_York' });

  test('three doors in order, three buttons each, each door its own product\'s tags', async ({ page }) => {
    await stubOutside(page);
    await page.goto(`${WARD_BREAKER}?utm_campaign=x`);
    await expect(page.locator('[data-door]')).toHaveCount(3);
    expect(await page.locator('[data-door]').evaluateAll((els) => els.map((el) => (el as HTMLElement).dataset.door))).toEqual([...DOORS]);
    await expect(page.locator('[data-landing-cta]')).toHaveCount(9);
    for (const door of DOORS) {
      expect(
        await page.locator(`[data-door="${door}"] [data-landing-cta]`).evaluateAll((els) =>
          els.map((el) => [(el as HTMLElement).dataset.landingCta, (el as HTMLElement).dataset.landingTarget]),
        ),
      ).toEqual(CTAS.map((cta) => [cta, door]));
    }
    const href = (door: string, cta: string) => page.locator(`[data-door="${door}"] [data-landing-cta="${cta}"]`).getAttribute('href');
    // Each button: its bare page with its product's site-config tag for its door, if it has one.
    for (const door of WB_DOORS) {
      for (const cta of CTAS) expect(await href(door.target, cta), `${door.target} · ${cta}`).toBe(linkFor(productOf(door, cta), cta, bareOf(door, cta)));
    }
    // Sophie's world is the Sophie box set (and book one in print): their tags, as on the box-set page.
    expect(await href('sophie', 'ku')).toBe(boxSetKu());
    expect(await href('sophie', 'buy')).toBe(boxSetBuy());
    expect(await href('sophie', 'paperback')).toBe(bookOnePrint());
    await expect(page.locator('[data-door="sophie"] [data-landing-cta="buy"]')).toHaveText('Buy the Kindle box set — $9.99');
    await expect(page.locator('[data-door="ward-breaker"] [data-landing-cta="buy"]')).toHaveText('Buy for Kindle — $3.99');
  });

  test('every one of the nine buttons fires its event with its door as target, and the beacon', async ({ page }) => {
    await stubOutside(page, {
      edit: (config) => {
        config.ctrEndpoint = CTR;
      },
    });
    const beacons: unknown[] = [];
    page.on('request', (req) => {
      if (req.url() === CTR) beacons.push(JSON.parse(req.postData() ?? '{}'));
    });
    await page.goto(`${WARD_BREAKER}?utm_campaign=x`);
    expect(await fbqCalls(page)).toContainEqual(['track', 'PageView', { campaign: 'x' }]);

    const expected = DOORS.flatMap((door) =>
      CTAS.map((cta) => ({ page: 'ward-breaker-landing', market: 'US', cta, source: 'organic', campaign: 'x', target: door, utm_campaign: 'x' })),
    );
    for (const door of DOORS) {
      for (const cta of CTAS) await page.locator(`[data-door="${door}"] [data-landing-cta="${cta}"]`).click();
    }
    expect(await customEvents(page)).toEqual(expected.map((detail) => ['trackCustom', EVENTS[detail.cta], detail]));
    // Ad Desk's count: the view, then each press with only the page, the button and the page's campaign.
    await expect.poll(() => beacons.length).toBe(10);
    expect(beacons).toEqual([
      { metric: 'press.landing.view', page: 'ward-breaker-landing', utm_campaign: 'x' },
      ...expected.map(({ page, cta, target }) => ({ metric: 'press.landing.ctr', page, cta, target, utm_campaign: 'x' })),
    ]);
  });

  test('a missing tag falls back to the bare /dp link, and the page lists it as missing', async ({ page }) => {
    // The /dp buttons site-config has no tag for, found from the data rather than assumed.
    const untagged = WB_DOORS.flatMap((door) => CTAS.map((cta) => ({ door, cta, bare: bareOf(door, cta), product: productOf(door, cta) })))
      .filter(({ cta, bare, product }) => bare.includes('/dp/') && !tagFor(TAGS, product, CTA_DOOR[cta], bare));
    test.skip(untagged.length === 0, 'every Ward Breaker /dp button has a site-config tag; the fallback is covered by the pure tests');
    await stubOutside(page);
    await page.goto(`${WARD_BREAKER}?utm_campaign=wb-test`);
    const href = (door: string, cta: string) => page.locator(`[data-door="${door}"] [data-landing-cta="${cta}"]`).getAttribute('href');
    for (const { door, cta, bare } of untagged) expect(await href(door.target, cta), `${door.target} · ${cta}`).toBe(bare);
    const config = JSON.parse((await page.content()).match(/const landingConfig = (\{.*?\});\n/)![1]);
    // Every untagged button, /dp or not (a book with no paperback ASIN is a search link), in door order.
    expect(config.missingTags).toEqual(WB_DOORS.flatMap((door) => doorLinks(door, TAGS).missing));
    for (const { product, cta, bare } of untagged) expect(config.missingTags).toContainEqual({ product, door: CTA_DOOR[cta], href: bare });
    expect(config).not.toHaveProperty('campaignLinks');
  });
});

test.describe('Asphalt Coven landing page (book one: no series-start door)', () => {
  test.use({ timezoneId: 'America/New_York' });
  const ASPHALT_COVEN = '/books/asphalt-coven/landing/';
  const AC_DOORS = ['asphalt-coven', 'sophie'] as const;

  test('two doors, six /dp/ buttons with their door as target, the pull quote and no reviews section', async ({ page }) => {
    await stubOutside(page);
    await page.goto(`${ASPHALT_COVEN}?utm_campaign=x`);
    expect(await page.locator('[data-door]').evaluateAll((els) => els.map((el) => (el as HTMLElement).dataset.door))).toEqual([...AC_DOORS]);
    await expect(page.locator('#doors h2')).toHaveText('Two ways in');
    for (const door of AC_DOORS) {
      expect(
        await page.locator(`[data-door="${door}"] [data-landing-cta]`).evaluateAll((els) =>
          els.map((el) => [(el as HTMLElement).dataset.landingCta, (el as HTMLElement).dataset.landingTarget]),
        ),
      ).toEqual(CTAS.map((cta) => [cta, door]));
    }
    const hrefs = await page.locator('[data-landing-cta]').evaluateAll((els) => els.map((el) => (el as HTMLAnchorElement).href));
    expect(hrefs).toEqual([
      linkFor('asphalt-coven', 'ku', 'https://www.amazon.com/dp/B0G4BFY4YS'),
      linkFor('asphalt-coven', 'buy', 'https://www.amazon.com/dp/B0G4BFY4YS'),
      linkFor('asphalt-coven', 'paperback', 'https://www.amazon.com/dp/1963906373'),
      boxSetKu(),
      boxSetBuy(),
      bookOnePrint(),
    ]);
    // Rule 33: every Amazon link is amazon.<tld>/dp/<ASIN>, with at most its Attribution tag
    expect(hrefs.every((h) => /^https:\/\/www\.amazon\.[a-z.]+\/dp\/[0-9A-Z]{10}(\?maas=[^&]+&ref_=aa_maas&tag=maas)?$/.test(h))).toBe(true);

    const pull = page.locator('section figure').first();
    await expect(pull).toContainText('not knowing they have magical powers');
    await expect(pull.locator('figcaption')).toHaveText('Jillian K, Goodreads review of Asphalt Coven');
    await expect(page.locator('[data-door="sophie"] figcaption')).toHaveText('Rhonda Jones, Amazon review of the Sophie Feegle box set');
    await expect(page.getByRole('heading', { name: 'What readers say' })).toHaveCount(0);
  });

  test('every one of the six buttons fires its event with its door as target', async ({ page }) => {
    await stubOutside(page);
    await page.goto(`${ASPHALT_COVEN}?utm_campaign=asphalt-coven-us-landing`);
    const expected = AC_DOORS.flatMap((door) =>
      CTAS.map((cta) => ({ page: 'asphalt-coven-landing', market: 'US', cta, source: 'organic', campaign: 'asphalt-coven-us-landing', target: door, utm_campaign: 'asphalt-coven-us-landing' })),
    );
    for (const door of AC_DOORS) {
      for (const cta of CTAS) await page.locator(`[data-door="${door}"] [data-landing-cta="${cta}"]`).click();
    }
    expect(await customEvents(page)).toEqual(expected.map((detail) => ['trackCustom', EVENTS[detail.cta], detail]));
  });
});

test.describe('Kingdom of Erishum box-set page (signals #13362)', () => {
  test.use({ timezoneId: 'America/New_York' });
  const ERISHUM = '/series/kingdom-of-erishum/box-set/';
  const ERISHUM_SET = 'https://www.amazon.com/dp/B0DXFWZS7Y';
  const MUDLARK = 'https://www.amazon.com/dp/B0CKZHXBB2';
  const MUDLARK_PRINT = 'https://www.amazon.com/dp/B0CMJ5W8R3';
  const ID = {
    aighmi: '2025-02-26-map-verified-false-featured-false-date-2025-02-26-booktitle-the-dying-wilds-reviewername-aighmi-reviewerplatform-goodreads-quote-what-a-satisfying-conclusion-to-this-dystopian-trilogy-in-fact-it-is-so-skillfully-co',
    armstrong: '2023-11-18-map-verified-false-featured-false-date-2023-11-18-booktitle-the-mudlark-reviewername-j-armstrong-reviewerplatform-amazon-quote-great-new-series-nthe-mudlark-is-set-in-a-kingdom-of-great-wealth-and-great-suffering-ny',
    parsley: '2023-12-31-map-verified-false-featured-false-date-2023-12-31-booktitle-the-gutter-shrike-reviewername-judith-parsley-reviewerplatform-amazon-quote-couldnt-put-it-down-nfirst-the-mudlark-and-then-the-gutter-shrike-the-mudlark-i',
    laura: '2025-01-12-map-verified-false-featured-false-date-2025-01-12-booktitle-the-dying-wilds-reviewername-laura-reviewerplatform-amazon-quote-the-ending-was-great-ni-enjoyed-book-three-as-much-as-the-first-two-books-in-the-trilogy-my',
  };
  /** A testimonial's words as the file has them, whitespace collapsed. */
  const words = (id: string) =>
    matter(readFileSync(`src/content/testimonials/${id}.md`, 'utf8')).data.quote.replace(/\s+/g, ' ').trim() as string;

  test('the box set door and the Mudlark door: every button a tagged /dp/ link with its door as target; no audiobook, no DE/FR', async ({ page, request }) => {
    await stubOutside(page);
    await page.goto(`${ERISHUM}?utm_campaign=x`);
    await expect(page.locator('h1')).toHaveText('The Kingdom of Erishum Box Set');
    const buttons = await page.locator('[data-landing-cta]').evaluateAll((els) =>
      els.map((el) => [(el as HTMLElement).dataset.landingCta, (el as HTMLElement).dataset.landingTarget, (el as HTMLAnchorElement).href]),
    );
    const boxSet = [
      ['ku', 'erishum-boxset', taggedLink('erishum-boxset', 'ku', ERISHUM_SET)],
      ['buy', 'erishum-boxset', taggedLink('erishum-boxset', 'buy', ERISHUM_SET)],
    ];
    const bookOnePaper = ['paperback', 'erishum-boxset', taggedLink('the-mudlark', 'paperback', MUDLARK_PRINT)];
    expect(buttons).toEqual([
      // the Mudlark door, below the covers
      ['ku', 'series-start', taggedLink('the-mudlark', 'ku', MUDLARK)],
      ['buy', 'series-start', taggedLink('the-mudlark', 'buy', MUDLARK)],
      ['paperback', 'series-start', taggedLink('the-mudlark', 'paperback', MUDLARK_PRINT)],
      // the box set: closing pair (phone), sidebar (desktop), fixed bar (phone)
      ...boxSet, bookOnePaper, ...boxSet, bookOnePaper, ...boxSet,
    ]);
    // Rule 33: every Amazon link on the page is amazon.com/dp/<ASIN>, with at most its Attribution tag
    const amazon = await page.locator('a[href*="amazon."], a[href*="amzn."]').evaluateAll((els) => els.map((el) => (el as HTMLAnchorElement).href));
    expect(amazon.length).toBe(buttons.length);
    expect(amazon.every((h) => /^https:\/\/www\.amazon\.com\/dp\/[0-9A-Z]{10}(\?maas=[^&]+&ref_=aa_maas&tag=maas)?$/.test(h))).toBe(true);
    await expect(page.locator('[data-door="series-start"] h2')).toHaveText('Or start with book 1: The Mudlark');
    await expect(page.getByText(/audiobook|audible/i)).toHaveCount(0);
    await expect(page.locator('link[hreflang]')).toHaveCount(0);
    for (const lang of ['de', 'fr']) expect((await request.get(`/${lang}${ERISHUM}`)).status()).toBe(404);
  });

  test('the pull quote and three reviews are the books\' own testimonials, in their words', async ({ page }) => {
    await stubOutside(page);
    await page.goto(ERISHUM);
    const pull = page.locator('main figure').first();
    await expect(pull.locator('figcaption')).toHaveText('Aighmi*, Goodreads review of The Dying Wilds');
    const reviews = page.locator('section:has(h2:text("What readers say on Amazon")) figure');
    await expect(reviews.locator('figcaption')).toHaveText([
      'J Armstrong, Amazon review of The Mudlark',
      'Judith Parsley, Amazon review of The Gutter Shrike',
      'Laura, Amazon review of The Dying Wilds',
    ]);
    // Every shown run of words (between the ellipses marking a cut) is in the testimonial as written.
    const shown: [string, string][] = [
      [ID.aighmi, (await pull.locator('blockquote').innerText())],
      ...(await Promise.all(
        [ID.armstrong, ID.parsley, ID.laura].map(async (id, i) => [id, await reviews.nth(i).locator('blockquote').innerText()] as [string, string]),
      )),
    ];
    for (const [id, text] of shown) {
      const source = words(id);
      for (const run of text.replace(/[“”]/g, '').split(/\s*…\s*|\n+/).map((r) => r.replace(/\s+/g, ' ').trim()).filter(Boolean)) {
        expect(source, id).toContain(run);
      }
    }
  });

  test('Lis\'s answers (signals #13465): see-through picture, the box set\'s own rating, the Mudlark\'s, the price, "Shrike", "cozy"', async ({ page, request }) => {
    await stubOutside(page);
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto(ERISHUM);
    // 1. The box set picture is Lis's PNG, served as webp with its transparency kept (no white block)
    const hero = page.locator('main section').first().locator('img').first();
    await expect(hero).toHaveAttribute('src', '/images/landing/kingdom-of-erishum_set-640.webp');
    const picture = await request.get('/images/landing/kingdom-of-erishum_set-640.webp');
    expect(picture.status()).toBe(200);
    const corner = await page.evaluate(async () => {
      const img = new Image();
      img.src = '/images/landing/kingdom-of-erishum_set-640.webp';
      await img.decode();
      const canvas = Object.assign(document.createElement('canvas'), { width: img.naturalWidth, height: img.naturalHeight });
      const ctx = canvas.getContext('2d')!;
      ctx.drawImage(img, 0, 0);
      return { alpha: ctx.getImageData(0, 0, 1, 1).data[3], width: img.naturalWidth, height: img.naturalHeight };
    });
    expect(corner.alpha).toBe(0);
    await expect(hero).toHaveAttribute('height', String(Math.round((640 * corner.height) / corner.width)));
    // 2. The top shows the box set's own rating; the Mudlark's door its own, 147 ratings
    await expect(page.locator('[data-rating="hero"]')).toHaveText('5.0 · 5 ratings');
    await expect(page.locator('[data-rating="sidebar"]')).toHaveText('5.0 · 5 ratings');
    await expect(page.getByText(/average across the series|ratings across all/)).toHaveCount(0);
    await expect(page.locator('[data-door="series-start"]')).toContainText('4.3 · 147 ratings');
    // 3. The blurb keeps "cozy fantasy trilogy"
    await expect(page.locator('section.prose')).toContainText('cozy fantasy trilogy');
    // 4. The buy buttons carry the box set's price, as the Mudlark's carry its own; Kindle+ stays above
    for (const where of ['aside', '#closing-ctas', '#cta-bar']) {
      await expect(page.locator(`${where} [data-landing-cta="buy"]`)).toHaveText('Buy the Kindle box set — $8.99');
      await expect(page.locator(`${where} [data-landing-cta="ku"]`)).toHaveText(en.readFree);
    }
    await expect(page.locator('[data-door="series-start"] [data-landing-cta="buy"]')).toHaveText('Buy for Kindle — $3.99');
    // 5. One line per book, Book 2's with a capital S
    await expect(page.locator('main ol li p.whitespace-nowrap')).toHaveText([
      'Born in mud and raised in shadows.',
      'From Shrike to sacrifice.',
      'The Dying Wilds are the battlefield.',
    ]);
  });

  test('the US ad\'s Attribution tag (#14234) is on every box-set Kindle+ link, whatever the visitor\'s campaign; no Amazon link is untagged', async ({ page }) => {
    // The Attribution tag of the Kingdom of Erishum box set US ad (campaign erishum-box-set-us-landing), by the letter.
    const AD_TAG = 'https://www.amazon.com/dp/B0DXFWZS7Y?maas=maas_adg_25DBDBB643592EC7751F2AA5EEE96D91_afap_abs&ref_=aa_maas&tag=maas';
    expect(taggedLink('erishum-boxset', 'ku', ERISHUM_SET)).toBe(AD_TAG);
    await stubOutside(page);
    for (const query of ['', '?utm_campaign=erishum-box-set-us-landing']) {
      await page.goto(`${ERISHUM}${query}`);
      const ku = page.locator('[data-landing-cta="ku"][data-landing-target="erishum-boxset"]');
      await expect(ku).toHaveCount(3);
      for (const el of await ku.all()) await expect(el).toHaveAttribute('href', AD_TAG);
      const hrefs = await page.locator('a[href*="amazon."]').evaluateAll((els) => els.map((el) => el.getAttribute('href')!));
      expect(hrefs.length).toBe(11);
      for (const href of hrefs) expect(href, href).toContain('maas=maas_adg_');
      const config = JSON.parse((await page.content()).match(/const landingConfig = (\{.*?\});\n/)![1]);
      expect(config.missingTags).toEqual([]);
    }
  });

  test('clicks carry their door as target and the page\'s campaign', async ({ page }) => {
    await stubOutside(page);
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto(`${ERISHUM}?utm_campaign=erishum-box-set-us-landing`);
    for (const cta of CTAS) await page.locator(`[data-door="series-start"] [data-landing-cta="${cta}"]`).click();
    for (const cta of CTAS) await page.locator(`aside [data-landing-cta="${cta}"]`).click();
    const detail = (cta: CtaKind, target: string) => ({ page: 'kingdom-of-erishum-box-set', market: 'US', cta, source: 'organic', campaign: 'erishum-box-set-us-landing', target, utm_campaign: 'erishum-box-set-us-landing' });
    expect(await customEvents(page)).toEqual([
      ...CTAS.map((cta) => ['trackCustom', EVENTS[cta], detail(cta, 'series-start')]),
      ...CTAS.map((cta) => ['trackCustom', EVENTS[cta], detail(cta, 'erishum-boxset')]),
    ]);
  });
});

test.describe('production hosts only', () => {
  test.use({ timezoneId: 'America/New_York' });

  test('site-config names the production hosts, and the built page carries them', async ({ page }) => {
    await page.goto(WARD_BREAKER);
    const html = await page.content();
    const config = JSON.parse(html.match(/const landingConfig = (\{.*?\});\n/)![1]);
    expect(config.pixelHosts).toEqual(['gwendemarco.com', 'www.gwendemarco.com']);
  });

  test('on localhost nothing is sent: PageView, clicks and beacon are console lines', async ({ page }) => {
    const sent: string[] = [];
    page.on('request', (req) => {
      if (req.url().includes('facebook') || req.url() === CTR) sent.push(req.url());
    });
    const lines = pixelLines(page);
    await stubOutside(page, {
      production: false,
      edit: (config) => {
        config.ctrEndpoint = CTR;
      },
    });
    await page.goto(`${WARD_BREAKER}?utm_campaign=x`);
    await page.locator('[data-door="ward-breaker"] [data-landing-cta="ku"]').click();
    const detail = { page: 'ward-breaker-landing', market: 'US', cta: 'ku', source: 'organic', campaign: 'x', target: 'ward-breaker', utm_campaign: 'x' };
    await expect.poll(() => lines.length).toBe(4);
    expect(lines).toEqual([
      `[pixel] beacon ${JSON.stringify({ metric: 'press.landing.view', page: 'ward-breaker-landing', utm_campaign: 'x' })}`,
      '[pixel] PageView {"campaign":"x"}',
      `[pixel] LandingClickKU ${JSON.stringify(detail)}`,
      `[pixel] beacon ${JSON.stringify({ metric: 'press.landing.ctr', page: 'ward-breaker-landing', cta: 'ku', target: 'ward-breaker', utm_campaign: 'x' })}`,
    ]);
    expect(await page.evaluate(() => typeof (window as any).fbq)).toBe('undefined');
    expect(sent).toEqual([]);
  });

  test('a production host sends and logs nothing to the console', async ({ page }) => {
    const lines = pixelLines(page);
    await stubOutside(page);
    await page.goto(`${WARD_BREAKER}?utm_campaign=x`);
    expect(await fbqCalls(page)).toContainEqual(['track', 'PageView', { campaign: 'x' }]);
    expect(lines).toEqual([]);
  });

});

// The small covers and share images are made by the build (src/integrations/landing-covers.mjs).
test.describe('landing covers', () => {
  for (const path of [BOX_SET, WARD_BREAKER, '/books/asphalt-coven/landing/', '/series/kingdom-of-erishum/box-set/']) {
    test(`${path}: its covers are the build's small copies, and they and the share image load`, async ({ page, request }) => {
      await stubOutside(page);
      await page.goto(path);
      const covers = await page.locator('img[src^="/images/landing/"]').evaluateAll((imgs) =>
        (imgs as HTMLImageElement[]).map((img) => ({ src: img.getAttribute('src'), loaded: img.complete && img.naturalWidth > 0 })),
      );
      expect(covers.length).toBeGreaterThan(1);
      for (const cover of covers) expect(cover, cover.src ?? '').toMatchObject({ loaded: true });
      const share = await page.locator('meta[property="og:image"]').getAttribute('content');
      expect(share).toMatch(/\/images\/landing\/[^/]+-og\.jpg$/);
      const response = await request.get(new URL(share!).pathname);
      expect(response.status()).toBe(200);
      expect(response.headers()['content-type']).toBe('image/jpeg');
    });
  }
});

// Kindle Unlimited is Kindle+ (2026-10-22). Readers see "Kindle+"; "formerly Kindle Unlimited"
// shows under a page's first mention through site-config kindlePlusFormerlyUntil. The
// code keeps "ku" (data-landing-cta, LandingClickKU, the tag door), tested above.
test.describe('Kindle+ (formerly Kindle Unlimited)', () => {
  const until = matter(readFileSync('src/content/settings/site-config.md', 'utf8')).data.kindlePlusFormerlyUntil;
  const formerly = showFormerlyKU(until);

  test('the site-config date switch: on through the whole of the date, off after it, off with no date', () => {
    expect(until).toBe('2027-01-20');
    expect(showFormerlyKU('2027-01-20', new Date('2026-10-27T12:00:00Z'))).toBe(true);
    expect(showFormerlyKU('2027-01-20', new Date('2027-01-20T23:59:59Z'))).toBe(true);
    expect(showFormerlyKU('2027-01-20', new Date('2027-01-21T00:00:00Z'))).toBe(false);
    expect(showFormerlyKU(new Date('2027-01-20'), new Date('2027-01-20T12:00:00Z'))).toBe(true);
    expect(showFormerlyKU(undefined)).toBe(false);
    expect(showFormerlyKU('soon')).toBe(false);
    expect(kindlePlusName(true)).toBe('Kindle+ (formerly Kindle Unlimited)');
    expect(kindlePlusName(false)).toBe('Kindle+');
  });

  // Text outside the formerly lines, readers' quoted reviews and blog-post cards (their
  // words stand as written, dated): no "Kindle Unlimited", no "KU".
  const readerText = (page: Page) =>
    page.locator('body').evaluate((body) => {
      const copy = body.cloneNode(true) as HTMLElement;
      copy.querySelectorAll('[data-formerly-ku], blockquote, a[href^="/blog/"], script, style').forEach((el) => el.remove());
      return copy.innerText || copy.textContent || '';
    });

  for (const [path, buttons] of [[BOX_SET, 3], [WARD_BREAKER, 3], ['/books/asphalt-coven/landing/', 2]] as const) {
    test(`${path}: every ku button reads "Read free with Kindle+" over "Free for Kindle+ members"${formerly ? ' · formerly Kindle Unlimited' : ''}; the meta description too`, async ({ page }) => {
      await stubOutside(page);
      await page.goto(path);
      const ku = page.locator('[data-landing-cta="ku"]');
      await expect(ku).toHaveCount(buttons);
      for (const text of await ku.allTextContents()) expect(text.trim()).toBe('Read free with Kindle+');
      const lines = await ku.evaluateAll((els) => els.map((el) => el.nextElementSibling?.textContent?.trim()));
      expect(lines).toEqual(Array(buttons).fill(formerly ? 'Free for Kindle+ members · formerly Kindle Unlimited' : 'Free for Kindle+ members'));
      await expect(page.locator('[data-formerly-ku]')).toHaveCount(formerly ? buttons : 0);
      expect(await page.locator('meta[name="description"]').getAttribute('content')).toContain(kindlePlusName(formerly));
      const text = await page.content();
      expect(text).toContain('LandingClickKU');
      expect(await readerText(page)).not.toMatch(/Kindle Unlimited|\bKU\b/);
    });
  }

  test('a book page: "Read free with Kindle+" with the formerly line under it; the home page and grids say Kindle+', async ({ page }) => {
    await page.goto('/books/ward-breaker/');
    const button = page.getByRole('link', { name: 'Read free with Kindle+' });
    await expect(button).toHaveCount(1);
    await expect(page.locator('[data-formerly-ku]')).toHaveCount(formerly ? 1 : 0);
    expect(await readerText(page)).not.toMatch(/Kindle Unlimited|\bKU\b/);
    for (const path of ['/', '/books/', '/series/sophie-feegle/']) {
      await page.goto(path);
      expect(await readerText(page), path).not.toMatch(/Kindle Unlimited|\bKU\b/);
      expect(await readerText(page), path).toContain('Kindle+');
    }
    await page.goto('/');
    await expect(page.locator('[data-formerly-ku]')).toHaveCount(formerly ? 1 : 0);
  });
});

// ---------------------------------------------------------------------------------------
// /de/ and /fr/ landing pages (Press suite_006 §2): the same templates, built for each
// product with an edition in the language. The Sophie box set and its five books are the
// content's real editions (src/content); the e2e build adds made-up ones for Ward Breaker and
// Gideon Bean, and DE tags, from tests/fixtures/landing-editions.json.
// ---------------------------------------------------------------------------------------

type EditionData = { asin: string; paperbackAsin?: string; title: string; kuEnrolled: boolean; hook?: string; blurb?: string; reviews?: { title?: string; body: string; reviewer: string }[] };
const FIXTURE: {
  books: Record<string, Partial<Record<'de' | 'fr', EditionData>>>;
  attributionTags: AttributionTags;
} = JSON.parse(readFileSync('tests/fixtures/landing-editions.json', 'utf8'));
/** The content's editions of a book or series: what the pages are built from. */
const contentEditions = (path: string): Record<'de' | 'fr', EditionData> =>
  matter(readFileSync(`src/content/${path}.md`, 'utf8')).data.editions;
const BOX = contentEditions('series/sophie-feegle');
const BOOK_ONE = contentEditions('books/sophie-and-the-odd-ones');
// The tags the DE/FR pages are built with: site-config's, with the fixture's where site-config has none.
const I18N_TAGS: AttributionTags = Object.fromEntries(
  [...new Set([...Object.keys(TAGS ?? {}), ...Object.keys(FIXTURE.attributionTags)])].map((market) => [
    market,
    { ...(FIXTURE.attributionTags[market] ?? {}), ...(TAGS?.[market] ?? {}) },
  ]),
);
const i18nLink = (product: string, cta: CtaKind, href: string) => withTag(href, tagFor(I18N_TAGS, product, CTA_DOOR[cta], href));
const STOREFRONT = { de: 'https://www.amazon.de/', fr: 'https://www.amazon.fr/' } as const;

/** The English table's words: each string, and the fixed parts of each phrase (the
 *  parts between its arguments). A word the other languages use as they are is not
 *  English copy (SHARED). Kindle+ is the programme's name in every store (KINDLE_PLUS),
 *  skipped by name; the English phrases around it still count. */
const SHARED = ['Cookies', 'Contact', '| Gwen DeMarco', KINDLE_PLUS];
const englishCopy = () => {
  const ARG = '\u0001';
  const out = new Set<string>();
  const walk = (a: unknown) => {
    if (typeof a === 'string') out.add(a);
    else if (typeof a === 'function') for (const part of String(a(ARG, 5, ARG)).split(/\u0001|\b5\b/)) out.add(part);
    else if (a && typeof a === 'object') Object.values(a).forEach(walk);
  };
  for (const key of Object.keys(en) as (keyof LandingStrings)[]) if (key !== 'lang' && key !== 'locale') walk(en[key]);
  // Short scraps (" · ", "Book") would match inside other words.
  return [...out].map((s) => s.trim()).filter((s) => s.length >= 5 && !SHARED.includes(s));
};

/** Everything a reader can see or hear on the page, plus its title and description. */
const pageWords = (page: Page) =>
  page.evaluate(() => {
    const body = document.body.cloneNode(true) as HTMLElement;
    body.querySelectorAll('script, style').forEach((el) => el.remove());
    body.querySelectorAll('[hidden]').forEach((el) => el.removeAttribute('hidden'));
    const attrs = [...document.querySelectorAll('[alt], [aria-label], [title]')].map(
      (el) => `${el.getAttribute('alt') ?? ''} ${el.getAttribute('aria-label') ?? ''} ${el.getAttribute('title') ?? ''}`,
    );
    return [document.title, document.querySelector('meta[name="description"]')?.getAttribute('content') ?? '', body.textContent ?? '', ...attrs].join('\n');
  });

test.describe('the English table and the others (pure)', () => {
  test('the English copy the DE/FR pages are checked against: every string and phrase of the table, but the shared words', () => {
    const copy = englishCopy();
    expect(copy).toContain('Read free with Kindle+');
    expect(copy).toContain('We use a Meta pixel to measure our ads.');
    expect(copy).toContain('All in the same world. Pick where you want to start.');
    expect(copy).toContain('Free for Kindle+ members');
    expect(copy).not.toContain('Contact');
    expect(copy).not.toContain('Kindle+');
    expect(copy).toContain('formerly Kindle Unlimited');
  });

  test('a market is its storefront: amazonDp and the search fallback build the market\'s host, the inverse of marketOf', () => {
    expect(amazonDp('B0FIXDE001', 'DE')).toBe('https://www.amazon.de/dp/B0FIXDE001');
    expect(amazonDp('B0FIXFR001', 'FR')).toBe('https://www.amazon.fr/dp/B0FIXFR001');
    expect(amazonDp('B0CK55M553')).toBe('https://www.amazon.com/dp/B0CK55M553');
    expect(amazonDp('', 'DE')).toBe('');
    expect(amazonSearch('Sophie Feegle', true, 'FR')).toBe('https://www.amazon.fr/s?k=Sophie+Feegle&i=stripbooks');
    for (const market of ['US', 'UK', 'CA', 'DE', 'FR', 'IT', 'ES']) expect(marketOf(amazonDp('B0FIXDE001', market))).toBe(market);
    expect(() => amazonDp('B0FIXDE001', 'JP')).toThrow(/No Amazon storefront/);
  });
});

test.describe('/de/ and /fr/ landing pages', () => {
  test.use({ timezoneId: 'America/Chicago' });

  test('the Sophie box set\'s editions are Books\' (cw, #6966): ASINs, titles, in KU, own covers and words', () => {
    expect([BOX.de.asin, BOX.de.title, BOX.de.kuEnrolled]).toEqual(['B0GNPKZMXN', 'Sophie Feegle: Sammelband', true]);
    expect([BOX.fr.asin, BOX.fr.title, BOX.fr.kuEnrolled]).toEqual(['B0GNPL1PK7', "Sophie Feegle : L'Intégrale", true]);
    expect([BOOK_ONE.de.title, BOOK_ONE.fr.title]).toEqual(['Sophie und die Sonderlinge', 'Sophie et les Singuliers']);
  });

  for (const [lang, market] of [['de', 'DE'], ['fr', 'FR']] as const) {
    test(`${market} box set: the edition's title, hook and blurb; its books under their ${lang} titles and covers; every link on its storefront`, async ({ page }) => {
      await stubOutside(page);
      await page.goto(`/${lang}${BOX_SET}`);
      await expect(page.locator('html')).toHaveAttribute('lang', lang);
      await expect(page.locator('h1')).toHaveText(BOX[lang].title);
      await expect(page.locator('main')).toContainText(BOX[lang].hook!);
      await expect(page.locator('main')).toContainText(BOX[lang].blurb!.split(/\n\s*\n/)[0]);
      await expect(page.locator('main img').first()).toHaveAttribute('src', new RegExp(`boxset-${lang}-640\\.webp$`));
      await expect(page.locator('ol li').first()).toContainText(BOOK_ONE[lang].title);
      await expect(page.locator('ol li img').first()).toHaveAttribute('src', new RegExp(`sophie-and-the-odd-ones-ebook-${lang}-400\\.jpg$`));
      const hrefs = await page.locator('[data-landing-cta]').evaluateAll((els) => els.map((el) => el.getAttribute('href')!));
      expect(hrefs.length).toBe(8);
      for (const href of hrefs) expect(href.startsWith(STOREFRONT[lang]), href).toBe(true);
      // The edition is in KU: three doors.
      await expect(page.locator('aside [data-landing-cta]')).toHaveCount(3);
    });

    test(`${market} box set: the edition's own reader reviews, as Lis pasted them (#8702), each with its reviewer's name`, async ({ page }) => {
      await stubOutside(page);
      await page.goto(`/${lang}${BOX_SET}`);
      const reviews = BOX[lang].reviews!;
      expect(reviews.map((r) => r.reviewer)).toEqual(lang === 'de' ? ['Gabriele Sandhop', 'Sabine Müller'] : ["Client d'Amazon", 'Merritt']);
      await expect(page.locator('blockquote')).toHaveCount(reviews.length);
      const cite = lang === 'de' ? (r: string) => `${r}, Rezension auf Amazon.de` : (r: string) => `${r}, avis sur Amazon.fr`;
      await expect(page.locator('figure figcaption')).toHaveText(reviews.map((r) => cite(r.reviewer)));
      for (const [i, review] of reviews.entries()) {
        const quote = page.locator('blockquote').nth(i);
        await expect(quote.locator('p').first()).toHaveText(`“${review.title}”`);
        // The body character for character, its line breaks kept on screen.
        expect(await quote.locator('p').last().textContent()).toBe(review.body);
        await expect(quote.locator('p').last()).toHaveCSS('white-space', 'pre-line');
      }
    });
  }

  test('DE box set: every Amazon link carries its DE tag; KU is the Sophie DE ad\'s (#9369), the paperback book one\'s German print tag', async ({ page }) => {
    await stubOutside(page);
    await page.goto(`/de${BOX_SET}`);
    const kindle = amazonDp(BOX.de.asin, 'DE');
    expect(kindle).toBe('https://www.amazon.de/dp/B0GNPKZMXN');
    // The Attribution tag of the Sophie box-set DE ad (campaign sophie-feegle-set-de-landing), by the letter.
    const ku = i18nLink('sophie-boxset', 'ku', kindle);
    expect(ku).toBe('https://www.amazon.de/dp/B0GNPKZMXN?maas=maas_adg_BF3F558B6A88E034D809516FD5F131DA_afap_abs&ref_=aa_maas&tag=maas');
    await expect(page.locator('[data-landing-cta="ku"]')).toHaveCount(3);
    for (const el of await page.locator('[data-landing-cta="ku"]').all()) await expect(el).toHaveAttribute('href', ku);
    await expect(page.locator('aside [data-landing-cta="buy"]')).toHaveAttribute('href', i18nLink('sophie-boxset', 'buy', kindle));
    // Book one's German paperback (1963906209 on amazon.de) with its DE print tag.
    const paperback = amazonDp('1963906209', 'DE');
    expect(i18nLink('sophie-and-the-odd-ones', 'paperback', paperback)).toContain('maas_adg_E0A64C3BB6B9D5DC9A7B46A2B8C19429');
    await expect(page.locator('aside [data-landing-cta="paperback"]')).toHaveAttribute('href', i18nLink('sophie-and-the-odd-ones', 'paperback', paperback));
    // No untagged Amazon link anywhere on the page.
    const hrefs = await page.locator('a[href*="amazon."]').evaluateAll((els) => els.map((el) => el.getAttribute('href')!));
    expect(hrefs.length).toBeGreaterThan(0);
    for (const href of hrefs) expect(href, href).toContain('maas=maas_adg_');
  });

  test('FR box set: no FR tags, so plain amazon.fr links on all three doors', async ({ page }) => {
    await stubOutside(page);
    await page.goto(`/fr${BOX_SET}`);
    const kindle = 'https://www.amazon.fr/dp/B0GNPL1PK7';
    await expect(page.locator('aside [data-landing-cta="ku"]')).toHaveAttribute('href', kindle);
    await expect(page.locator('aside [data-landing-cta="buy"]')).toHaveAttribute('href', kindle);
    await expect(page.locator('aside [data-landing-cta="paperback"]')).toHaveAttribute(
      'href',
      amazonSearch('Sophie et les Singuliers Gwen DeMarco', true, 'FR'),
    );
  });

  test('DE Ward Breaker: three doors in the editions\' words; the KU button on each door follows its edition', async ({ page }) => {
    await stubOutside(page);
    await page.goto(`/de${WARD_BREAKER}`);
    await expect(page.locator('[data-door]')).toHaveCount(3);
    expect(await page.locator('[data-door]').evaluateAll((els) => els.map((el) => (el as HTMLElement).dataset.door))).toEqual([...DOORS]);
    // gideon-bean's German edition is not in KU.
    for (const [door, ku] of [['ward-breaker', 1], ['series-start', 0], ['sophie', 1]] as const) {
      await expect(page.locator(`[data-door="${door}"] [data-landing-cta="ku"]`)).toHaveCount(ku);
    }
    const wb = amazonDp('B0FIXDE021', 'DE');
    await expect(page.locator('[data-door="ward-breaker"] [data-landing-cta="ku"]')).toHaveAttribute('href', i18nLink('ward-breaker', 'ku', wb));
    await expect(page.locator('[data-door="ward-breaker"] [data-landing-cta="buy"]')).toHaveAttribute('href', wb);
    await expect(page.locator('[data-door="series-start"] [data-landing-cta="buy"]')).toHaveAttribute('href', 'https://www.amazon.de/dp/B0FIXDE031');
    await expect(page.locator('[data-door="sophie"] [data-landing-cta="ku"]')).toHaveAttribute(
      'href',
      i18nLink('sophie-boxset', 'ku', amazonDp('B0GNPKZMXN', 'DE')),
    );
    await expect(page.locator('[data-door="sophie"] h3')).toHaveText('Sophies Bücher, dieselbe Welt');
    await expect(page.locator('#doors h2')).toHaveText('Drei Wege in die Geschichte');
    await expect(page.locator('h1')).toHaveText('Der Bannbrecher');
  });

  test('FR Ward Breaker: a door with no French edition (Gideon Bean) is left out; the edition not in KU has no KU button; all on amazon.fr', async ({ page }) => {
    await stubOutside(page);
    await page.goto(`/fr${WARD_BREAKER}`);
    expect(await page.locator('[data-door]').evaluateAll((els) => els.map((el) => (el as HTMLElement).dataset.door))).toEqual(['ward-breaker', 'sophie']);
    // The (fixture) French Ward Breaker is not in KU: a two-button door. The box set is.
    expect(FIXTURE.books['ward-breaker'].fr!.kuEnrolled).toBe(false);
    await expect(page.locator('[data-door="ward-breaker"] [data-landing-cta="ku"]')).toHaveCount(0);
    await expect(page.locator('[data-door="ward-breaker"] [data-landing-cta]')).toHaveCount(2);
    await expect(page.locator('[data-door="ward-breaker"] [data-landing-cta="buy"]')).toHaveAttribute('href', 'https://www.amazon.fr/dp/B0FIXFR021');
    await expect(page.locator('[data-door="sophie"] [data-landing-cta="ku"]')).toHaveAttribute('href', 'https://www.amazon.fr/dp/B0GNPL1PK7');
    // The edition's own review, and no English one.
    await expect(page.locator('blockquote')).toHaveCount(1);
    await expect(page.locator('blockquote')).toContainText('Une série drôle et prenante');
    await expect(page.locator('figcaption')).toHaveText('Camille, avis sur Amazon.fr');
    const hrefs = await page.locator('[data-landing-cta]').evaluateAll((els) => els.map((el) => el.getAttribute('href')!));
    for (const href of hrefs) expect(href.startsWith(STOREFRONT.fr), href).toBe(true);
    await expect(page.locator('#doors h2')).toHaveText('Deux portes d’entrée');
  });

  // Kindle+ in every store (2026-10-22 in DE and FR too): the KU door says Kindle+, with the
  // language's "formerly" line through kindlePlusFormerlyUntil, the same window as English.
  const formerlyWindow = showFormerlyKU(matter(readFileSync('src/content/settings/site-config.md', 'utf8')).data.kindlePlusFormerlyUntil);
  const KU_COPY = {
    de: { button: 'Gratis lesen mit Kindle+', line: 'Für Kindle+-Mitglieder kostenlos', formerly: 'ehemals Kindle Unlimited' },
    fr: { button: 'Lire gratuitement avec Kindle+', line: 'Gratuit pour les membres Kindle+', formerly: 'anciennement Kindle Unlimited' },
  } as const;
  // The description names Kindle+ when the page's own product is in KU (the French Ward
  // Breaker is not: its one KU button is the box set's door).
  for (const [lang, path, buttons, describesKU] of [['de', BOX_SET, 3, true], ['fr', BOX_SET, 3, true], ['de', WARD_BREAKER, 2, true], ['fr', WARD_BREAKER, 1, false]] as const) {
    test(`/${lang}${path}: every KU button reads "${KU_COPY[lang].button}" over "${KU_COPY[lang].line}"${formerlyWindow ? ` · ${KU_COPY[lang].formerly}` : ''}; the description too`, async ({ page }) => {
      await stubOutside(page);
      await page.goto(`/${lang}${path}`);
      const ku = page.locator('[data-landing-cta="ku"]');
      await expect(ku).toHaveCount(buttons);
      for (const text of await ku.allTextContents()) expect(text.trim()).toBe(KU_COPY[lang].button);
      const lines = await ku.evaluateAll((els) => els.map((el) => el.nextElementSibling!.textContent!.replace(/\s+/g, ' ').trim()));
      expect(lines).toEqual(Array(buttons).fill(formerlyWindow ? `${KU_COPY[lang].line} · ${KU_COPY[lang].formerly}` : KU_COPY[lang].line));
      await expect(page.locator('[data-formerly-ku]')).toHaveCount(formerlyWindow ? buttons : 0);
      const description = (await page.locator('meta[name="description"]').getAttribute('content'))!;
      expect(description.includes('Kindle+')).toBe(describesKU);
      expect(description.includes(KU_COPY[lang].formerly)).toBe(describesKU && formerlyWindow);
    });
  }

  for (const lang of ['de', 'fr'] as const) {
    for (const path of [BOX_SET, WARD_BREAKER]) {
      test(`/${lang}${path}: no string from the English table, no English reader quote`, async ({ page }) => {
        await stubOutside(page);
        await page.goto(`/${lang}${path}`);
        const words = await pageWords(page);
        for (const english of englishCopy()) expect(words, `"${english}" on /${lang}${path}`).not.toContain(english);
        // And none of the English page's own words: its reviews and its title line.
        expect(words).not.toContain('Amazon review');
        expect(words).not.toContain('Snarky heroines');
      });
    }
  }

  test('a DE page\'s clicks carry market DE, an FR page\'s FR; the count carries the page, button and campaign only', async ({ page }) => {
    const beacons: any[] = [];
    page.on('request', (req) => {
      if (req.url() === CTR) beacons.push(JSON.parse(req.postData() ?? '{}'));
    });
    await stubOutside(page, { edit: (config) => (config.ctrEndpoint = CTR) });
    await page.goto(`/de${BOX_SET}?utm_campaign=sophie-feegle-set-de-landing&utm_source=meta`);
    for (const cta of CTAS) await page.locator(`aside [data-landing-cta="${cta}"]`).click();
    const utm = { utm_campaign: 'sophie-feegle-set-de-landing', utm_source: 'meta' };
    const expected = CTAS.map((cta) => ({ page: 'sophie-feegle-box-set', market: 'DE', cta, source: 'ad', campaign: 'sophie-feegle-set-de-landing', ...utm }));
    expect(await customEvents(page)).toEqual(expected.map((detail, i) => ['trackCustom', EVENTS[CTAS[i]], detail]));
    await expect.poll(() => beacons.length).toBe(4);
    expect(beacons).toEqual([
      { metric: 'press.landing.view', page: 'sophie-feegle-box-set', utm_campaign: 'sophie-feegle-set-de-landing' },
      ...CTAS.map((cta) => ({ metric: 'press.landing.ctr', page: 'sophie-feegle-box-set', cta, utm_campaign: 'sophie-feegle-set-de-landing' })),
    ]);

    // Same tab session: still the ad's visitor (source ad), with the new page's utm_*.
    await page.goto(`/fr${WARD_BREAKER}?utm_campaign=x`);
    await page.locator('[data-door="ward-breaker"] [data-landing-cta="buy"]').click();
    expect((await customEvents(page)).at(-1)).toEqual([
      'trackCustom',
      'LandingClickBuy',
      { page: 'ward-breaker-landing', market: 'FR', cta: 'buy', source: 'ad', campaign: 'x', target: 'ward-breaker', utm_campaign: 'x' },
    ]);
  });

  for (const path of [BOX_SET, WARD_BREAKER]) {
    test(`${path}: hreflang links the English, German and French pages to each other; the sitemap lists all three`, async ({ page, request }) => {
      const expected = [
        ['en', `https://gwendemarco.com${path}`],
        ['de', `https://gwendemarco.com/de${path}`],
        ['fr', `https://gwendemarco.com/fr${path}`],
        ['x-default', `https://gwendemarco.com${path}`],
      ];
      for (const [lang, url] of expected.slice(0, 3)) {
        await page.goto(new URL(url).pathname);
        await expect(page.locator('html')).toHaveAttribute('lang', lang);
        const links = await page.locator('link[rel="alternate"][hreflang]').evaluateAll((els) =>
          els.map((el) => [el.getAttribute('hreflang'), el.getAttribute('href')]),
        );
        expect(links, url).toEqual(expected);
      }
      const sitemap = await (await request.get('/sitemap-0.xml')).text();
      for (const [, url] of expected.slice(0, 3)) expect(sitemap).toContain(`<loc>${url}</loc>`);
    });
  }

  test('a page with no edition in the language is not built', async ({ request }) => {
    expect((await request.get('/de/books/asphalt-coven/landing/')).status()).toBe(404);
    expect((await request.get('/fr/books/asphalt-coven/landing/')).status()).toBe(404);
  });
});

// The English landing pages are what they were before the /de/ and /fr/ pages: this
// build's HTML against a build of the base (ENGLISH_BASE_REF, default the merge-base with
// main), compared as tests/lib/normalize-html.mjs says (whitespace, build ids, the hreflang
// lines and the new `market` field aside, byte for byte).
test.describe('English pages unchanged', () => {
  test.setTimeout(240_000);
  const PAGES = ['series/sophie-feegle/box-set', 'books/ward-breaker/landing', 'books/asphalt-coven/landing'];

  test('the three English landing pages build the same HTML as the base', async () => {
    const git = (...args: string[]) => execFileSync('git', args, { encoding: 'utf8' }).trim();
    const main = ['origin/main', 'main'].find((ref) => {
      try { git('rev-parse', '--verify', '--quiet', ref); return true; } catch { return false; }
    });
    const base = process.env.ENGLISH_BASE_REF || (main ? git('merge-base', 'HEAD', main) : '');
    test.skip(!base || base === git('rev-parse', 'HEAD'), 'no base to compare with (this is the base)');
    const dir = mkdtempSync(join(tmpdir(), 'gd-english-base-'));
    try {
      git('worktree', 'add', '--detach', dir, base);
      symlinkSync(join(process.cwd(), 'node_modules'), join(dir, 'node_modules'));
      execFileSync('npm', ['run', 'build'], { cwd: dir, stdio: 'ignore', env: { ...process.env, LANDING_EDITIONS_FIXTURE: '' } });
      for (const path of PAGES) {
        const before = normalizeHtml(readFileSync(join(dir, 'dist', path, 'index.html'), 'utf8'));
        const after = normalizeHtml(readFileSync(join('dist', path, 'index.html'), 'utf8'));
        expect(after, `/${path}/ against ${base.slice(0, 7)}`).toBe(before);
      }
    } finally {
      try { git('worktree', 'remove', '--force', dir); } catch { rmSync(dir, { recursive: true, force: true }); }
    }
  });
});

// The privacy page's "How we count visits" words (decision #12505, the GWENDEMARCO.COM
// words, approved exactly as written; paragraphs 1 and 4 are danegriggs.com's, which
// Gwen's refer to), each sentence held to what the built site does. A sentence about a
// server (what Ad Desk keeps, what a host logs) is held here to what the browser sends it;
// what the server keeps is Ad Desk's and Signals', not this repo's.
//
// The built site (dist/, made by the webServer in playwright.config.ts) is served as
// https://gwendemarco.com, so the production code paths run (the pixel and the counts send
// only from the production hosts). Every request off gwendemarco.com is answered here and
// recorded, so nothing leaves the machine. Facebook's script is answered with an empty
// body, so Facebook's own cookies (_fbp, _fbc) are not set here; the real script sets them.
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { extname, join } from 'node:path';
import { expect, test, type BrowserContext, type Page } from '@playwright/test';

export const WORDS = [
  'We count how many times each page is opened and how many times each button is pressed. These are totals for the day. A count carries no cookie and no identifier, nothing is stored in your browser to make it, and we do not keep your IP address or any detail of your browser with it. We cannot tell one visitor from another, and we cannot see who buys a book.',
  "Facebook. We advertise on Facebook. Only the pages our ads link to load Facebook's advertising pixel; the rest of this site never does. On those pages, if your browser's clock is set to a United States time zone, the pixel loads when you open the page. Everywhere else, it loads only if you press Allow. Until you do, this site sends nothing to Facebook.",
  "What is stored in your browser. Only the pages our ads link to store anything. In a United States time zone, Facebook's pixel sets its own cookies when such a page loads, and the page keeps the campaign details from the ad's link until you close the tab. Outside a United States time zone, nothing is stored unless you press Allow. If you do, your answer is kept so that we do not ask again, and the pixel and the page then keep the same things.",
  "Who receives your IP address. This site's pages are served by GitHub. Our counts are received by our own services, which run on Cloudflare and Vercel. Like every web host, each of them receives your IP address in order to answer your browser, and keeps its own request logs under its own privacy terms. We do not copy addresses out of those logs or join them to anything. This site loads nothing from Google.",
];

export const ORIGIN = 'https://gwendemarco.com';
const DIST = join(process.cwd(), 'dist');
export const BOX_SET = '/series/sophie-feegle/box-set/';
const WARD_BREAKER = '/books/ward-breaker/landing/';
const AD_DESK = 'ad-desk.oftomorrow.press';
const SIGNALS = 'signals.oftomorrow.net';
const FACEBOOK = /(^|\.)(facebook\.(net|com)|fbcdn\.net)$/;
const GOOGLE = /(^|\.)(google|googleapis|gstatic|googletagmanager|google-analytics|doubleclick)\.[a-z.]+$/;
/** Our own count services, and Facebook: the only outside hosts a page may contact. */
const ALLOWED = (h: string) => h === AD_DESK || h === SIGNALS || FACEBOOK.test(h);
const COUNT_KEYS = ['metric', 'page', 'cta', 'target', 'utm_campaign'];
export const LANDING = `${ORIGIN}${BOX_SET}?utm_source=meta&utm_campaign=x&fbclid=AbC123`;
/** Ordinary pages: the home page, a book page, a series page, the two policy pages. */
const ORDINARY = ['/', '/books/sophie-and-the-odd-ones/', '/series/sophie-feegle/', '/privacy-policy/', '/cookie-policy/'];

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript', '.mjs': 'text/javascript',
  '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg',
  '.webp': 'image/webp', '.avif': 'image/avif', '.gif': 'image/gif', '.ico': 'image/x-icon', '.woff2': 'font/woff2',
  '.woff': 'font/woff', '.txt': 'text/plain', '.xml': 'application/xml',
};

export interface Seen {
  hosts: string[];
  counts: Record<string, unknown>[];
  countHeaders: Record<string, string>[];
}

/** Serve dist/ as gwendemarco.com; answer and record every other host. */
export async function open(context: BrowserContext, page: Page): Promise<Seen> {
  const seen: Seen = { hosts: [], counts: [], countHeaders: [] };
  await context.route('**', (route) => route.fulfill({ status: 200, body: '' }));
  for (const host of [AD_DESK, SIGNALS]) {
    await context.route(`https://${host}/**`, async (route) => {
      seen.counts.push({ host, ...(JSON.parse(route.request().postData() ?? '{}') as Record<string, unknown>) });
      seen.countHeaders.push(await route.request().allHeaders());
      return route.fulfill({ status: 204, body: '' });
    });
  }
  await context.route(`${ORIGIN}/**`, (route) => {
    let path = decodeURIComponent(new URL(route.request().url()).pathname);
    if (path.endsWith('/')) path += 'index.html';
    let file = join(DIST, path);
    if (!existsSync(file) && existsSync(join(file, 'index.html'))) file = join(file, 'index.html');
    if (!existsSync(file) || statSync(file).isDirectory()) return route.fulfill({ status: 404, body: 'not found' });
    return route.fulfill({ status: 200, body: readFileSync(file), contentType: TYPES[extname(file)] ?? 'application/octet-stream' });
  });
  // A press on an Amazon button is counted, and then kept from leaving for Amazon.
  await context.addInitScript(() => {
    window.addEventListener('click', (e) => {
      if ((e.target as Element).closest?.('a[data-landing-cta], a[data-signals-pixel]')) e.preventDefault();
    });
  });
  page.on('request', (req) => {
    const { protocol, hostname } = new URL(req.url());
    if (!protocol.startsWith('http') || `${protocol}//${hostname}` === ORIGIN) return;
    if (!seen.hosts.includes(hostname)) seen.hosts.push(hostname);
  });
  return seen;
}

export const browserStore = async (page: Page) => ({
  cookies: (await page.context().cookies()).map((c) => c.name),
  session: await page.evaluate(() => Object.fromEntries(Object.entries(sessionStorage))),
  local: await page.evaluate(() => Object.fromEntries(Object.entries(localStorage))),
});

const NOTHING = { cookies: [], session: {}, local: {} };
const facebookHosts = (seen: Seen) => seen.hosts.filter((h) => FACEBOOK.test(h));
const kuButton = (page: Page) => page.locator('[data-landing-cta="ku"]:visible').first();

test('the privacy page carries the approved words exactly, under "How we count visits", with a fixed date', async ({ page, context }) => {
  await open(context, page);
  await page.goto(`${ORIGIN}/privacy-policy/`);
  const section = page.getByTestId('how-we-count-visits');
  await expect(section.getByRole('heading', { level: 2 })).toHaveText('How we count visits');
  await expect(section.locator('li')).toHaveCount(4);
  for (const [i, words] of WORDS.entries()) {
    expect(await page.getByTestId(`privacy-words-${i + 1}`).evaluate((li) => li.textContent?.trim())).toBe(words);
  }
  await expect(page.getByTestId('privacy-updated')).toHaveText('Last updated: December 4, 2026');
  // The email line outside the words names Mailchimp, which the header's form posts to.
  await expect(page.locator('li', { hasText: 'Email Marketing:' })).toHaveText('Email Marketing: Mailchimp for newsletter delivery');
  const form = readFileSync(join(process.cwd(), 'src/components/ui/NewsletterCTA.tsx'), 'utf8');
  expect(form).toMatch(/action="https:\/\/gwendemarco\.[a-z0-9]+\.list-manage\.com\//);
  // Lines that are untrue on this site are gone from both pages.
  for (const path of ['/privacy-policy/', '/cookie-policy/']) {
    await page.goto(`${ORIGIN}${path}`);
    const text = await page.locator('main, body').first().innerText();
    expect(text).not.toMatch(/Google Analytics|_ga\b|session_id|csrf_token|theme_preference|Account Information|Payment Processing|affiliate links|ConvertKit|Accept All|Reject All|Cookie Preferences/);
  }
});

test('the cookie page lists, by real name, only what the site keeps; its Facebook words are paragraph 2 and 3', async ({ page, context }) => {
  await open(context, page);
  await page.goto(`${ORIGIN}/cookie-policy/`);
  await expect(page.getByTestId('cookie-updated')).toHaveText('Last updated: December 4, 2026');
  const names = async (id: string) => page.getByTestId(id).locator('tr td:first-child').allInnerTexts();
  expect(await names('cookie-own-choices')).toEqual(['gd_marketing_consent']);
  expect(await names('cookie-ad-pages')).toEqual(['_fbp', '_fbc', 'gd_landing_from_ad', 'gd_landing_utm']);
  expect(await page.getByTestId('cookie-facebook').evaluate((p) => p.textContent?.replace(/\s+/g, ' ').trim())).toBe(
    WORDS[1].replace(/^Facebook\. /, ''),
  );
  // The names the cookie page gives are the names the landing script writes.
  const script = readFileSync(join(process.cwd(), 'src/components/landing/LandingScript.astro'), 'utf8');
  for (const key of ['gd_marketing_consent', 'gd_landing_from_ad', 'gd_landing_utm']) expect(script).toContain(`'${key}'`);
});

test.describe('outside a US time zone (Europe/Berlin)', () => {
  test.use({ timezoneId: 'Europe/Berlin' });

  test('1: a page opened and a button pressed are counted; a count carries no cookie or identifier, and nothing is stored to make it', async ({ page, context }) => {
    const seen = await open(context, page);
    await page.goto(LANDING);
    await expect(page.locator('#consent-bar')).toBeVisible();
    await kuButton(page).click();
    await expect.poll(() => seen.counts.map((c) => c.metric)).toEqual(['press.landing.view', 'press.landing.ctr']);
    for (const count of seen.counts) {
      expect(count.host).toBe(AD_DESK);
      expect(Object.keys(count).filter((k) => k !== 'host' && !COUNT_KEYS.includes(k))).toEqual([]);
    }
    expect(seen.countHeaders.map((h) => h.cookie ?? '')).toEqual(['', '']);
    expect(await browserStore(page)).toEqual(NOTHING);
  });

  test('1: we cannot see who buys a book: the Amazon links are the same for every visitor, with nothing from the ad link in them', async ({ browser }) => {
    const hrefs: string[][] = [];
    for (const [timezoneId, query] of [['Europe/Berlin', '?utm_campaign=x&fbclid=one'], ['America/Chicago', '?utm_campaign=y&fbclid=two']]) {
      const context = await browser.newContext({ timezoneId });
      const page = await context.newPage();
      await open(context, page);
      await page.goto(`${ORIGIN}${BOX_SET}${query}`);
      await kuButton(page).click();
      hrefs.push(await page.$$eval('[data-landing-cta]', (as) => as.map((a) => (a as HTMLAnchorElement).href)));
      await context.close();
    }
    expect(hrefs[0]).toEqual(hrefs[1]);
    for (const href of hrefs[0]) expect(href).not.toMatch(/fbclid|utm_|one|two/);
  });

  test('2, 3: an ad page, no answer: nothing to Facebook, nothing stored', async ({ page, context }) => {
    const seen = await open(context, page);
    await page.goto(LANDING);
    await expect(page.locator('#consent-bar')).toBeVisible();
    await page.waitForLoadState('networkidle');
    expect(facebookHosts(seen)).toEqual([]);
    expect(await browserStore(page)).toEqual(NOTHING);
  });

  test('3: an ad page, No thanks: nothing to Facebook, the answer not kept, and the next ad page asks again', async ({ page, context }) => {
    const seen = await open(context, page);
    await page.goto(LANDING);
    await page.locator('[data-consent="denied"]').click();
    await expect(page.locator('#consent-bar')).toBeHidden();
    await kuButton(page).click();
    await page.waitForLoadState('networkidle');
    expect(facebookHosts(seen)).toEqual([]);
    expect(await browserStore(page)).toEqual(NOTHING);
    await page.goto(`${ORIGIN}${WARD_BREAKER}`);
    await expect(page.locator('#consent-bar')).toBeVisible();
    expect(await browserStore(page)).toEqual(NOTHING);
  });

  test('2, 3: an ad page, Allow: the pixel loads, the answer is kept, and the page keeps the campaign details for the tab', async ({ page, context }) => {
    const seen = await open(context, page);
    await page.goto(LANDING);
    await page.locator('[data-consent="granted"]').click();
    await expect.poll(() => facebookHosts(seen)).toContain('connect.facebook.net');
    expect(await browserStore(page)).toEqual({
      cookies: [], // Facebook's own cookies are set by its script, answered empty here
      session: { gd_landing_from_ad: '1', gd_landing_utm: JSON.stringify({ utm_source: 'meta', utm_campaign: 'x' }) },
      local: { gd_marketing_consent: 'granted' },
    });
    // "so that we do not ask again"
    await page.goto(`${ORIGIN}${WARD_BREAKER}`);
    await expect(page.locator('#consent-bar')).toBeHidden();
  });
});

test.describe('in a US time zone (America/Chicago)', () => {
  test.use({ timezoneId: 'America/Chicago' });

  test('2: an ad page loads the pixel when it opens, unasked', async ({ page, context }) => {
    const seen = await open(context, page);
    await page.goto(LANDING);
    await expect(page.locator('#consent-bar')).toBeHidden();
    await expect.poll(() => seen.hosts).toContain('connect.facebook.net');
  });

  test("3: an ad page keeps the ad link's campaign details in the tab's session storage, and nothing else", async ({ page, context }) => {
    await open(context, page);
    await page.goto(LANDING);
    await page.waitForLoadState('networkidle');
    expect(await browserStore(page)).toEqual({
      cookies: [], // Facebook's own cookies are set by its script, answered empty here
      session: { gd_landing_from_ad: '1', gd_landing_utm: JSON.stringify({ utm_source: 'meta', utm_campaign: 'x' }) },
      local: {},
    });
  });

  test('1: a press on an ordinary page is counted by name only, with no cookie', async ({ page, context }) => {
    const seen = await open(context, page);
    await page.goto(`${ORIGIN}/books/sophie-and-the-odd-ones/`);
    await page.locator('a[data-signals-pixel="gwen.book.amazon"]').first().click();
    await expect.poll(() => seen.counts).toEqual([{ host: SIGNALS, name: 'gwen.book.amazon' }]);
    expect(seen.countHeaders.map((h) => h.cookie ?? '')).toEqual(['']);
    expect(await browserStore(page)).toEqual(NOTHING);
  });
});

for (const timezoneId of ['Europe/Berlin', 'America/Chicago']) {
  test.describe(timezoneId, () => {
    test.use({ timezoneId });

    test('2, 3: the rest of the site never loads the pixel and stores nothing', async ({ page, context }) => {
      const seen = await open(context, page);
      for (const path of ORDINARY) {
        await page.goto(`${ORIGIN}${path}?utm_source=meta&utm_campaign=x&fbclid=AbC123`);
        await page.waitForLoadState('networkidle');
        expect(await page.evaluate(() => typeof (window as any).fbq)).toBe('undefined');
        expect(await browserStore(page)).toEqual(NOTHING);
      }
      expect(facebookHosts(seen)).toEqual([]);
    });

    test('4: a page contacts only our own count services and Facebook, and nothing from Google', async ({ page, context }) => {
      const seen = await open(context, page);
      for (const path of [...ORDINARY, BOX_SET]) {
        await page.goto(`${ORIGIN}${path}?utm_source=meta&utm_campaign=x`);
        await page.waitForLoadState('networkidle');
      }
      const allow = page.locator('[data-consent="granted"]');
      if (await allow.isVisible()) await allow.click();
      await kuButton(page).click();
      await page.waitForLoadState('networkidle');
      expect(seen.hosts.filter((h) => !ALLOWED(h))).toEqual([]);
      expect(seen.hosts.filter((h) => GOOGLE.test(h))).toEqual([]);
    });
  });
}

test("2, 4: served by GitHub (Pages' custom-domain file and deploy); counts go to our own services; no Google host and no Facebook pixel outside the ad pages in the build", () => {
  const read = (path: string) => readFileSync(join(process.cwd(), path), 'utf8');
  expect(read('public/CNAME').trim()).toBe('gwendemarco.com');
  expect(read('.github/workflows/deploy.yml')).toContain('actions/deploy-pages');
  expect(read('src/content/settings/site-config.md')).toContain(`pressCtrEndpoint: "https://${AD_DESK}/`);
  expect(read('src/layouts/Layout.astro')).toContain(`https://${SIGNALS}/api/pixel`);
  const google: string[] = [];
  const fbevents: string[] = [];
  const walk = (dir: string) => {
    for (const name of readdirSync(dir)) {
      const file = join(dir, name);
      if (statSync(file).isDirectory()) walk(file);
      else if (['.html', '.css', '.js'].includes(extname(file))) {
        const text = readFileSync(file, 'utf8');
        if (/fonts\.googleapis|fonts\.gstatic|googletagmanager|google-analytics/.test(text)) google.push(file);
        if (text.includes('fbevents.js')) fbevents.push(file);
      }
    }
  };
  walk(DIST);
  expect(google).toEqual([]);
  // Every page that can load the pixel is an ad landing page (it carries the consent bar).
  expect(fbevents.length).toBeGreaterThan(0);
  for (const file of fbevents) expect(readFileSync(file, 'utf8')).toContain('id="consent-bar"');
});

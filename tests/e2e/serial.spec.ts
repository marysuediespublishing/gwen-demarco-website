// The Bunny serial (job 13786): a feature on the home page and a "Serial" item in the site's
// navigation, both a plain same-tab link to read.gwendemarco.com/bunny. Nothing here presses
// either link: a press is counted as a visit on the live serial.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';

const SERIAL = 'https://read.gwendemarco.com/bunny';
const DIST = join(process.cwd(), 'dist');

function htmlFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return htmlFiles(path);
    return name.endsWith('.html') ? [path] : [];
  });
}

test('the home page shows the serial feature in a phone\'s first screen, with its one button', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 667 });
  await page.goto('/');
  const feature = page.getByTestId('serial-feature');
  await expect(feature).toBeInViewport({ ratio: 1 });
  await expect(feature.getByRole('heading')).toHaveText('Bunny: a new serial, free to read');
  await expect(feature).toContainText('Gwen is writing a new story and posting it here free, one chapter at a time. Start with Chapter One.');
  const links = feature.locator('a');
  await expect(links).toHaveCount(1);
  await expect(links).toHaveText('Read Bunny');
  await expect(links).toHaveAttribute('href', SERIAL);
  await expect(links).not.toHaveAttribute('target', /.*/);
  await expect(links).not.toHaveAttribute('data-signals-pixel', /.*/);
  await expect(feature.locator('img, script, iframe')).toHaveCount(0);
});

test('every page with the site navigation has the Serial item, desktop and mobile, to the serial', () => {
  const pages = htmlFiles(DIST).filter((f) => readFileSync(f, 'utf8').includes('data-testid="site-header"'));
  expect(pages.length).toBeGreaterThan(20);
  for (const file of pages) {
    const html = readFileSync(file, 'utf8');
    for (const id of ['serial-link', 'mobile-serial-link']) {
      const tag = html.match(new RegExp(`<a [^>]*data-testid="${id}"[^>]*>\\s*Serial\\s*</a>`));
      expect(tag, `${id} on ${file}`).not.toBeNull();
      expect(tag![0], `${id} on ${file}`).toContain(`href="${SERIAL}"`);
      expect(tag![0]).not.toContain('target=');
      expect(tag![0]).not.toContain('data-signals-pixel');
    }
  }
});

test('the Serial item is in the navigation on a desktop page and in the phone menu', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/books/');
  await expect(page.getByTestId('serial-link')).toBeVisible();
  await expect(page.getByTestId('serial-link')).toHaveAttribute('href', SERIAL);

  await page.setViewportSize({ width: 375, height: 667 });
  await page.getByTestId('mobile-menu-button').click();
  await expect(page.getByTestId('mobile-serial-link')).toBeVisible();
  await expect(page.getByTestId('mobile-serial-link')).toHaveAttribute('href', SERIAL);
});

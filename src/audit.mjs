import { chromium } from 'playwright';
import { measure, proposals, rejection } from './measure.mjs';

export const height = 900;
export class AuditError extends Error {}

export function localURL(raw) {
  // Check spelling before URL() normalizes shorthand hosts or credentials.
  if (!/^https?:\/\/(?:127\.0\.0\.1|localhost|\[::1\])(?::[1-9]\d{0,4})?(?:\/[^?#\\\s]*)?$/i.test(raw)) {
    throw new AuditError('Use an HTTP(S) URL on localhost, 127.0.0.1 or [::1], without credentials, query or fragment.');
  }
  try {
    return new URL(raw);
  } catch {
    throw new AuditError('Invalid loopback URL or port.');
  }
}

async function restrict(context, url, counts) {
  // Handling the first URL alone is insufficient: browser redirects can
  // otherwise leave the original origin without another route callback.
  await context.routeWebSocket('**/*', socket => {
    counts.blocked++;
    return socket.close().catch(() => {});
  });
  let documentSeen = false;
  let requests = 0;
  await context.route('**/*', async route => {
    const request = route.request();
    const target = new URL(request.url());
    const navigation = request.isNavigationRequest();
    const deny = () => {
      counts.blocked++;
      return route.abort('blockedbyclient').catch(() => {});
    };
    if (++requests > 200 || target.origin !== url.origin || target.username || target.password ||
        !['GET', 'HEAD'].includes(request.method()) ||
        (navigation && (documentSeen || target.href !== url.href))) return deny();
    if (navigation) documentSeen = true;

    let response;
    try {
      response = await route.fetch({ maxRedirects: 0, timeout: 8000 });
      if (response.status() >= 300 && response.status() < 400) return deny();
      await route.fulfill({ response });
    } catch {
      return deny();
    } finally {
      await response?.dispose().catch(() => {});
    }
  });
}

async function settle(page) {
  // Give local fonts and framework hydration a bounded window, without
  // waiting on analytics, long polling, animations or an idle network.
  await page.evaluate(async () => {
    await Promise.race([document.fonts.ready, new Promise(done => setTimeout(done, 1000))]);
  });
  await page.waitForTimeout(140);
}

function capture(page) {
  return page.screenshot({ type: 'png', animations: 'disabled', timeout: 5000 });
}

async function load(browser, url, width, counts) {
  // Each size has its own disposable profile and its own copy of the page.
  const context = await browser.newContext({
    serviceWorkers: 'block', acceptDownloads: false, reducedMotion: 'reduce',
    viewport: { width, height }, deviceScaleFactor: 1,
  });
  await restrict(context, url, counts);
  const page = await context.newPage();
  page.setDefaultTimeout(8000);
  context.on('page', popup => { if (popup !== page) popup.close().catch(() => {}); });
  const response = await page.goto(url.href, { waitUntil: 'load', timeout: 12000 }).catch(() => null);
  if (!response?.ok() || page.url() !== url.href) {
    throw new AuditError('Cannot load the local page. Check the URL, server, TLS certificate and redirects.');
  }
  if (!/^text\/html\b/i.test(response.headers()['content-type'] ?? '')) {
    throw new AuditError('Expected an HTML page. Check the local route and Content-Type.');
  }
  await settle(page);
  const baseline = await page.evaluate(measure);
  const image = await capture(page);
  return { page, baseline, image, width };
}

async function preview(entry, css) {
  const { page, baseline } = entry;
  let tag;
  try {
    tag = await page.addStyleTag({ content: css });
    await page.waitForTimeout(120);
    const reason = rejection(baseline, await page.evaluate(measure));
    if (reason) return { reason };
    const image = await capture(page);
    const confirmation = await page.evaluate(measure);
    const instability = rejection(baseline, confirmation);
    if (instability) return { reason: instability };
    return { image, after: confirmation.observation };
  } catch {
    // A CSP or a re-render can prevent a preview. Do not circumvent it.
    return { reason: 'Could not preview CSS. Check the page policy or a re-render during the test.' };
  } finally {
    if (tag) {
      await tag.evaluate(node => node.remove());
      await tag.dispose();
    }
  }
}

async function checkTrial(entries, css, notes) {
  const previews = await Promise.all(entries.map(entry => preview(entry, css)));
  for (const [i, preview] of previews.entries()) {
    if (preview.reason) notes.add(entries[i].width + ' px: ' + preview.reason);
  }
  if (previews.some(p => p.reason)) return null;
  // A/B/A: after removing the preview, the original overflow must return.
  // This rejects common false positives from slow hydration or transient UI.
  const restored = await Promise.all(entries.map(async ({ page, baseline }) => {
    await page.waitForTimeout(120);
    const current = await page.evaluate(measure);
    return current.observation.overflow === baseline.observation.overflow;
  }));
  if (restored.every(Boolean)) return previews;
  notes.add('The original overflow changed during the test. Retry on a stable page.');
  return null;
}

async function run(browser, url, widths) {
  const counts = { blocked: 0 };
  const entries = await Promise.all(widths.map(width => load(browser, url, width, counts)));
  const images = new Map();
  const results = entries.map(({ width, baseline, image }) => {
    const beforeImage = 'before-' + width + '.png';
    images.set(beforeImage, image);
    return { width, before: baseline.observation, after: null, beforeImage, afterImage: null };
  });

  let css = '';
  let status = 'pass';
  const notes = new Set();
  if (results.some(point => point.before.overflow > 0)) {
    status = 'unresolved';
    if (results.some(point => point.before.limited)) {
      notes.add('The page exceeded the 5,000-element inspection limit. Try a smaller fixture.');
    }
    const trials = notes.size ? [] : proposals(results);
    if (!trials.length && !notes.size) {
      notes.add('No small, targeted CSS rule was available. Check the document root, generated content and transforms.');
    }
    for (const candidate of trials) {
      const previews = await checkTrial(entries, candidate, notes);
      if (!previews) continue;
      for (const [i, point] of results.entries()) {
        point.after = previews[i].after;
        point.afterImage = 'after-' + point.width + '.png';
        images.set(point.afterImage, previews[i].image);
      }
      css = candidate;
      status = 'fixed';
      notes.clear();
      break;
    }
  }
  const report = {
    url: url.href, widths, height, status, css, results, notes: [...notes],
    blockedRequests: counts.blocked, chromium: browser.version(),
  };
  return { report, images };
}

export async function audit(rawURL, widths) {
  const url = localURL(rawURL);
  const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_PATH || undefined,
    timeout: 15000,
  }).catch(() => {
    throw new AuditError('Could not launch Chromium. Run npx playwright install chromium or set CHROMIUM_PATH.');
  });
  let timer;
  try {
    return await Promise.race([
      run(browser, url, widths),
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new AuditError('Audit exceeded 45 seconds. Try fewer widths or a simpler page.')), 45000);
      }),
    ]);
  } finally {
    clearTimeout(timer);
    await browser.close();
  }
}

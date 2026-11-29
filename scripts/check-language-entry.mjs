// Node 24+, Miniflare 4 and Playwright. The origin and every outbound browser
// request are local fixtures. The HTTP bridge changes only the test hostname.
import assert from 'node:assert/strict';
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { stripTypeScriptTypes } from 'node:module';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { CONSENT_KEY, TEST_KEY } from '../assets/analytics.js';

const { Miniflare } = await import(process.env.ROCKSO_MINIFLARE_MODULE || 'miniflare');
const { chromium } = await import(process.env.ROCKSO_PLAYWRIGHT_MODULE || 'playwright');
const root = fileURLToPath(new URL('../', import.meta.url));
const site = 'https://rockso.app';
const config = JSON.parse(await readFile(path.join(root, '_edge/language-entry/wrangler.jsonc'), 'utf8'));
const code = await readFile(path.join(root, '_edge/language-entry', config.main), 'utf8');
const mime = {
  '.html': 'text/html',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.avif': 'image/avif'
};
const originHits = [];
const worker = new Miniflare({
  modules: true,
  compatibilityDate: config.compatibility_date,
  script: stripTypeScriptTypes(code),
  outboundService: async (request) => {
    originHits.push([request.method, request.url]);
    if (request.method === 'POST') {
      return new Response(request.body, {
        status: 202,
        headers: { 'x-origin-marker': request.headers.get('x-test-marker') }
      });
    }
    const url = new URL(request.url);
    const file = path.resolve(root, '.' + decodeURIComponent(url.pathname));
    if (!file.startsWith(root) || request.method !== 'GET') return new Response(null, { status: 404 });
    try {
      return new Response(await readFile(file), {
        headers: { 'Content-Type': mime[path.extname(file)] || 'application/octet-stream' }
      });
    } catch {
      return new Response(null, { status: 404 });
    }
  }
});
const dispatch = (url, init) => worker.dispatchFetch(url, { ...init, redirect: 'manual' });
const query =
  '?utm_source=strava&utm_medium=social&utm_campaign=winter_ride&utm_content=club&utm_term=running&extra=a%2Fb+z&extra=two';
const fragment = '#science';
let browser, server;
try {
  const cases = [
    ['fr', 'fr'],
    ['fr-FR', 'fr'],
    ['fr-CA,en;q=0.9', 'fr'],
    ['FR-ch', 'fr'],
    ['en-GB,fr;q=0.8', 'en'],
    ['de,fr;q=0.9', 'en'],
    ['ja', 'en'],
    ['fr;q=0.3,en;q=0.9', 'en'],
    ['en;q=0.3,fr;q=0.9', 'fr'],
    ['fr;q=0.5,en;q=0.5', 'fr'],
    ['en;q=0.5,fr;q=0.5', 'en'],
    ['fr;q=0', 'en'],
    ['frank', 'en'],
    ['*', 'en'],
    ['???', 'en'],
    ['', 'en'],
    [null, 'en']
  ];
  for (const [header, lang] of cases) {
    // Contradict the language with a country hint to verify that it has no effect.
    const headers = { 'CF-IPCountry': lang === 'fr' ? 'US' : 'FR' };
    if (header !== null) headers['Accept-Language'] = header;
    const response = await dispatch(site + '/' + query, { headers });
    assert.equal(response.status, 302);
    assert.equal(
      response.headers.get('location'),
      site + (lang === 'fr' ? '/index.html' : '/index-en.html') + query
    );
    assert.equal(response.headers.get('cache-control'), 'private, no-store');
    assert.equal(response.headers.get('vary'), 'Accept-Language');
    assert.equal(response.headers.get('set-cookie'), null);
    assert.equal(await response.text(), '');
  }
  assert.equal((await dispatch(site + '/', { method: 'HEAD' })).status, 302);
  assert.equal(originHits.length, 0);
  console.log(
    'PASS 17 language preferences and HEAD, temporary redirect, query unchanged, no origin request, cookie or cached variant'
  );

  for (const [method, url] of [
    ['GET', site + '/index.html' + query],
    ['GET', site + '/index-en.html'],
    ['GET', site + '/demo-login-en.html'],
    ['GET', site + '/privacy.html'],
    ['GET', site + '/oauth/garmin/callback/?code=fixture'],
    ['POST', site + '/'],
    ['GET', 'https://www.rockso.app/'],
    ['GET', 'https://coach.rockso.app/']
  ]) {
    const count = originHits.length;
    const response = await dispatch(url, {
      method,
      headers: { 'Accept-Language': 'fr', 'x-test-marker': 'fixture' },
      body: method === 'POST' ? 'original-body' : undefined
    });
    assert.deepEqual(originHits.slice(count), [[method, url]]);
    assert.equal(response.headers.get('location'), null);
    if (method === 'POST') {
      assert.equal(response.status, 202);
      assert.equal(response.headers.get('x-origin-marker'), 'fixture');
      assert.equal(await response.text(), 'original-body');
    } else {
      await response.arrayBuffer();
    }
  }
  console.log('PASS 8 passthrough cases including language URLs, OAuth, POST and other hostnames');

  const landing = '/' + query + fragment;
  server = http.createServer(async (req, res) => {
    try {
      const response = await dispatch(site + req.url, { method: req.method, headers: req.headers });
      const headers = Object.fromEntries(response.headers);
      if (headers.location)
        headers.location = new URL(headers.location).pathname + new URL(headers.location).search;
      res.writeHead(response.status, headers);
      res.end(Buffer.from(await response.arrayBuffer()));
    } catch {
      res.writeHead(500).end();
    }
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const local = 'http://127.0.0.1:' + server.address().port;
  browser = await chromium.launch({
    headless: true,
    ...(process.env.ROCKSO_BROWSER_PATH ? { executablePath: process.env.ROCKSO_BROWSER_PATH } : {})
  });
  for (const [locale, lang, js] of [
    ['de-DE', 'en', true],
    ['fr-CA', 'fr', true],
    ['en-GB', 'en', false],
    ['fr-BE', 'fr', false]
  ]) {
    const context = await browser.newContext({ locale, javaScriptEnabled: js, serviceWorkers: 'block' });
    const referrer = 'http://strava.test/';
    const analyticsRequests = [];
    await context.route('**/*', async (route) => {
      const url = new URL(route.request().url());
      if (url.origin === local) return route.continue();
      if (url.href === referrer)
        return route.fulfill({
          contentType: 'text/html',
          body: '<a href="' + local + landing + '">Rockso</a>'
        });
      if (/posthog\.com$|supabase\.co$/.test(url.hostname)) analyticsRequests.push(url.hostname);
      return route.abort();
    });
    if (js)
      await context.addInitScript(
        ({ key, local }) => {
          if (location.origin === local) sessionStorage.setItem(key, 'enabled');
        },
        { key: TEST_KEY, local }
      );
    const page = await context.newPage();
    const navigation = [];
    page.on('response', (response) => {
      if (response.request().isNavigationRequest() && response.url().startsWith(local + '/'))
        navigation.push(response.status());
    });
    const routePath = lang === 'fr' ? '/index.html' : '/index-en.html';
    await page.goto(referrer);
    await page.getByRole('link', { name: 'Rockso' }).click();
    await page.waitForURL(local + routePath + query + fragment);
    assert.deepEqual(navigation, [302, 200]);
    assert.equal(await page.getAttribute('html', 'lang'), lang);
    assert.equal(await page.evaluate(() => document.referrer), referrer);
    assert.equal(await page.getAttribute('link[rel=canonical]', 'href'), site + routePath);
    for (const [locale, path] of [
      ['fr', '/index.html'],
      ['en', '/index-en.html'],
      ['x-default', '/']
    ]) {
      assert.equal(await page.getAttribute('link[hreflang="' + locale + '"]', 'href'), site + path);
    }
    if (js) {
      const events = () =>
        page.evaluate(() =>
          window.RocksoAnalytics.getTestEvents().filter((e) => e.event === 'landing_page_viewed')
        );
      assert.deepEqual(await events(), []);
      assert.deepEqual(await page.evaluate(() => Object.keys(localStorage)), []);
      const reject = lang === 'fr' ? 'Tout refuser' : 'Reject all';
      await page.getByRole('button', { name: reject, exact: true }).click();
      const refusal = await page.evaluate((key) => localStorage.getItem(key), CONSENT_KEY);
      const target = lang === 'fr' ? '/index-en.html' : '/index.html';
      await page.locator('a.lang-switch').click();
      await page.waitForURL((url) => url.pathname === target);
      assert.equal(await page.getAttribute('html', 'lang'), lang === 'fr' ? 'en' : 'fr');
      assert.equal(new URL(page.url()).searchParams.get('utm_campaign'), 'winter_ride');
      assert.equal(await page.evaluate((key) => localStorage.getItem(key), CONSENT_KEY), refusal);
      assert.deepEqual(await events(), []);
      await page.goto(local + landing);
      await page.evaluate(() => window.RocksoAnalytics.openPreferences());
      await page
        .getByRole('button', { name: lang === 'fr' ? 'Tout accepter' : 'Accept all', exact: true })
        .click();
      const consent = await page.evaluate((key) => localStorage.getItem(key), CONSENT_KEY);
      await page.goto(local + landing);
      await page.waitForFunction(() =>
        window.RocksoAnalytics?.getTestEvents().some((e) => e.event === 'landing_page_viewed')
      );
      const views = await events();
      assert.equal(views.length, 1);
      assert.equal(views[0].properties.page_id, 'home_' + lang);
      assert.equal(views[0].properties.language, lang);
      for (const [key, val] of new URLSearchParams(query))
        if (key.startsWith('utm_')) assert.equal(views[0].properties[key], val);
      assert.equal(await page.evaluate((key) => localStorage.getItem(key), CONSENT_KEY), consent);
    }
    assert.deepEqual(await context.cookies(), []);
    assert.deepEqual(analyticsRequests, []);
    await context.close();
    console.log(
      'PASS Chromium',
      locale,
      '→',
      lang,
      js ? 'manual choice, consent, one attributed page view' : 'JavaScript disabled',
      '+ referrer, fragment and SEO'
    );
  }
} finally {
  await browser?.close();
  if (server) await new Promise((resolve) => server.close(resolve));
  await worker.dispose();
}

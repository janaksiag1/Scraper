import puppeteer from 'puppeteer-core';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PERSISTENT_PROFILE_DIR = path.join(__dirname, 'data', 'chrome_profile');

const CHROME_PATHS = [
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/Applications/Chromium.app/Contents/MacOS/Chromium',
  process.env.CHROME_PATH,
].filter(Boolean);

function findChromeExecutable() {
  for (const p of CHROME_PATHS) {
    if (p && fs.existsSync(p)) return p;
  }
  return null;
}

class ZaraBrowserWorker {
  constructor() {
    this.browser = null;
    this.page = null;
    this.ready = false;
    this.isExternalBrowser = false;
    this.initializing = null;
    this.lastActivityAt = 0;
  }

  async ensureReady(log = console.log) {
    if (this.ready && this.page && !this.page.isClosed()) {
      return true;
    }
    if (this.initializing) {
      return this.initializing;
    }

    this.initializing = (async () => {
      // 1. Try connecting to user's real Chrome on remote debugging port 9222
      try {
        const debugUrl = process.env.CHROME_DEBUG_URL || 'http://127.0.0.1:9222';
        this.browser = await puppeteer.connect({ browserURL: debugUrl, defaultViewport: null });
        this.isExternalBrowser = true;
        const pages = await this.browser.pages();
        const zaraPage = pages.find((p) => p.url().includes('zara.com/ae/'));
        if (zaraPage) {
          this.page = zaraPage;
          log('[BrowserWorker] Connected to your existing Chrome Zara.ae tab!');
        } else {
          this.page = await this.browser.newPage();
          await this.page.goto('https://www.zara.com/ae/en/', { waitUntil: 'domcontentloaded', timeout: 25000 });
          await new Promise((r) => setTimeout(r, 3000));
          log('[BrowserWorker] Connected to your real Chrome and opened Zara.ae tab.');
        }
        this.ready = true;
        this.lastActivityAt = Date.now();
        return true;
      } catch {
        // Port 9222 not open; fall back to persistent Chrome profile
        this.browser = null;
        this.isExternalBrowser = false;
      }

      const executablePath = findChromeExecutable();
      if (!executablePath) {
        log('[BrowserWorker] Google Chrome not found on this machine.');
        return false;
      }

      try {
        fs.mkdirSync(PERSISTENT_PROFILE_DIR, { recursive: true });
        log('[BrowserWorker] Launching Zara UAE Chrome session with persistent profile...');
        this.browser = await puppeteer.launch({
          executablePath,
          headless: 'new',
          userDataDir: PERSISTENT_PROFILE_DIR,
          ignoreDefaultArgs: ['--enable-automation'],
          args: [
            '--no-sandbox',
            '--disable-setuid-sandbox',
            '--disable-blink-features=AutomationControlled',
          ],
        });

        this.page = await this.browser.newPage();
        await this.page.evaluateOnNewDocument(() => {
          Object.defineProperty(navigator, 'webdriver', { get: () => undefined });
        });

        await this.page.goto(
          'https://www.zara.com/ae/en/double-faced-100-wool-coat-p08491307.html?v1=595679474&v2=2729445',
          { waitUntil: 'domcontentloaded', timeout: 30000 }
        );

        await new Promise((r) => setTimeout(r, 2000));
        await this.page.mouse.move(320, 240);
        await this.page.mouse.move(540, 410, { steps: 8 });
        await this.page.evaluate(() => window.scrollBy(0, 150));
        await new Promise((r) => setTimeout(r, 3500));

        this.ready = true;
        this.lastActivityAt = Date.now();
        log('[BrowserWorker] Zara UAE session active.');
        return true;
      } catch (err) {
        log(`[BrowserWorker] Failed to initialize Chrome session: ${err.message}`);
        await this.close();
        return false;
      } finally {
        this.initializing = null;
      }
    })();

    return this.initializing;
  }

  async checkProductStoreAvailability(productId, storeIds, log = console.log) {
    const ok = await this.ensureReady(log);
    if (!ok || !this.page) {
      return { ok: false, error: 'Browser session unavailable', byStore: {} };
    }

    const qsStoreParams = storeIds.map((id) => `physicalStoreIds=${encodeURIComponent(id)}`).join('&');
    const url = `https://www.zara.com/ae/en/store-product-availability?productId=${encodeURIComponent(
      productId
    )}&${qsStoreParams}&ajax=true`;

    try {
      const result = await this.page.evaluate(async (targetUrl) => {
        const res = await fetch(targetUrl, {
          method: 'GET',
          credentials: 'include',
          headers: { Accept: 'application/json, text/plain, */*' },
        });
        const text = await res.text();
        return { status: res.status, text };
      }, url);

      this.lastActivityAt = Date.now();

      if (result.status === 429 || result.status === 403) {
        log(
          `[IP-Guard] Akamai blocked automated branch check (HTTP ${result.status}) for product ${productId}. Pausing to protect IP.`
        );
        return { ok: false, rateLimited: true, error: `HTTP ${result.status}`, byStore: {} };
      }

      if (result.status !== 200) {
        return { ok: false, error: `HTTP ${result.status}`, byStore: {} };
      }

      const data = JSON.parse(result.text);
      return { ok: true, data };
    } catch (err) {
      return { ok: false, error: err.message, byStore: {} };
    }
  }

  async close() {
    this.ready = false;
    try {
      if (this.browser) {
        if (this.isExternalBrowser) {
          this.browser.disconnect();
        } else {
          await this.browser.close();
        }
      }
    } catch {
      // ignore close errors
    }
    this.browser = null;
    this.page = null;
  }
}

export const zaraBrowserWorker = new ZaraBrowserWorker();

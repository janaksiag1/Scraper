import { UAE_STORES, TOP_LEVEL_CATEGORIES, mapZaraCategoryName } from './stores.js';
import { loadInventorySnapshot, saveInventorySnapshot } from './firebase.js';
import { zaraBrowserWorker } from './zaraBrowserWorker.js';

const ZARA_STORE_CATALOG_ID = '11738'; // Zara UAE (/ae/en) Store ID
const ZARA_BASE_URL = 'https://www.zara.com/ae/en';
const STORE_AVAILABILITY_ENDPOINT = `${ZARA_BASE_URL}/store-product-availability`;

const DEFAULT_HEADERS = {
  'User-Agent':
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  Accept: 'application/json, text/plain, */*',
  'Accept-Language': 'en-AE,en-US;q=0.9,en;q=0.8',
  Referer: 'https://www.zara.com/ae/en/',
  Origin: 'https://www.zara.com',
  ...(process.env.ZARA_COOKIE ? { Cookie: process.env.ZARA_COOKIE } : {}),
};

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const randomDelay = (min = 400, max = 900) =>
  sleep(Math.floor(Math.random() * (max - min + 1)) + min);

async function fetchWithRetry(url, retries = 2, timeoutMs = 12000) {
  let lastError;
  for (let attempt = 0; attempt <= retries; attempt++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetch(url, {
        headers: DEFAULT_HEADERS,
        signal: controller.signal,
      });
      clearTimeout(timer);
      if (res.status === 429 || res.status >= 500) {
        throw new Error(`HTTP ${res.status}`);
      }
      if (!res.ok) {
        throw new Error(`HTTP ${res.status} (${res.statusText})`);
      }
      return await res.json();
    } catch (err) {
      clearTimeout(timer);
      lastError = err;
      if (attempt < retries) {
        await sleep(800 * Math.pow(2, attempt));
      }
    }
  }
  throw lastError;
}

export function extractCategoryIdFromInput(input) {
  const trimmed = String(input || '').trim();
  if (/^\d+$/.test(trimmed)) return trimmed;
  const match = trimmed.match(/-l(\d+)\.html/i) || trimmed.match(/category\/(\d+)/i);
  return match ? match[1] : null;
}

function flattenCategoryTree(nodes = [], parentSection = '', collected = []) {
  for (const node of nodes) {
    const section = node.sectionName || parentSection || node.name || '';
    const isProductView = node.layout === 'products-category-view';
    const isRelevant = !node.isRedirected && !node.irrelevant && !node.attributes?.isDivider;
    const isViewAll = /view all|see all|ver todo/i.test(node.name || '');

    if (node.id && isProductView && isRelevant && !isViewAll) {
      collected.push({
        id: String(node.id),
        name: node.name || 'Collection',
        sectionName: section,
        mappedCategory: mapZaraCategoryName(section, node.name),
      });
    }
    if (Array.isArray(node.subcategories) && node.subcategories.length > 0) {
      flattenCategoryTree(node.subcategories, section, collected);
    }
  }
  return collected;
}

function selectAllProductCategories(allCategories) {
  const seen = new Set();
  const result = [];
  for (const cat of allCategories) {
    if (!seen.has(cat.id)) {
      seen.add(cat.id);
      result.push(cat);
    }
  }
  return result;
}

export async function fetchCategoryTree(autoDiscover = true, customCategories = []) {
  const categories = [];
  let liveTreeSuccess = false;

  if (autoDiscover) {
    const data = await fetchWithRetry(`${ZARA_BASE_URL}/categories?ajax=true`, 2, 15000);
    const tree = data?.categories || [];
    flattenCategoryTree(tree, '', categories);
    if (categories.length > 0) {
      liveTreeSuccess = true;
    }
  }

  for (const custom of customCategories) {
    const id = extractCategoryIdFromInput(custom.urlOrId || custom.id);
    if (id && !categories.some((c) => c.id === id)) {
      categories.push({
        id,
        name: custom.label || `Custom #${id}`,
        sectionName: custom.category || 'Woman',
        mappedCategory: custom.category || 'Woman',
        isCustom: true,
      });
    }
  }

  return { categories, liveTreeSuccess };
}

function buildZaraStaticImageUrl(media) {
  if (!media) return null;
  let url = media.extraInfo?.deliveryUrl || media.url || null;
  if (!url && media.path && media.name) {
    const ts = media.timestamp || Date.now();
    const cleanPath = media.path.startsWith('/') ? media.path : `/${media.path}`;
    const trimmedPath = cleanPath.replace(/\/+$/, '');
    url = `https://static.zara.net${trimmedPath}/${media.name}/${media.name}.jpg?ts=${ts}`;
  }
  if (!url) return null;
  url = url.replace(/[&?]w=\{width\}/g, '').replace(/\{width\}/g, '850');
  // Fix accidental double slash in assets/public/...//filename.jpg
  url = url.replace(/(assets\/public\/[a-f0-9/]+)\/\/([^/?]+)/i, '$1/$2/$2');
  if (!url.startsWith('http')) {
    url = `https://static.zara.net${url.startsWith('/') ? '' : '/'}${url}`;
  }
  return url;
}

function mapZaraStockState(rawAvailability) {
  const normalized = String(rawAvailability || '').toLowerCase();
  if (normalized.includes('in_stock') || normalized === 'available') return 'IN_STOCK';
  if (normalized.includes('low') || normalized.includes('few')) return 'LOW_STOCK';
  return 'OUT_OF_STOCK';
}

export async function fetchCategoryProducts(cat) {
  const data = await fetchWithRetry(`${ZARA_BASE_URL}/category/${cat.id}/products?ajax=true`, 2, 12000);
  const items = [];
  const groups = data?.productGroups || [];

  for (const group of groups) {
    for (const el of group?.elements || []) {
      for (const comp of el?.commercialComponents || []) {
        if (!comp?.id || !comp?.name) continue;
        const colorObj = comp?.detail?.colors?.[0] || {};
        const colorCode = colorObj?.id || comp?.colorInfo?.mainColorHexCode || '000';
        const rawXmedia = colorObj?.xmedia || comp?.xmedia || [];
        const imageMediaList = rawXmedia.filter((m) => {
          if (!m) return false;
          if (m.type && m.type !== 'image') return false;
          const u = m.extraInfo?.deliveryUrl || m.url || '';
          return !/\.m3u8|\.mp4/i.test(u);
        });
        if (colorObj?.pdpMedia && colorObj.pdpMedia.type === 'image') {
          imageMediaList.push(colorObj.pdpMedia);
        }

        const primaryImg = buildZaraStaticImageUrl(imageMediaList[0]);
        if (!primaryImg) continue; // Only include products with real Zara images
        const secondaryImg = buildZaraStaticImageUrl(imageMediaList[1]) || primaryImg;

        const priceCents = comp?.price || colorObj?.price || 0;
        const priceAed = priceCents > 500 ? Math.round(priceCents / 100) : priceCents;

        const reference =
          comp?.detail?.displayReference ||
          comp?.detail?.reference ||
          comp?.reference ||
          `${String(comp.id).slice(0, 4)}/${String(comp.id).slice(4, 7)}`;

        const seoKeyword = comp?.seo?.keyword || 'product';
        const seoProductId = comp?.seo?.seoProductId || String(reference).replace(/[^a-zA-Z0-9]/g, '');
        const overallStatus = mapZaraStockState(comp?.availability || colorObj?.availability);

        const mappedCat = mapZaraCategoryName(comp?.sectionName || cat.sectionName, `${cat.name} ${comp?.familyName || ''} ${comp?.name}`);

        const availableColors = (comp?.detail?.colors || []).map((c) => {
          const firstImg = (c.xmedia || []).find((m) => {
            if (!m || (m.type && m.type !== 'image')) return false;
            const u = m.extraInfo?.deliveryUrl || m.url || '';
            return !/\.m3u8|\.mp4/i.test(u);
          });
          return {
            id: String(c.id || ''),
            name: c.name || 'Standard',
            hex: c.hexCode || c.colorHex || null,
            imageUrl: buildZaraStaticImageUrl(firstImg || c.pdpMedia) || primaryImg,
          };
        });

        items.push({
          productId: String(comp.id),
          reference,
          name: comp.name,
          description: comp.description || '',
          category: mappedCat,
          subCategory: comp?.familyName || cat.name || 'Collection',
          familyName: comp?.familyName || '',
          subfamilyName: comp?.subfamilyName || '',
          color: colorObj?.name || 'Standard',
          colorCode: String(colorCode),
          colors: availableColors,
          tags: Array.isArray(comp?.tagTypes) ? comp.tagTypes : [],
          priceAed: priceAed || 0,
          imageUrl: primaryImg,
          secondaryImageUrl: secondaryImg,
          zaraUrl: `${ZARA_BASE_URL}/${seoKeyword}-p${seoProductId}.html`,
          liveCatalogStatus: overallStatus,
          lastSyncedAt: new Date().toISOString(),
        });
      }
    }
  }

  return items;
}

function computeOverallStatus(sizesMap) {
  const vals = Object.values(sizesMap || {});
  if (vals.includes('IN_STOCK')) return 'IN_STOCK';
  if (vals.includes('LOW_STOCK')) return 'LOW_STOCK';
  return 'OUT_OF_STOCK';
}

function parseStoreAvailabilityResponse(data, storeIds) {
  const byStore = {};
  for (const sId of storeIds) {
    byStore[String(sId)] = {
      overallStatus: 'OUT_OF_STOCK',
      sizes: {},
      sizeQuantities: {},
      totalQty: 0,
      stockScope: 'PHYSICAL_STORE_LIVE',
    };
  }

  const entries = data?.sizesAvailableAndLocationsByPhysicalStores || [];
  for (const entry of entries) {
    const sId = String(entry.physicalStoreId || entry.storeId || entry.id || '');
    if (!sId) continue;
    const sizes = {};
    const sizeQuantities = {};
    let totalQty = 0;

    const rawSizes = entry.sizesAvailability || entry.sizes || entry.availableSizes || entry.skus || [];
    for (const sz of rawSizes) {
      const sizeLabel = sz.size || sz.sizeName || sz.name || String(sz.sizeId || 'One Size');
      if (typeof sz.stock === 'number') {
        sizeQuantities[sizeLabel] = sz.stock;
        totalQty += sz.stock;
        sizes[sizeLabel] = sz.stock >= 2 ? 'IN_STOCK' : sz.stock === 1 ? 'LOW_STOCK' : 'OUT_OF_STOCK';
      } else {
        const rawAvail = sz.availability || sz.stock || (sz.inStock === false ? 'out_of_stock' : 'in_stock');
        sizes[sizeLabel] = mapZaraStockState(rawAvail);
      }
    }

    byStore[sId] = {
      overallStatus: computeOverallStatus(sizes),
      sizes,
      sizeQuantities,
      totalQty,
      stockScope: 'PHYSICAL_STORE_LIVE',
    };
  }
  return byStore;
}

export async function fetchStoreProductAvailability(productId, storeIds, log = console.log) {
  const qsStoreParams = storeIds.map((id) => `physicalStoreIds=${encodeURIComponent(id)}`).join('&');
  const targetUrl = `${STORE_AVAILABILITY_ENDPOINT}?productId=${encodeURIComponent(productId)}&${qsStoreParams}&ajax=true`;

  const unlockerBase = process.env.ZARA_WEB_UNLOCKER_URL;
  if (unlockerBase) {
    try {
      const data = await fetchWithRetry(`${unlockerBase}${encodeURIComponent(targetUrl)}`, 1, 30000);
      const byStore = parseStoreAvailabilityResponse(data, storeIds);
      return { ok: true, byStore, raw: data };
    } catch (err) {
      log(`[WebUnlocker] Store availability failed for ${productId}: ${err.message}`);
    }
  }

  const res = await zaraBrowserWorker.checkProductStoreAvailability(productId, storeIds, log);
  if (!res.ok) {
    return { ok: false, rateLimited: res.rateLimited, error: res.error, byStore: {} };
  }
  const byStore = parseStoreAvailabilityResponse(res.data, storeIds);
  return { ok: true, byStore, raw: res.data };
}

export async function fetchPhysicalStoreAvailability(storeIds, productIds, log = console.log) {
  const availabilityByProductAndStore = {};
  if (!productIds || productIds.length === 0) return availabilityByProductAndStore;

  const ready = await zaraBrowserWorker.ensureReady(log);
  if (!ready) {
    log('[Scraper] Browser worker unavailable; skipping per-mall checks.');
    return availabilityByProductAndStore;
  }

  for (let i = 0; i < productIds.length; i++) {
    const productId = productIds[i];
    const res = await fetchStoreProductAvailability(productId, storeIds, log);
    if (res.rateLimited) {
      log(`[IP-Guard] Stopping mall batch checks at ${i}/${productIds.length} to prevent IP block.`);
      break;
    }
    if (res.ok) {
      availabilityByProductAndStore[productId] = res.byStore;
    }
    // Polite 1.2s–2.0s delay between store availability requests to prevent IP blocking
    if (i < productIds.length - 1) {
      await randomDelay(1200, 2000);
    }
  }

  return availabilityByProductAndStore;
}

export async function runFullSync({
  storeIds = ['13521', '3488'],
  autoDiscover = true,
  customCategories = [],
  previousProducts = [],
  onProgress = () => {},
  onLog = () => {},
  syncType = 'Live Zara UAE Sync',
} = {}) {
  const startedAt = Date.now();
  const log = (msg) => {
    console.log(msg);
    try {
      onLog(msg);
    } catch {
      // ignore
    }
  };
  const emit = (payload) => {
    try {
      onProgress({
        ...payload,
        elapsedMs: Date.now() - startedAt,
      });
    } catch {
      // ignore listener errors
    }
  };

  log('[Sync] Fetching Zara UAE master category tree...');

  emit({
    status: 'running',
    phase: 'discovering',
    percent: 5,
    message: 'Fetching live Zara UAE category tree (zara.com/ae/en/categories?ajax=true)...',
    itemsChecked: 0,
    totalItems: 0,
    inStockCount: 0,
    lowStockCount: 0,
    outOfStockCount: 0,
    etaSeconds: 900,
  });

  const { categories } = await fetchCategoryTree(autoDiscover, customCategories);
  const targetCats = selectAllProductCategories(categories);
  log(`[Sync] Discovered ${targetCats.length} Zara UAE product categories.`);

  if (targetCats.length === 0) {
    throw new Error('No Zara UAE categories discovered. Check network access to zara.com/ae/en.');
  }

  const productMap = new Map();
  let inStockLive = 0;
  let lowStockLive = 0;
  let outOfStockLive = 0;
  let completedCats = 0;
  let rateLimitHits = 0;

  // Polite concurrency (3) + jittered delay to avoid IP blocking
  const CONCURRENCY = 3;
  for (let i = 0; i < targetCats.length; i += CONCURRENCY) {
    const chunk = targetCats.slice(i, i + CONCURRENCY);
    await Promise.all(
      chunk.map(async (cat) => {
        try {
          const items = await fetchCategoryProducts(cat);
          for (const item of items) {
            const dedupeKey = `${item.productId}_${item.colorCode}`;
            if (!productMap.has(dedupeKey)) {
              productMap.set(dedupeKey, item);
              if (item.liveCatalogStatus === 'IN_STOCK') inStockLive++;
              else if (item.liveCatalogStatus === 'LOW_STOCK') lowStockLive++;
              else outOfStockLive++;
            }
          }
        } catch (err) {
          if (String(err.message).includes('429') || String(err.message).includes('403')) {
            rateLimitHits++;
            log(`[IP-Guard] Rate limit signal on category ${cat.id} (${err.message}). Cooling down...`);
          } else {
            log(`[Scraper] Skipped category ${cat.id} (${cat.name}): ${err.message}`);
          }
        } finally {
          completedCats++;
        }
      })
    );

    if (rateLimitHits >= 3) {
      log('[IP-Guard] Multiple rate-limit signals detected. Pausing 8s to protect IP...');
      await sleep(8000);
      rateLimitHits = 0;
    }

    const lastCat = chunk[chunk.length - 1];
    const msg = `Crawling ${lastCat.mappedCategory} → ${lastCat.name} (${completedCats}/${targetCats.length} categories, ${productMap.size} unique products)`;
    if (completedCats % 15 === 0 || completedCats === targetCats.length) {
      log(`[Crawl] ${msg}`);
    }
    const elapsedSoFar = Date.now() - startedAt;
    const avgMsPerCat = completedCats > 0 ? elapsedSoFar / completedCats : 1050;
    const dynamicEtaSec = Math.max(5, Math.round(((targetCats.length - completedCats) * avgMsPerCat) / 1000));

    emit({
      status: 'running',
      phase: 'crawling',
      percent: Math.min(82, 8 + Math.round((completedCats / targetCats.length) * 74)),
      message: `${msg}...`,
      itemsChecked: productMap.size,
      totalItems: productMap.size,
      inStockCount: inStockLive,
      lowStockCount: lowStockLive,
      outOfStockCount: outOfStockLive,
      etaSeconds: dynamicEtaSec,
    });

    await randomDelay(350, 650);
  }

  let deduplicatedProducts = Array.from(productMap.values());
  if (deduplicatedProducts.length === 0) {
    throw new Error('Live Zara UAE scrape returned 0 products.');
  }

  emit({
    status: 'running',
    phase: 'checking_stores',
    percent: 82,
    message: `Checking physical store availability for ${deduplicatedProducts.length} real Zara UAE items...`,
    itemsChecked: deduplicatedProducts.length,
    totalItems: deduplicatedProducts.length,
    inStockCount: inStockLive,
    lowStockCount: lowStockLive,
    outOfStockCount: outOfStockLive,
    etaSeconds: 3,
  });

  const productIds = deduplicatedProducts.map((p) => p.productId);
  const prevMap = new Map(previousProducts.map((p) => [`${p.productId}_${p.colorCode}`, p]));
  log(`[StoreCheck] Checking automatic mall-by-mall availability for top 25 items (polite 1.2s–2s delay)...`);
  const availability = await fetchPhysicalStoreAvailability(
    storeIds,
    productIds.slice(0, 25),
    log
  );

  const primaryStoreId = storeIds[0] || '13521';
  let finalInStock = 0;
  let finalLowStock = 0;
  let finalOutOfStock = 0;

  deduplicatedProducts = deduplicatedProducts.map((item) => {
    const key = `${item.productId}_${item.colorCode}`;
    const prev = prevMap.get(key);
    const storeStock = { ...(prev?.storeStock || {}) };

    for (const sId of UAE_STORES.map((s) => s.storeId)) {
      const fresh = availability[item.productId]?.[sId];
      if (fresh) {
        const wasOut = prev?.storeStock?.[sId]?.overallStatus === 'OUT_OF_STOCK';
        const isNowAvail = fresh.overallStatus === 'IN_STOCK' || fresh.overallStatus === 'LOW_STOCK';
        storeStock[sId] = {
          ...fresh,
          stockScope: 'PHYSICAL_STORE_LIVE',
          restockedToday: Boolean(wasOut && isNowAvail),
        };
      } else {
        const overall = item.liveCatalogStatus || 'OUT_OF_STOCK';
        const wasOut = prev?.storeStock?.[sId]?.overallStatus === 'OUT_OF_STOCK';
        const isNowAvail = overall === 'IN_STOCK' || overall === 'LOW_STOCK';
        storeStock[sId] = {
          overallStatus: overall,
          sizes: {},
          stockScope: 'UAE_CATALOG_LIVE',
          restockedToday: Boolean(wasOut && isNowAvail),
        };
      }
    }

    const st = storeStock[primaryStoreId]?.overallStatus || 'OUT_OF_STOCK';
    if (st === 'IN_STOCK') finalInStock++;
    else if (st === 'LOW_STOCK') finalLowStock++;
    else finalOutOfStock++;

    return {
      ...item,
      storeStock,
    };
  });

  emit({
    status: 'running',
    phase: 'saving',
    percent: 95,
    message: `Saving ${deduplicatedProducts.length} real products to Firebase Firestore...`,
    itemsChecked: deduplicatedProducts.length,
    totalItems: deduplicatedProducts.length,
    inStockCount: finalInStock,
    lowStockCount: finalLowStock,
    outOfStockCount: finalOutOfStock,
    etaSeconds: 1,
  });

  const snapshot = {
    lastSyncedAt: new Date().toISOString(),
    syncType,
    syncSource: 'LIVE_ZARA_AE',
    syncedStoreIds: storeIds,
    products: deduplicatedProducts,
  };

  const persistenceResult = await saveInventorySnapshot(snapshot);

  emit({
    status: 'completed',
    phase: 'done',
    percent: 100,
    message: `Live sync complete (${deduplicatedProducts.length} real Zara UAE products)`,
    itemsChecked: deduplicatedProducts.length,
    totalItems: deduplicatedProducts.length,
    inStockCount: finalInStock,
    lowStockCount: finalLowStock,
    outOfStockCount: finalOutOfStock,
    etaSeconds: 0,
    syncSource: 'LIVE_ZARA_AE',
    persistenceResult,
    lastSyncedAt: snapshot.lastSyncedAt,
  });

  return snapshot;
}

if (process.argv.includes('--cli')) {
  (async () => {
    console.log('[Zara UAE Cron] Starting live Zara UAE inventory sync...');
    const existing = await loadInventorySnapshot();
    const flagshipIds = UAE_STORES.filter((s) => s.isFlagship).map((s) => s.storeId);
    const snapshot = await runFullSync({
      storeIds: flagshipIds,
      autoDiscover: true,
      previousProducts: existing?.products || [],
      syncType: 'Auto-Sync (08:00 AM GST)',
      onProgress: (ev) => {
        console.log(`[Sync ${ev.percent}%] ${ev.message}`);
      },
    });
    console.log(
      `[Zara UAE Cron] Completed at ${snapshot.lastSyncedAt}. Products: ${snapshot.products.length}, Source: ${snapshot.syncSource}`
    );
    process.exit(0);
  })().catch((err) => {
    console.error('[Zara UAE Cron] Fatal error:', err);
    process.exit(1);
  });
}

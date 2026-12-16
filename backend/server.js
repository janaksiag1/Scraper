import 'dotenv/config';
import express from 'express';
import cors from 'cors';
import { createRequire } from 'module';
import { UAE_STORES, TOP_LEVEL_CATEGORIES } from './stores.js';

const require = createRequire(import.meta.url);
const { RtcTokenBuilder, RtcRole } = require('agora-token');

const AGORA_APP_ID = process.env.AGORA_APP_ID || 'd8290b33fc7a491f9b67cad646e538a2';
const AGORA_APP_CERTIFICATE = process.env.AGORA_APP_CERTIFICATE || 'e385a96968ed4c1c8f0a18659a523d23';
import {
  FIREBASE_PROJECT_ID,
  initFirebase,
  loadInventorySnapshot,
  saveInventorySnapshot,
  loadCustomStores,
  saveCustomStores,
  loadCustomCategories,
  saveCustomCategories,
  loadZaraSession,
  saveZaraSession,
} from './firebase.js';
import { runFullSync, extractCategoryIdFromInput, fetchStoreProductAvailability } from './scraper.js';

const app = express();
const PORT = process.env.PORT || 4000;

app.use(cors());
app.use(express.json());

// In-memory state synced with Firestore / local JSON
let inventoryState = null;
let storesState = UAE_STORES;
let customCategoriesState = [];
let liveLogs = [];
const mallStockCache = new Map(); // productId -> { byStore, fetchedAt }
const MALL_CACHE_TTL_MS = 2 * 60 * 60 * 1000; // 2 hours cache to save Scrape.do credits

async function getCachedOrFetchMallStock(productId, uaeBranchIds) {
  const cached = mallStockCache.get(productId);
  if (cached && Date.now() - cached.fetchedAt < MALL_CACHE_TTL_MS) {
    addLog(`[Cache] Returning cached UAE mall stock for product ${productId} (0 Scrape.do credits used).`);
    return { ok: true, byStore: cached.byStore, fromCache: true };
  }
  const result = await fetchStoreProductAvailability(productId, uaeBranchIds, addLog);
  if (result.ok) {
    mallStockCache.set(productId, { byStore: result.byStore, fetchedAt: Date.now() });
  }
  return result;
}

function addLog(message) {
  const entry = {
    ts: new Date().toLocaleTimeString('en-GB', { hour12: false }),
    message: String(message),
  };
  liveLogs = [...liveLogs.slice(-119), entry];
  broadcastSyncProgress({ logs: liveLogs });
}
let syncProgress = {
  status: 'idle',
  phase: 'idle',
  percent: 0,
  message: 'Ready',
  itemsChecked: 0,
  totalItems: 0,
  inStockCount: 0,
  lowStockCount: 0,
  outOfStockCount: 0,
  etaSeconds: 0,
  lastSyncedAt: null,
};

const sseClients = new Set();

function broadcastSyncProgress(payload) {
  syncProgress = { ...syncProgress, ...payload };
  const data = `data: ${JSON.stringify(syncProgress)}\n\n`;
  for (const res of sseClients) {
    res.write(data);
  }
}

async function bootstrapData() {
  const fb = initFirebase();
  console.log(`[Server] Firebase Project: ${fb.projectId} (${fb.mode})`);

  const savedStores = await loadCustomStores();
  if (Array.isArray(savedStores) && savedStores.length > 0) {
    storesState = savedStores;
  }

  const savedCustomCats = await loadCustomCategories();
  if (Array.isArray(savedCustomCats)) {
    customCategoriesState = savedCustomCats;
  }

  const savedInventory = await loadInventorySnapshot();
  if (savedInventory && Array.isArray(savedInventory.products) && savedInventory.products.length > 0 && savedInventory.syncSource === 'LIVE_ZARA_AE') {
    inventoryState = savedInventory;
    syncProgress.lastSyncedAt = inventoryState.lastSyncedAt;
  } else {
    inventoryState = {
      lastSyncedAt: null,
      syncType: 'Live Zara UAE Sync',
      syncSource: 'LIVE_ZARA_AE',
      syncedStoreIds: ['13521', '3488'],
      products: [],
    };
    // Trigger initial live scrape from Zara UAE immediately on boot
    console.log('[Server] Running initial live Zara UAE catalog scrape...');
    addLog('[Server] Starting automatic live Zara UAE catalog scrape...');
    runFullSync({
      storeIds: ['13521', '3488'],
      autoDiscover: true,
      customCategories: customCategoriesState,
      previousProducts: [],
      syncType: 'Initial Live Zara UAE Sync',
      onLog: addLog,
      onProgress: (ev) => broadcastSyncProgress(ev),
    })
      .then((snapshot) => {
        inventoryState = snapshot;
        console.log(`[Server] Initial live scrape complete: ${snapshot.products.length} real products.`);
      })
      .catch((err) => {
        console.error('[Server] Initial live scrape error:', err.message);
        broadcastSyncProgress({ status: 'error', phase: 'error', message: err.message });
      });
  }
}

app.get('/api/logs', (req, res) => {
  res.json({ logs: liveLogs });
});

app.get('/api/sku-lookup', async (req, res) => {
  const q = String(req.query.sku || '').trim().toLowerCase();
  if (!q) {
    return res.status(400).json({ error: 'SKU or Product ID is required' });
  }

  const products = inventoryState?.products || [];
  const normalizedQ = q.replace(/[^a-z0-9]/g, '');
  const matched = products.find((p) => {
    const ref = String(p.reference || '').toLowerCase();
    const normRef = ref.replace(/[^a-z0-9]/g, '');
    const pid = String(p.productId || '').toLowerCase();
    return ref === q || normRef === normalizedQ || pid === q || ref.includes(q);
  });

  if (!matched) {
    // If numeric productId was entered directly even if not in catalog cache, still check store availability
    if (/^\d{6,12}$/.test(q)) {
      const uaeBranchIds = ['13521', '3488', '13861', '9044', '12190', '13670', '13701'];
      const branchRes = await getCachedOrFetchMallStock(q, uaeBranchIds);
      return res.json({
        foundInCatalog: false,
        product: { productId: q, reference: q, name: `Zara Product #${q}`, zaraUrl: `https://www.zara.com/ae/en/search?searchTerm=${q}` },
        byStore: branchRes.ok ? branchRes.byStore : { _blockedByAkamai: true },
      });
    }
    return res.status(404).json({ error: `No Zara UAE product found matching SKU "${req.query.sku}"` });
  }

  const uaeBranchIds = ['13521', '3488', '13861', '9044', '12190', '13670', '13701'];
  const branchRes = await getCachedOrFetchMallStock(matched.productId, uaeBranchIds);

  return res.json({
    foundInCatalog: true,
    product: matched,
    byStore: branchRes.ok ? branchRes.byStore : { _blockedByAkamai: true },
  });
});

app.get('/api/product-store-stock', async (req, res) => {
  const productId = String(req.query.productId || '').trim();
  if (!productId) {
    return res.status(400).json({ error: 'productId is required' });
  }

  const uaeBranchIds = ['13521', '3488', '13861', '9044', '12190', '13670', '13701'];
  addLog(`[LiveCheck] Checking real UAE mall availability across ${uaeBranchIds.length} verified stores for product ${productId}...`);
  const result = await getCachedOrFetchMallStock(productId, uaeBranchIds);
  if (!result.ok) {
    return res.status(502).json({
      error: `Could not fetch live mall stock (${result.error}).`,
    });
  }

  if (inventoryState?.products) {
    inventoryState.products = inventoryState.products.map((p) => {
      if (String(p.productId) !== productId) return p;
      return {
        ...p,
        storeStock: {
          ...(p.storeStock || {}),
          ...result.byStore,
        },
      };
    });
  }

  addLog(`[LiveCheck] Updated real mall stock for product ${productId}.`);
  res.json({
    productId,
    byStore: result.byStore,
  });
});

app.get('/api/health', (req, res) => {
  res.json({
    ok: true,
    firebaseProjectId: FIREBASE_PROJECT_ID,
    totalProducts: inventoryState?.products?.length || 0,
    lastSyncedAt: inventoryState?.lastSyncedAt || null,
  });
});

app.get('/api/agora/token', (req, res) => {
  const channel = String(req.query.channel || 'mallquik-dubai-desk').trim();
  const uid = Number(req.query.uid) || Math.floor(Math.random() * 900000) + 100000;
  const expirationTimeInSeconds = 3600;
  const currentTimestamp = Math.floor(Date.now() / 1000);
  const privilegeExpiredTs = currentTimestamp + expirationTimeInSeconds;

  try {
    const token = RtcTokenBuilder.buildTokenWithUid(
      AGORA_APP_ID,
      AGORA_APP_CERTIFICATE,
      channel,
      uid,
      RtcRole.PUBLISHER,
      privilegeExpiredTs,
      privilegeExpiredTs
    );
    res.json({
      appId: AGORA_APP_ID,
      token,
      channel,
      uid,
      expiresAt: privilegeExpiredTs,
    });
  } catch (err) {
    res.status(500).json({ error: `Agora token generation failed: ${err.message}` });
  }
});

// Call room lifecycle + real-time incoming callback ringing
const callRooms = new Map(); // room -> { state: 'idle'|'ringing'|'active'|'ended', callerLabel, reason, updatedAt }
const callSseClients = new Set();

function broadcastCallUpdate() {
  const ringing = [];
  const now = Date.now();
  for (const [room, info] of callRooms.entries()) {
    if (info.state === 'ringing' && now - info.updatedAt < 120000) {
      ringing.push({ room, ...info });
    }
  }
  const payload = `data: ${JSON.stringify({ ringing })}\n\n`;
  for (const res of callSseClients) {
    res.write(payload);
  }
}

app.get('/api/call/stream', (req, res) => {
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders();
  callSseClients.add(res);
  broadcastCallUpdate();
  req.on('close', () => callSseClients.delete(res));
});

app.get('/api/call/incoming', (req, res) => {
  const ringing = [];
  const now = Date.now();
  for (const [room, info] of callRooms.entries()) {
    if (info.state === 'ringing' && now - info.updatedAt < 120000) {
      ringing.push({ room, ...info });
    }
  }
  res.json({ ringing });
});

app.post('/api/call/start', (req, res) => {
  const room = String(req.body?.room || '').trim();
  if (room) {
    callRooms.set(room, { state: 'active', callerLabel: 'Host', updatedAt: Date.now() });
    broadcastCallUpdate();
  }
  res.json({ ok: true, room });
});

app.post('/api/call/ring', (req, res) => {
  const room = String(req.body?.room || '').trim();
  const callerLabel = String(req.body?.callerLabel || 'Customer').trim();
  if (room) {
    callRooms.set(room, { state: 'ringing', callerLabel, updatedAt: Date.now() });
    broadcastCallUpdate();
  }
  res.json({ ok: true, room, state: 'ringing' });
});

app.post('/api/call/accept', (req, res) => {
  const room = String(req.body?.room || '').trim();
  if (room) {
    callRooms.set(room, { state: 'active', callerLabel: 'Connected', updatedAt: Date.now() });
    broadcastCallUpdate();
  }
  res.json({ ok: true, room, state: 'active' });
});

app.post('/api/call/end', (req, res) => {
  const room = String(req.body?.room || '').trim();
  const reason = String(req.body?.reason || 'Call Ended').trim();
  if (room) {
    callRooms.set(room, { state: 'ended', reason, updatedAt: Date.now() });
    broadcastCallUpdate();
  }
  res.json({ ok: true, room, ended: true });
});

app.get('/api/call/status', (req, res) => {
  const room = String(req.query.room || '').trim();
  const info = callRooms.get(room);
  const isFresh = info && Date.now() - info.updatedAt < 10 * 60 * 1000;
  const state = isFresh ? info.state : 'idle';
  res.json({
    room,
    state,
    ended: state === 'ended',
    reason: info?.reason || 'Call Ended',
  });
});

app.get('/api/image-proxy', async (req, res) => {
  const targetUrl = String(req.query.url || '');
  if (!targetUrl.startsWith('https://static.zara.net/')) {
    return res.status(400).send('Invalid image URL');
  }
  try {
    const imgRes = await fetch(targetUrl, {
      headers: {
        'User-Agent':
          'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
        Referer: 'https://www.zara.com/',
        Accept: 'image/avif,image/webp,image/apng,image/*,*/*;q=0.8',
      },
    });
    if (!imgRes.ok) {
      return res.status(imgRes.status).send('Image unavailable');
    }
    res.setHeader('Content-Type', imgRes.headers.get('content-type') || 'image/jpeg');
    res.setHeader('Cache-Control', 'public, max-age=86400');
    const buf = Buffer.from(await imgRes.arrayBuffer());
    return res.send(buf);
  } catch {
    return res.status(502).send('Proxy error');
  }
});

app.get('/api/stores', (req, res) => {
  res.json({
    stores: storesState,
    defaultStoreId: '13521',
  });
});

app.put('/api/stores/:id', async (req, res) => {
  const { id } = req.params;
  const { storeId } = req.body;
  if (!storeId || !String(storeId).trim()) {
    return res.status(400).json({ error: 'Valid Zara storeId is required' });
  }

  const idx = storesState.findIndex((s) => s.id === id);
  if (idx === -1) {
    return res.status(404).json({ error: 'Store not found' });
  }

  const oldStoreId = storesState[idx].storeId;
  const newStoreId = String(storeId).trim();
  storesState[idx] = {
    ...storesState[idx],
    storeId: newStoreId,
    notes: 'Custom verified Store ID',
  };

  // Remap existing product stock keys if storeId changed
  if (oldStoreId !== newStoreId && inventoryState?.products) {
    inventoryState.products = inventoryState.products.map((p) => {
      const nextStock = { ...(p.storeStock || {}) };
      if (nextStock[oldStoreId] && !nextStock[newStoreId]) {
        nextStock[newStoreId] = nextStock[oldStoreId];
      }
      return { ...p, storeStock: nextStock };
    });
    await saveInventorySnapshot(inventoryState);
  }

  await saveCustomStores(storesState);
  res.json({ store: storesState[idx], stores: storesState });
});

app.get('/api/categories', (req, res) => {
  res.json({
    categories: TOP_LEVEL_CATEGORIES,
    customCategories: customCategoriesState,
  });
});

app.post('/api/categories/custom', async (req, res) => {
  const { urlOrId, label, category } = req.body;
  const extractedId = extractCategoryIdFromInput(urlOrId);
  if (!extractedId) {
    return res.status(400).json({
      error: 'Could not parse Zara Category ID. Paste a numeric ID or Zara URL ending in -l1234.html.',
    });
  }

  const entry = {
    id: extractedId,
    urlOrId: String(urlOrId).trim(),
    label: (label || `Collection #${extractedId}`).trim(),
    category: category || 'Woman',
    addedAt: new Date().toISOString(),
  };

  customCategoriesState = [
    entry,
    ...customCategoriesState.filter((c) => c.id !== extractedId),
  ];
  await saveCustomCategories(customCategoriesState);
  res.json({ customCategory: entry, customCategories: customCategoriesState });
});

app.get('/api/inventory', (req, res) => {
  const storeId = String(req.query.storeId || '13521');
  const products = inventoryState?.products || [];

  let inStock = 0;
  let lowStock = 0;
  let outOfStock = 0;
  let restockedToday = 0;

  for (const p of products) {
    const st = p.storeStock?.[storeId]?.overallStatus || p.liveCatalogStatus || 'OUT_OF_STOCK';
    if (st === 'IN_STOCK') inStock++;
    else if (st === 'LOW_STOCK') lowStock++;
    else outOfStock++;
    if (p.storeStock?.[storeId]?.restockedToday) restockedToday++;
  }

  res.json({
    storeId,
    lastSyncedAt: inventoryState?.lastSyncedAt || new Date().toISOString(),
    syncType: inventoryState?.syncType || 'Auto-Synced Today at 08:00 AM GST',
    syncSource: inventoryState?.syncSource || 'PRELOADED_UAE_MASTER',
    firebaseProjectId: FIREBASE_PROJECT_ID,
    kpis: {
      total: products.length,
      inStock,
      lowStock,
      outOfStock,
      restockedToday,
    },
    products,
  });
});

app.get('/api/sync-status', (req, res) => {
  res.json(syncProgress);
});

app.get('/api/sync-stream', (req, res) => {
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders();

  res.write(`data: ${JSON.stringify(syncProgress)}\n\n`);
  sseClients.add(res);

  req.on('close', () => {
    sseClients.delete(res);
  });
});

app.post('/api/sync-now', async (req, res) => {
  if (syncProgress.status === 'running') {
    return res.status(409).json({ error: 'A sync is already in progress', syncProgress });
  }

  const { scope = 'all', storeId = '13521', autoDiscover = true } = req.body || {};

  const targetStoreIds =
    scope === 'all'
      ? storesState.map((s) => s.storeId)
      : scope === 'flagships'
      ? Array.from(new Set(['13521', '3488', ...storesState.filter((s) => s.isFlagship).map((s) => s.storeId)]))
      : [String(storeId)];

  broadcastSyncProgress({
    status: 'running',
    phase: 'starting',
    percent: 2,
    message: 'Initializing full Zara UAE sync across all categories & stores...',
    itemsChecked: 0,
    totalItems: inventoryState?.products?.length || 0,
    inStockCount: 0,
    lowStockCount: 0,
    outOfStockCount: 0,
    etaSeconds: 8,
  });

  res.json({ started: true, targetStoreIds });

  // Run asynchronously so client receives live SSE / polling updates
  try {
    const snapshot = await runFullSync({
      storeIds: targetStoreIds,
      autoDiscover: true,
      customCategories: customCategoriesState,
      previousProducts: inventoryState?.products || [],
      syncType: `Manual Sync (${scope === 'flagships' ? 'All Flagship Stores' : 'Selected Store'})`,
      onLog: addLog,
      onProgress: (ev) => broadcastSyncProgress(ev),
    });
    inventoryState = snapshot;
  } catch (err) {
    broadcastSyncProgress({
      status: 'error',
      phase: 'error',
      message: err.message || 'Sync failed',
    });
  }
});

bootstrapData().then(() => {
  app.listen(PORT, () => {
    console.log(`[Zara UAE API] Running on http://localhost:${PORT}`);
  });
});

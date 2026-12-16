import admin from 'firebase-admin';
import fs from 'fs/promises';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATA_DIR = path.join(__dirname, 'data');
const LOCAL_INVENTORY_FILE = path.join(DATA_DIR, 'inventory.json');
const LOCAL_STORES_FILE = path.join(DATA_DIR, 'stores.json');
const LOCAL_CATEGORIES_FILE = path.join(DATA_DIR, 'custom_categories.json');
const LOCAL_SESSION_FILE = path.join(DATA_DIR, 'zara_session.json');

export const FIREBASE_PROJECT_ID = process.env.FIREBASE_PROJECT_ID || 'device-streaming-aaef6022';

let db = null;
let firebaseMode = 'local-json';

export function initFirebase() {
  if (db) return { db, mode: firebaseMode, projectId: FIREBASE_PROJECT_ID };

  try {
    if (!admin.apps.length) {
      const saJson = process.env.FIREBASE_SERVICE_ACCOUNT_JSON;
      if (saJson) {
        const credential = admin.credential.cert(JSON.parse(saJson));
        admin.initializeApp({
          credential,
          projectId: FIREBASE_PROJECT_ID,
        });
        firebaseMode = 'firestore-service-account';
      } else if (process.env.GOOGLE_APPLICATION_CREDENTIALS) {
        admin.initializeApp({
          credential: admin.credential.applicationDefault(),
          projectId: FIREBASE_PROJECT_ID,
        });
        firebaseMode = 'firestore-adc';
      } else {
        // Without explicit credentials, skip Firestore gRPC calls so saves never hang waiting on metadata
        firebaseMode = 'local-json';
        db = null;
        return { db: null, mode: firebaseMode, projectId: FIREBASE_PROJECT_ID };
      }
    }
    db = admin.firestore();
  } catch (err) {
    console.warn(`[Firebase] Falling back to local JSON storage (${err.message})`);
    firebaseMode = 'local-json';
    db = null;
  }

  return { db, mode: firebaseMode, projectId: FIREBASE_PROJECT_ID };
}

async function ensureDataDir() {
  await fs.mkdir(DATA_DIR, { recursive: true });
}

export async function saveInventorySnapshot(snapshot) {
  await ensureDataDir();
  await fs.writeFile(LOCAL_INVENTORY_FILE, JSON.stringify(snapshot), 'utf8');

  const { db: firestore, mode } = initFirebase();
  if (firestore && mode !== 'local-json') {
    try {
      // Chunk products (~150 per doc) so a 36,000-item sync uses ~240 Firestore writes (well within Spark's 20k/day free quota)
      const chunkSize = 150;
      const chunkCount = Math.ceil(snapshot.products.length / chunkSize);

      await firestore.collection('zara_uae_inventory').doc('latest_meta').set({
        lastSyncedAt: snapshot.lastSyncedAt,
        syncType: snapshot.syncType || 'Manual Sync',
        syncSource: snapshot.syncSource || 'LIVE_ZARA_AE',
        totalProducts: snapshot.products.length,
        chunkCount,
        projectId: FIREBASE_PROJECT_ID,
        updatedAt: new Date().toISOString(),
      });

      for (let i = 0; i < chunkCount; i++) {
        const items = snapshot.products.slice(i * chunkSize, (i + 1) * chunkSize);
        await firestore.collection('zara_uae_inventory').doc(`chunk_${i}`).set({
          chunkIndex: i,
          items,
          updatedAt: new Date().toISOString(),
        });
      }
      return { savedTo: 'firestore+local', projectId: FIREBASE_PROJECT_ID, chunks: chunkCount };
    } catch (err) {
      return { savedTo: 'local-json', projectId: FIREBASE_PROJECT_ID, warning: err.message };
    }
  }

  return { savedTo: 'local-json', projectId: FIREBASE_PROJECT_ID };
}

export async function loadInventorySnapshot() {
  const { db: firestore, mode } = initFirebase();

  if (firestore && mode !== 'local-json' && mode !== 'firestore-unauthenticated-fallback') {
    try {
      const metaDoc = await firestore.collection('zara_uae_inventory').doc('latest_meta').get();
      if (metaDoc.exists) {
        const snap = await firestore.collection('zara_uae_inventory').get();
        const products = [];
        snap.forEach((doc) => {
          if (doc.id !== 'latest_meta') {
            const d = doc.data();
            if (Array.isArray(d.items)) {
              products.push(...d.items);
            } else if (d.productId) {
              products.push(d);
            }
          }
        });
        if (products.length > 0) {
          return {
            ...metaDoc.data(),
            products,
            storageSource: 'firestore',
          };
        }
      }
    } catch (err) {
      console.warn(`[Firebase] Could not read Firestore, using local JSON: ${err.message}`);
    }
  }

  try {
    const raw = await fs.readFile(LOCAL_INVENTORY_FILE, 'utf8');
    return { ...JSON.parse(raw), storageSource: 'local-json' };
  } catch {
    return null;
  }
}

export async function saveCustomStores(stores) {
  await ensureDataDir();
  await fs.writeFile(LOCAL_STORES_FILE, JSON.stringify(stores, null, 2), 'utf8');
}

export async function loadCustomStores() {
  try {
    const raw = await fs.readFile(LOCAL_STORES_FILE, 'utf8');
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

export async function saveCustomCategories(categories) {
  await ensureDataDir();
  await fs.writeFile(LOCAL_CATEGORIES_FILE, JSON.stringify(categories, null, 2), 'utf8');
}

export async function loadCustomCategories() {
  try {
    const raw = await fs.readFile(LOCAL_CATEGORIES_FILE, 'utf8');
    return JSON.parse(raw);
  } catch {
    return [];
  }
}

export async function saveZaraSession(session) {
  await ensureDataDir();
  await fs.writeFile(LOCAL_SESSION_FILE, JSON.stringify(session, null, 2), 'utf8');
}

export async function loadZaraSession() {
  try {
    const raw = await fs.readFile(LOCAL_SESSION_FILE, 'utf8');
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

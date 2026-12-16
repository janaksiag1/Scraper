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
        // Initialize app with projectId; if no ADC exists, writes will catch and fall back to local JSON
        admin.initializeApp({ projectId: FIREBASE_PROJECT_ID });
        firebaseMode = 'firestore-unauthenticated-fallback';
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
  await fs.writeFile(LOCAL_INVENTORY_FILE, JSON.stringify(snapshot, null, 2), 'utf8');

  const { db: firestore, mode } = initFirebase();
  if (firestore && mode !== 'local-json') {
    try {
      const metaRef = firestore.collection('zara_uae_inventory').doc('latest_meta');
      await metaRef.set({
        lastSyncedAt: snapshot.lastSyncedAt,
        syncType: snapshot.syncType || 'Manual Sync',
        syncSource: snapshot.syncSource || 'LIVE_ZARA_AE',
        totalProducts: snapshot.products.length,
        projectId: FIREBASE_PROJECT_ID,
        updatedAt: new Date().toISOString(),
      });

      // Batch write products in chunks of 400 (Firestore batch limit is 500)
      const chunkSize = 400;
      for (let i = 0; i < snapshot.products.length; i += chunkSize) {
        const batch = firestore.batch();
        const chunk = snapshot.products.slice(i, i + chunkSize);
        for (const item of chunk) {
          const docId = `${item.productId}_${item.colorCode || '000'}`;
          const docRef = firestore.collection('zara_uae_inventory').doc(docId);
          batch.set(docRef, item, { merge: true });
        }
        await batch.commit();
      }
      return { savedTo: 'firestore+local', projectId: FIREBASE_PROJECT_ID };
    } catch (err) {
      // Graceful fallback when running without GCP credentials locally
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
          if (doc.id !== 'latest_meta') products.push(doc.data());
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

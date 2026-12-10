import type { VoterRecord } from '../types.ts';

const DB_NAME = 'vlps_encrypted_offline_vault';
const DB_VERSION = 2;
const STORE_RECORDS = 'approved_records';
const STORE_META = 'vault_meta';
const STORE_PENDING = 'pending_sync';
const CHUNK_SIZE = 100;

interface EncryptedChunkEnvelope {
  chunkIndex: number;
  iv: Uint8Array;
  ciphertext: Uint8Array;
}

export interface OfflineVaultMeta {
  key: 'status';
  ownerUid: string;
  deviceId: string;
  datasetId: number;
  datasetName: string;
  recordCount: number;
  lastSyncAt: string;
}

export interface PendingOfflineChange {
  id?: number;
  voterId: number;
  note: string;
  createdAt: string;
}

// Fast in-memory session caches (purged on logout / vault clear)
const derivedKeyCache = new Map<string, Promise<CryptoKey>>();
const decryptedSessionCache = new Map<string, VoterRecord[]>();

function cacheScopeKey(ownerUid: string, deviceId: string): string {
  return `${ownerUid}::${deviceId}`;
}

export function clearDecryptedMemoryCache(): void {
  decryptedSessionCache.clear();
  derivedKeyCache.clear();
}

function openVaultDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = (event) => {
      const db = req.result;
      const oldVersion = event.oldVersion ?? 0;

      if (oldVersion < 2) {
        if (db.objectStoreNames.contains(STORE_RECORDS)) {
          db.deleteObjectStore(STORE_RECORDS);
        }
        if (db.objectStoreNames.contains(STORE_META)) {
          db.deleteObjectStore(STORE_META);
        }
      }

      if (!db.objectStoreNames.contains(STORE_RECORDS)) {
        db.createObjectStore(STORE_RECORDS, { keyPath: 'chunkIndex' });
      }
      if (!db.objectStoreNames.contains(STORE_META)) {
        db.createObjectStore(STORE_META, { keyPath: 'key' });
      }
      if (!db.objectStoreNames.contains(STORE_PENDING)) {
        db.createObjectStore(STORE_PENDING, {
          keyPath: 'id',
          autoIncrement: true,
        });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function deriveAesKey(ownerUid: string, deviceId: string): Promise<CryptoKey> {
  const scope = cacheScopeKey(ownerUid, deviceId);
  const cached = derivedKeyCache.get(scope);
  if (cached) return cached;

  const promise = (async () => {
    const enc = new TextEncoder();
    const baseKey = await crypto.subtle.importKey(
      'raw',
      enc.encode(`${ownerUid}::${deviceId}::vlps-offline-key-v1`),
      { name: 'PBKDF2' },
      false,
      ['deriveKey']
    );
    return crypto.subtle.deriveKey(
      {
        name: 'PBKDF2',
        salt: enc.encode('vlps-bangladesh-ward-vault'),
        iterations: 60000,
        hash: 'SHA-256',
      },
      baseKey,
      { name: 'AES-GCM', length: 256 },
      false,
      ['encrypt', 'decrypt']
    );
  })();

  derivedKeyCache.set(scope, promise);
  return promise;
}

export async function saveApprovedOfflineRecords(params: {
  ownerUid: string;
  deviceId: string;
  datasetId: number;
  datasetName: string;
  syncedAt: string;
  records: VoterRecord[];
}): Promise<void> {
  const key = await deriveAesKey(params.ownerUid, params.deviceId);
  const enc = new TextEncoder();

  const chunkEnvelopes: EncryptedChunkEnvelope[] = [];
  const totalChunks = Math.ceil(params.records.length / CHUNK_SIZE);

  await Promise.all(
    Array.from({ length: totalChunks }, async (_, chunkIndex) => {
      const slice = params.records.slice(
        chunkIndex * CHUNK_SIZE,
        (chunkIndex + 1) * CHUNK_SIZE
      );
      const iv = crypto.getRandomValues(new Uint8Array(12));
      const encoded = enc.encode(JSON.stringify(slice));
      const encrypted = await crypto.subtle.encrypt(
        { name: 'AES-GCM', iv },
        key,
        encoded
      );
      chunkEnvelopes[chunkIndex] = {
        chunkIndex,
        iv,
        ciphertext: new Uint8Array(encrypted),
      };
    })
  );

  const db = await openVaultDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction([STORE_RECORDS, STORE_META], 'readwrite');
    const recStore = tx.objectStore(STORE_RECORDS);
    const metaStore = tx.objectStore(STORE_META);

    recStore.clear();
    for (const env of chunkEnvelopes) {
      if (env) recStore.put(env);
    }

    const meta: OfflineVaultMeta = {
      key: 'status',
      ownerUid: params.ownerUid,
      deviceId: params.deviceId,
      datasetId: params.datasetId,
      datasetName: params.datasetName,
      recordCount: params.records.length,
      lastSyncAt: params.syncedAt,
    };
    metaStore.put(meta);

    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });

  decryptedSessionCache.set(
    cacheScopeKey(params.ownerUid, params.deviceId),
    params.records
  );
}

export async function getOfflineVaultMeta(): Promise<OfflineVaultMeta | null> {
  try {
    const db = await openVaultDb();
    return await new Promise((resolve) => {
      const tx = db.transaction(STORE_META, 'readonly');
      const req = tx.objectStore(STORE_META).get('status');
      req.onsuccess = () => resolve((req.result as OfflineVaultMeta) ?? null);
      req.onerror = () => resolve(null);
    });
  } catch {
    return null;
  }
}

export async function getValidOfflineVaultMeta(
  ownerUid: string,
  deviceId: string
): Promise<OfflineVaultMeta | null> {
  const meta = await getOfflineVaultMeta();
  if (!meta || meta.ownerUid !== ownerUid || meta.deviceId !== deviceId) {
    return null;
  }
  return meta;
}

export async function loadDecryptedOfflineRecords(
  ownerUid: string,
  deviceId: string
): Promise<VoterRecord[]> {
  const scope = cacheScopeKey(ownerUid, deviceId);
  const cached = decryptedSessionCache.get(scope);
  if (cached) return cached;

  const meta = await getValidOfflineVaultMeta(ownerUid, deviceId);
  if (!meta) return [];

  const key = await deriveAesKey(ownerUid, deviceId);
  const dec = new TextDecoder();
  const db = await openVaultDb();

  const envelopes = await new Promise<EncryptedChunkEnvelope[]>((resolve, reject) => {
    const tx = db.transaction(STORE_RECORDS, 'readonly');
    const req = tx.objectStore(STORE_RECORDS).getAll();
    req.onsuccess = () => resolve((req.result as EncryptedChunkEnvelope[]) ?? []);
    req.onerror = () => reject(req.error);
  });

  envelopes.sort((a, b) => a.chunkIndex - b.chunkIndex);

  const decryptedChunks = await Promise.all(
    envelopes.map(async (env) => {
      try {
        const iv = new Uint8Array(env.iv);
        const ciphertext = new Uint8Array(env.ciphertext);
        const plain = await crypto.subtle.decrypt(
          { name: 'AES-GCM', iv },
          key,
          ciphertext
        );
        const parsed = JSON.parse(dec.decode(plain));
        return Array.isArray(parsed) ? (parsed as VoterRecord[]) : [];
      } catch {
        return [] as VoterRecord[];
      }
    })
  );

  const results = decryptedChunks.flat();
  decryptedSessionCache.set(scope, results);
  return results;
}

export async function queueOfflineBookmarkNote(
  voterId: number,
  note: string
): Promise<void> {
  const db = await openVaultDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_PENDING, 'readwrite');
    tx.objectStore(STORE_PENDING).add({
      voterId,
      note,
      createdAt: new Date().toISOString(),
    });
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export async function getPendingOfflineChanges(): Promise<PendingOfflineChange[]> {
  try {
    const db = await openVaultDb();
    return await new Promise((resolve) => {
      const tx = db.transaction(STORE_PENDING, 'readonly');
      const req = tx.objectStore(STORE_PENDING).getAll();
      req.onsuccess = () => resolve((req.result as PendingOfflineChange[]) ?? []);
      req.onerror = () => resolve([]);
    });
  } catch {
    return [];
  }
}

export async function clearPendingOfflineChanges(): Promise<void> {
  const db = await openVaultDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_PENDING, 'readwrite');
    tx.objectStore(STORE_PENDING).clear();
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export async function clearOfflineVault(): Promise<void> {
  clearDecryptedMemoryCache();
  const db = await openVaultDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction([STORE_RECORDS, STORE_META, STORE_PENDING], 'readwrite');
    tx.objectStore(STORE_RECORDS).clear();
    tx.objectStore(STORE_META).clear();
    tx.objectStore(STORE_PENDING).clear();
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

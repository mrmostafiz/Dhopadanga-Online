import type { VoterRecord } from '../types.ts';

const DB_NAME = 'vlps_encrypted_offline_vault';
const DB_VERSION = 1;
const STORE_RECORDS = 'approved_records';
const STORE_META = 'vault_meta';
const STORE_PENDING = 'pending_sync';

interface EncryptedEnvelope {
  id: number;
  datasetId: number | null;
  iv: number[];
  ciphertext: number[];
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

function openVaultDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_RECORDS)) {
        db.createObjectStore(STORE_RECORDS, { keyPath: 'id' });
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

async function deriveAesKey(ownerUid: string, deviceId: string): Promise<CryptoKey> {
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

  const envelopes: EncryptedEnvelope[] = [];
  for (const record of params.records) {
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const encoded = enc.encode(JSON.stringify(record));
    const encrypted = await crypto.subtle.encrypt(
      { name: 'AES-GCM', iv },
      key,
      encoded
    );
    envelopes.push({
      id: record.id,
      datasetId: record.datasetId,
      iv: Array.from(iv),
      ciphertext: Array.from(new Uint8Array(encrypted)),
    });
  }

  const db = await openVaultDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction([STORE_RECORDS, STORE_META], 'readwrite');
    const recStore = tx.objectStore(STORE_RECORDS);
    const metaStore = tx.objectStore(STORE_META);

    recStore.clear();
    for (const env of envelopes) {
      recStore.put(env);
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

export async function loadDecryptedOfflineRecords(
  ownerUid: string,
  deviceId: string
): Promise<VoterRecord[]> {
  const meta = await getOfflineVaultMeta();
  if (!meta || meta.ownerUid !== ownerUid || meta.deviceId !== deviceId) {
    return [];
  }

  const key = await deriveAesKey(ownerUid, deviceId);
  const dec = new TextDecoder();
  const db = await openVaultDb();

  const envelopes = await new Promise<EncryptedEnvelope[]>((resolve, reject) => {
    const tx = db.transaction(STORE_RECORDS, 'readonly');
    const req = tx.objectStore(STORE_RECORDS).getAll();
    req.onsuccess = () => resolve((req.result as EncryptedEnvelope[]) ?? []);
    req.onerror = () => reject(req.error);
  });

  const results: VoterRecord[] = [];
  for (const env of envelopes) {
    try {
      const plain = await crypto.subtle.decrypt(
        { name: 'AES-GCM', iv: new Uint8Array(env.iv) },
        key,
        new Uint8Array(env.ciphertext)
      );
      results.push(JSON.parse(dec.decode(plain)) as VoterRecord);
    } catch {
      // Skip records that fail device/user key verification
    }
  }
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

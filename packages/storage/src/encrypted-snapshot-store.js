import { decryptJson, encryptJson } from "@am/security";

export class EncryptedSnapshotStore {
  constructor(adapter, passphrase, key = "operations") {
    if (!adapter || typeof adapter.get !== "function" || typeof adapter.put !== "function") {
      throw new TypeError("Storage adapter must implement get and put");
    }
    if (typeof key !== "string" || !key.trim()) throw new TypeError("Storage key is required");
    this.adapter = adapter;
    this.passphrase = passphrase;
    this.key = key;
  }

  async save(operations) {
    if (!Array.isArray(operations)) throw new TypeError("Operations must be an array");
    const encrypted = await encryptJson({ schemaVersion: 1, operations }, this.passphrase);
    await this.adapter.put(this.key, encrypted);
    return { saved: operations.length, encrypted: true };
  }

  async load() {
    const envelope = await this.adapter.get(this.key);
    if (envelope == null) return null;
    const snapshot = await decryptJson(envelope, this.passphrase);
    if (!snapshot || snapshot.schemaVersion !== 1 || !Array.isArray(snapshot.operations)) {
      throw new TypeError("Invalid operations snapshot payload");
    }
    return snapshot.operations;
  }

  async restore(replica) {
    if (!replica || typeof replica.applyBatch !== "function") {
      throw new TypeError("A compatible replica is required");
    }
    const operations = await this.load();
    if (operations === null) return { restored: 0, empty: true };
    const result = replica.applyBatch(operations);
    return { restored: result.inserted, empty: false, total: result.total };
  }
}

export class IndexedDbAdapter {
  constructor({ databaseName = "am-local", storeName = "encryptedSnapshots" } = {}) {
    this.databaseName = databaseName;
    this.storeName = storeName;
    this.databasePromise = null;
  }

  async #database() {
    if (!globalThis.indexedDB) throw new Error("IndexedDB is not available in this environment");
    if (!this.databasePromise) {
      this.databasePromise = new Promise((resolve, reject) => {
        const request = indexedDB.open(this.databaseName, 1);
        request.onupgradeneeded = () => {
          const db = request.result;
          if (!db.objectStoreNames.contains(this.storeName)) db.createObjectStore(this.storeName);
        };
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error ?? new Error("Unable to open local database"));
        request.onblocked = () => reject(new Error("Local database upgrade is blocked by another tab"));
      });
    }
    return this.databasePromise;
  }

  async #run(mode, action) {
    const db = await this.#database();
    return new Promise((resolve, reject) => {
      const transaction = db.transaction(this.storeName, mode);
      const request = action(transaction.objectStore(this.storeName));
      let result;
      request.onsuccess = () => { result = request.result; };
      request.onerror = () => reject(request.error ?? new Error("Local database request failed"));
      transaction.oncomplete = () => resolve(result);
      transaction.onerror = () => reject(transaction.error ?? new Error("Local database transaction failed"));
      transaction.onabort = () => reject(transaction.error ?? new Error("Local database transaction aborted"));
    });
  }

  get(key) {
    return this.#run("readonly", (store) => store.get(key));
  }

  put(key, value) {
    return this.#run("readwrite", (store) => store.put(value, key));
  }

  delete(key) {
    return this.#run("readwrite", (store) => store.delete(key));
  }

  async compareAndSwap(key, expectedRevision, value) {
    if (!Number.isSafeInteger(expectedRevision) || expectedRevision < 0) throw new TypeError("expectedRevision must be a non-negative integer");
    const db = await this.#database();
    return new Promise((resolve, reject) => {
      const transaction = db.transaction(this.storeName, "readwrite");
      const store = transaction.objectStore(this.storeName);
      const request = store.get(key);
      let committed = false;
      request.onsuccess = () => {
        const actualRevision = request.result?.revision ?? 0;
        if (actualRevision === expectedRevision) {
          store.put(value, key);
          committed = true;
        }
      };
      request.onerror = () => reject(request.error ?? new Error("Unable to read registry revision"));
      transaction.oncomplete = () => resolve(committed);
      transaction.onerror = () => reject(transaction.error ?? new Error("Registry transaction failed"));
      transaction.onabort = () => reject(transaction.error ?? new Error("Registry transaction aborted"));
    });
  }

  #strictWriteTransaction(db) {
    try { return db.transaction(this.storeName, "readwrite", { durability: "strict" }); }
    catch { return db.transaction(this.storeName, "readwrite"); }
  }

  async appendBatchIfAbsent(entries) {
    if (!Array.isArray(entries) || entries.length === 0) throw new TypeError("A non-empty journal batch is required");
    const keys = new Set();
    for (const entry of entries) {
      if (!entry || typeof entry.key !== "string" || !entry.key.startsWith("journal:") ||
          typeof entry.fingerprint !== "string" || !entry.envelope) throw new TypeError("Invalid encrypted journal entry");
      if (keys.has(entry.key)) throw new Error("Duplicate operation key in journal batch");
      keys.add(entry.key);
    }
    const db = await this.#database();
    return new Promise((resolve, reject) => {
      const transaction = this.#strictWriteTransaction(db);
      const store = transaction.objectStore(this.storeName);
      const existing = new Map();
      let completedReads = 0;
      let inserted = 0;
      let collision = null;
      for (const entry of entries) {
        const request = store.get(entry.key);
        request.onsuccess = () => {
          if (request.result !== undefined) existing.set(entry.key, request.result);
          completedReads++;
          if (completedReads !== entries.length) return;
          for (const candidate of entries) {
            const prior = existing.get(candidate.key);
            if (prior && prior.fingerprint !== candidate.fingerprint) {
              collision = new Error("Operation ID collision: " + candidate.key.slice("journal:".length));
              transaction.abort();
              return;
            }
          }
          for (const candidate of entries) {
            if (!existing.has(candidate.key)) {
              store.put({ fingerprint: candidate.fingerprint, envelope: candidate.envelope }, candidate.key);
              inserted++;
            }
          }
        };
        request.onerror = () => {
          collision = request.error ?? new Error("Unable to inspect journal operation");
          transaction.abort();
        };
      }
      transaction.oncomplete = () => resolve({ inserted, duplicates: entries.length - inserted });
      transaction.onerror = () => reject(collision ?? transaction.error ?? new Error("Journal transaction failed"));
      transaction.onabort = () => reject(collision ?? transaction.error ?? new Error("Journal transaction aborted"));
    });
  }

  async getEntriesByPrefix(prefix) {
    if (typeof prefix !== "string") throw new TypeError("A key prefix is required");
    const db = await this.#database();
    return new Promise((resolve, reject) => {
      const transaction = db.transaction(this.storeName, "readonly");
      const store = transaction.objectStore(this.storeName);
      const keysRequest = store.getAllKeys();
      const valuesRequest = store.getAll();
      let keys; let values;
      keysRequest.onsuccess = () => { keys = keysRequest.result; };
      valuesRequest.onsuccess = () => { values = valuesRequest.result; };
      keysRequest.onerror = () => reject(keysRequest.error ?? new Error("Unable to read journal keys"));
      valuesRequest.onerror = () => reject(valuesRequest.error ?? new Error("Unable to read journal records"));
      transaction.oncomplete = () => resolve(keys
        .map((key, index) => ({ key, value: values[index] }))
        .filter((entry) => typeof entry.key === "string" && entry.key.startsWith(prefix)));
      transaction.onerror = () => reject(transaction.error ?? new Error("Journal read failed"));
      transaction.onabort = () => reject(transaction.error ?? new Error("Journal read aborted"));
    });
  }

  close() {
    if (this.databasePromise) {
      this.databasePromise.then((db) => db.close()).catch(() => {});
      this.databasePromise = null;
    }
  }
}

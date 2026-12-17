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

  close() {
    if (this.databasePromise) {
      this.databasePromise.then((db) => db.close()).catch(() => {});
      this.databasePromise = null;
    }
  }
}

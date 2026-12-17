import { decryptJson, encryptJson } from "./encryption.js";

const SCHEMA_VERSION = 1;
const AAD_PREFIX = "AM-DOMAIN-ENVELOPE-v1";
const DEFAULT_DOMAINS = ["sales", "inventory", "finance", "payroll", "purchasing"];
const MAX_RETRIES = 8;

function cryptoApi() {
  if (!globalThis.crypto?.subtle || !globalThis.crypto?.getRandomValues) throw new Error("WebCrypto is required");
  return globalThis.crypto;
}
function encode(bytes) {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}
function decode(value) {
  if (typeof value !== "string" || !/^[A-Za-z0-9+/]+={0,2}$/.test(value)) throw new TypeError("Invalid domain key encoding");
  return Uint8Array.from(atob(value), (char) => char.charCodeAt(0));
}
function validateDomain(domain) {
  if (typeof domain !== "string" || !/^[a-z][a-z0-9_-]{1,31}$/.test(domain)) throw new TypeError("Invalid data domain");
}
function aad(domain, keyId) { return new TextEncoder().encode([AAD_PREFIX, domain, keyId].join(":")); }

export class DomainKeyring {
  constructor({ adapter, passphrase, key = "domain-keyring" }) {
    if (!adapter || typeof adapter.get !== "function" || typeof adapter.compareAndSwap !== "function") {
      throw new TypeError("Keyring adapter must implement get and atomic compareAndSwap");
    }
    if (typeof passphrase !== "string" || passphrase.length < 12) throw new TypeError("A strong local passphrase is required");
    this.adapter = adapter; this.passphrase = passphrase; this.key = key; this.state = null; this.revision = 0;
  }

  async initialize(domains = DEFAULT_DOMAINS) {
    if (!Array.isArray(domains) || domains.length === 0) throw new TypeError("At least one data domain is required");
    for (const domain of domains) validateDomain(domain);
    const stored = await this.adapter.get(this.key);
    if (stored) {
      if (!Number.isSafeInteger(stored.revision) || !stored.encrypted) throw new TypeError("Invalid keyring envelope");
      this.state = await decryptJson(stored.encrypted, this.passphrase);
      this.revision = stored.revision;
      this.#validateState();
      return this;
    }
    const state = { schemaVersion: SCHEMA_VERSION, domains: {} };
    for (const domain of [...new Set(domains)]) {
      const raw = cryptoApi().getRandomValues(new Uint8Array(32));
      state.domains[domain] = { currentKeyId: "v1", keys: { v1: encode(raw) } };
      raw.fill(0);
    }
    const encrypted = await encryptJson(state, this.passphrase);
    const committed = await this.adapter.compareAndSwap(this.key, 0, { revision: 1, encrypted });
    if (!committed) return this.initialize(domains);
    this.state = state; this.revision = 1;
    return this;
  }

  async initializeEmpty() {
    const stored = await this.adapter.get(this.key);
    if (stored) {
      if (!Number.isSafeInteger(stored.revision) || !stored.encrypted) throw new TypeError("Invalid keyring envelope");
      this.state = await decryptJson(stored.encrypted, this.passphrase);
      this.revision = stored.revision;
      this.#validateState();
      return this;
    }
    const state = { schemaVersion: SCHEMA_VERSION, domains: {} };
    const encrypted = await encryptJson(state, this.passphrase);
    const committed = await this.adapter.compareAndSwap(this.key, 0, { revision: 1, encrypted });
    if (!committed) return this.initializeEmpty();
    this.state = state; this.revision = 1;
    return this;
  }

  #validateState() {
    if (!this.state || this.state.schemaVersion !== SCHEMA_VERSION || !this.state.domains ||
        typeof this.state.domains !== "object") throw new TypeError("Invalid domain keyring state");
    for (const [domain, item] of Object.entries(this.state.domains)) {
      validateDomain(domain);
      if (!item || typeof item.currentKeyId !== "string" || !item.keys ||
          !item.keys[item.currentKeyId]) throw new TypeError("Invalid key state for domain " + domain);
      for (const raw of Object.values(item.keys)) if (decode(raw).length !== 32) throw new TypeError("Invalid AES-256 domain key");
    }
  }

  async #mutate(mutator) {
    for (let attempt = 0; attempt < MAX_RETRIES; attempt++) {
      const stored = await this.adapter.get(this.key);
      if (!stored) throw new Error("Keyring has not been initialized");
      const state = await decryptJson(stored.encrypted, this.passphrase);
      const next = structuredClone(state);
      const result = mutator(next);
      const revision = stored.revision + 1;
      const encrypted = await encryptJson(next, this.passphrase);
      if (await this.adapter.compareAndSwap(this.key, stored.revision, { revision, encrypted })) {
        this.state = next; this.revision = revision; return result;
      }
    }
    throw new Error("Keyring changed concurrently; retry the operation");
  }

  async rotate(domain, { rotationId } = {}) {
    validateDomain(domain);
    return this.#mutate((state) => {
      const item = state.domains[domain];
      if (!item) throw new Error("Unknown data domain: " + domain);
      if (rotationId !== undefined && (typeof rotationId !== "string" || !rotationId.trim())) throw new TypeError("rotationId must be a non-empty string");
      item.rotationEvents ??= [];
      if (rotationId && item.rotationEvents.includes(rotationId)) return item.currentKeyId;
      const versions = Object.keys(item.keys).map((id) => Number(id.slice(1))).filter(Number.isSafeInteger);
      const nextVersion = Math.max(0, ...versions) + 1;
      const keyId = "v" + nextVersion;
      const raw = cryptoApi().getRandomValues(new Uint8Array(32));
      item.keys[keyId] = encode(raw); raw.fill(0); item.currentKeyId = keyId;
      if (rotationId) item.rotationEvents.push(rotationId);
      return keyId;
    });
  }

  async encrypt(domain, value) {
    validateDomain(domain);
    const item = this.state?.domains?.[domain];
    if (!item) throw new Error("No active key for domain " + domain);
    const keyId = item.currentKeyId;
    const raw = decode(item.keys[keyId]);
    try {
      const key = await cryptoApi().subtle.importKey("raw", raw, "AES-GCM", false, ["encrypt"]);
      const iv = cryptoApi().getRandomValues(new Uint8Array(12));
      const plaintext = new TextEncoder().encode(JSON.stringify(value));
      const ciphertext = await cryptoApi().subtle.encrypt({ name: "AES-GCM", iv, additionalData: aad(domain, keyId) }, key, plaintext);
      return { format: "AM-DOMAIN-CIPHER", version: 1, domain, keyId, iv: encode(iv), ciphertext: encode(new Uint8Array(ciphertext)) };
    } finally { raw.fill(0); }
  }

  async decrypt(envelope) {
    if (!envelope || envelope.format !== "AM-DOMAIN-CIPHER" || envelope.version !== 1) throw new TypeError("Invalid domain ciphertext");
    validateDomain(envelope.domain);
    const item = this.state?.domains?.[envelope.domain];
    const encoded = item?.keys?.[envelope.keyId];
    if (!encoded) throw new Error("Domain key is unavailable: " + envelope.domain + "/" + envelope.keyId);
    const raw = decode(encoded);
    try {
      const key = await cryptoApi().subtle.importKey("raw", raw, "AES-GCM", false, ["decrypt"]);
      const plaintext = await cryptoApi().subtle.decrypt({
        name: "AES-GCM", iv: decode(envelope.iv), additionalData: aad(envelope.domain, envelope.keyId)
      }, key, decode(envelope.ciphertext));
      return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(plaintext));
    } catch { throw new Error("Unable to decrypt domain data: wrong key or corrupted envelope"); }
    finally { raw.fill(0); }
  }

  async exportKey(domain, keyId = this.state?.domains?.[domain]?.currentKeyId) {
    validateDomain(domain);
    const raw = this.state?.domains?.[domain]?.keys?.[keyId];
    if (!raw) throw new Error("Domain key is unavailable");
    return Object.freeze({ domain, keyId, rawKey: raw });
  }

  async importKey({ domain, keyId, rawKey, makeCurrent = true, rotationId }) {
    validateDomain(domain);
    if (typeof keyId !== "string" || !/^v[1-9][0-9]*$/.test(keyId) || decode(rawKey).length !== 32) {
      throw new TypeError("Invalid imported domain key");
    }
    if (rotationId !== undefined && (typeof rotationId !== "string" || !rotationId.trim())) throw new TypeError("rotationId must be a non-empty string");
    return this.#mutate((state) => {
      state.domains[domain] ??= { currentKeyId: keyId, keys: {} };
      const item = state.domains[domain];
      item.rotationEvents ??= [];
      const existing = item.keys[keyId];
      if (existing && existing !== rawKey) throw new Error("Domain key ID collision");
      if (rotationId && item.rotationEvents.includes(rotationId)) return { domain, keyId, imported: false };
      item.keys[keyId] = rawKey;
      if (makeCurrent) item.currentKeyId = keyId;
      if (rotationId) item.rotationEvents.push(rotationId);
      return { domain, keyId, imported: !existing };
    });
  }

  currentKeyId(domain) {
    validateDomain(domain);
    const id = this.state?.domains?.[domain]?.currentKeyId;
    if (!id) throw new Error("No active key for domain " + domain);
    return id;
  }

  domains() { return Object.keys(this.state?.domains ?? {}); }
}

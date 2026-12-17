const FORMAT = "AM-ENCRYPTED-SNAPSHOT";
const VERSION = 1;
const DEFAULT_ITERATIONS = 310000;
const MIN_ITERATIONS = 100000;
const MAX_ITERATIONS = 1000000;
const AAD = new TextEncoder().encode("AM-ENCRYPTED-SNAPSHOT:v1");
const encoder = new TextEncoder();
const decoder = new TextDecoder("utf-8", { fatal: true });

function toBase64(bytes) {
  let binary = "";
  for (let i = 0; i < bytes.length; i += 1) binary += String.fromCharCode(bytes[i]);
  return btoa(binary);
}

function fromBase64(value) {
  if (typeof value !== "string" || !/^[A-Za-z0-9+/]*={0,2}$/.test(value)) {
    throw new TypeError("Invalid encrypted snapshot encoding");
  }
  const binary = atob(value);
  return Uint8Array.from(binary, (char) => char.charCodeAt(0));
}

function cryptoApi(provider) {
  const api = provider ?? globalThis.crypto;
  if (!api?.subtle || typeof api.getRandomValues !== "function") {
    throw new Error("Web Crypto API is required");
  }
  return api;
}

async function deriveKey(passphrase, salt, iterations, api) {
  const material = await api.subtle.importKey(
    "raw", encoder.encode(passphrase), "PBKDF2", false, ["deriveKey"]
  );
  return api.subtle.deriveKey(
    { name: "PBKDF2", hash: "SHA-256", salt, iterations },
    material,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"]
  );
}

function validatePassphrase(passphrase) {
  if (typeof passphrase !== "string" || passphrase.length < 12) {
    throw new TypeError("Passphrase must contain at least 12 characters");
  }
}

export async function encryptJson(value, passphrase, provider) {
  validatePassphrase(passphrase);
  const api = cryptoApi(provider);
  const salt = api.getRandomValues(new Uint8Array(16));
  const iv = api.getRandomValues(new Uint8Array(12));
  const key = await deriveKey(passphrase, salt, DEFAULT_ITERATIONS, api);
  const plaintext = encoder.encode(JSON.stringify(value));
  const ciphertext = await api.subtle.encrypt(
    { name: "AES-GCM", iv, additionalData: AAD, tagLength: 128 },
    key,
    plaintext
  );
  return {
    format: FORMAT,
    version: VERSION,
    algorithm: "AES-256-GCM",
    kdf: "PBKDF2-SHA-256",
    iterations: DEFAULT_ITERATIONS,
    salt: toBase64(salt),
    iv: toBase64(iv),
    ciphertext: toBase64(new Uint8Array(ciphertext))
  };
}

export async function decryptJson(envelope, passphrase, provider) {
  validatePassphrase(passphrase);
  if (!envelope || envelope.format !== FORMAT || envelope.version !== VERSION ||
      envelope.algorithm !== "AES-256-GCM" || envelope.kdf !== "PBKDF2-SHA-256" ||
      !Number.isInteger(envelope.iterations) ||
      envelope.iterations < MIN_ITERATIONS || envelope.iterations > MAX_ITERATIONS) {
    throw new TypeError("Unsupported or invalid encrypted snapshot format");
  }

  const api = cryptoApi(provider);
  const salt = fromBase64(envelope.salt);
  const iv = fromBase64(envelope.iv);
  const ciphertext = fromBase64(envelope.ciphertext);
  if (salt.length !== 16 || iv.length !== 12 || ciphertext.length < 16) {
    throw new TypeError("Invalid encrypted snapshot dimensions");
  }

  try {
    const key = await deriveKey(passphrase, salt, envelope.iterations, api);
    const plaintext = await api.subtle.decrypt(
      { name: "AES-GCM", iv, additionalData: AAD, tagLength: 128 },
      key,
      ciphertext
    );
    return JSON.parse(decoder.decode(plaintext));
  } catch {
    throw new Error("Unable to decrypt snapshot: wrong passphrase or corrupted data");
  }
}

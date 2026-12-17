import { AMKeyStore, isNativePlatform } from "@am/native-keystore";

const STORAGE_KEY = "am-native-passphrase-wrap";
const encoder = new TextEncoder();
const decoder = new TextDecoder("utf-8", { fatal: true });

function toBase64(bytes) {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}
function fromBase64(value) {
  return Uint8Array.from(atob(value), (char) => char.charCodeAt(0));
}

export async function restoreNativePassphrase(adapter) {
  if (!isNativePlatform()) return null;
  const envelope = await adapter.get(STORAGE_KEY);
  if (!envelope) return null;
  const result = await AMKeyStore.decrypt({ iv: envelope.iv, ciphertext: envelope.ciphertext });
  return decoder.decode(fromBase64(result.data));
}

export async function storeNativePassphrase(adapter, passphrase) {
  if (!isNativePlatform()) return false;
  const envelope = await AMKeyStore.encrypt({ data: toBase64(encoder.encode(passphrase)) });
  await adapter.put(STORAGE_KEY, envelope);
  return true;
}

export async function clearNativePassphrase(adapter) {
  if (!isNativePlatform()) return false;
  await adapter.delete(STORAGE_KEY);
  await AMKeyStore.deleteKey();
  return true;
}

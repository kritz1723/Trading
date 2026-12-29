// Opens the data file that engine/lock.py locked.
const bytes = (text) => Uint8Array.from(atob(text), (c) => c.charCodeAt(0));

/** Returns the data, or throws when the passphrase is wrong. */
export async function unlock(box, passphrase) {
  const base = await crypto.subtle.importKey("raw", new TextEncoder().encode(passphrase), "PBKDF2", false, ["deriveKey"]);
  const key = await crypto.subtle.deriveKey(
    { name: "PBKDF2", hash: "SHA-256", salt: bytes(box.salt), iterations: box.rounds },
    base, { name: "AES-GCM", length: 256 }, false, ["decrypt"]);
  const open = await crypto.subtle.decrypt({ name: "AES-GCM", iv: bytes(box.nonce) }, key, bytes(box.data));
  return JSON.parse(new TextDecoder().decode(open));
}

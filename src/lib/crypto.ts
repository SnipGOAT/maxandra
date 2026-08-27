/** Хеширование паролей: PBKDF2-SHA256 (120 000 итераций) через Web Crypto API. */

function bytesToHex(b: Uint8Array): string {
  let s = "";
  for (let i = 0; i < b.length; i++) s += b[i].toString(16).padStart(2, "0");
  return s;
}
function hexToBytes(hex: string): Uint8Array {
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  return out;
}
export function randomSaltHex(): string {
  const a = new Uint8Array(16);
  crypto.getRandomValues(a);
  return bytesToHex(a);
}
function fallbackHash(password: string, saltHex: string): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x1000193;
  const s = saltHex + "::" + password + "::maxandra";
  for (let round = 0; round < 20000; round++) {
    for (let i = 0; i < s.length; i++) {
      h1 ^= s.charCodeAt(i);
      h1 = Math.imul(h1, 0x01000193) >>> 0;
      h2 = (Math.imul(h2 ^ s.charCodeAt(i), 0x85ebca6b) + round) >>> 0;
    }
  }
  return h1.toString(16).padStart(8, "0") + h2.toString(16).padStart(8, "0");
}
export async function hashPassword(password: string, saltHex: string): Promise<string> {
  try {
    if (!crypto?.subtle) throw new Error("no-subtle");
    const enc = new TextEncoder();
    const km = await crypto.subtle.importKey("raw", enc.encode(password), "PBKDF2", false, ["deriveBits"]);
    const bits = await crypto.subtle.deriveBits(
      { name: "PBKDF2", salt: hexToBytes(saltHex) as BufferSource, iterations: 120000, hash: "SHA-256" },
      km,
      256
    );
    return "pbkdf2$" + bytesToHex(new Uint8Array(bits));
  } catch {
    return "fb$" + fallbackHash(password, saltHex);
  }
}

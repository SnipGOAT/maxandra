export interface E2EKeyPair {
  publicKey: CryptoKey
  privateKey: CryptoKey
  publicKeyBase64: string
}

export interface EncryptedPayload {
  ciphertext: string
  iv: string
}

const ENCODER = new TextEncoder()
const DECODER = new TextDecoder()

function arrayBufferToBase64(buf: ArrayBuffer): string {
  return btoa(String.fromCharCode(...new Uint8Array(buf)))
}

function base64ToBuffer(base64: string): ArrayBuffer {
  const binary = atob(base64)
  const buf = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) buf[i] = binary.charCodeAt(i)
  return buf
}

export async function generateE2EKeyPair(): Promise<E2EKeyPair> {
  const keyPair = await crypto.subtle.generateKey(
    { name: 'ECDH', namedCurve: 'P-256' },
    true,
    ['deriveKey', 'deriveBits'],
  )

  const spki = await crypto.subtle.exportKey('spki', keyPair.publicKey)
  const publicKeyBase64 = arrayBufferToBase64(spki)

  return {
    publicKey: keyPair.publicKey,
    privateKey: keyPair.privateKey,
    publicKeyBase64,
  }
}

export async function deriveSharedKey(
  privateKey: CryptoKey,
  publicKeySpkiB64: string,
): Promise<CryptoKey> {
  const publicKeyBuf = base64ToBuffer(publicKeySpkiB64)
  const publicKey = await crypto.subtle.importKey(
    'spki',
    publicKeyBuf,
    { name: 'ECDH', namedCurve: 'P-256' },
    false,
    [],
  )

  return crypto.subtle.deriveKey(
    { name: 'ECDH', public: publicKey },
    privateKey,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  )
}

export async function encryptMessage(
  text: string,
  sharedKey: CryptoKey,
): Promise<EncryptedPayload> {
  const iv = crypto.getRandomValues(new Uint8Array(12))
  const data = ENCODER.encode(text)

  const ciphertextBuf = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv },
    sharedKey,
    data,
  )

  return {
    ciphertext: arrayBufferToBase64(ciphertextBuf),
    iv: arrayBufferToBase64(iv.buffer),
  }
}

export async function decryptMessage(
  ciphertext: string,
  ivB64: string,
  sharedKey: CryptoKey,
): Promise<string> {
  const data = base64ToBuffer(ciphertext)
  const iv = new Uint8Array(base64ToBuffer(ivB64))

  const plaintextBuf = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv },
    sharedKey,
    data,
  )

  return DECODER.decode(plaintextBuf)
}

export async function importPrivateKey(pkcs8Base64: string): Promise<CryptoKey> {
  const buf = base64ToBuffer(pkcs8Base64)
  return crypto.subtle.importKey(
    'pkcs8',
    buf,
    { name: 'ECDH', namedCurve: 'P-256' },
    false,
    ['deriveKey', 'deriveBits'],
  )
}

export async function exportPrivateKey(privateKey: CryptoKey): Promise<string> {
  const pkcs8 = await crypto.subtle.exportKey('pkcs8', privateKey)
  return arrayBufferToBase64(pkcs8)
}

/** Экспортирует AES-GCM ключ в Base64 (сырой формат). */
export async function exportAesKeyBase64(key: CryptoKey): Promise<string> {
  const raw = await crypto.subtle.exportKey('raw', key)
  return arrayBufferToBase64(raw)
}

/** Импортирует AES-GCM ключ из Base64 (сырой формат). */
export function importAesKeyBase64(base64: string): Promise<CryptoKey> {
  const buf = base64ToBuffer(base64)
  return crypto.subtle.importKey('raw', buf, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt'])
}

/** Генерирует случайный AES-GCM-256 ключ и экспортирует его в Base64. */
export async function generateAesKeyBase64(): Promise<{ key: CryptoKey; base64: string }> {
  const key = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, true, ['encrypt', 'decrypt'])
  return { key, base64: await exportAesKeyBase64(key) }
}

/** Шифрует приватный ключ с помощью PBKDF2 + AES-KW. */
export async function encryptPrivateKey(privateKey: CryptoKey, pinOrPassword: string): Promise<{ ciphertextB64: string; saltB64: string }> {
  const enc = new TextEncoder()
  const salt = crypto.getRandomValues(new Uint8Array(16))
  const baseKey = await crypto.subtle.importKey('raw', enc.encode(pinOrPassword), 'PBKDF2', false, ['deriveKey'])
  const aesKwKey = await crypto.subtle.deriveKey(
    { name: 'PBKDF2', salt, iterations: 100_000, hash: 'SHA-256' },
    baseKey,
    { name: 'AES-KW', length: 256 },
    false,
    ['wrapKey'],
  )
  const wrapped = await crypto.subtle.wrapKey('pkcs8', privateKey, aesKwKey, { name: 'AES-KW' })
  return { ciphertextB64: arrayBufferToBase64(wrapped), saltB64: arrayBufferToBase64(salt.buffer) }
}

/** Дешифрует приватный ключ, восстанавливая PBKDF2 + AES-KW ключ по соли и PIN-коду. */
export async function decryptPrivateKey(ciphertextB64: string, saltB64: string, pinOrPassword: string): Promise<CryptoKey> {
  const enc = new TextEncoder()
  const salt = new Uint8Array(base64ToBuffer(saltB64))
  const baseKey = await crypto.subtle.importKey('raw', enc.encode(pinOrPassword), 'PBKDF2', false, ['deriveKey'])
  const aesKwKey = await crypto.subtle.deriveKey(
    { name: 'PBKDF2', salt, iterations: 100_000, hash: 'SHA-256' },
    baseKey,
    { name: 'AES-KW', length: 256 },
    false,
    ['unwrapKey'],
  )
  return crypto.subtle.unwrapKey('pkcs8', base64ToBuffer(ciphertextB64), aesKwKey, { name: 'AES-KW' }, { name: 'ECDH', namedCurve: 'P-256' }, false, ['deriveKey', 'deriveBits'])
}

import { base64ToUint8Array, uint8ArrayToBase64 } from './crdt.js';

const PBKDF2_ITERATIONS = 120_000;

export interface EncryptedEnvelopeV1 {
  v: 1;
  alg: 'AES-256-GCM';
  kdf: 'PBKDF2-SHA256';
  salt: string;
  iv: string;
  ciphertext: string;
}

export interface WrappedKeySlot {
  salt: string;
  iv: string;
  wrappedDek: string;
}

/**
 * v2 Zero-Knowledge Key Envelope:
 * - Note plaintext is encrypted with a random 256-bit DEK (AES-256-GCM).
 * - The DEK is wrapped by the user's Master Password AND (optionally) by a 128-bit Recovery Key.
 * - If the user forgets their Master Password, `recoverVaultPayload` / `resetVaultPassphraseWithRecoveryKey`
 *   genuinely unwraps the DEK with the Recovery Key and restores access without server involvement.
 */
export interface EncryptedEnvelopeV2 {
  v: 2;
  alg: 'AES-256-GCM';
  kdf: 'PBKDF2-SHA256';
  iv: string;
  ciphertext: string;
  passwordSlot: WrappedKeySlot;
  recoverySlot?: WrappedKeySlot | null;
}

export type EncryptedEnvelope = EncryptedEnvelopeV1 | EncryptedEnvelopeV2;

function getSubtle(): SubtleCrypto {
  const cryptoObj = globalThis.crypto;
  if (!cryptoObj || !cryptoObj.subtle) {
    throw new Error('Web Crypto API is unavailable in this environment');
  }
  return cryptoObj.subtle;
}

function normalizeRecoveryKey(raw: string): string {
  return raw.trim().toUpperCase().replace(/[^0-9A-F]/g, '');
}

async function deriveAesKey(passphrase: string, salt: Uint8Array): Promise<CryptoKey> {
  const subtle = getSubtle();
  const enc = new TextEncoder();
  const baseKey = await subtle.importKey(
    'raw',
    enc.encode(passphrase),
    { name: 'PBKDF2' },
    false,
    ['deriveKey']
  );

  return subtle.deriveKey(
    {
      name: 'PBKDF2',
      salt: salt.buffer as ArrayBuffer,
      iterations: PBKDF2_ITERATIONS,
      hash: 'SHA-256',
    },
    baseKey,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );
}

async function wrapDekWithSecret(rawDek: Uint8Array, secret: string): Promise<WrappedKeySlot> {
  const subtle = getSubtle();
  const salt = new Uint8Array(16);
  const iv = new Uint8Array(12);
  globalThis.crypto.getRandomValues(salt);
  globalThis.crypto.getRandomValues(iv);

  const kek = await deriveAesKey(secret, salt);
  const wrapped = await subtle.encrypt(
    { name: 'AES-GCM', iv: iv.buffer as ArrayBuffer },
    kek,
    rawDek.buffer as ArrayBuffer
  );

  return {
    salt: uint8ArrayToBase64(salt),
    iv: uint8ArrayToBase64(iv),
    wrappedDek: uint8ArrayToBase64(new Uint8Array(wrapped)),
  };
}

async function unwrapDekWithSecret(slot: WrappedKeySlot, secret: string): Promise<Uint8Array> {
  const subtle = getSubtle();
  const salt = base64ToUint8Array(slot.salt);
  const iv = base64ToUint8Array(slot.iv);
  const wrapped = base64ToUint8Array(slot.wrappedDek);

  const kek = await deriveAesKey(secret, salt);
  const rawDekBuf = await subtle.decrypt(
    { name: 'AES-GCM', iv: iv.buffer as ArrayBuffer },
    kek,
    wrapped.buffer as ArrayBuffer
  );
  return new Uint8Array(rawDekBuf);
}

/**
 * Generates a 128-bit formatted recovery key for Personal E2EE Vault setup.
 */
export function generateRecoveryKey(): string {
  const bytes = new Uint8Array(16);
  globalThis.crypto.getRandomValues(bytes);
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('').toUpperCase();
  return hex.match(/.{1,4}/g)?.join('-') ?? hex;
}

/**
 * Encrypts plaintext JSON/UTF-8 data client-side with AES-256-GCM using a v2 Key Envelope.
 * Pass `recoveryKey` (or preserve an existing `existingRecoverySlot`) so the note can be recovered
 * if the Master Password is forgotten.
 */
export async function encryptVaultPayload(
  plaintext: string,
  passphrase: string,
  options?: { recoveryKey?: string | null; existingEnvelope?: string | null }
): Promise<string> {
  const subtle = getSubtle();
  let rawDek: Uint8Array | null = null;
  let preservedRecoverySlot: WrappedKeySlot | null = null;

  // Preserve existing DEK & recoverySlot when re-saving an already-initialized v2 vault note
  if (options?.existingEnvelope && !options.recoveryKey) {
    try {
      const prev = JSON.parse(options.existingEnvelope) as EncryptedEnvelope;
      if (prev.v === 2 && prev.recoverySlot) {
        rawDek = await unwrapDekWithSecret(prev.passwordSlot, passphrase);
        preservedRecoverySlot = prev.recoverySlot;
      }
    } catch {
      rawDek = null;
    }
  }

  if (!rawDek) {
    rawDek = new Uint8Array(32);
    globalThis.crypto.getRandomValues(rawDek);
  }

  const dekKey = await subtle.importKey(
    'raw',
    rawDek.buffer as ArrayBuffer,
    { name: 'AES-GCM' },
    false,
    ['encrypt']
  );

  const iv = new Uint8Array(12);
  globalThis.crypto.getRandomValues(iv);
  const cipherBuffer = await subtle.encrypt(
    { name: 'AES-GCM', iv: iv.buffer as ArrayBuffer },
    dekKey,
    new TextEncoder().encode(plaintext)
  );

  const passwordSlot = await wrapDekWithSecret(rawDek, passphrase);
  const recoverySlot = options?.recoveryKey
    ? await wrapDekWithSecret(rawDek, normalizeRecoveryKey(options.recoveryKey))
    : preservedRecoverySlot;

  const envelope: EncryptedEnvelopeV2 = {
    v: 2,
    alg: 'AES-256-GCM',
    kdf: 'PBKDF2-SHA256',
    iv: uint8ArrayToBase64(iv),
    ciphertext: uint8ArrayToBase64(new Uint8Array(cipherBuffer)),
    passwordSlot,
    recoverySlot,
  };
  return JSON.stringify(envelope);
}

/**
 * Decrypts a Personal E2EE Vault payload (v1 or v2) using the user's Master Password.
 */
export async function decryptVaultPayload(
  serializedEnvelope: string,
  passphrase: string
): Promise<string> {
  const subtle = getSubtle();
  const envelope = JSON.parse(serializedEnvelope) as EncryptedEnvelope;
  if (envelope.alg !== 'AES-256-GCM') {
    throw new Error('Unsupported encryption algorithm');
  }

  if (envelope.v === 1) {
    const salt = base64ToUint8Array(envelope.salt);
    const iv = base64ToUint8Array(envelope.iv);
    const ciphertext = base64ToUint8Array(envelope.ciphertext);
    const key = await deriveAesKey(passphrase, salt);

    const plainBuffer = await subtle.decrypt(
      { name: 'AES-GCM', iv: iv.buffer as ArrayBuffer },
      key,
      ciphertext.buffer as ArrayBuffer
    );
    return new TextDecoder().decode(plainBuffer);
  }

  if (envelope.v === 2) {
    const rawDek = await unwrapDekWithSecret(envelope.passwordSlot, passphrase);
    const dekKey = await subtle.importKey(
      'raw',
      rawDek.buffer as ArrayBuffer,
      { name: 'AES-GCM' },
      false,
      ['decrypt']
    );
    const iv = base64ToUint8Array(envelope.iv);
    const ciphertext = base64ToUint8Array(envelope.ciphertext);
    const plainBuffer = await subtle.decrypt(
      { name: 'AES-GCM', iv: iv.buffer as ArrayBuffer },
      dekKey,
      ciphertext.buffer as ArrayBuffer
    );
    return new TextDecoder().decode(plainBuffer);
  }

  throw new Error('Unsupported encryption envelope version');
}

/**
 * Decrypts a v2 E2EE Vault payload using the user's 128-bit Recovery Key.
 */
export async function recoverVaultPayload(
  serializedEnvelope: string,
  recoveryKey: string
): Promise<string> {
  const subtle = getSubtle();
  const envelope = JSON.parse(serializedEnvelope) as EncryptedEnvelope;
  if (envelope.v !== 2 || !envelope.recoverySlot) {
    throw new Error('Ghi chú này chưa được bọc khóa Recovery Key (v2)');
  }

  const rawDek = await unwrapDekWithSecret(envelope.recoverySlot, normalizeRecoveryKey(recoveryKey));
  const dekKey = await subtle.importKey(
    'raw',
    rawDek.buffer as ArrayBuffer,
    { name: 'AES-GCM' },
    false,
    ['decrypt']
  );
  const iv = base64ToUint8Array(envelope.iv);
  const ciphertext = base64ToUint8Array(envelope.ciphertext);
  const plainBuffer = await subtle.decrypt(
    { name: 'AES-GCM', iv: iv.buffer as ArrayBuffer },
    dekKey,
    ciphertext.buffer as ArrayBuffer
  );
  return new TextDecoder().decode(plainBuffer);
}

/**
 * Recovers a v2 E2EE Vault payload with the Recovery Key and re-wraps the DEK with a brand-new Master Password.
 */
export async function resetVaultPassphraseWithRecoveryKey(
  serializedEnvelope: string,
  recoveryKey: string,
  newPassphrase: string
): Promise<{ plaintext: string; updatedEnvelope: string }> {
  const plaintext = await recoverVaultPayload(serializedEnvelope, recoveryKey);
  const updatedEnvelope = await encryptVaultPayload(plaintext, newPassphrase, { recoveryKey });
  return { plaintext, updatedEnvelope };
}

import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

const ALGORITHM = "aes-256-gcm";
const IV_LENGTH_BYTES = 12;
const AUTH_TAG_LENGTH_BYTES = 16;
const KEY_LENGTH_BYTES = 32;

export interface EncryptedSecret {
  ciphertext: Buffer;
  iv: Buffer;
  authTag: Buffer;
  keyVersion: number;
}

export interface DecryptSecretInput {
  ciphertext: Buffer;
  iv: Buffer;
  authTag: Buffer;
}

function getMasterKey(): Buffer {
  const rawKey = process.env.VAULT_MASTER_KEY?.trim();
  if (!rawKey) {
    throw new Error("VAULT_MASTER_KEY environment variable is not set");
  }

  let key: Buffer;
  if (/^[0-9a-fA-F]{64}$/.test(rawKey)) {
    key = Buffer.from(rawKey, "hex");
  } else {
    key = Buffer.from(rawKey, "base64");
  }

  if (key.length !== KEY_LENGTH_BYTES) {
    throw new Error(
      `VAULT_MASTER_KEY must decode to ${KEY_LENGTH_BYTES} bytes (got ${key.length})`
    );
  }

  return key;
}

/**
 * Encrypts a vault secret using AES-256-GCM with a random 12-byte IV and
 * 16-byte authentication tag. Never call this from AI/RAG routes.
 */
export function encryptSecret(
  plaintext: string,
  keyVersion = 1
): EncryptedSecret {
  const key = getMasterKey();
  const iv = randomBytes(IV_LENGTH_BYTES);
  const cipher = createCipheriv(ALGORITHM, key, iv, {
    authTagLength: AUTH_TAG_LENGTH_BYTES,
  });

  const ciphertext = Buffer.concat([
    cipher.update(plaintext, "utf8"),
    cipher.final(),
  ]);
  const authTag = cipher.getAuthTag();

  return {
    ciphertext,
    iv,
    authTag,
    keyVersion,
  };
}

/**
 * Decrypts an AES-256-GCM encrypted vault secret. Never import or call this
 * module inside any AI or RAG route.
 */
export function decryptSecret({
  ciphertext,
  iv,
  authTag,
}: DecryptSecretInput): string {
  if (iv.length !== IV_LENGTH_BYTES) {
    throw new Error(`Invalid IV length: expected ${IV_LENGTH_BYTES} bytes`);
  }
  if (authTag.length !== AUTH_TAG_LENGTH_BYTES) {
    throw new Error(
      `Invalid auth tag length: expected ${AUTH_TAG_LENGTH_BYTES} bytes`
    );
  }

  const key = getMasterKey();
  const decipher = createDecipheriv(ALGORITHM, key, iv, {
    authTagLength: AUTH_TAG_LENGTH_BYTES,
  });
  decipher.setAuthTag(authTag);

  const plaintext = Buffer.concat([
    decipher.update(ciphertext),
    decipher.final(),
  ]);

  return plaintext.toString("utf8");
}

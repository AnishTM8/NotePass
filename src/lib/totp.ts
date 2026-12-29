const BASE32_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

export interface TotpResult {
  code: string;
  secondsRemaining: number;
  period: number;
  digits: number;
}

function parseTotpInput(input: string): {
  secret: string;
  period: number;
  digits: number;
} {
  const trimmed = input.trim();
  if (/^otpauth:\/\//i.test(trimmed)) {
    try {
      const url = new URL(trimmed);
      const secret = url.searchParams.get("secret") ?? "";
      const period = Math.max(
        1,
        Number.parseInt(url.searchParams.get("period") ?? "30", 10) || 30
      );
      const digits = Math.min(
        10,
        Math.max(
          4,
          Number.parseInt(url.searchParams.get("digits") ?? "6", 10) || 6
        )
      );
      return { secret, period, digits };
    } catch {
      return { secret: trimmed, period: 30, digits: 6 };
    }
  }
  return { secret: trimmed, period: 30, digits: 6 };
}

function base32ToBytes(secret: string): Uint8Array | null {
  const normalized = secret.replace(/[\s=-]/g, "").toUpperCase();
  if (!normalized || /[^A-Z2-7]/.test(normalized)) return null;

  let bits = 0;
  let value = 0;
  const output: number[] = [];

  for (let i = 0; i < normalized.length; i++) {
    const idx = BASE32_ALPHABET.indexOf(normalized[i]);
    if (idx === -1) return null;
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      output.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }

  return new Uint8Array(output);
}

export async function generateTotpCode(
  rawSecret: string,
  nowMs = Date.now()
): Promise<TotpResult | null> {
  const { secret, period, digits } = parseTotpInput(rawSecret);
  const keyBytes = base32ToBytes(secret);
  if (!keyBytes || keyBytes.length === 0) return null;

  const subtle = globalThis.crypto?.subtle;
  if (!subtle) return null;

  const epochSeconds = Math.floor(nowMs / 1000);
  const counter = Math.floor(epochSeconds / period);
  const secondsRemaining = period - (epochSeconds % period);

  const counterBytes = new Uint8Array(8);
  let temp = counter;
  for (let i = 7; i >= 0; i--) {
    counterBytes[i] = temp & 0xff;
    temp = Math.floor(temp / 256);
  }

  const keyBuffer = keyBytes.buffer.slice(
    keyBytes.byteOffset,
    keyBytes.byteOffset + keyBytes.byteLength
  ) as ArrayBuffer;

  const cryptoKey = await subtle.importKey(
    "raw",
    keyBuffer,
    { name: "HMAC", hash: "SHA-1" },
    false,
    ["sign"]
  );

  const signature = new Uint8Array(
    await subtle.sign("HMAC", cryptoKey, counterBytes)
  );

  const offset = signature[signature.length - 1] & 0x0f;
  const binary =
    ((signature[offset] & 0x7f) << 24) |
    ((signature[offset + 1] & 0xff) << 16) |
    ((signature[offset + 2] & 0xff) << 8) |
    (signature[offset + 3] & 0xff);

  const code = String(binary % 10 ** digits).padStart(digits, "0");
  return { code, secondsRemaining, period, digits };
}
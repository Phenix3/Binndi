import crypto from 'node:crypto';

const ALGORITHM = 'aes-256-gcm';

/**
 * Clé lue en lazy pour permettre le test avec DATA_ENCRYPTION_KEY définie après import.
 */
function getKey(): Buffer {
  return Buffer.from(process.env.DATA_ENCRYPTION_KEY || '', 'hex');
}

/**
 * Chiffre une chaîne en AES-256-GCM.
 * Si la clé DATA_ENCRYPTION_KEY n'est pas définie (dev mode), retourne la valeur telle quelle.
 * Format de sortie : enc:iv:ciphertext:tag (hex)
 */
export function encrypt(plaintext: string): string {
  const KEY = getKey();
  if (KEY.length !== 32 || !plaintext) return plaintext;
  const iv = crypto.randomBytes(16);
  const cipher = crypto.createCipheriv(ALGORITHM, KEY, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `enc:${iv.toString('hex')}:${encrypted.toString('hex')}:${tag.toString('hex')}`;
}

/**
 * Déchiffre une chaîne chiffrée par encrypt().
 * Si la valeur ne commence pas par "enc:" ou si la clé n'est pas définie, retourne la valeur telle quelle.
 * Cela assure la backward-compatibilité avec les valeurs existantes non chiffrées.
 */
export function decrypt(ciphertext: string): string {
  const KEY = getKey();
  if (!ciphertext.startsWith('enc:') || KEY.length !== 32) return ciphertext;
  const parts = ciphertext.split(':');
  if (parts.length !== 4) return ciphertext;
  const [, ivHex, encHex, tagHex] = parts;
  try {
    const iv = Buffer.from(ivHex, 'hex');
    const tag = Buffer.from(tagHex, 'hex');
    const decipher = crypto.createDecipheriv(ALGORITHM, KEY, iv);
    decipher.setAuthTag(tag);
    return decipher.update(Buffer.from(encHex, 'hex'), undefined, 'utf8') + decipher.final('utf8');
  } catch {
    // Valeur corrompue ou clé incorrecte — retourner telle quelle
    return ciphertext;
  }
}

/**
 * Vérifie si une valeur est chiffrée (commence par "enc:").
 */
export function isEncrypted(value: string): boolean {
  return value.startsWith('enc:');
}

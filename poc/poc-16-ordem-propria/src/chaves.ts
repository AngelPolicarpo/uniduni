import sodium from 'sodium-native';

export type Par = { readonly publicKey: Buffer; readonly secretKey: Buffer };

export function parDe(rotulo: string): Par {
  const seed = Buffer.alloc(32);
  sodium.crypto_generichash(seed, Buffer.from(rotulo, 'utf8'));
  const publicKey = Buffer.alloc(32);
  const secretKey = Buffer.alloc(64);
  sodium.crypto_sign_seed_keypair(publicKey, secretKey, seed);
  return { publicKey, secretKey };
}

export function assina(msg: Uint8Array, k: Par): Buffer {
  const s = Buffer.alloc(64);
  sodium.crypto_sign_detached(s, msg, k.secretKey);
  return s;
}

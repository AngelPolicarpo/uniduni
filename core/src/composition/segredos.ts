// O que este computador guarda cifrado (§5.1, §5.4), e a semente da identidade.
import sodium from 'sodium-native';

/** Quem usa este computador: o par de chaves, e o perfil com que entra numa comunidade. */
export type BootIdentityLike = {
  readonly publicKey: Buffer;
  readonly secretKey: Buffer;
  readonly displayName?: string;
  readonly avatarColor?: number;
};

/**
 * A semente de identidade de §5.1 a partir do par local: `sodium` guarda a chave secreta Ed25519 como
 * `seed ‖ publicKey`, então os 32 primeiros bytes SÃO o `identitySeed` que o backup de §5.5 exporta.
 */
export function identitySeedOf(identity: { readonly secretKey: Buffer }): Buffer {
  if (identity.secretKey.length !== sodium.crypto_sign_SECRETKEYBYTES) throw new Error('Chave secreta de identidade com tamanho inesperado');
  return Buffer.from(identity.secretKey.subarray(0, sodium.crypto_sign_SEEDBYTES));
}

/** Cifra (XChaCha20-Poly1305), com o nonce na frente: as colunas que guardam isto não têm outra para ele. */
export function aeadSealPacked(plain: Buffer, dataKey: Buffer): Buffer {
  const nonce = Buffer.alloc(sodium.crypto_aead_xchacha20poly1305_ietf_NPUBBYTES);
  sodium.randombytes_buf(nonce);
  const enc = Buffer.alloc(plain.length + sodium.crypto_aead_xchacha20poly1305_ietf_ABYTES);
  sodium.crypto_aead_xchacha20poly1305_ietf_encrypt(enc, plain, null, null, nonce, dataKey);
  return Buffer.concat([nonce, enc]);
}

export function aeadOpenPacked(blob: Buffer, dataKey: Buffer): Buffer | null {
  const npub = sodium.crypto_aead_xchacha20poly1305_ietf_NPUBBYTES;
  if (blob.length <= npub + sodium.crypto_aead_xchacha20poly1305_ietf_ABYTES) return null;
  const enc = blob.subarray(npub);
  const plain = Buffer.alloc(enc.length - sodium.crypto_aead_xchacha20poly1305_ietf_ABYTES);
  try {
    sodium.crypto_aead_xchacha20poly1305_ietf_decrypt(plain, null, enc, null, blob.subarray(0, npub), dataKey);
  } catch {
    return null;
  }
  return plain;
}

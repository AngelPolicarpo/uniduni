/** Quem assina. A chave secreta fica com quem a guarda (`l0/identity`) e não passa por aqui. */
export type Par = { readonly publicKey: Buffer; readonly assina: (msg: Uint8Array) => Buffer };

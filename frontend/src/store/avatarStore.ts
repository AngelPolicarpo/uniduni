import { useEffect } from "react";
import { create } from "zustand";

import { api } from "../ipc/api";
import { opcao, useCopias, useStorageStore } from "./storageStore";

/**
 * §6.4.2 (emenda de 2026-12-08) — as fotos de perfil e as imagens de comunidade, por id.
 *
 * O id é o hash dos bytes, então a mesma foto vale em toda comunidade e conversa: uma
 * `query.avatarImage` por id, e o resultado serve a todo `<Avatar>` que o mostre. A foto vira
 * `data:` URL — o teto é 16 KiB, e assim nada precisa de `revokeObjectURL` quando sai do cache.
 *
 * O cache é LRU de `LIMITE` entradas. Uma falha (a foto ainda não chegou à projeção, o núcleo
 * reiniciando) não é definitiva: o id pode ser pedido de novo depois de `REPETIR_APOS_MS`, e
 * até lá o avatar mostra as iniciais.
 */

const LIMITE = 256;
export const REPETIR_APOS_MS = 15_000;

interface AvatarState {
  /** id → `data:` URL, na ordem de uso (o mais antigo primeiro). */
  imagens: Record<string, string>;
  /** Pede os bytes de `imageId`, se ainda não há nem pedido em voo nem falha recente. */
  pedir(imageId: string): void;
  /** Guarda bytes já conhecidos (a própria foto, logo depois de escolhê-la). */
  guardar(imageId: string, base64: string): void;
}

/** A `data:` URL de um WebP em base64, já salvo ou ainda só escolhido. */
export function urlDaImagem(base64: string): string {
  return `data:image/webp;base64,${base64}`;
}

const emVoo = new Set<string>();
const falhasEm = new Map<string, number>();

function comLimite(imagens: Record<string, string>, id: string, url: string): Record<string, string> {
  const proximo: Record<string, string> = {};
  for (const [k, v] of Object.entries(imagens)) if (k !== id) proximo[k] = v;
  proximo[id] = url;
  const chaves = Object.keys(proximo);
  for (let i = 0; i < chaves.length - LIMITE; i++) delete proximo[chaves[i]!];
  return proximo;
}

export const useAvatarStore = create<AvatarState>()((set, get) => ({
  imagens: {},
  pedir(imageId) {
    if (get().imagens[imageId] !== undefined || emVoo.has(imageId)) return;
    const falhou = falhasEm.get(imageId);
    if (falhou !== undefined && Date.now() - falhou < REPETIR_APOS_MS) return;
    emVoo.add(imageId);
    // `Promise.resolve().then`: um transporte ausente (harness, teste) falha aqui dentro, e
    // vira falha do pedido em vez de exceção no efeito de quem desenha.
    Promise.resolve()
      .then(() => api.avatarImage(imageId))
      .then((r) => {
        falhasEm.delete(imageId);
        get().guardar(imageId, r.base64);
      })
      .catch(() => {
        falhasEm.set(imageId, Date.now());
      })
      .finally(() => {
        emVoo.delete(imageId);
      });
  },
  guardar(imageId, base64) {
    set((s) => ({ imagens: comLimite(s.imagens, imageId, urlDaImagem(base64)) }));
  },
}));

/** A `data:` URL da foto, ou `null` enquanto não há (e então quem desenha mostra iniciais). */
export function useAvatarImage(imageId: string | undefined): string | null {
  const id = "avatar." + imageId;
  const exibir = useStorageStore((s) => opcao(s.exibir, "avatar", id, true));
  const guardar = useStorageStore((s) => opcao(s.preservar, "avatar", id, false));
  const preservada = useCopias((s) => s.itens?.get(id)?.conteudo);
  const url = useAvatarStore((s) => (imageId === undefined ? undefined : s.imagens[imageId]));
  useEffect(() => {
    if ((exibir || guardar) && imageId !== undefined && !url && !preservada) useAvatarStore.getState().pedir(imageId);
  }, [imageId, url, exibir, guardar, preservada]);
  return exibir ? url ?? preservada ?? null : null;
}

/** Só para testes: esquece pedidos e falhas. */
export function limparCacheDeAvatares(): void {
  emVoo.clear();
  falhasEm.clear();
  useAvatarStore.setState({ imagens: {} });
}

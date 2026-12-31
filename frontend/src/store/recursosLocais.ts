import { createElement, useEffect, useMemo, useState } from "react";
import { atualizar, consultar, type Copia } from "./arquivoLocal";
import { useAvatarStore } from "./avatarStore";
import { useCommunityStore } from "./communityStore";
import { useDmStore } from "./dmStore";
import { useMessageStore } from "./messageStore";
import { contaDoDocumento } from "./persistenciaPorConta";
import { chaveConversa, chaveMensagem, opcao, useCopias, useStorageStore } from "./storageStore";
import { useToastStore } from "./toastStore";

export type Catalogo = { itens: Map<string, Copia>; conversas: Map<string, string> };

export function useCatalogo(): Catalogo {
  const canais = useMessageStore((s) => s.remoteMessages);
  const contatos = useDmStore((s) => s.conversas);
  const diretas = useDmStore((s) => s.porConversa);
  const remoto = useCommunityStore((s) => s.remote);
  const imagens = useAvatarStore((s) => s.imagens);
  return useMemo(() => {
    const itens = new Map<string, Copia>();
    const conversas = new Map<string, string>();
    const nomes = new Map<string, string>();
    for (const c of Object.values(remoto.communities)) if (c.iconImageId) nomes.set(c.iconImageId, c.name);
    for (const lista of Object.values(remoto.membersByCommunity))
      for (const m of lista) if (m.avatarImageId) nomes.set(m.avatarImageId, m.displayName);
    for (const c of contatos) {
      if (c.peer.avatarImageId) nomes.set(c.peer.avatarImageId, c.peer.displayName);
      conversas.set(chaveConversa(c.conversationId), c.peer.displayName);
    }
    for (const [hash, conteudo] of Object.entries(imagens)) {
      const id = "avatar." + hash;
      itens.set(id, { id, tipo: "avatar", nome: nomes.get(hash) ?? "Imagem " + hash.slice(0, 8), conteudo, data: 0 });
    }
    for (const c of Object.values(remoto.channels)) if (c.type === "text")
      conversas.set(chaveConversa(c.id), [remoto.communities[c.communityId]?.name, "#" + c.name].filter(Boolean).join(" · "));
    function incluir(onde: string, msg: string, data: number, autor: string, conteudo: string) {
      const conversa = chaveConversa(onde);
      const id = chaveMensagem(onde, msg);
      const nome = [conversas.get(conversa) ?? "Conversa", autor].join(" · ");
      itens.set(id, { id, conversa, tipo: "history", nome, data, conteudo });
    }
    for (const [canal, lista] of Object.entries(canais)) for (const m of lista) {
      if (!m.deleted && !m.hiddenByBan) incluir(canal, m.id, Date.parse(m.timestamp), m.autor?.displayName ?? m.authorId.slice(0, 8),
        [m.content, ...m.attachments.map((a) => a.name)].filter(Boolean).join("\n"));
    }
    for (const [chat, lista] of Object.entries(diretas)) for (const m of lista.mensagens) {
      if (!m.deleted) incluir(chat, m.id, m.ts, m.author.displayName, [m.content, m.attachment?.name].filter(Boolean).join("\n"));
    }
    return { itens, conversas };
  }, [canais, contatos, diretas, remoto, imagens]);
}

export function proximaGravacao(copias: Map<string, Copia>, itens: Map<string, Copia>, regras: Record<string, boolean>) {
  const incluir: Copia[] = [];
  const apagar: string[] = [];
  const manter = (x: Copia) => opcao(regras, x.tipo, x.id, false, x.conversa);
  for (const item of itens.values()) {
    const atual = copias.get(item.id);
    if (manter(item) && (atual?.conteudo !== item.conteudo || atual?.nome !== item.nome)) incluir.push(item);
  }
  for (const salva of copias.values()) if (!manter(salva)) apagar.push(salva.id);
  return { incluir, apagar };
}

function falhou() {
  useToastStore.getState().showToast("Falha ao acessar as cópias locais. Verifique o espaço disponível.", "error");
}

/** Processa uma transação por vez. Uma mudança durante a gravação será comparada ao resultado já confirmado. */
export function PreservarRecursos() {
  const regras = useStorageStore((s) => s.preservar);
  const salvas = useCopias((s) => s.itens);
  useEffect(() => {
    if (typeof indexedDB === "undefined") return;
    let saiu = false;
    void consultar(contaDoDocumento(), "copias").then((dados) => {
      if (!saiu) useCopias.setState({ itens: new Map(dados.map((c) => [c.id, c])) });
    }).catch(falhou);
    return () => { saiu = true; };
  }, []);
  if (!salvas || (!salvas.size && !Object.values(regras).some(Boolean))) return null;
  return createElement(Gravacao, { copias: salvas, regras });
}

function Gravacao({ copias, regras }: { copias: Map<string, Copia>; regras: Record<string, boolean> }) {
  const { itens } = useCatalogo();
  const [ocupada, gravando] = useState(false);
  useEffect(() => {
    if (ocupada) return;
    const { incluir, apagar } = proximaGravacao(copias, itens, regras);
    if (!incluir.length && !apagar.length) return;
    gravando(true);
    void atualizar(contaDoDocumento(), "copias", incluir, apagar).then(() => {
      const proximas = new Map(copias);
      for (const id of apagar) proximas.delete(id);
      for (const item of incluir) proximas.set(item.id, item);
      useCopias.setState({ itens: proximas });
      gravando(false);
    }).catch(falhou);
  }, [copias, itens, regras, ocupada]);
  return null;
}

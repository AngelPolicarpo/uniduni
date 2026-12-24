import { Ban, Bell, BellOff, Pencil, Trash2, Undo2, UserRound } from "lucide-react";

import { acoesDaConversa, podeEscreverNaConversa, podeRenomearContato } from "./dmRegras";
import type { MenuItem } from "../../components/ui/Menu";
import type { DmConvState } from "../../ipc/dto";

/** Os diálogos que um item do menu abre — quem os monta é `DmDialogosDaConversa`. */
export type DialogoDaConversa = "bloquear" | "esquecer" | "recusar" | "editar-perfil" | "renomear";

export interface ContextoDoMenuDaConversa {
  state: DmConvState;
  /** Há nome do contato dado por mim (emenda de 2026-09-13)? Muda o rótulo de renomear. */
  temNomeLocal: boolean;
  muda: boolean;
  alternarMudo: (muda: boolean) => void;
  desbloquear: () => void;
  abrir: (dialogo: DialogoDaConversa) => void;
}

const ICONE = 16;

/**
 * Os itens do "⋯" do cabeçalho da conversa e do menu de contexto da linha da lista — a
 * MESMA lista, nos dois lugares (emenda de 2026-12-10). Antes ela existia só no cabeçalho, e
 * "Renomear contato" só era achado por quem já tinha aberto a conversa e o "⋯".
 *
 * O pedido recebido não tem este menu: tudo o que se faz com ele (aceitar, recusar, bloquear)
 * já está à vista na barra do pedido, e silenciar não vale nada antes do aceite (§10, 3.1a).
 *
 * §15 — item aparece só quando a ação existe naquele estado; nada de
 * desabilitado-mas-visível. `acoesDaConversa` e `podeRenomearContato` decidem.
 */
export function itensDoMenuDaConversa(c: ContextoDoMenuDaConversa): MenuItem[] {
  const acoes = acoesDaConversa(c.state);
  return [
    // B63(b) — como o mudo de canal: tira a conversa da conta do selo sem avisar ninguém.
    // Vale em qualquer estado visível (inclusive bloqueada).
    c.muda
      ? {
          id: "reativar-notificacoes",
          label: "Reativar notificações",
          icon: <Bell size={ICONE} strokeWidth={2} />,
          onSelect: () => c.alternarMudo(false),
        }
      : {
          id: "silenciar-conversa",
          label: "Silenciar conversa",
          icon: <BellOff size={ICONE} strokeWidth={2} />,
          onSelect: () => c.alternarMudo(true),
        },
    ...(podeRenomearContato(c.state)
      ? [
          {
            id: "renomear-contato",
            label: c.temNomeLocal ? "Mudar o nome do contato" : "Renomear contato",
            icon: <Pencil size={ICONE} strokeWidth={2} />,
            onSelect: () => c.abrir("renomear"),
          },
        ]
      : []),
    // O perfil é um registro no meu log (`dm.profile`): onde não posso escrever, o núcleo recusa.
    ...(podeEscreverNaConversa(c.state)
      ? [
          {
            id: "editar-perfil",
            label: "Editar meu perfil nesta conversa",
            icon: <UserRound size={ICONE} strokeWidth={2} />,
            onSelect: () => c.abrir("editar-perfil"),
          },
        ]
      : []),
    ...(acoes.includes("desbloquear")
      ? [
          {
            id: "desbloquear",
            label: "Desbloquear",
            icon: <Undo2 size={ICONE} strokeWidth={2} />,
            onSelect: c.desbloquear,
          },
        ]
      : []),
    ...(acoes.includes("bloquear")
      ? [
          {
            id: "bloquear",
            label: "Bloquear",
            icon: <Ban size={ICONE} strokeWidth={2} />,
            onSelect: () => c.abrir("bloquear"),
          },
        ]
      : []),
    ...(acoes.includes("esquecer")
      ? [
          {
            id: "esquecer",
            label: "Esquecer conversa",
            icon: <Trash2 size={ICONE} strokeWidth={2} />,
            danger: true,
            onSelect: () => c.abrir("esquecer"),
          },
        ]
      : []),
  ];
}

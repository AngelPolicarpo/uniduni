import { acoesDaConversa, podeRenomearContato } from "./dmRegras";
import type { MenuItem } from "../../components/ui/Menu";
import type { DmConvState } from "../../ipc/dto";

/** Os diálogos que um item do menu abre — quem os monta é `DmDialogosDaConversa`. */
export type DialogoDaConversa = "bloquear" | "esquecer" | "editar-perfil" | "renomear";

export interface ContextoDoMenuDaConversa {
  state: DmConvState;
  /** Há nome do contato dado por mim (emenda de 2026-09-13)? Muda o rótulo de renomear. */
  temNomeLocal: boolean;
  muda: boolean;
  alternarMudo: (muda: boolean) => void;
  aceitar: () => void;
  desbloquear: () => void;
  abrir: (dialogo: DialogoDaConversa) => void;
}

/**
 * Os itens do "⋯" do cabeçalho da conversa e do menu de contexto da linha da lista — a
 * MESMA lista, nos dois lugares (emenda de 2026-12-10). Antes ela existia só no cabeçalho, e
 * "Renomear contato" só era achado por quem já tinha aberto a conversa e o "⋯".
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
      ? { id: "reativar-notificacoes", label: "Reativar notificações", onSelect: () => c.alternarMudo(false) }
      : { id: "silenciar-conversa", label: "Silenciar conversa", onSelect: () => c.alternarMudo(true) },
    ...(acoes.includes("aceitar") ? [{ id: "aceitar", label: "Aceitar conversa", onSelect: c.aceitar }] : []),
    ...(podeRenomearContato(c.state)
      ? [
          {
            id: "renomear-contato",
            label: c.temNomeLocal ? "Mudar o nome do contato" : "Renomear contato",
            onSelect: () => c.abrir("renomear"),
          },
        ]
      : []),
    { id: "editar-perfil", label: "Editar meu perfil nesta conversa", onSelect: () => c.abrir("editar-perfil") },
    ...(acoes.includes("desbloquear") ? [{ id: "desbloquear", label: "Desbloquear", onSelect: c.desbloquear }] : []),
    ...(acoes.includes("bloquear") ? [{ id: "bloquear", label: "Bloquear", onSelect: () => c.abrir("bloquear") }] : []),
    ...(acoes.includes("esquecer")
      ? [{ id: "esquecer", label: "Esquecer conversa", danger: true, onSelect: () => c.abrir("esquecer") }]
      : []),
  ];
}

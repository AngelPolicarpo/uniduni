import { Copy, Pencil } from "lucide-react";

import { Avatar } from "../../components/ui/Avatar";
import { Button } from "../../components/ui/Button";
import { Popover } from "../../components/ui/Popover";
import { copiarTexto } from "../../lib/copiar";
import { useToastStore } from "../../store/toastStore";
import { aparenciaDoPar, corDoPar, nomeDoContato, podeRenomearContato, temNomeProprio } from "./dmRegras";
import { useEmComum, useNomeLocalDoContato } from "./useNomeDoContato";
import type { DmConversationItem } from "../../ipc/dto";

export interface DmPessoaCardProps {
  conversa: DmConversationItem;
  anchor: DOMRect;
  onClose: () => void;
  /** Abre o modal de nome do contato (`DmNomeDoContatoModal`). */
  onRenomear: () => void;
}

/**
 * Quem é a pessoa do outro lado (emenda de 2026-12-10 a U-33) — o cartão que o nome no
 * cabeçalho da conversa abre.
 *
 * Numa conversa direta o único nome que vem do par é o que ele mesmo escolheu, e a chave é
 * o único fato. O cartão junta o resto que esta máquina sabe: o nome que EU dei (só aqui), o
 * `handle` que amarra o nome à chave (**L-5**), a chave inteira para conferir ou entregar
 * (**L-24**), e as comunidades em comum com o nome que a pessoa usa em cada uma — o mesmo
 * predicado da política de contato (§31.9 regra 5, `query.sharedCommunities`).
 *
 * Nada aqui é escrito pelo par sem rótulo: o nome dele aparece como "o nome que a pessoa
 * usa", e o meu como "nome do contato".
 */
export function DmPessoaCard({ conversa, anchor, onClose, onRenomear }: DmPessoaCardProps) {
  const { peer } = conversa;
  const nomeLocal = useNomeLocalDoContato(conversa.conversationId);
  const emComum = useEmComum(peer.key);
  const nome = nomeDoContato(peer, nomeLocal, emComum);
  const showToast = useToastStore((s) => s.showToast);
  const renomeia = podeRenomearContato(conversa.state);

  return (
    <Popover anchor={anchor} onClose={onClose} label={`Sobre ${nome}`} placement="below">
      <div className="flex flex-col gap-4 p-4">
        <div className="flex items-center gap-3">
          <Avatar name={nome} color={corDoPar(peer.avatarColor)} {...aparenciaDoPar(peer)} size="lg" />
          <div className="min-w-0">
            <p className="truncate text-heading-2 text-text-primary">{nome}</p>
            {nomeLocal !== undefined && (
              <p className="truncate text-meta text-text-secondary">
                Nome do contato · só você vê
              </p>
            )}
            {temNomeProprio(peer) && nome !== peer.displayName && (
              <p className="truncate text-meta text-text-secondary">
                Nome que a pessoa usa: {peer.displayName}
              </p>
            )}
            <p className="truncate text-meta text-text-tertiary">{peer.handle}</p>
          </div>
        </div>

        <div>
          <p className="text-caption text-text-tertiary uppercase">Comunidades em comum</p>
          {emComum === undefined ? null : emComum.length === 0 ? (
            <p className="mt-1 text-body text-text-secondary">
              Nenhuma. Vocês só se conhecem por esta conversa.
            </p>
          ) : (
            <ul className="mt-1.5 flex flex-col gap-1">
              {emComum.map((c) => (
                <li key={c.communityId} className="min-w-0 text-body text-text-secondary">
                  <span className="text-text-primary">{c.name}</span>
                  {" · como "}
                  {c.displayName}
                  {c.nickname !== undefined && c.nickname !== c.displayName && ` (apelido: ${c.nickname})`}
                </li>
              ))}
            </ul>
          )}
        </div>

        {/* L-24 — a chave é o endereço. Inteira, como em Minha conta (U-34). */}
        <div>
          <p className="text-caption text-text-tertiary uppercase">Chave pública</p>
          <div className="mt-1.5 flex items-center gap-2 rounded-md border border-border-default bg-surface-app py-2 pr-2 pl-3">
            <p className="min-w-0 flex-1 select-all font-mono text-meta break-all text-text-secondary">
              {peer.key}
            </p>
            <Button
              variant="ghost"
              size="sm"
              aria-label="Copiar chave pública"
              className="shrink-0"
              onClick={() =>
                void copiarTexto(peer.key).then((ok) =>
                  showToast(
                    ok ? "Chave copiada" : "Não foi possível copiar a chave",
                    ok ? "success" : "error",
                  ),
                )
              }
            >
              <Copy size={16} strokeWidth={2} aria-hidden="true" />
            </Button>
          </div>
        </div>

        {renomeia && (
          <div className="flex flex-col gap-1.5 border-t border-border-subtle pt-4">
            <Button variant="secondary" size="sm" fullWidth onClick={onRenomear}>
              <Pencil size={16} strokeWidth={2} aria-hidden="true" />
              {nomeLocal !== undefined ? "Mudar o nome do contato" : "Dar um nome a este contato"}
            </Button>
            <p className="text-meta text-text-tertiary">
              Só você vê este nome, e só neste aparelho.
            </p>
          </div>
        )}
      </div>
    </Popover>
  );
}

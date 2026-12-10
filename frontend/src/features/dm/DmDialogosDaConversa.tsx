import {
  DmBloquearModal,
  DmEsquecerModal,
  DmNomeDoContatoModal,
  DmPerfilConversaModal,
} from "./DmDialogs";
import { bloquearConversa, definirPerfil, esquecerConversa } from "../../live/dm";
import { useDmStore } from "../../store/dmStore";
import { useIdentityStore } from "../../store/identityStore";
import type { DialogoDaConversa } from "./menuDaConversa";
import type { DmConversationItem } from "../../ipc/dto";

export interface DmDialogosDaConversaProps {
  conversa: DmConversationItem;
  /** O nome que esta máquina mostra para o par (`nomeDoContato`). */
  nome: string;
  aberto: DialogoDaConversa | null;
  onClose: () => void;
}

/**
 * Os quatro diálogos que os itens de `itensDoMenuDaConversa` abrem, montados juntos para o
 * cabeçalho da conversa e a linha da lista abrirem os mesmos (emenda de 2026-12-10).
 */
export function DmDialogosDaConversa({ conversa, nome, aberto, onClose }: DmDialogosDaConversaProps) {
  const id = conversa.conversationId;
  const euHex = useIdentityStore((s) => s.identity?.publicKey ?? null);
  const nomeDaIdentidade = useIdentityStore((s) => s.identity?.displayName ?? "");
  // O nome que EU uso nesta conversa: o `dm.profile` do meu lado chega no autor das minhas
  // mensagens (o `DmPeerRef` sai da linha corrente de `dm_participants`, não da história).
  // Sem mensagem minha carregada, vale o da identidade — que é o que a gênese leva (§31.5,
  // emenda de 2026-12-10). Antes o campo nascia sempre com o da identidade, e quem já tinha
  // trocado o nome nesta conversa o via voltar ao abrir o modal.
  const meuNomeNaConversa = useDmStore((s) =>
    euHex === null
      ? undefined
      : s.porConversa[id]?.mensagens.find((m) => m.author.key === euHex)?.author.displayName,
  );
  const nomeAtual = meuNomeNaConversa ?? nomeDaIdentidade;

  return (
    <>
      <DmBloquearModal
        open={aberto === "bloquear"}
        nomeDoPar={nome}
        onClose={onClose}
        onConfirm={() => void bloquearConversa(id)}
      />
      <DmEsquecerModal
        open={aberto === "esquecer"}
        nomeDoPar={nome}
        onClose={onClose}
        onConfirm={() => void esquecerConversa(id)}
      />
      {/* `key`: o campo nasce do nome atual, e o nome atual pode chegar depois da montagem. */}
      <DmPerfilConversaModal
        key={nomeAtual}
        open={aberto === "editar-perfil"}
        nomeAtual={nomeAtual}
        onClose={onClose}
        onConfirm={(novoNome) => void definirPerfil(id, novoNome)}
      />
      <DmNomeDoContatoModal
        open={aberto === "renomear"}
        conversationId={id}
        peer={conversa.peer}
        onClose={onClose}
      />
    </>
  );
}

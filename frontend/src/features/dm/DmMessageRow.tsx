import { useRef, useState } from "react";
import { CheckCheck, Clock, Copy, Pencil, Trash2 } from "lucide-react";

import type { MenuItem, PontoDeMenu } from "../../components/ui/Menu";
import { Tooltip } from "../../components/ui/Tooltip";
import { useGestoDeContexto } from "../../components/ui/useGestoDeContexto";
import { copiarTexto } from "../../lib/copiar";
import { useDmStore } from "../../store/dmStore";
import { mostrarMensagem, useStorageStore } from "../../store/storageStore";
import { useToastStore } from "../../store/toastStore";
import { AttachmentCard } from "../channel/AttachmentCard";
import { MessageEditor } from "../channel/MessageEditor";
import { TEXTO_MENSAGEM_APAGADA } from "../channel/citacao";
import { ApagarMensagem } from "../mensagens/ApagarMensagem";
import { BarraDeAcoes } from "../mensagens/BarraDeAcoes";
import { CorpoDaMensagem } from "../mensagens/CorpoDaMensagem";
import { LinhaDaMensagem } from "../mensagens/LinhaDaMensagem";
import { LinhaDeResposta } from "../mensagens/LinhaDeResposta";
import { BarraDeReacoes, ChipDeReacao } from "../mensagens/Reacoes";
import { quemReagiu } from "../mensagens/quemReagiu";
import { useEdicaoNoLugar } from "../mensagens/useEdicaoNoLugar";
import { anexo } from "../../live/adaptadores";
import { apenasRotuloDeMidia } from "../channel/edicaoDoCampo";
import { apagarMensagem, editarMensagem, reagir } from "../../live/dm";
import { textoSemMarcacao } from "../../live/markdown";
import { aparenciaDoPar, corDoPar, marcasDaMensagem, rotuloDeEntrega } from "./dmRegras";
import type { DmMessageDto } from "../../ipc/dto";

/**
 * Uma mensagem da conversa direta: a linha do canal (`LinhaDaMensagem`) com o que só existe aqui.
 *
 * As três coisas que este componente **não** faz, e que são o conteúdo normativo de
 * U-33 (a lógica está em `dmRegras.ts`, que é onde o teste a alcança):
 *
 * - não afirma a causa de "não entregue" (**L-26**, **L-28**);
 * - não escreve "lido" em lugar nenhum (§31.11: o `ack` é chegada, não leitura);
 * - não esconde nem corrige a marca de ordem provisória (**L-27**).
 */
export interface DmMessageRowProps {
  mensagem: DmMessageDto;
  /** Continuação do mesmo autor dentro da janela de agrupamento (§9, 2.1). */
  agrupada: boolean;
  agora: number;
  propria?: boolean;
  /** Se a outra pessoa já a recebeu (§31.11). Ausente: não há o que dizer sobre isso nesta linha. */
  entregue?: boolean | undefined;
  /** Bloqueada, pedido ainda não aceito ou divergida: o núcleo recusa toda escrita. */
  somenteLeitura?: boolean;
  /** Destaque breve de quem chega por uma citação (§9 2.1). */
  destacada?: boolean;
  /** Leva à mensagem que esta cita. `indoPara` é a que ainda está vindo. */
  aoIrAteCitada?: (messageId: string) => void;
  indoPara?: string | null;
  /**
   * Como nomear um autor. O padrão é o nome que ele escolheu; a conversa passa o nome do
   * contato (emenda de 2026-09-13), que vale só para o par.
   */
  nomeDe?: (autor: DmMessageDto["author"]) => string;
  onResponder?: (mensagem: DmMessageDto) => void;
  /** O avatar e o nome do PAR abrem o cartão da pessoa (emenda de 2026-12-10 a U-33). */
  onAbrirAutor?: (ancora: DOMRect) => void;
}

const ICONE = 16;

export function DmMessageRow({
  mensagem,
  agrupada,
  agora,
  propria = false,
  entregue,
  somenteLeitura = false,
  destacada = false,
  aoIrAteCitada,
  indoPara = null,
  nomeDe = (autor) => autor.displayName,
  onResponder,
  onAbrirAutor,
}: DmMessageRowProps) {
  const aceita = useDmStore((s) => !!mensagem.attachment && s.conversas.some((c) => c.conversationId === mensagem.conversationId && c.state === "accepted"));
  const [menu, setMenu] = useState<{ ponto: PontoDeMenu | null } | null>(null);
  const [confirmandoApagar, setConfirmandoApagar] = useState(false);
  const [salvandoEdicao, setSalvandoEdicao] = useState(false);
  const artigo = useRef<HTMLElement>(null);
  const showToast = useToastStore((st) => st.showToast);
  const apagada = mensagem.deleted || mensagem.content === null;
  const arquivo = mensagem.attachment && anexo(mensagem.attachment, mensagem.conversationId);
  const linhaId = `msg-${mensagem.id}`;
  const { editando, editar, terminar: terminarEdicao } = useEdicaoNoLugar(linhaId, !apagada, artigo);

  const { replyTo: resposta, reactions: reacoes } = mensagem;
  // A citada que está na tela manda, como no canal: ela já sabe que foi editada ou apagada.
  const citada = useDmStore((st) =>
    resposta === undefined
      ? undefined
      : st.porConversa[mensagem.conversationId]?.mensagens.find((m) => m.id === resposta.messageId),
  );
  const trecho = citada !== undefined ? citada.content : resposta?.deleted === true ? null : (resposta?.excerpt ?? null);
  const exibeCitada = useStorageStore((s) => !resposta ||
    mostrarMensagem(s, mensagem.conversationId, resposta.messageId, citada?.ts ?? 0));

  const gesto = useGestoDeContexto((ponto) => setMenu({ ponto }), !apagada && !editando);

  /** Escolher o emoji com que já reagi tira a reação, como no canal. */
  function alternarReacao(emoji: string) {
    const minha = reacoes.some((r) => r.emoji === emoji && r.mine);
    void reagir(mensagem.conversationId, mensagem.id, emoji, !minha);
  }

  const itens: MenuItem[] = [];
  const texto = (mensagem.content ?? "").trim();
  if (texto !== "")
    itens.push({
      id: "copy-text",
      label: "Copiar texto",
      icon: <Copy size={ICONE} strokeWidth={2} />,
      onSelect: () =>
        void copiarTexto(texto).then((ok) =>
          showToast(ok ? "Texto copiado" : "Não foi possível copiar o texto.", ok ? "success" : "error"),
        ),
    });
  if (propria && !somenteLeitura) {
    itens.push({
      id: "edit",
      label: "Editar mensagem",
      icon: <Pencil size={ICONE} strokeWidth={2} />,
      onSelect: editar,
    });
    itens.push({
      id: "delete",
      label: "Apagar mensagem",
      icon: <Trash2 size={ICONE} strokeWidth={2} />,
      danger: true,
      onSelect: () => setConfirmandoApagar(true),
    });
  }

  const entrega = entregue === undefined ? undefined : rotuloDeEntrega(entregue, mensagem.ts, agora);
  const marcas = marcasDaMensagem(mensagem);
  const nome = nomeDe(mensagem.author);

  return (
    <LinhaDaMensagem
      id={linhaId}
      mensagemId={mensagem.id}
      autor={{
        nome,
        avatar: { color: corDoPar(mensagem.author.avatarColor), ...aparenciaDoPar(mensagem.author) },
        dica: mensagem.author.handle,
        aoAbrir: onAbrirAutor,
        rotuloDoAvatar: `Sobre ${nome}`,
      }}
      enviadaEm={new Date(mensagem.ts)}
      // Quem responde começa um bloco novo (§9 2.1).
      inicioDeGrupo={!agrupada || resposta !== undefined}
      destacada={destacada}
      ref={artigo}
      gesto={gesto}
      acima={
        resposta && exibeCitada && (
          <LinhaDeResposta
            autor={nomeDe(resposta.author)}
            texto={trecho === null ? TEXTO_MENSAGEM_APAGADA : textoSemMarcacao(trecho).slice(0, 200)}
            nota={trecho === null}
            aoIr={trecho === null ? undefined : aoIrAteCitada && (() => aoIrAteCitada(resposta.messageId))}
            indo={indoPara === resposta.messageId}
          />
        )
      }
      acoes={
        !editando &&
        !apagada && (
          <BarraDeAcoes
            aoReagir={somenteLeitura ? undefined : alternarReacao}
            aoResponder={somenteLeitura || !onResponder ? undefined : () => onResponder(mensagem)}
            itens={itens}
            menuAberto={menu !== null}
            ponto={menu?.ponto ?? null}
            aoMudarMenu={(aberto) => setMenu(aberto ? { ponto: null } : null)}
          />
        )
      }
    >
      {apagada ? (
        // A26 — o tombstone apaga o conteúdo da projeção, não os bytes. "Apagada" é a
        // verdade da interface, e a spec é explícita em não prometer mais que isso.
        <p className="text-body text-text-tertiary italic">{TEXTO_MENSAGEM_APAGADA}</p>
      ) : editando ? (
        <MessageEditor
          message={{ content: mensagem.content ?? "" }}
          salvando={salvandoEdicao}
          onCancel={terminarEdicao}
          onSave={(novo) => {
            // Só fecha com a edição escrita: fechar antes perdia o texto que o núcleo recusasse.
            setSalvandoEdicao(true);
            void editarMensagem(mensagem.conversationId, mensagem.id, novo).then((escrita) => {
              setSalvandoEdicao(false);
              if (escrita) terminarEdicao();
            });
          }}
        />
      ) : mensagem.editedAt === undefined && apenasRotuloDeMidia(mensagem.content, arquivo?.kind) ? null : (
        <CorpoDaMensagem texto={mensagem.content ?? ""} editada={mensagem.editedAt !== undefined} />
      )}

      {/* §31.14 — o cartão do canal. O escopo do arquivo, numa conversa direta, é a conversa. */}
      {arquivo && (
        <AttachmentCard attachment={arquivo} own={propria} manual={!aceita} />
      )}

      {reacoes.length > 0 && (
        <BarraDeReacoes podeReagir={!somenteLeitura} aoReagir={alternarReacao}>
          {reacoes.map(({ emoji, count, mine, reactors }) => (
            <ChipDeReacao
              key={emoji}
              emoji={emoji}
              contagem={count}
              minha={mine}
              rotulo={quemReagiu(emoji, count, reactors.map(nomeDe))}
              podeReagir={!somenteLeitura}
              aoAlternar={() => alternarReacao(emoji)}
            />
          ))}
        </BarraDeReacoes>
      )}

      <p className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 empty:hidden">
        {/* L-27 — marcado, nunca corrigido e nunca escondido. */}
        {marcas.map((marca) => (
          <Tooltip key={marca.id} label={marca.detalhe} side="top">
            <span className="rounded-sm bg-conn-degraded/15 px-1 py-px text-caption text-text-secondary">
              {marca.rotulo}
            </span>
          </Tooltip>
        ))}

        {entrega && (
          <Tooltip label={entrega.detalhe} side="top">
            <span className="inline-flex items-center gap-1 text-meta text-text-tertiary">
              {entregue ? (
                <CheckCheck size={14} strokeWidth={2} aria-hidden="true" className="text-accent-readable" />
              ) : (
                <Clock size={12} strokeWidth={2} aria-hidden="true" />
              )}
              {entrega.texto}
            </span>
          </Tooltip>
        )}
      </p>

      {confirmandoApagar && (
        <ApagarMensagem
          registro="da conversa"
          aoConfirmar={() => void apagarMensagem(mensagem.conversationId, mensagem.id)}
          aoFechar={() => setConfirmandoApagar(false)}
        >
          A mensagem some para vocês dois e dá lugar a “{TEXTO_MENSAGEM_APAGADA}”. Não pode ser
          desfeito.
        </ApagarMensagem>
      )}
    </LinhaDaMensagem>
  );
}

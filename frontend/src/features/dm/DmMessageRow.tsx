import { useEffect, useRef, useState } from "react";
import { CheckCheck, Clock, Copy, Pencil, Trash2 } from "lucide-react";

import type { MenuItem, PontoDeMenu } from "../../components/ui/Menu";
import { Tooltip } from "../../components/ui/Tooltip";
import { useGestoDeContexto } from "../../components/ui/useGestoDeContexto";
import { copiarTexto } from "../../lib/copiar";
import { useDmStore } from "../../store/dmStore";
import { useToastStore } from "../../store/toastStore";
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
import { apagarMensagem, carregarComplemento, editarMensagem, reagir } from "../../live/dm";
import { textoSemMarcacao } from "../../live/markdown";
import { DmAttachmentCard } from "./DmAttachmentCard";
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
  /** "Entregue" vale para tudo o que veio antes (§31.11): só a última entregue leva o rótulo. */
  mostrarEntregue?: boolean;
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
  mostrarEntregue = true,
  somenteLeitura = false,
  destacada = false,
  aoIrAteCitada,
  indoPara = null,
  nomeDe = (autor) => autor.displayName,
  onResponder,
  onAbrirAutor,
}: DmMessageRowProps) {
  const [menu, setMenu] = useState<{ ponto: PontoDeMenu | null } | null>(null);
  const [confirmandoApagar, setConfirmandoApagar] = useState(false);
  const [salvandoEdicao, setSalvandoEdicao] = useState(false);
  const artigo = useRef<HTMLElement>(null);
  const showToast = useToastStore((st) => st.showToast);
  const apagada = mensagem.deleted || mensagem.content === null;
  const linhaId = `msg-${mensagem.id}`;
  const { editando, editar, terminar: terminarEdicao } = useEdicaoNoLugar(linhaId, !apagada, artigo);

  // A lista não traz as reações nem a citação (§31.16.3): a linha pede as dela ao entrar na tela.
  const complemento = useDmStore((st) => st.complementos[mensagem.id]);
  useEffect(() => {
    if (complemento === undefined) void carregarComplemento(mensagem.conversationId, mensagem.id);
  }, [complemento, mensagem.conversationId, mensagem.id]);
  const resposta = mensagem.replyTo ?? complemento?.replyTo;
  // A citada que está na tela manda, como no canal: ela já sabe que foi editada ou apagada.
  const citada = useDmStore((st) =>
    resposta === undefined
      ? undefined
      : st.porConversa[mensagem.conversationId]?.mensagens.find((m) => m.id === resposta.messageId),
  );
  const trecho = citada !== undefined ? citada.content : resposta?.deleted === true ? null : (resposta?.excerpt ?? null);
  const reacoes = apagada ? [] : (complemento?.reactions ?? []);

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
          showToast(ok ? "Texto copiado" : "Não foi possível copiar o texto", ok ? "success" : "error"),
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

  const entrega = rotuloDeEntrega(mensagem, agora);
  const entregue = mensagem.delivery === "delivered";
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
        resposta && (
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
      ) : (
        <CorpoDaMensagem texto={mensagem.content ?? ""} editada={mensagem.editedAt !== undefined} />
      )}

      {/*
        §31.14 — o anexo sobrevive ao tombstone da mensagem? Não: `dm.delete` apaga o
        `content` da projeção, e mostrar o arquivo de uma mensagem apagada devolveria o
        que a pessoa mandou tirar da vista.
      */}
      {mensagem.hasAttachment && !apagada && (
        <DmAttachmentCard
          conversationId={mensagem.conversationId}
          messageId={mensagem.id}
          propria={propria}
        />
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

        {entrega && (!entregue || mostrarEntregue) && (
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
          A mensagem some da conversa dos dois ao sincronizar. No lugar dela fica “{TEXTO_MENSAGEM_APAGADA}”.
          Não pode ser desfeito.
        </ApagarMensagem>
      )}
    </LinhaDaMensagem>
  );
}

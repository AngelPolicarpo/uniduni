import { Fragment, useEffect, useState } from "react";

import { Avatar } from "../../components/ui/Avatar";
import { Spinner } from "../../components/ui/Spinner";
import { MESSAGE_GROUP_WINDOW_MS, isSameDay } from "../../lib/format";
import { carregarMensagens } from "../../live/dm";
import { useIrAteMensagemDireta } from "../../live/irAteMensagem";
import { useDmStore } from "../../store/dmStore";
import { useIdentityStore } from "../../store/identityStore";
import { useUiStore } from "../../store/uiStore";
import { DivisorDeNovas, SeparadorDeDia } from "../mensagens/Divisores";
import { InicioDaConversa } from "../mensagens/InicioDaConversa";
import { TopoDoHistorico } from "../mensagens/TopoDoHistorico";
import { VoltarAoFim } from "../mensagens/VoltarAoFim";
import { PERTO_DO_TOPO, useRolagemDaConversa } from "../mensagens/useRolagemDaConversa";
import { useSetasNasMensagens } from "../mensagens/useSetasNasMensagens";
import { DmMessageRow } from "./DmMessageRow";
import { aparenciaDoPar, corDoPar, primeiraNaoLida } from "./dmRegras";
import type { DmMessageDto } from "../../ipc/dto";

export interface DmMessageListProps {
  conversationId: string;
  /** O nome do contato vale só para o par; as minhas mensagens levam o meu (U-33). */
  nomeDe: (autor: DmMessageDto["author"]) => string;
  onResponder: (mensagem: DmMessageDto) => void;
  /** O avatar e o nome do par abrem o cartão da pessoa. */
  onAbrirPar: (ancora: DOMRect) => void;
  /** Bloqueada, pedido ainda não aceito ou divergida: sem responder, reagir, editar nem apagar. */
  somenteLeitura?: boolean;
}

/** As mensagens da conversa direta, na anatomia de §9 2.1. */
export function DmMessageList({
  conversationId,
  nomeDe,
  onResponder,
  onAbrirPar,
  somenteLeitura = false,
}: DmMessageListProps) {
  const carregada = useDmStore((s) => s.porConversa[conversationId]);
  const par = useDmStore((s) => s.conversas.find((c) => c.conversationId === conversationId)?.peer);
  const mensagens = carregada?.mensagens ?? [];
  const euHex = useIdentityStore((s) => s.identity?.publicKey ?? null);
  const minha = (m: DmMessageDto) => euHex !== null && m.author.key.toLowerCase() === euHex.toLowerCase();

  // A mensagem que escrevo entra no fim já final (§31.10), e enviar leva até ela. Em
  // `dm.reordered` (U-33) a faixa sai e volta: a leitura espera onde estava.
  const ultima = mensagens.at(-1);
  const rolagem = useRolagemDaConversa({
    conversa: conversationId,
    enviada: ultima !== undefined && minha(ultima) ? ultima.id : undefined,
    suspensa: carregada?.recarregando === true,
  });
  const aoTeclar = useSetasNasMensagens(rolagem.lista);

  /** O pedido de mensagens anteriores. Trocar de conversa remonta a tela (`DmDestino`). */
  const [anteriores, setAnteriores] = useState<"carregando" | "falhou">();
  async function carregarAnteriores() {
    if (carregada === undefined || !carregada.temMais || anteriores === "carregando") return;
    setAnteriores("carregando");
    const chegou = await carregarMensagens(conversationId, carregada.cursorAnterior);
    setAnteriores(chegou ? undefined : "falhou");
  }
  function aoRolar(evento: React.UIEvent<HTMLDivElement>) {
    rolagem.aoRolar();
    if (evento.currentTarget.scrollTop <= PERTO_DO_TOPO && anteriores === undefined) void carregarAnteriores();
  }

  // A citação leva à mensagem citada, como no canal. A ida é da lista, e não da linha: pedir outra
  // desiste da anterior.
  const { indoPara, ir } = useIrAteMensagemDireta();
  const destacada = useUiStore((s) => s.highlightedMessageId);
  useEffect(() => {
    const alvo = destacada === null ? null : document.getElementById(`msg-${destacada}`);
    if (alvo === null) return;
    alvo.scrollIntoView({ block: "center" });
    alvo.focus({ preventScroll: true });
  }, [destacada]);

  /*
    U-33 — o divisor de "Novas mensagens", que a conversa herda da anatomia de 2.1.
    O corte vem do watermark de §31.12 (`query.dmMessages`, emenda de 2026-09-05) e está
    congelado na abertura pela store: abrir marca como lida logo em seguida, e um divisor
    que seguisse o watermark sumiria no mesmo quadro em que apareceu.
  */
  const corte = useDmStore((s) => s.cortes[conversationId]);
  const idDaPrimeiraNova = primeiraNaoLida(mensagens, corte, euHex);
  const ultimaEntregue = mensagens.findLast((m) => m.delivery === "delivered")?.id;
  const agora = Date.now();
  let dia: Date | undefined;

  return (
    <div className="relative flex min-h-0 flex-1 flex-col">
      <div
        ref={rolagem.lista}
        onScroll={aoRolar}
        onKeyDown={aoTeclar}
        className="flex min-h-0 flex-1 flex-col overflow-y-auto"
      >
        {/* Conversa curta encosta na base, como no canal: é lá que está o campo de escrever. */}
        <div ref={rolagem.conteudo} className="mt-auto flex flex-col pb-4">
          {carregada !== undefined && (
            <TopoDoHistorico
              temMais={carregada.temMais}
              anteriores={anteriores}
              aoCarregar={() => void carregarAnteriores()}
            >
              {par !== undefined && (
                <InicioDaConversa
                  marca={
                    <Avatar
                      name={nomeDe(par)}
                      color={corDoPar(par.avatarColor)}
                      {...aparenciaDoPar(par)}
                      size="lg"
                    />
                  }
                  titulo={nomeDe(par)}
                  detalhe="Este é o início da conversa de vocês."
                />
              )}
            </TopoDoHistorico>
          )}

          {/*
            §31.13 — a faixa foi descartada por `dm.reordered` e a reconsulta está em voo.
            Mostrar o carregando é o que impede a tela de exibir a história antiga com as
            mensagens novas penduradas no fim.
          */}
          {carregada?.recarregando && (
            <div className="flex items-center justify-center gap-2 py-3 text-meta text-text-tertiary">
              <Spinner />
              A ordem da conversa mudou. Recarregando…
            </div>
          )}

          {mensagens.map((m, i) => {
            const anterior = mensagens[i - 1];
            const nova = m.id === idDaPrimeiraNova;
            // A ordem da conversa não é a do relógio (§31.6): o horário incoerente vem marcado na
            // linha e não abre um dia fora do lugar.
            const data = new Date(m.ts);
            const novoDia = !m.clockSkewed && (dia === undefined || !isSameDay(data, dia));
            if (novoDia) dia = data;
            const agrupada =
              !nova &&
              !novoDia &&
              anterior !== undefined &&
              anterior.author.key === m.author.key &&
              m.ts - anterior.ts < MESSAGE_GROUP_WINDOW_MS;
            const propria = minha(m);
            return (
              <Fragment key={m.id}>
                {novoDia && <SeparadorDeDia data={data} />}
                {nova && <DivisorDeNovas />}
                <DmMessageRow
                  mensagem={m}
                  agrupada={agrupada}
                  agora={agora}
                  propria={propria}
                  mostrarEntregue={m.id === ultimaEntregue}
                  somenteLeitura={somenteLeitura}
                  destacada={m.id === destacada}
                  indoPara={indoPara}
                  aoIrAteCitada={(messageId) => ir({ conversationId, messageId })}
                  nomeDe={nomeDe}
                  onResponder={onResponder}
                  {...(propria ? {} : { onAbrirAutor: onAbrirPar })}
                />
              </Fragment>
            );
          })}
        </div>
      </div>

      <VoltarAoFim
        key={conversationId}
        lista={rolagem.lista}
        mensagens={mensagens}
        ultimaDeOutros={mensagens.findLast((m) => !minha(m))?.id}
        suspensa={carregada?.recarregando === true}
        irAoFim={rolagem.irAoFim}
      />
    </div>
  );
}

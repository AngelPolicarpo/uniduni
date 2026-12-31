import { Fragment, useEffect, useMemo, useState } from "react";
import { mostrarMensagem, useStorageStore } from "../../store/storageStore";

import { Avatar } from "../../components/ui/Avatar";
import { MESSAGE_GROUP_WINDOW_MS, isSameDay } from "../../lib/format";
import { carregarAnteriores, marcarConversaLida } from "../../live/dm";
import { useIrAteMensagemDireta } from "../../live/irAteMensagem";
import { useAtrasadasDaConversa, useDmStore } from "../../store/dmStore";
import { useIdentityStore } from "../../store/identityStore";
import { useUiStore } from "../../store/uiStore";
import { ChegaramNoMeio } from "../mensagens/ChegaramNoMeio";
import { DivisorDeNovas, SeparadorDeDia } from "../mensagens/Divisores";
import { InicioDaConversa } from "../mensagens/InicioDaConversa";
import { TopoDoHistorico } from "../mensagens/TopoDoHistorico";
import { VoltarAoFim } from "../mensagens/VoltarAoFim";
import { useLeitura } from "../mensagens/useLeitura";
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
  const { exibir, ocultoAte } = useStorageStore();
  const mensagens = useMemo(() => (carregada?.mensagens ?? []).filter((m) =>
    mostrarMensagem({ exibir, ocultoAte }, conversationId, m.id, m.ts)),
    [carregada, conversationId, exibir, ocultoAte]);
  const euHex = useIdentityStore((s) => s.identity?.publicKey ?? null);
  const minha = (m: DmMessageDto) => euHex !== null && m.author.key.toLowerCase() === euHex.toLowerCase();

  // A mensagem que escrevo entra no fim já final (§31.10), e enviar leva até ela.
  const ultima = mensagens.at(-1);
  const rolagem = useRolagemDaConversa({
    conversa: conversationId,
    enviada: ultima !== undefined && minha(ultima) ? ultima.id : undefined,
  });
  const aoTeclar = useSetasNasMensagens(rolagem.lista);

  // U-33 — o divisor "Novas mensagens" e a marca de leitura são os do canal.
  const leuAte = useDmStore((s) => s.leuAte[conversationId]);
  const naoLidas = useDmStore((s) => s.conversas.find((c) => c.conversationId === conversationId)?.unread.count ?? 0);
  const { primeiraNova, lerSeNoFim } = useLeitura({
    conversa: conversationId,
    pronta: carregada !== undefined,
    naoLidas,
    mensagens: mensagens.length,
    noFim: rolagem.noFim,
    marcar: () => marcarConversaLida(conversationId),
    parouEm: primeiraNaoLida(mensagens, leuAte, euHex) === undefined ? undefined : leuAte,
    acha: (onde) => {
      const nova = primeiraNaoLida(mensagens, onde, euHex);
      if (nova === undefined) return undefined;
      // Se as dela que estão na tela já começam depois de onde se parou, pode haver outra nova antes.
      const primeiraDela = mensagens.find((m) => !minha(m))!;
      return carregada?.temMais === true && primeiraDela.authorSeq > onde + 1 ? undefined : { id: nova.id, em: nova.ts };
    },
  });

  /** O pedido de mensagens anteriores. Trocar de conversa remonta a tela (`DmDestino`). */
  const [anteriores, setAnteriores] = useState<"carregando" | "falhou">();
  async function pedirAnteriores() {
    if (carregada?.temMais !== true || anteriores === "carregando") return;
    setAnteriores("carregando");
    setAnteriores((await carregarAnteriores(conversationId)) ? undefined : "falhou");
  }
  function aoRolar(evento: React.UIEvent<HTMLDivElement>) {
    rolagem.aoRolar();
    if (rolagem.noFim.current) lerSeNoFim();
    if (evento.currentTarget.scrollTop <= PERTO_DO_TOPO && anteriores === undefined) void pedirAnteriores();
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

  const atrasadas = useAtrasadasDaConversa(conversationId);
  // "Entregue" vale para tudo o que veio antes (§31.11): só a última entregue leva o rótulo.
  const entregueAte = useDmStore((s) => s.entregueAte[conversationId] ?? 0);
  const ultimaEntregue = mensagens.findLast((m) => minha(m) && m.authorSeq <= entregueAte);
  const entrega = (m: DmMessageDto) => (!minha(m) ? undefined : m.authorSeq > entregueAte ? false : m === ultimaEntregue || undefined);
  const agora = Date.now();
  let dia: Date | undefined;

  return (
    <div className="relative flex min-h-0 flex-1 flex-col">
      {mensagens.length < (carregada?.mensagens.length ?? 0) && <p className="py-2 text-center text-meta text-text-secondary">Há mensagens ocultas em Armazenamento.</p>}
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
              aoCarregar={() => void pedirAnteriores()}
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
                  detalhe="Início da conversa"
                />
              )}
            </TopoDoHistorico>
          )}

          {mensagens.map((m, i) => {
            const anterior = mensagens[i - 1];
            const nova = m.id === primeiraNova;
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
                  entregue={entrega(m)}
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
        irAoFim={rolagem.irAoFim}
      />
      <ChegaramNoMeio
        lista={rolagem.lista}
        mensagens={mensagens}
        atrasadas={atrasadas}
        tirar={(ids) => useDmStore.getState().tirarAtrasadas(conversationId, ids)}
        aoIr={(messageId) => ir({ conversationId, messageId })}
      />
    </div>
  );
}

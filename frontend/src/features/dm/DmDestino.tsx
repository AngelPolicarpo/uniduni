import { useEffect } from "react";
import { MessageCircleMore, MessageSquareText, Sparkle, UserPlus } from "lucide-react";

import { Button } from "../../components/ui/Button";
import { cn } from "../../lib/cn";
import { DmConversationView } from "./DmConversationView";
import { DmNovaConversaModal } from "./DmDialogs";
import {
  abrirConversa,
  abrirConversaCom,
  fecharConversa,
  reabrirUltimaConversa,
  sincronizarConversas,
  sincronizarPrefsDm,
} from "../../live/dm";
import { useDeeplinks } from "../../live/deeplink";
import { selecionarConversas, selecionarPedidos, useDmStore } from "../../store/dmStore";
import { useUiStore } from "../../store/uiStore";

/**
 * O destino da conversa direta — a proposta declarada de **B63(a)**, e nada além dela.
 *
 * B63(a) é decisão do operador e continua aberta: nem §31 nem `frontend.md` dizem se a
 * DM é entrada no rail, visão de topo separada ou parte do hub. A proposta escrita lá é
 * "entrada no topo do rail, que troca a sidebar pela lista de conversas e o painel
 * principal pela conversa — reusa o `AppShell` sem layout novo", e é o que está aqui.
 * Trocar de forma depois é trocar de lugar de montagem, não de componente: a lista e a
 * conversa não sabem onde estão.
 *
 * **A lista não é montada aqui.** Ela ocupa o slot de 240px da coluna da esquerda do
 * shell, junto do rail, porque a barra de usuário atravessa os dois (§8, 1.1) — montada
 * neste componente, ela ficava ao lado da coluna, que então assumia a largura intrínseca
 * da barra de usuário e esticava o rail. Quem oferece o ato de abrir conversa são as
 * duas colunas, e por isso o modal é estado de sessão (`uiStore`) e não deste componente;
 * o deep link `u/` (B64) o abre pelo mesmo caminho.
 */
export function DmDestino({ className }: { className?: string }) {
  const conversas = useDmStore((s) => s.conversas);
  const ativaId = useDmStore((s) => s.ativa);
  const mobilePane = useUiStore((s) => s.mobilePane);
  const setMobilePane = useUiStore((s) => s.setMobilePane);
  const nova = useUiStore((s) => s.dmNovaConversa);
  const abrirNova = useUiStore((s) => s.abrirNovaConversa);
  const fecharNovaModal = useUiStore((s) => s.fecharNovaConversa);

  // B64 — o link `u/` posiciona nesta tela com a chave preenchida (§3.5 regra 3: sem ação).
  const contato = useDeeplinks((s) => s.contato);
  const fecharContato = useDeeplinks((s) => s.fecharContato);
  useEffect(() => {
    if (contato !== null) abrirNova();
  }, [contato, abrirNova]);
  const fecharNova = () => {
    fecharNovaModal();
    fecharContato();
  };

  useEffect(() => {
    void sincronizarConversas();
    void sincronizarPrefsDm();
  }, []);

  // Sair do destino solta a residência do projetor (§31.16.1 `dm.activate`): sem isto, a
  // conversa que ficou aberta continuaria consumindo lote com ninguém olhando. Voltar reabre
  // a que estava na tela.
  useEffect(() => {
    void reabrirUltimaConversa();
    return () => void fecharConversa();
  }, []);

  const ativa = conversas.find((c) => c.conversationId === ativaId);
  const conteudoEmFoco = mobilePane === "content";
  // "Não há o que escolher" e "há, e nenhuma está aberta" são estados diferentes, e o
  // painel dizia a frase do segundo nos dois. Pedir para escolher numa tela sem nenhuma
  // conversa é apontar para uma lista vazia; o que falta ali é o primeiro passo.
  const lista = useDmStore((s) => s.lista);
  const semNenhuma =
    lista === "pronta" &&
    selecionarConversas(conversas).length === 0 &&
    selecionarPedidos(conversas).length === 0;

  return (
    <div className={cn("flex min-h-0 min-w-0 flex-1", className)}>
      <DmNovaConversaModal
        key={contato?.peerKey ?? "manual"}
        open={nova}
        onClose={fecharNova}
        chaveInicial={contato?.peerKey ?? null}
        // Já na lista? Abre a que existe. `dm.open` é derivado (§31.2 regra 1) e seria
        // idempotente em `accepted`/`pending-out`, mas em `blocked` recusa e em
        // `pending-in` **aceita** — ver `DmNovaConversaModal`.
        onAbrir={(peerKey, jaExiste) => {
          setMobilePane("content");
          void (jaExiste !== null ? abrirConversa(jaExiste) : abrirConversaCom(peerKey));
        }}
      />

      {ativa ? (
        <DmConversationView
          // Trocar de conversa remonta a área: o rascunho do composer é daquela conversa
          // e não pode vazar para a próxima — o mesmo argumento do `key` do `ChannelView`.
          key={ativa.conversationId}
          conversa={ativa}
          onBack={() => setMobilePane("channels")}
          className={cn(!conteudoEmFoco && "hidden tablet:flex")}
        />
      ) : (
        <div
          className={cn(
            "flex min-w-0 flex-1 overflow-y-auto bg-surface-primary px-6",
            !conteudoEmFoco && "hidden tablet:flex",
          )}
        >
          <div className="empty-conversation m-auto flex w-full max-w-md flex-col items-center py-8 text-center">
            <div aria-hidden="true" className="relative mb-5 h-24 w-36">
              <span className="absolute top-2 left-5 grid size-16 -rotate-12 place-items-center rounded-2xl border border-accent-readable/25 bg-surface-elevated text-accent-readable shadow-sm">
                <MessageSquareText size={32} strokeWidth={1.75} />
              </span>
              <span className="absolute right-5 bottom-2 grid size-16 rotate-12 place-items-center rounded-2xl border border-border-strong bg-accent-default text-text-on-accent shadow-md">
                <MessageCircleMore size={34} strokeWidth={1.75} />
              </span>
              <Sparkle size={17} className="absolute top-0 right-4 text-accent-readable" />
              <Sparkle size={11} className="absolute bottom-2 left-4 text-accent-readable" />
            </div>
            <h2 className="text-heading-1 text-balance text-text-primary">
              {semNenhuma ? "Comece uma conversa direta" : "Suas conversas"}
            </h2>
            <p className="mt-2 max-w-xs text-body text-pretty text-text-secondary">
              {semNenhuma
                ? "Use a chave pública de um contato para enviar seu primeiro pedido de conversa."
                : "Escolha uma conversa na lista ou comece uma nova com a chave de um contato."}
            </p>
            <Button
              className="mt-5"
              variant={semNenhuma ? "primary" : "secondary"}
              leadingIcon={<UserPlus size={16} aria-hidden="true" />}
              onClick={abrirNova}
            >
              Nova conversa
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}

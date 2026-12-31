import { useEffect, useRef } from "react";
import { useUiStore } from "../../store/uiStore";
import { destinoCanal, useCampoRascunho } from "../../store/rascunhos";
import { Lock } from "lucide-react";
import { cn } from "../../lib/cn";
import { AvisoDaLigacao } from "./AvisoDaLigacao";
import { AvisoDeTimeout, CaixaFechada } from "./CaixaFechada";
import { ChannelHeader } from "./ChannelHeader";
import { CabecalhoSala } from "../dm/CabecalhoSala";
import { Composer } from "./Composer";
import { ModoHistorico } from "../moderation/ModoHistorico";
import { MessageList } from "./MessageList";
import {
  selectEscritaSuspensa,
  selectHasChannelPermission,
  selectIsChannelReadOnly,
  useCommunityStore,
} from "../../store/communityStore";
import { useMeuTimeout } from "../../store/meuTimeout";
import type { EscritaSuspensa } from "../../domain/escrita";
import type { Channel, Community } from "../../domain/types";

/**
 * §9, 2.1 — canal somente-leitura para o cargo atual (`#avisos` para quem
 * não é Moderador+): o composer é substituído por este aviso, não fica
 * desabilitado nem some sem explicação.
 */
/** Por que o composer saiu do lugar — cada causa tem a sua frase. */
type MotivoSomenteLeitura = "cargo" | "permissao" | EscritaSuspensa;

const TEXTO_SOMENTE_LEITURA: Record<MotivoSomenteLeitura, string> = {
  cargo: "Seu cargo não pode postar neste canal",
  // §9 2.1 (emenda de 2026-12-11) — `send_messages` negado no canal ou na categoria.
  permissao: "Você não pode enviar mensagens neste canal",
  // O cabeçalho de U-16/U-17 logo acima diz por quê; aqui basta não prometer o que não há.
  historico: "Não dá mais para escrever nesta comunidade",
  entrando: "Você pode escrever assim que entrar",
  // A faixa acima diz o que fazer.
  "noutro-computador": "Você está usando esta conta em outro computador",
  "nao-abriu": "Esta comunidade não abriu neste computador",
};

export interface ChannelViewProps {
  community: Community;
  channel: Channel;
  onBack: () => void;
  className?: string;
  /**
   * A grade de voz (§9, 2.3) está aberta por cima deste canal.
   *
   * A grade é `absolute inset-0` sobre a área de conteúdo: ela esconde o canal
   * de quem enxerga, e **só** de quem enxerga. Sem `inert`, o composer, os
   * botões de cada mensagem e o cabeçalho continuavam no tab order e na árvore
   * de acessibilidade — quem navega por teclado saía da grade direto para
   * controles invisíveis, e o leitor de tela lia um canal que não está na tela.
   */
  inerte?: boolean;
}

/**
 * Área de conteúdo do shell com um canal de texto aberto (§8 1.1, §9 2.1).
 *
 * O aviso da ligação (§11, B4) fica acima da lista e não bloqueia nada: o que
 * está neste computador é dado válido, não erro.
 */
export function ChannelView({
  community,
  channel,
  onBack,
  className,
  inerte = false,
}: ChannelViewProps) {
  // §18.4 passo 5 e U-17 — comunidade em modo histórico é somente leitura INTEIRA, e não
  // por cargo: não há para quem mandar.
  const suspensa = useCommunityStore((state) => selectEscritaSuspensa(state, community.id));
  const porCargo = useCommunityStore((state) => selectIsChannelReadOnly(state, channel));
  const readOnly = suspensa !== null || porCargo;
  // §9 2.1 (emenda de 2026-12-11) — sem `send_messages` no canal o composer também sai. Não
  // entra em `readOnly`, que a lista usa para reagir: reagir é `add_reactions`, à parte.
  const podeEnviar = useCommunityStore((state) =>
    selectHasChannelPermission(state, community.id, channel.id, "send_messages"),
  );
  const motivoSomenteLeitura: MotivoSomenteLeitura = suspensa ?? (porCargo ? "cargo" : "permissao");
  // Também não entra em `readOnly`: em timeout as ações continuam à vista, desligadas.
  const timeout = useMeuTimeout(community.id);
  const silenciado = useCommunityStore(s => community.room?.mutedText.includes(s.remote.euId ?? ""));

  const painel = useRef<HTMLElement>(null);
  const escrever = useUiStore((s) => s.canalParaEscrever === channel.id);
  useEffect(() => {
    if (inerte) return;
    const ui = useUiStore.getState();
    if (escrever) useUiStore.setState({ canalParaEscrever: null });
    // Na abertura automática, respeite a busca, o salto para uma mensagem e o teclado
    // já ocupado. Uma escolha explícita também vale ao voltar da grade de voz.
    if (ui.overlay || ui.highlightedMessageId || document.querySelector("dialog[open]")) return;
    if (!escrever && (document.activeElement !== document.body || ui.rightPanel || ui.searchScope)) return;
    const campo = painel.current?.querySelector<HTMLTextAreaElement>("textarea[data-compositor]:enabled");
    (campo ?? (escrever ? painel.current : null))?.focus({ preventScroll: true });
  }, [escrever, inerte, channel.id]);

  const [replyTo, setReplyTo] = useCampoRascunho(destinoCanal(channel), "resposta");

  return (
    <section
      ref={painel}
      tabIndex={-1}
      inert={inerte}
      aria-label={community.room ? "Sala " + community.name : "Canal " + channel.name}
      className={cn(
        "flex min-w-0 flex-1 flex-col bg-surface-primary",
        className,
      )}
    >
      {community.room ? <CabecalhoSala sala={community} channel={channel} onBack={onBack} />
        : <ChannelHeader channel={channel} onBack={onBack} />}

      {/* U-16 — o cabeçalho nomeado vem antes do aviso da ligação: é ele que explica. */}
      <ModoHistorico community={community} />
      <AvisoDaLigacao community={community} />

      <MessageList
        channel={channel}
        readOnly={readOnly}
        canCompose={podeEnviar && timeout === null}
        onReply={({ id, authorId, autor }) => setReplyTo({ id, authorId, ...(autor && { autor }) })}
      />

      {readOnly || !podeEnviar ? (
        <CaixaFechada icone={Lock}>
          <p>{silenciado && !suspensa ? "A liderança da sala silenciou suas mensagens." : TEXTO_SOMENTE_LEITURA[motivoSomenteLeitura]}</p>
        </CaixaFechada>
      ) : timeout !== null ? (
        <AvisoDeTimeout timeout={timeout} />
      ) : (
        <Composer
          {...(community.room && { placeholder: "Conversar em " + community.name })}
          channel={channel}
          replyTo={replyTo}
          onCancelReply={() => setReplyTo(null)}
        />
      )}
    </section>
  );
}

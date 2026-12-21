import { useEffect, useRef } from "react";
import { useUiStore } from "../../store/uiStore";
import { destinoCanal, useCampoRascunho } from "../../store/rascunhos";
import { Lock } from "lucide-react";
import { cn } from "../../lib/cn";
import { StatusBanner } from "../../components/ui/StatusBanner";
import { textoDoRelogioAtrasado } from "./avisoDeRelogio";
import { useQueuedCount } from "../../store/messageStore";
import { ChannelHeader } from "./ChannelHeader";
import { Composer } from "./Composer";
import { ModoHistorico } from "../moderation/ModoHistorico";
import { CopiaDivergente } from "./CopiaDivergente";
import { MessageList } from "./MessageList";
import {
  selectEscritaSuspensa,
  selectHasChannelPermission,
  selectIsChannelReadOnly,
  useCommunityStore,
} from "../../store/communityStore";
import { useHostStatus } from "../../store/connectionStore";
import type { Channel, Community } from "../../domain/types";

/**
 * §9, 2.1 — canal somente-leitura para o cargo atual (`#avisos` para quem
 * não é Moderador+): o composer é substituído por este aviso, não fica
 * desabilitado nem some sem explicação.
 */
/** Por que o composer saiu do lugar — cada causa tem a sua frase. */
type MotivoSomenteLeitura = "cargo" | "permissao" | "historico" | "desatualizado" | "bifurcada" | "versao-diferente";

const TEXTO_SOMENTE_LEITURA: Record<MotivoSomenteLeitura, string> = {
  cargo: "Só moderadores podem postar aqui",
  // §9 2.1 (emenda de 2026-12-11) — `send_messages` negado no canal ou na categoria.
  permissao: "Você não pode enviar mensagens neste canal",
  // O cabeçalho de U-16/U-17 logo acima diz por quê; aqui basta não prometer o que não há.
  // Antes esta faixa dizia "Só moderadores podem postar aqui" também numa comunidade
  // encerrada ou de que a pessoa foi removida, onde ninguém posta.
  historico: "Não dá mais para escrever nesta comunidade",
  desatualizado: "Escrever aqui está suspenso até você atualizar o aplicativo",
  // §16.3 — o núcleo não sabe qual dos dois lados está atrás; "atualize" seria falso quando
  // é o host.
  "versao-diferente": "Escrever aqui está suspenso até as versões ficarem iguais",
  // §18.9 (emenda de 2026-12-02, B70) — a faixa acima diz quem escolhe e como.
  bifurcada: "Escrever aqui está suspenso até a escolha da cópia que fica",
};

function ReadOnlyNotice({ motivo }: { motivo: MotivoSomenteLeitura }) {
  return (
    // `surface-elevated`, não `sidebar`: este aviso ocupa exatamente o lugar
    // do composer, que é elevado. Mais escuro que o conteúdo, o canal parecia
    // ter perdido o composer num buraco em vez de ganhado uma explicação.
    <div className="mx-4 mb-4 flex items-center gap-2 rounded-md border border-border-default bg-surface-elevated px-4 py-3">
      <Lock
        size={16}
        strokeWidth={2}
        aria-hidden="true"
        className="shrink-0 text-text-tertiary"
      />
      <p className="text-body text-text-tertiary">{TEXTO_SOMENTE_LEITURA[motivo]}</p>
    </div>
  );
}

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
 * O banner de host offline (§11, B4) fica acima da lista e não bloqueia a
 * leitura: o histórico da réplica local é dado válido, não erro.
 */
export function ChannelView({
  community,
  channel,
  onBack,
  className,
  inerte = false,
}: ChannelViewProps) {
  // §18.4 passo 5 e U-17 — comunidade em modo histórico é somente leitura INTEIRA, e não
  // por cargo: não há para quem mandar. Sem isto o composer continuava de pé numa
  // comunidade cujo host acabou de recusar esta identidade — ou numa encerrada, cujo log o
  // `fold` fechou —, enfileirando o que nunca sairia.
  // §7.2 regra 5 — além do modo histórico, a réplica que viu registro que este aplicativo não
  // sabe ler: o núcleo recusa a escrita (`E_VERSION_UNSUPPORTED`). Sem isto o composer ficava
  // de pé e cada envio voltava recusado sem a pessoa saber que precisava atualizar.
  const suspensa = useCommunityStore((state) => selectEscritaSuspensa(state, community.id));
  const removida = suspensa === "historico";
  const desatualizado = suspensa === "desatualizado";
  const versaoDiferente = suspensa === "versao-diferente";
  const porCargo = useCommunityStore((state) => selectIsChannelReadOnly(state, channel));
  const readOnly = suspensa !== null || porCargo;
  // §9 2.1 (emenda de 2026-12-11) — sem `send_messages` no canal o composer também sai. Não
  // entra em `readOnly`, que a lista usa para reagir: reagir é `add_reactions`, à parte.
  const podeEnviar = useCommunityStore((state) =>
    selectHasChannelPermission(state, community.id, channel.id, "send_messages"),
  );
  const motivoSomenteLeitura: MotivoSomenteLeitura = suspensa ?? (porCargo ? "cargo" : "permissao");
  const hostStatus = useHostStatus(community);
  const queuedCount = useQueuedCount(channel.id);

  const painel = useRef<HTMLElement>(null);
  const escrever = useUiStore((s) => s.canalParaEscrever === channel.id);
  useEffect(() => {
    if (!escrever) return;
    useUiStore.setState({ canalParaEscrever: null });
    const campo = painel.current?.querySelector("textarea[data-compositor]");
    if (campo instanceof HTMLTextAreaElement) campo.focus();
    else painel.current?.focus();
  }, [escrever]);

  const [replyTo, setReplyTo] = useCampoRascunho(destinoCanal(channel), "resposta");

  return (
    <section
      ref={painel}
      tabIndex={-1}
      inert={inerte}
      aria-label={`Canal ${channel.name}`}
      className={cn(
        "flex min-w-0 flex-1 flex-col bg-surface-primary",
        className,
      )}
    >
      <ChannelHeader channel={channel} onBack={onBack} />

      {/* U-16 — o cabeçalho nomeado vem ANTES dos banners de conexão: "você foi banido"
          explica o `offline` logo abaixo, e a ordem inversa faria o app parecer quebrado
          antes de dizer por quê. */}
      <ModoHistorico community={community} />

      {/* §7.2 regra 5 (emenda de 2026-11-30, B72) — "seu cliente está desatualizado". */}
      {desatualizado && (
        <StatusBanner tone="degraded">
          Seu aplicativo está desatualizado para esta comunidade: parte dela foi escrita por
          uma versão mais nova do Uniduni e não pode ser lida aqui. Atualize para voltar a
          escrever.
        </StatusBanner>
      )}

      {/* §18.9 (emenda de 2026-12-02, B70) — o log bifurcou. Antes este estado não tinha
          produtor, e a comunidade seguia aceitando escrita num ramo que podia ser o descartado. */}
      {suspensa === "bifurcada" && <CopiaDivergente community={community} />}

      {/* §16.3 (emenda de 2026-12-02, B15) — o host está de pé e fala outra versão. Antes esta
          comunidade aparecia "offline", com o compositor aberto e cada envio descartado. */}
      {versaoDiferente && (
        <StatusBanner tone="degraded">
          Este aplicativo e o de quem hospeda {community.name} usam versões diferentes do
          Uniduni. Dá para ler o que já está aqui, mas não escrever, até as duas ficarem iguais.
        </StatusBanner>
      )}

      {/* §11.4 (fecha `DS-29`) — só para quem hospeda: o relógio desta máquina atrás do log. */}
      {!removida && community.isHostedByMe && community.clockSkewMs !== undefined && (
        <StatusBanner tone="degraded">
          {textoDoRelogioAtrasado(community.name, community.clockSkewMs)}
        </StatusBanner>
      )}

      {!removida && hostStatus === "offline" && (
        <StatusBanner tone="offline">
          {community.name} está offline — mostrando histórico salvo neste
          dispositivo
          {/* A fila é durável (premissa 5): ao reabrir o app com pendências,
              a contagem é o que confirma que elas não se perderam. */}
          {queuedCount > 0 &&
            ` · ${queuedCount} ${
              queuedCount === 1
                ? "mensagem sua aguardando envio"
                : "mensagens suas aguardando envio"
            }`}
        </StatusBanner>
      )}
      {/* E o `reconnecting` some junto: quem foi removido não está reconectando com
          ninguém — o núcleo saiu do swarm daquela comunidade no passo 1 de §18.4. */}
      {!removida && hostStatus === "reconnecting" && (
        <StatusBanner tone="reconnecting">Reconectando…</StatusBanner>
      )}
      {/* §15.6 `unknown`/`connecting` (emenda de 2026-12-02, B15) — a primeira conexão da
          sessão. Dizia "Reconectando…" na abertura do app, sem ter havido perda nenhuma. */}
      {!removida && hostStatus === "connecting" && (
        <StatusBanner tone="reconnecting">Conectando a {community.name}…</StatusBanner>
      )}

      <MessageList channel={channel} readOnly={readOnly} canCompose={podeEnviar} onReply={({ id, authorId }) => setReplyTo({ id, authorId })} />

      {readOnly || !podeEnviar ? (
        <ReadOnlyNotice motivo={motivoSomenteLeitura} />
      ) : (
        <Composer
          channel={channel}
          replyTo={replyTo}
          onCancelReply={() => setReplyTo(null)}
        />
      )}
    </section>
  );
}

import { useEffect, useRef, useState } from "react";
import {
  AlertTriangle,
  Ban,
  ChevronLeft,
  Clock,
  MoreVertical,
  Phone,
} from "lucide-react";

import { Avatar } from "../../components/ui/Avatar";
import { Button } from "../../components/ui/Button";
import { Menu } from "../../components/ui/Menu";
import { Skeleton } from "../../components/ui/Skeleton";
import { StatusBanner } from "../../components/ui/StatusBanner";
import { Tooltip } from "../../components/ui/Tooltip";
import { cn } from "../../lib/cn";
import { formatFileSize } from "../../lib/format";
import { destinoDm, useCampoRascunho } from "../../store/rascunhos";
import { LinhaDeDigitando } from "../channel/TypingIndicator";
import { DmBarraDaChamada } from "./DmBarraDaChamada";
import { DmComposer } from "./DmComposer";
import { DmDialogosDaConversa } from "./DmDialogosDaConversa";
import { DmPessoaCard } from "./DmPessoaCard";
import { DmMessageList } from "./DmMessageList";
import { DicaDoNome, DmPeerLabel } from "./DmPeerLabel";
import { useEmComum, useNomeLocalDoContato } from "./useNomeDoContato";
import { itensDoMenuDaConversa, type DialogoDaConversa } from "./menuDaConversa";
import {
  acoesDaConversa,
  acoesDeChamada,
  aparenciaDoPar,
  composerDaConversa,
  corDoPar,
  faixaDeSincronizacao,
  nomeDoAutor,
  nomeDoContato,
  textoDoArmazenamentoDaConversa,
  textoDoLadoInvalido,
  textoEmComum,
  TEXTO_CONVERSA_DESATUALIZADA,
} from "./dmRegras";
import {
  abrirConversa,
  aceitarConversa,
  desbloquearConversa,
} from "../../live/dm";
import { chamar } from "../../live/dmVoz";
import { useDmCallStore } from "../../store/dmCallStore";
import { useDmStore } from "../../store/dmStore";
import { useSettingsStore } from "../../store/settingsStore";
import { useUiStore } from "../../store/uiStore";
import { useVoiceStore } from "../../store/voiceStore";
import type { DmConversationItem } from "../../ipc/dto";

/**
 * A conversa aberta — cabeçalho, faixa de estado, mensagens e composer.
 *
 * A faixa de sincronização é **faixa, não modal**: a conversa continua legível nos sete
 * estados de §31.13, e um modal esconderia justamente o histórico que a pessoa abriu para
 * ler. O texto de cada estado está em `dmRegras.ts` — inclusive a igualdade entre
 * `unauthorized` e `peer-offline`, que é requisito de **L-28** e não descuido.
 */
export interface DmConversationViewProps {
  conversa: DmConversationItem;
  inerte?: boolean;
  onBack: () => void;
  className?: string;
}

export function DmConversationView({ conversa, onBack, className, inerte = false }: DmConversationViewProps) {
  const detalhe = useDmStore((s) => s.detalhe);
  const carregada = useDmStore((s) => s.porConversa[conversa.conversationId]);
  const digitando = useDmStore((s) => s.digitando[conversa.conversationId] ?? false);

  // §31.15 — "voz é uma só" (§15.4): com chamada de pé, aqui, noutra conversa ou numa
  // comunidade, ligar não aparece. A que está nesta conversa mora em `DmBarraDaChamada`.
  const emCurso = useDmCallStore(
    (s) => s.conversationId === conversa.conversationId && s.estado !== "recebendo",
  );
  const emChamada = useDmCallStore((s) => s.conversationId !== null);
  const emVozComunitaria = useVoiceStore((s) => s.channelId !== null);
  const podeLigar =
    !emChamada && !emVozComunitaria && acoesDeChamada(conversa.state, "fora").includes("chamar");

  const [menuAberto, setMenuAberto] = useState(false);
  const [dialogo, setDialogo] = useState<DialogoDaConversa | null>(null);
  // Emenda de 2026-12-10 — o nome no cabeçalho abre o cartão de quem é a pessoa.
  const [cartao, setCartao] = useState<DOMRect | null>(null);
  // U-33 (emenda de 2026-09-13) — o nome que EU dei a este contato, deste aparelho. Toda
  // frase desta tela que nomeia o par passa por ele; as minhas mensagens, não.
  const nomeLocal = useNomeLocalDoContato(conversa.conversationId);
  const ajustes = useSettingsStore(s => s.dmAgenda.itens[conversa.conversationId]);
  // §31.16.3 `query.sharedCommunities` (emenda de 2026-12-10) — sem nome escolhido na
  // conversa, o par é nomeado pela primeira comunidade em comum, não pela chave.
  const emComum = useEmComum(conversa.peer.key);
  const nome = nomeDoContato(conversa.peer, nomeLocal, emComum);
  const nomeDe = (autor: { key: string; displayName: string }) =>
    nomeDoAutor(autor, conversa.peer.key, nomeLocal, emComum);
  const [respostaId, setRespostaId] = useCampoRascunho(destinoDm(conversa.conversationId), "respostaDm");
  // B63(b) — o mudo desta conversa, preferência local deste aparelho.
  const conversaMuda = useSettingsStore((s) => s.dmMutedByConversation[conversa.conversationId] === true);
  const alternarMudoConversa = useSettingsStore((s) => s.setDmMuted);

  const respondendoA = carregada?.mensagens.find((m) => m.id === respostaId) ?? null;

  const falhou = useDmStore((s) => s.falhouAoCarregar[conversa.conversationId] === true);
  const semMensagens = carregada === undefined || (carregada.mensagens.length === 0 && !carregada.temMais);

  const sync = detalhe?.sync ?? conversa.sync;
  // Bloqueada, a conversa não sincroniza porque eu quis: "sem conexão com esta pessoa" diria
  // outra coisa.
  const faixa = conversa.state === "blocked" ? null : faixaDeSincronizacao(sync);
  const ladoInvalido = textoDoLadoInvalido(detalhe, nome);
  const composer = composerDaConversa(conversa.state, sync, detalhe);
  const acoes = acoesDaConversa(conversa.state);
  const emComumTexto = textoEmComum(emComum);

  // Abrir a conversa põe o cursor no composer, como no canal. Depois disso, só recolhe o foco
  // que se perdeu: aceitar, desbloquear, ligar e desligar tiram da tela o botão que estava com
  // ele. Em chamada o cursor não vai ao composer: a tecla de "segurar para falar" não vale
  // dentro de campo de texto.
  const area = useRef<HTMLElement>(null);
  const abriu = useRef(false);
  const podeEscrever = composer.visivel && composer.habilitado;
  const escrever = useUiStore((s) => s.dmParaEscrever === conversa.conversationId);
  useEffect(() => {
    if (inerte) return;
    if (escrever) useUiStore.setState({ dmParaEscrever: null });
    if (!escrever && abriu.current && document.activeElement !== document.body) return;
    abriu.current = true;
    if (document.querySelector("dialog[open]") || useUiStore.getState().overlay) return;
    const composerAberto = area.current?.querySelector<HTMLElement>("textarea[data-compositor]:enabled");
    (emCurso && !escrever ? area.current : (composerAberto ?? area.current))?.focus({ preventScroll: true });
  }, [podeEscrever, emCurso, escrever, inerte]);

  return (
    <section
      ref={area}
      tabIndex={-1}
      aria-label={`Conversa com ${nome}`}
      className={cn("flex min-w-0 flex-1 flex-col bg-surface-primary outline-none", className)}
    >
      {/* `px-4`: é o cabeçalho equivalente ao do canal (`ChannelHeader`), e a
          conversa ocupa a mesma área de conteúdo que ele. */}
      <header className="shell-header gap-2 px-4">
        {/* §16, Mobile: a conversa é a tela em foco, e voltar é a saída. */}
        <Button
          variant="icon"
          size="sm"
          onClick={onBack}
          aria-label="Voltar para a lista de conversas"
          className="-ml-2 tablet:hidden"
        >
          <ChevronLeft size={16} strokeWidth={2} aria-hidden="true" />
        </Button>

        {/*
          Emenda de 2026-12-10 — quem é a pessoa: o nome abre o cartão (as comunidades em
          comum, a chave, "Renomear contato"), e a linha de baixo já diz onde vocês
          se cruzam. O `handle` continua ao lado do nome (L-5).
        */}
        <DicaDoNome
          peer={conversa.peer}
          conversationId={conversa.conversationId}
          side="bottom"
          className="-ml-1 mr-auto min-w-0"
        >
          <button
            type="button"
            onClick={(event) => {
              // Medido aqui, e não dentro do updater: com atualização pendente no componente, o
              // updater roda na renderização, quando o `currentTarget` do evento já é null.
              const ancora = event.currentTarget.getBoundingClientRect();
              setCartao((aberto) => (aberto ? null : ancora));
            }}
            aria-haspopup="dialog"
            aria-expanded={cartao !== null}
            className="flex min-w-0 rounded-md px-1 py-0.5 text-left transition-colors duration-(--duration-fast) hover:bg-surface-elevated"
          >
            <span className="sr-only">Sobre</span>{" "}
            <DmPeerLabel
              peer={conversa.peer}
              conversationId={conversa.conversationId}
              subtitulo={
                emComumTexto !== null && (
                  <span className="truncate text-meta text-text-tertiary">{emComumTexto}</span>
                )
              }
              className="min-w-0"
            />
          </button>
        </DicaDoNome>

        {/* §31.15 — ligar. O resto da chamada está na barra dela, logo abaixo. */}
        {podeLigar && (
          <Tooltip label="Ligar" side="bottom">
            <Button
              variant="icon"
              onClick={() => void chamar(conversa.conversationId)}
              aria-label="Ligar"
              className="shrink-0"
            >
              <Phone size={20} strokeWidth={2} aria-hidden="true" />
            </Button>
          </Tooltip>
        )}

        {/*
          §15 — item aparece só quando a ação existe naquele estado. O pedido recebido não tem
          menu: aceitar, recusar e bloquear já estão na barra dele.
        */}
        {conversa.state !== "pending-in" && (
          <div className="relative shrink-0">
            <Tooltip label="Ações da conversa" side="bottom">
              <Button
                variant="icon"
                onClick={() => setMenuAberto((a) => !a)}
                aria-haspopup="menu"
                aria-expanded={menuAberto}
                aria-label="Ações da conversa"
              >
                <MoreVertical size={20} strokeWidth={2} aria-hidden="true" />
              </Button>
            </Tooltip>
            <Menu
              open={menuAberto}
              onClose={() => setMenuAberto(false)}
              side="bottom-end"
              label="Ações da conversa"
              items={itensDoMenuDaConversa({
                id: conversa.conversationId, ajustes,
                state: conversa.state,
                muda: conversaMuda,
                alternarMudo: (muda) => alternarMudoConversa(conversa.conversationId, muda),
                desbloquear: () => void desbloquearConversa(conversa.conversationId),
                abrir: setDialogo,
              })}
            />
          </div>
        )}
      </header>

      <DmBarraDaChamada conversa={conversa} nome={nome} />

      {faixa && <StatusBanner tone={faixa.tone}>{faixa.texto}</StatusBanner>}

      {/*
        §31.18 `P2P_DM_STORAGE_WARN_BYTES` — a conversa passou do limiar. Avisa e oferece as
        duas saídas da seção; nada é truncado sem a pessoa escolher.
      */}
      {detalhe?.storageWarning !== undefined && (
        <StatusBanner tone="degraded">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
            <p className="min-w-0 flex-1 basis-72">
              {textoDoArmazenamentoDaConversa(nome, formatFileSize(detalhe.storageWarning.bytes))}
            </p>
            <div className="flex shrink-0 gap-2">
              {acoes.includes("esquecer") && (
                <Button size="sm" variant="secondary" onClick={() => setDialogo("esquecer")}>
                  Esquecer conversa
                </Button>
              )}
              {acoes.includes("bloquear") && (
                <Button size="sm" variant="secondary" onClick={() => setDialogo("bloquear")}>
                  Bloquear
                </Button>
              )}
            </div>
          </div>
        </StatusBanner>
      )}

      {/*
        O que falta nesta conversa e não vai chegar sozinho. Um lado `invalid` (§31.7.4) não tem
        volta, e por isso vem antes do `kind` ou versão desconhecidos (§31.4), que atualizar
        resolve. As listas de §31.16.2 podem sair vazias (§105.7): a faixa diz o FATO e não enumera.
      */}
      {ladoInvalido !== null ? (
        <StatusBanner tone="failed">{ladoInvalido}</StatusBanner>
      ) : (
        detalhe?.partialInterpretation === true && (
          <StatusBanner tone="degraded">{TEXTO_CONVERSA_DESATUALIZADA}</StatusBanner>
        )
      )}

      {semMensagens ? (
        <SemMensagens
          conversa={conversa}
          nome={nome}
          situacao={carregada !== undefined ? "vazia" : falhou ? "falhou" : "carregando"}
          podeEscrever={podeEscrever}
        />
      ) : (
        <DmMessageList
          conversationId={conversa.conversationId}
          nomeDe={nomeDe}
          onResponder={(alvo) => setRespostaId(alvo.id)}
          onAbrirPar={setCartao}
          somenteLeitura={!podeEscrever}
        />
      )}

      <div role="status" className="px-4">
        {digitando && <LinhaDeDigitando nomes={[nome]} />}
      </div>

      {/*
        §31.9 regra 1 — em `pending-out` o outro lado ainda não aceitou, logo não existe
        core dele, logo não existe `ack`: nada aqui aparece como entregue, e a faixa diz
        isso em vez de deixar todas as mensagens com "não entregue" sem explicação.
      */}
      {conversa.state === "pending-out" && (
        <p className="flex items-start gap-1.5 px-4 pb-2 text-meta text-text-tertiary">
          <Clock size={12} strokeWidth={2} aria-hidden="true" className="mt-0.5 shrink-0" />
          {nome} ainda não aceitou seu pedido. Até lá, nada aparece como entregue.
        </p>
      )}

      {composer.visivel ? (
        <DmComposer
          conversationId={conversa.conversationId}
          nomeDoPar={nome}
          nomeDe={nomeDe}
          desabilitado={!composer.habilitado}
          respondendoA={respondendoA}
          onCancelarResposta={() => setRespostaId(null)}
          {...(composer.motivo !== undefined ? { motivo: composer.motivo } : {})}
        />
      ) : (
        // No lugar do composer, com a cara dele: o que a conversa é e o que dá para fazer.
        <div className="mx-4 mb-4 flex flex-wrap items-center gap-x-4 gap-y-3 rounded-md border border-border-default bg-surface-elevated px-4 py-3">
          {conversa.state === "pending-in" ? (
            <>
              <div className="min-w-0 flex-1 basis-60">
                <p className="text-body-emphasis wrap-anywhere text-text-primary">
                  {nome} quer conversar com você
                </p>
                <p className="mt-0.5 text-meta text-text-secondary">
                  Aceite para responder. Ler não avisa a outra pessoa.
                </p>
              </div>
              <div className="flex shrink-0 gap-2">
                <Button onClick={() => void aceitarConversa(conversa.conversationId)}>Aceitar</Button>
                <Button variant="secondary" onClick={() => setDialogo("recusar")}>
                  Recusar
                </Button>
                <Button variant="secondary" onClick={() => setDialogo("bloquear")}>
                  Bloquear
                </Button>
              </div>
            </>
          ) : (
            <>
              <Ban size={16} strokeWidth={2} aria-hidden="true" className="shrink-0 text-text-tertiary" />
              <p className="min-w-0 flex-1 basis-60 text-body text-text-secondary">
                Você bloqueou esta pessoa.
              </p>
              <Button
                variant="secondary"
                onClick={() => void desbloquearConversa(conversa.conversationId)}
              >
                Desbloquear
              </Button>
            </>
          )}
        </div>
      )}

      <DmDialogosDaConversa
        conversa={conversa}
        nome={nome}
        aberto={dialogo}
        onClose={() => setDialogo(null)}
      />
      {cartao !== null && (
        <DmPessoaCard
          conversa={conversa}
          anchor={cartao}
          onClose={() => setCartao(null)}
          onRenomear={() => {
            setCartao(null);
            setDialogo("renomear");
          }}
        />
      )}
    </section>
  );
}

/**
 * A área das mensagens quando não há nenhuma a mostrar: ainda carregando, a consulta falhou ou
 * a conversa está mesmo vazia. As três eram a mesma tela em branco.
 */
function SemMensagens({
  conversa,
  nome,
  situacao,
  podeEscrever,
}: {
  conversa: DmConversationItem;
  nome: string;
  situacao: "carregando" | "falhou" | "vazia";
  podeEscrever: boolean;
}) {
  if (situacao === "carregando") {
    return (
      <div
        role="status"
        aria-label={`Carregando a conversa com ${nome}`}
        className="mt-auto flex flex-col gap-5 px-4 py-4"
      >
        {["w-3/4", "w-1/2", "w-2/3", "w-2/5"].map((largura) => (
          <div key={largura} className="flex gap-3">
            <Skeleton className="size-8 shrink-0 rounded-full" />
            <div className="flex flex-1 flex-col gap-2 pt-1">
              <Skeleton className="h-3 w-32" />
              <Skeleton className={cn("h-3", largura)} />
            </div>
          </div>
        ))}
      </div>
    );
  }
  return (
    <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-3 overflow-y-auto px-8 py-6 text-center">
      {situacao === "falhou" ? (
        <>
          <AlertTriangle
            size={28}
            strokeWidth={1.5}
            aria-hidden="true"
            className="text-feedback-warning"
          />
          <p role="alert" className="max-w-[420px] text-body text-text-secondary">
            Não foi possível carregar a conversa com {nome}.
          </p>
          <Button
            variant="secondary"
            size="sm"
            onClick={() => void abrirConversa(conversa.conversationId)}
          >
            Tentar de novo
          </Button>
        </>
      ) : (
        <>
          <Avatar
            name={nome}
            color={corDoPar(conversa.peer.avatarColor)}
            {...aparenciaDoPar(conversa.peer)}
            size="lg"
          />
          <p className="mt-1 text-heading-2 text-balance wrap-anywhere text-text-primary">
            {podeEscrever ? `Diga oi para ${nome}` : "Nenhuma mensagem aqui"}
          </p>
          {podeEscrever && conversa.state === "pending-out" && (
            <p className="max-w-sm text-body text-pretty text-text-secondary">
              O que você escrever vai junto com o pedido.
            </p>
          )}
        </>
      )}
    </div>
  );
}

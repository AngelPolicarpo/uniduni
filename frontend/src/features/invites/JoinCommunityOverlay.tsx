import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { FormEvent, ReactNode } from "react";
import { CircleAlert, Hourglass, TicketX, Unlink, WifiOff } from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { Button } from "../../components/ui/Button";
import { AcoesDoModal, Modal } from "../../components/ui/Modal";
import { Skeleton } from "../../components/ui/Skeleton";
import { TextField } from "../../components/ui/TextField";
import { cn } from "../../lib/cn";
import { AVATAR_BG_CLASS, initialsFrom } from "../../lib/avatar";
import { api } from "../../ipc/api";
import { codigoDoErro, IpcCommandError } from "../../ipc/frames";
import { tokenDaCor } from "../../ipc/cores";
import type { InvitePreview } from "../../ipc/dto";
import { motivoDaRecusa } from "../../live/recusas";
import { useSessao } from "../../live/sessao";
import { useAvatarImage } from "../../store/avatarStore";
import {
  selectCommunity,
  selectFirstTextChannelId,
  useCommunityStore,
} from "../../store/communityStore";
import { usePendingInviteStore } from "../../store/inviteStore";
import { useDmStore } from "../../store/dmStore";
import { useUiStore } from "../../store/uiStore";
import { conviteNoTexto } from "./conviteNoTexto";

const INVALID_MESSAGE = "Este convite não é válido ou expirou";
/** U-03 — texto obrigatório do desfecho `unreachable`. */
const UNREACHABLE_MESSAGE =
  "Ninguém desta comunidade está online agora. O convite pode estar bom: tente de novo mais tarde.";
const ENDED_MESSAGE = "Esta comunidade foi encerrada.";

/** Recusa nomeada do fio: o código de §20 decide a tela e a frase. */
interface Falha {
  codigo: string;
  /** §20.3 regra 4 — quando a recusa é de taxa, o prazo que veio com ela. */
  retryAfterMs?: number;
}

function falhaDe(e: unknown): Falha {
  const retryAfterMs = e instanceof IpcCommandError ? e.retryAfterMs : undefined;
  return { codigo: codigoDoErro(e), ...(retryAfterMs !== undefined ? { retryAfterMs } : {}) };
}

/**
 * §12.6 + §20.3 regra 4 (emenda de 2026-12-07) — há convidados demais chegando agora. É recusa
 * de TAXA, e a regra 4 manda que ela não se pareça com ninguém online: o convite está bom, há
 * quem receba, e o prazo é o que veio.
 */
function textoDeTaxa(retryAfterMs: number | undefined): string {
  const quando =
    retryAfterMs === undefined
      ? "em instantes"
      : `em ${Math.max(1, Math.ceil(retryAfterMs / 1000))} s`;
  return `Há convidados demais chegando nesta comunidade agora. O convite está bom. Tente de novo ${quando}.`;
}

const TEXTO_DE_VERSAO =
  "Você e quem está online nesta comunidade usam versões diferentes do Uniduni. Atualize o seu e peça para quem convidou você atualizar também.";

/** Recusas em que `live/recusas.ts` já diz o certo também aqui. */
const RECUSAS_COMUNS = new Set(["E_NO_PORT", "E_STORAGE_FULL", "E_BUSY"]);

/** A prévia que não veio, e que não é nenhum dos desfechos de §12.3. */
function textoDaFalhaNaPrevia(falha: Falha): string {
  if (falha.codigo === "E_VERSION_UNSUPPORTED") return TEXTO_DE_VERSAO;
  if (RECUSAS_COMUNS.has(falha.codigo)) return motivoDaRecusa(falha.codigo);
  return "Não foi possível conferir este convite. Tente de novo em instantes.";
}

/** A recusa do resgate em cima da prévia, que continua valendo. */
function textoDaRecusaDeEntrada(falha: Falha, sala = false): string {
  switch (falha.codigo) {
    case "E_RATE_LIMITED":
      return textoDeTaxa(falha.retryAfterMs);
    case "E_VERSION_UNSUPPORTED":
      return TEXTO_DE_VERSAO;
    case "E_LIMIT_EXCEEDED":
      if (sala) return "Não há vaga. Confira se a sala já tem 10 pessoas ou se você atingiu o limite de comunidades.";
      return "Você já participa do máximo de comunidades. Saia de uma para entrar em outra.";
    case "E_VALIDATION":
      return "Seu nome não foi aceito. Confira em Minha conta e tente de novo.";
    case "E_CORE_RESTARTED":
      return motivoDaRecusa(falha.codigo);
    default:
      return RECUSAS_COMUNS.has(falha.codigo)
        ? motivoDaRecusa(falha.codigo)
        : "Não foi possível entrar agora. Tente de novo em instantes.";
  }
}

/**
 * A recusa de `invite.redeem` de volta ao desfecho de §12.3 que a descreve.
 *
 * A coluna de §15.4 mapeia desfecho → código no caminho de ida; esta é a volta, e ela
 * existe porque o convite pode morrer **entre** a prévia e o clique: um convite de uso
 * único resgatado noutro dispositivo, uma expiração que venceu no meio, a comunidade
 * encerrada. Os desfechos já têm tela, e é para ela que se vai.
 */
function desfechoDaRecusa(codigo: string, previaAtual: InvitePreview | null): InvitePreview | null {
  const communityName = previaAtual?.status === "ok" ? previaAtual.community.name : "Esta comunidade";
  switch (codigo) {
    case "E_INVITE_INVALID":
    case "E_INVITE_EXHAUSTED":
      return { status: "invalid" };
    // §12.6 — este convite já me trouxe uma vez, e eu saí.
    case "E_DUPLICATE":
      return { status: "used", communityName };
    case "E_COMMUNITY_ENDED":
      return { status: "ended", communityName };
    case "E_BANNED":
      return { status: "banned", communityName };
    case "E_PEER_UNREACHABLE":
    case "E_TIMEOUT":
      return { status: "unreachable" };
    default:
      // `E_VALIDATION`, `E_NO_IDENTITY` e o resto de §20 não são desfechos de convite:
      // continuam como recusa nomeada em cima da prévia, que é onde a pessoa está.
      return null;
  }
}

function CommunityGlyph({
  name,
  iconEmoji,
  iconColor,
  imageId,
  muted = false,
}: {
  name: string;
  iconEmoji?: string;
  iconColor?: number;
  /** Só da comunidade que já está neste computador: a prévia não leva a imagem (§12.5). */
  imageId?: string | undefined;
  muted?: boolean;
}) {
  const cor = tokenDaCor(iconColor);
  const imagem = useAvatarImage(imageId);
  return (
    <span
      className={cn(
        "grid size-14 shrink-0 place-items-center rounded-lg",
        "text-heading-2 text-surface-app select-none",
        (muted || cor === null) && "bg-role-neutral opacity-60",
        cor !== null && !muted && AVATAR_BG_CLASS[cor],
      )}
      aria-hidden="true"
    >
      {imagem !== null ? (
        <img src={imagem} alt="" draggable={false} className="size-14 rounded-lg object-cover" />
      ) : iconEmoji ? (
        <span className="text-[26px]">{iconEmoji}</span>
      ) : (
        initialsFrom(name)
      )}
    </span>
  );
}

/** A comunidade já está neste computador: a imagem vem daqui, e não da prévia. */
function GlifoDaComunidadeAqui(community: { id: string; name: string; iconEmoji?: string; iconColor: number }) {
  const imageId = useCommunityStore((state) => selectCommunity(state, community.id)?.iconImageId);
  return <CommunityGlyph {...community} imageId={imageId} />;
}

/** O lugar do ícone da comunidade quando não há comunidade a mostrar. */
function IconeDoEstado({ icon: Icon, className }: { icon: LucideIcon; className?: string }) {
  return (
    <span
      className={cn("grid size-14 shrink-0 place-items-center rounded-lg bg-surface-elevated", className)}
      aria-hidden="true"
    >
      <Icon size={24} strokeWidth={2} />
    </span>
  );
}

/**
 * 0.3 Entrar via convite + preview — fluxo A2, agora sobre a admissão real de §12.
 *
 * O código vai inteiro ao núcleo: a gramática de §15.4 e os desfechos de §12.3 são
 * dele — nada de validação local que duvide antes da hora. Nunca entra "às cegas": o
 * preview é sempre visto antes de confirmar. Vira tela cheia quando a pessoa chega por
 * `/invite/:code` sem nenhuma comunidade ainda — não há shell por trás para servir de
 * contexto.
 */
export interface JoinCommunityOverlayProps {
  /** Decidido pelo shell: sem comunidade nenhuma por trás, vira tela cheia. */
  layout: "modal" | "fullscreen";
}

export function JoinCommunityOverlay({ layout }: JoinCommunityOverlayProps) {
  const source = useUiStore((state) => state.joinSource);
  const closeOverlay = useUiStore((state) => state.closeOverlay);

  const pendingInviteCode = usePendingInviteStore(
    (state) => state.pendingInviteCode,
  );
  const pendingInviteInvalid = usePendingInviteStore(
    (state) => state.pendingInviteInvalid,
  );
  const clearPendingInvite = usePendingInviteStore(
    (state) => state.clearPendingInvite,
  );

  const setActiveCommunity = useCommunityStore(
    (state) => state.setActiveCommunity,
  );
  const setActiveChannel = useCommunityStore((state) => state.setActiveChannel);

  const fromLink = source !== "manual";
  const [step, setStep] = useState<"input" | "preview">(
    fromLink ? "preview" : "input",
  );
  const [code, setCode] = useState(fromLink ? (pendingInviteCode ?? "") : "");
  /** O código passou pelo campo: só então ele ajuda na tela. Por link, a pessoa nunca o viu. */
  const [digitado, setDigitado] = useState(false);
  /**
   * A prévia, ou a falha. Com as duas vazias, o passo 2 está procurando.
   *
   * §12.1 — o link que não trouxe código nenhum já nasce `invalid`: não há o que resolver.
   * Lido só na montagem, porque o convite pendente é consumido logo abaixo.
   */
  const [preview, setPreview] = useState<InvitePreview | null>(
    fromLink && pendingInviteInvalid ? { status: "invalid" } : null,
  );
  const [erro, setErro] = useState<Falha | null>(null);
  const [entrando, setEntrando] = useState(false);
  const comunidadeAqui = useCommunityStore((state) =>
    preview?.status === "already-member"
      ? selectCommunity(state, preview.community.id) !== undefined
      : true,
  );
  const [erroDeEntrada, setErroDeEntrada] = useState<Falha | null>(null);
  /** Sequência da resolução em voo — só a última escreve estado. */
  const resolucaoAtual = useRef(0);
  /**
   * A pessoa saiu da tela enquanto o resgate corria. O resultado que chegar depois não
   * navega mais: quem fechou não quer ser levado para outro lugar (ver `handleJoin`).
   */
  const abandonado = useRef(false);

  /*
   * **O convite pendente é consumido quando esta tela abre, não quando ela é cancelada.**
   *
   * Ele só era limpo no "Cancelar": fechar a JANELA com o preview aberto deixava o código
   * no `localStorage`, e a inicialização seguinte reabria o mesmo convite sozinha por cima
   * do que a pessoa fosse fazer — inclusive um convite já inválido, para sempre. O código
   * já está em `code` aqui; o store não precisa mais guardá-lo.
   */
  useEffect(() => {
    if (fromLink) clearPendingInvite();
    // Só na montagem: `clearPendingInvite` mudaria a dependência e reexecutaria o efeito.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function resolver() {
    const meu = ++resolucaoAtual.current;
    // A resposta de uma resolução abandonada não escreve mais nada: sair do passo de
    // preview (ou pedir de novo pelo botão de U-03) invalida a anterior, e sem isto a
    // que voltasse depois repintava um convite que já não está na tela.
    const vivo = () => meu === resolucaoAtual.current;
    setErro(null);
    setPreview(null);
    setErroDeEntrada(null);
    try {
      // Quem responde é encontrado pelo tópico derivado do próprio código (§12.1).
      const r = await api.inviteResolve(conviteNoTexto(code));
      if (vivo()) setPreview(r);
    } catch (e) {
      if (!vivo()) return;
      const falha = falhaDe(e);
      const desfecho = desfechoDaRecusa(falha.codigo, null);
      if (desfecho !== null) setPreview(desfecho);
      else setErro(falha);
    }
  }

  // Passo 2: o preview resolve uma vez ao entrar nele; o código já está
  // congelado aqui. `unreachable` tem botão próprio para repetir (U-03).
  useEffect(() => {
    if (step !== "preview" || preview !== null) return;
    const sequencia = resolucaoAtual;
    void resolver();
    // Sair do passo aposenta a resolução em voo: o incremento faz o `vivo()` dela dar
    // falso quando a resposta chegar.
    return () => {
      sequencia.current++;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [step]);

  /** De volta ao campo, com o que foi digitado (U-03, emenda de 2026-09-09). */
  function voltarAoCodigo() {
    setPreview(null);
    setErro(null);
    setErroDeEntrada(null);
    setStep("input");
  }

  function handleClose() {
    // `invite.redeem` pode levar quase 30 s, e a tela não pode ficar presa a esse prazo.
    // Fechar **abandona a espera**, não o comando: o pedido segue, e se ele completar depois a
    // comunidade aparece na lista (§12.4). O que não pode acontecer é a resposta atrasada
    // arrastar a navegação de quem já saiu daqui.
    abandonado.current = true;
    closeOverlay();
  }

  function goToCommunity(communityId: string, channelId?: string) {
    if (useCommunityStore.getState().remote.communities[communityId]?.room) {
      useDmStore.setState({ filtro: "todas", notasAbertas: false });
      useUiStore.setState({ mobilePane: "content", rightPanel: null, searchScope: null });
    }
    // Quem colou o convite estando nas conversas diretas continuava nelas.
    useUiStore.getState().abrirComunidades();
    setActiveCommunity(communityId);
    if (channelId !== undefined) {
      setActiveChannel(communityId, channelId);
    } else {
      const state = useCommunityStore.getState();
      if (!state.activeChannelByCommunity[communityId]) {
        const first = selectFirstTextChannelId(state, communityId);
        if (first) setActiveChannel(communityId, first);
      }
    }
    handleClose();
  }

  async function handleJoin() {
    if (entrando) return;
    // §12.4 (emenda de 2026-12-07) — "já está nessa comunidade" com a comunidade fora desta
    // máquina é o resgate cuja resposta se perdeu: entrar de novo conclui, sem op nova.
    const podeEntrar =
      preview?.status === "ok" || (preview?.status === "already-member" && !comunidadeAqui);
    if (!podeEntrar) return;
    setEntrando(true);
    setErroDeEntrada(null);
    try {
      // §12.4 — devolve o canal padrão, e o resync já trouxe o rail novo. Sem canal, ninguém
      // respondeu a tempo: o pedido ficou guardado, e a tela dela diz isso (`EntrandoNaComunidade`).
      const r = await useSessao.getState().entrarComunidade({ codeOrLink: conviteNoTexto(code) });
      if (abandonado.current) return;
      goToCommunity(r.communityId, r.defaultChannelId ?? undefined);
    } catch (e) {
      if (abandonado.current) return;
      setEntrando(false);
      const falha = falhaDe(e);
      // O convite morreu entre a prévia e o clique: a tela vai para o desfecho de §12.3
      // que descreve o que aconteceu, em vez de escrever o código de §20 por cima de uma
      // prévia que já não vale.
      const desfecho = desfechoDaRecusa(falha.codigo, preview);
      if (desfecho !== null) {
        setPreview(desfecho);
        setErroDeEntrada(null);
        return;
      }
      setErroDeEntrada(falha);
    }
  }

  function continuar(evento: FormEvent) {
    evento.preventDefault();
    if (code.trim() === "") return;
    setDigitado(true);
    setStep("preview");
  }

  const body =
    step === "input" ? (
      <form onSubmit={continuar}>
        <TextField
          label="Link ou código do convite"
          value={code}
          onChange={setCode}
          // De volta para corrigir, colar outro por cima não exige apagar este antes.
          onFocus={(evento) => evento.currentTarget.select()}
          placeholder="X7K2-QM9F-RT4B-N8ZP-4HWC-7TJD"
          autoFocus
          autoComplete="off"
          spellCheck={false}
        />

        <AcoesDoModal className="mt-6">
          <Button variant="secondary" size="lg" onClick={handleClose}>
            Cancelar
          </Button>
          <Button size="lg" type="submit" disabled={code.trim() === ""}>
            Continuar
          </Button>
        </AcoesDoModal>
      </form>
    ) : (
      <PreviewCard
        preview={preview}
        erro={erro}
        entrando={entrando}
        erroDeEntrada={erroDeEntrada}
        codigoDigitado={digitado ? conviteNoTexto(code).trim() : ""}
        comunidadeAqui={comunidadeAqui}
        onRetry={() => void resolver()}
        onJoin={() => void handleJoin()}
        onGoTo={goToCommunity}
        onCancel={handleClose}
        onBack={voltarAoCodigo}
      />
    );

  // Chegada por link sem nenhuma comunidade: não há shell por trás, então o
  // preview ocupa a tela inteira em vez de flutuar sobre o vazio (§7, 0.3).
  if (layout === "fullscreen") {
    return (
      <FullscreenInvite title="Convite para uma comunidade" onClose={handleClose}>
        {body}
      </FullscreenInvite>
    );
  }

  return (
    <Modal
      open
      onClose={handleClose}
      title="Entrar com convite"
      size="md"
    >
      {body}
    </Modal>
  );
}

function FullscreenInvite({
  title,
  children,
  onClose,
}: {
  title: string;
  children: ReactNode;
  onClose?: () => void;
}) {
  useEffect(() => {
    if (!onClose) return;
    function onKeyDown(ev: KeyboardEvent) {
      if (ev.key === "Escape") onClose?.();
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose]);

  return (
    <main className="welcome flex h-full overflow-y-auto px-4 py-8 tablet:px-8">
      <div className="m-auto w-full max-w-[480px] rounded-2xl border border-border-default bg-surface-primary p-6 shadow-elevated">
        <h1 className="mb-6 text-heading-1 text-text-primary">{title}</h1>
        {children}
      </div>
    </main>
  );
}

/** O que o passo 2 mostra em cada estado: o cartão e a ação principal, quando há uma. */
interface Quadro {
  glifo: ReactNode;
  texto: ReactNode;
  perigo?: boolean;
  acao?: ReactNode;
  /** "Já está nessa comunidade" tem um botão só (§7, 0.3). */
  semCancelar?: boolean;
}

function PreviewCard({
  preview,
  erro,
  entrando,
  erroDeEntrada,
  codigoDigitado,
  comunidadeAqui,
  onRetry,
  onJoin,
  onGoTo,
  onCancel,
  onBack,
}: {
  /** Nulo com `erro` nulo: ainda procurando. */
  preview: InvitePreview | null;
  erro: Falha | null;
  entrando: boolean;
  erroDeEntrada: Falha | null;
  codigoDigitado: string;
  /** `already-member`: a comunidade já está neste computador? */
  comunidadeAqui: boolean;
  onRetry: () => void;
  onJoin: () => void;
  onGoTo: (communityId: string, channelId?: string) => void;
  onCancel: () => void;
  onBack: () => void;
}) {
  const cartao = useRef<HTMLDivElement>(null);
  const acoes = useRef<HTMLDivElement>(null);
  const procurando = preview === null && erro === null;
  const estado = procurando ? "procurando" : (preview?.status ?? erro?.codigo);

  // O campo e os botões do estado anterior saem da tela com o foco dentro. Ele vai para o
  // cartão enquanto se procura, e para a ação principal quando há resposta: no botão desde já,
  // o segundo Enter de quem confirma depressa cancelaria a procura.
  useLayoutEffect(() => {
    const ativo = document.activeElement;
    if (ativo !== null && ativo !== document.body && !(ativo instanceof HTMLDialogElement) && ativo !== cartao.current)
      return;
    const alvo = procurando
      ? cartao.current
      : Array.from(acoes.current?.querySelectorAll("button") ?? []).at(-1);
    alvo?.focus({ preventScroll: true });
  }, [estado, procurando]);

  const { glifo, texto, perigo = false, acao, semCancelar = false } = quadro();

  return (
    <>
      <div
        ref={cartao}
        tabIndex={-1}
        // O cartão é o mesmo do começo ao fim: a troca do que ele diz é ouvida.
        role="status"
        className={cn(
          "flex items-center gap-4 rounded-md border bg-surface-sidebar p-4 outline-none",
          perigo ? "border-feedback-danger/50" : "border-border-default",
        )}
      >
        {glifo}
        <div className="flex min-w-0 flex-1 flex-col gap-0.5">{texto}</div>
      </div>

      {erroDeEntrada !== null && (
        <p
          role="alert"
          className="mt-3 flex items-start gap-2 text-body text-feedback-danger"
        >
          <CircleAlert size={16} strokeWidth={2} aria-hidden="true" className="mt-0.5 shrink-0" />
          {textoDaRecusaDeEntrada(erroDeEntrada, preview?.status === "ok" && preview.community.privateRoom)}
        </p>
      )}

      {preview?.status === "ok" && (
        // A decisão de quem entra: ligar-se direto às pessoas mostra o endereço a elas.
        <p className="mt-3 text-meta text-pretty text-text-secondary">
          No Uniduni as pessoas se ligam direto umas às outras. Quem é {preview.community.privateRoom ? "da sala" : "da comunidade"} pode ver o
          endereço de internet (IP) deste computador.
        </p>
      )}

      <AcoesDoModal className="mt-6 rounded-b-2xl">
        <div ref={acoes} className="flex min-w-0 justify-end gap-2">
          {/* Nunca desabilitado, nem durante o resgate, que pode levar meio minuto. Sair não
              cancela o comando, cancela a espera, e o cartão diz isso. */}
          {!semCancelar && (
            <Button variant="secondary" size="lg" onClick={onCancel}>
              Cancelar
            </Button>
          )}
          {acao}
        </div>
      </AcoesDoModal>
    </>
  );

  function quadro(): Quadro {
    if (erro !== null) return quadroDaFalha(erro);
    if (preview === null)
      return {
        glifo: <Skeleton className="size-14 shrink-0 rounded-lg" />,
        texto: (
          <>
            <Skeleton className="mb-1 h-5 w-40 max-w-full" />
            <p className="text-meta text-text-secondary">
              Procurando alguém desta comunidade… Pode levar até meio minuto.
            </p>
          </>
        ),
      };

    switch (preview.status) {
      case "ok":
        return {
          glifo: <CommunityGlyph {...preview.community} />,
          texto: (
            <>
              <NomeDaComunidade>{preview.community.name}</NomeDaComunidade>
              {entrando ? (
                <Entrando />
              ) : (
                <>
                  <p className="text-meta text-text-secondary">
                    {preview.community.privateRoom
                      ? "Sala privada · " + preview.community.memberCount + " de 10"
                      : preview.community.memberCount.toLocaleString("pt-BR") + (preview.community.memberCount === 1 ? " membro" : " membros")}
                  </p>
                  {/* §6.1 L-5 (a) — o `handle` junto do nome na prévia de convite. */}
                  <p className="text-meta wrap-anywhere text-text-tertiary">
                    Convite de {preview.invitedBy.displayName} {preview.invitedBy.handle}
                  </p>
                </>
              )}
            </>
          ),
          acao: (
            // O nome tem até 40 letras: inteiro no cartão, cortado aqui. Sem isto ele empurrava
            // o "Cancelar" para fora do diálogo.
            <Button
              size="lg"
              loading={entrando}
              onClick={onJoin}
              className="min-w-0 *:min-w-0"
              title={`Entrar em ${preview.community.name}`}
            >
              <span className="truncate">Entrar em {preview.community.name}</span>
            </Button>
          ),
        };

      case "already-member":
        if (comunidadeAqui)
          return {
            glifo: <GlifoDaComunidadeAqui {...preview.community} />,
            // Sem contagem e sem convidador: §12.5 vaza só nome, ícone e cor.
            texto: (
              <p className="text-body-emphasis wrap-anywhere text-text-primary">
                Você já está em {preview.community.name}
              </p>
            ),
            acao: (
              <Button size="lg" onClick={() => onGoTo(preview.community.id)}>
                {preview.community.privateRoom ? "Ir para a sala" : "Ir para a comunidade"}
              </Button>
            ),
            semCancelar: true,
          };
        // Quem é de lá diz que já entrei, e a comunidade não está aqui: entrei por outro
        // computador, ou a resposta se perdeu (§12.4, emenda de 2026-12-07). "Ir para a
        // comunidade" levaria a uma que não abre; entrar de novo traz o que falta.
        return {
          glifo: <CommunityGlyph {...preview.community} />,
          texto: (
            <>
              <NomeDaComunidade>{preview.community.name}</NomeDaComunidade>
              {entrando ? (
                <Entrando />
              ) : (
                <p className="text-meta text-text-secondary">
                  Você já entrou, mas a comunidade ainda não chegou a este computador.
                </p>
              )}
            </>
          ),
          acao: (
            <Button size="lg" loading={entrando} onClick={onJoin}>
              Concluir a entrada
            </Button>
          ),
        };

      case "banned":
        // Sem contagem de membros e sem quem convidou: não vaza informação da comunidade
        // para quem foi banido (§12.5).
        return {
          glifo: <CommunityGlyph name={preview.communityName} muted />,
          texto: (
            <p className="text-body-emphasis wrap-anywhere text-text-primary">
              Você não pode entrar em {preview.communityName}
            </p>
          ),
        };

      case "used":
        return {
          glifo: <IconeDoEstado icon={TicketX} className="text-text-secondary" />,
          texto: (
            <>
              <p className="text-body-emphasis wrap-anywhere text-text-primary">
                Você já usou este convite para entrar em {preview.communityName}
              </p>
              <p className="text-meta text-text-secondary">
                Para voltar, peça um convite novo a alguém de lá.
              </p>
            </>
          ),
          acao: (
            <Button size="lg" onClick={onBack}>
              Usar outro convite
            </Button>
          ),
        };

      case "ended":
        return {
          glifo: <CommunityGlyph name={preview.communityName} muted />,
          texto: (
            <>
              <NomeDaComunidade>{preview.communityName}</NomeDaComunidade>
              <p className="text-body text-text-secondary">{ENDED_MESSAGE}</p>
            </>
          ),
        };

      case "unreachable":
        // U-03 — NÃO é inválido: o convite pode estar bom. Mas um código com uma letra trocada
        // também acaba aqui, porque ninguém responde por ele: quem digitou precisa vê-lo.
        return {
          glifo: <IconeDoEstado icon={WifiOff} className="text-text-secondary" />,
          texto: (
            <>
              <p className="text-body text-text-primary">{UNREACHABLE_MESSAGE}</p>
              {preview.hint !== undefined && (
                <p className="text-meta text-text-tertiary">{preview.hint}</p>
              )}
              {codigoDigitado !== "" && (
                <p className="mt-1 text-meta wrap-anywhere text-text-secondary">
                  Código usado: {codigoDigitado}.{" "}
                  <button
                    type="button"
                    onClick={onBack}
                    className="rounded-sm font-medium text-accent-readable hover:underline"
                  >
                    Corrigir código
                  </button>
                </p>
              )}
            </>
          ),
          acao: tentarDeNovo(),
        };

      case "invalid":
        return {
          glifo: <IconeDoEstado icon={Unlink} className="text-feedback-danger" />,
          perigo: true,
          texto: (
            <>
              <p className="text-body-emphasis text-text-primary">{INVALID_MESSAGE}</p>
              <p className="text-meta text-text-secondary">
                Peça um convite novo a quem convidou você.
              </p>
            </>
          ),
          acao: (
            <Button size="lg" onClick={onBack}>
              Usar outro convite
            </Button>
          ),
        };

      default:
        // Defesa no limite da IPC: um desfecho fora da união de §12.5 não chega à tela de `ok`.
        return quadroDaFalha({ codigo: "E_INTERNAL" });
    }
  }

  function quadroDaFalha(falha: Falha): Quadro {
    if (falha.codigo === "E_MALFORMED")
      return {
        glifo: <IconeDoEstado icon={Unlink} className="text-feedback-danger" />,
        perigo: true,
        texto: (
          <>
            <p className="text-body-emphasis text-text-primary">{INVALID_MESSAGE}</p>
            <p className="text-meta text-text-secondary">
              O código tem 24 letras e números. Confira se veio inteiro.
            </p>
          </>
        ),
        acao: (
          <Button size="lg" onClick={onBack}>
            Voltar e corrigir
          </Button>
        ),
      };
    if (falha.codigo === "E_RATE_LIMITED")
      return {
        glifo: <IconeDoEstado icon={Hourglass} className="text-feedback-warning" />,
        texto: <p className="text-body text-text-primary">{textoDeTaxa(falha.retryAfterMs)}</p>,
        acao: tentarDeNovo(),
      };
    return {
      glifo: <IconeDoEstado icon={CircleAlert} className="text-feedback-danger" />,
      perigo: true,
      texto: <p className="text-body text-text-primary">{textoDaFalhaNaPrevia(falha)}</p>,
      acao: tentarDeNovo(),
    };
  }

  function tentarDeNovo() {
    return (
      <Button size="lg" onClick={onRetry}>
        Tentar de novo
      </Button>
    );
  }
}

function NomeDaComunidade({ children }: { children: string }) {
  return <p className="text-heading-3 wrap-anywhere text-text-primary">{children}</p>;
}

/** No lugar da contagem e de quem convidou, já lidos: o cartão não muda de altura. */
function Entrando() {
  return (
    <p className="text-meta text-text-secondary">
      Falando com quem é de lá. Pode fechar: a comunidade aparece na lista.
    </p>
  );
}

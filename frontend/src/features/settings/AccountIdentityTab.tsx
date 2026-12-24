import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { ProfileHeader } from "../../components/ui/ProfileHeader";
import { Camera, Check, Copy, ShieldAlert, ShieldCheck } from "lucide-react";
import { Avatar } from "../../components/ui/Avatar";
import { Button } from "../../components/ui/Button";
import { AcoesDoModal, Modal } from "../../components/ui/Modal";
import { Select } from "../../components/ui/Select";
import { StatusBanner } from "../../components/ui/StatusBanner";
import { TextField } from "../../components/ui/TextField";
import { Tooltip } from "../../components/ui/Tooltip";
import { DangerZone, SettingsSection, SettingsStatus } from "./SettingsLayout";
import {
  TEXTO_CHAVE_PRIVADA,
  TEXTO_CHAVE_PUBLICA,
  TEXTO_EM_CLARO_NO_DISCO,
  TEXTO_SEM_COFRE,
  TITULO_SEM_COFRE,
  chaveParaExibir,
} from "./chaveDeIdentidade";
import { useToastStore } from "../../store/toastStore";
import { copiarTexto } from "../../lib/copiar";
import { formatDate } from "../../lib/format";
import { AMOSTRAS_DE_AVATAR } from "../../lib/amostrasDeCor";
import { ColorPicker } from "../../components/ui/ColorPicker";
import { FotoDePerfilModal } from "./FotoDePerfilModal";
import { useIdentityStore } from "../../store/identityStore";
import { selectJoinedCommunities, useCommunityStore } from "../../store/communityStore";
import { useMessageStore } from "../../store/messageStore";
import { useSettingsStore } from "../../store/settingsStore";
import { useVoiceStore } from "../../store/voiceStore";
import { usePendingInviteStore } from "../../store/inviteStore";
import type { SecaoDaConta } from "../../store/uiStore";
import { api } from "../../ipc/api";
import { codigoDoErro } from "../../ipc/frames";
import { motivoDaRecusa } from "../../live/recusas";
import { useSessao } from "../../live/sessao";
import type { AvatarColor, Identity, PresenceStatus } from "../../domain/types";
import { TEXTO_PRESENCA_INVISIVEL } from "./avisosDeRede";
import { NOME_AVISO_EM, NOME_MAX, validarNomeDeExibicao } from "../../lib/nomeDeExibicao";
import { BackupDaIdentidadeModal } from "./BackupDaIdentidadeModal";
import { useChegarNaSecao } from "./useChegarNaSecao";
import { ContasNesteComputador } from "../contas/ContasNesteComputador";
import { ponteDeContas, textoDaRemocaoQueHospeda } from "../contas/contasDoComputador";
import { DmContactPolicySection } from "../dm/DmContactPolicySection";
import { contaDoDocumento, esquecerConta } from "../../store/persistenciaPorConta";

/**
 * §10, 3.1 — a identidade local, o backup dela, as contas deste computador e a zona de perigo.
 *
 * A identidade vem primeiro: quem abre Minha conta procura o próprio nome, e a lista de contas,
 * que ocupava o topo, empurrava-o para baixo da dobra. O backup vem logo depois, porque é o
 * que falta fazer.
 *
 * U-35 (emenda de 2026-12-08): a zona de perigo deixou de ser "Sair desta identidade" — que
 * apagava a instalação inteira e era a única forma de ter outra conta — e passou a ser
 * "Remover esta conta deste computador". As outras contas não são tocadas, e o backup (U-01)
 * fica a um clique antes da remoção: sem conta central, não há outra recuperação.
 */
export function AccountIdentityTab({
  identity,
  irPara = null,
}: {
  identity: Identity;
  /** A seção pedida por quem abriu as configurações. */
  irPara?: SecaoDaConta | null;
}) {
  const updateIdentity = useIdentityStore((state) => state.updateIdentity);
  const setPresence = useIdentityStore((state) => state.setPresence);
  const semCofre = useSessao((s) => s.status?.keystore === "insecure-fallback");

  const [removendoConta, setRemovendoConta] = useState(false);
  const [fazendoBackup, setFazendoBackup] = useState(false);
  const [escolhendoFoto, setEscolhendoFoto] = useState(false);
  const [removendoFoto, setRemovendoFoto] = useState(false);

  const privacidade = useRef<HTMLDivElement>(null);
  useChegarNaSecao(privacidade, irPara === "privacidade");

  return (
    <>
      <SettingsSection title="Identidade">
        <ProfileHeader color={identity.avatarColor} rgb={identity.avatarRgb}>
          <Avatar
            name={identity.displayName}
            color={identity.avatarColor}
            rgb={identity.avatarRgb}
            imageId={identity.avatarImageId}
            size="lg"
            presence={identity.presence}
            presenceRingClass="border-surface-elevated"
          />
          <div className="min-w-0 flex-1">
            <p className="truncate text-heading-3 text-text-primary">{identity.displayName}</p>
            <p className="truncate font-mono text-meta text-text-secondary">{identity.handle}</p>
          </div>
          <div className="flex shrink-0 flex-col items-stretch gap-1">
            <Button
              variant="secondary"
              size="sm"
              leadingIcon={<Camera size={16} strokeWidth={2} />}
              onClick={() => setEscolhendoFoto(true)}
            >
              {identity.avatarImageId !== undefined ? "Trocar foto" : "Escolher foto"}
            </Button>
            {identity.avatarImageId !== undefined && (
              // Remover era um clique sem volta: a foto vai para todas as comunidades e
              // conversas, e trazê-la de novo pede o arquivo (emenda de 2026-12-11).
              <Button variant="ghost" size="sm" onClick={() => setRemovendoFoto(true)}>
                Remover foto
              </Button>
            )}
          </div>
        </ProfileHeader>

        {/*
          §5.4 define quatro estados de presença, com dot e cor. Este é o caminho principal
          para escolher um; o popover do próprio perfil (§8, 1.4) é o atalho.
        */}
        <div className="grid items-start gap-4 tablet:grid-cols-2">
          <CampoDoNome
            atual={identity.displayName}
            salvar={(displayName) => updateIdentity({ displayName })}
          />
          <Select
            label="Presença"
            value={identity.presence}
            onChange={(value) => setPresence(value as PresenceStatus)}
            options={[
              { value: "online", label: "Online" },
              { value: "idle", label: "Ausente" },
              { value: "dnd", label: "Ocupado" },
              { value: "invisible", label: "Invisível" },
            ]}
          />
          {identity.presence === "invisible" && (
            <p role="status" className="-mt-2 text-meta text-text-tertiary tablet:col-span-2">
              {TEXTO_PRESENCA_INVISIVEL}
            </p>
          )}
        </div>

        {/*
          §6.4.2 (emenda de 2026-12-08) — as oito cores do catálogo, mais a personalizada.
          Cada troca é um `identity.update` em toda comunidade e conversa: a personalizada só
          sai no botão, não a cada arrasto.
        */}
        <ColorPicker
          label="Cor do avatar"
          amostras={AMOSTRAS_DE_AVATAR}
          value={
            identity.avatarRgb !== undefined
              ? { tipo: "livre", hex: identity.avatarRgb }
              : { tipo: "curada", id: identity.avatarColor }
          }
          onChange={(escolha) =>
            escolha.tipo === "livre"
              ? updateIdentity({ avatarRgb: escolha.hex })
              : updateIdentity({ avatarColor: escolha.id as AvatarColor })
          }
          rotuloAplicar="Usar esta cor"
        />

        <ChavePublica chave={chaveParaExibir(identity.publicKey)} />
      </SettingsSection>

      {/* U-01 — a única recuperação que existe (§5.5). */}
      <SecaoDoBackup onFazer={() => setFazendoBackup(true)} />

      {/* §31.9 regra 5 — quem pode me abrir conversa é sobre a chave acima, não sobre
          notificação: morava na aba de Notificações (emenda de 2026-12-11 a U-33). */}
      <DmContactPolicySection />

      <ContasNesteComputador irPara={irPara === "contas"} />

      {/* U-28 — o que está em claro no disco, e L-2 quando nem a chave tem cofre. */}
      <SettingsSection title="Privacidade">
        <div ref={privacidade} tabIndex={-1} className="rounded-lg">
          {semCofre ? (
            <StatusBanner tone="degraded" inset>
              <span className="flex flex-col gap-1">
                <strong className="font-semibold">{TITULO_SEM_COFRE}</strong>
                <span className="text-text-secondary">{TEXTO_SEM_COFRE}</span>
              </span>
            </StatusBanner>
          ) : (
            <div className="flex flex-col gap-2 text-body text-text-secondary">
              <p>{TEXTO_EM_CLARO_NO_DISCO}</p>
              <p>{TEXTO_CHAVE_PRIVADA}</p>
            </div>
          )}
        </div>
      </SettingsSection>

      <DangerZone>
        <p className="text-body text-text-secondary">
          Remover esta conta apaga deste computador a identidade, as comunidades e as mensagens
          dela. As outras contas não são tocadas. Sem um backup, não há como recuperá-la.
        </p>
        <Button variant="danger" size="sm" onClick={() => setRemovendoConta(true)} className="self-start">
          Remover esta conta deste computador
        </Button>
      </DangerZone>

      {escolhendoFoto && (
        <FotoDePerfilModal
          onClose={() => setEscolhendoFoto(false)}
          onSalvar={(base64) => updateIdentity({ avatarImage: base64 })}
        />
      )}

      {fazendoBackup && <BackupDaIdentidadeModal onClose={() => setFazendoBackup(false)} />}

      {removendoFoto && (
        <Modal open onClose={() => setRemovendoFoto(false)} title="Remover a foto de perfil?" size="sm">
          <div className="flex flex-col gap-4">
            <p className="text-body text-text-secondary">
              A foto sai do seu perfil em todas as comunidades e conversas, e o avatar volta a
              mostrar a cor. Quem já a recebeu continua com ela no histórico. Para usá-la de
              novo, você escolhe o arquivo outra vez.
            </p>
            <AcoesDoModal className="mt-2">
              <Button variant="secondary" onClick={() => setRemovendoFoto(false)}>
                Cancelar
              </Button>
              <Button
                variant="danger"
                onClick={() => {
                  setRemovendoFoto(false);
                  updateIdentity({ avatarImage: null });
                }}
              >
                Remover foto
              </Button>
            </AcoesDoModal>
          </div>
        </Modal>
      )}

      {removendoConta && (
        <RemoverConta
          nome={identity.displayName}
          onClose={() => setRemovendoConta(false)}
          onFazerBackup={() => {
            setRemovendoConta(false);
            setFazendoBackup(true);
          }}
        />
      )}
    </>
  );
}

/**
 * **U-34** — a chave pública é um ENDEREÇO, e a tela precisa deixar entregá-lo.
 *
 * Truncada (`a1b2…f9e2`, como era até 2026-09-02) ela não é fornecível, e por **L-24** não
 * existe outro caminho: sem diretório e sem busca, quem quiser abrir uma conversa direta com
 * esta pessoa precisa destes 64 caracteres (§31.8, §31.16.1 `dm.open`). O que se copia é o
 * valor exato exibido, para as duas coisas não poderem divergir.
 */
function ChavePublica({ chave }: { chave: string | null }) {
  const showToast = useToastStore((state) => state.showToast);
  const [copiada, setCopiada] = useState(false);

  // §17 — o ícone vira check por 1,5 s.
  useEffect(() => {
    if (!copiada) return;
    const volta = window.setTimeout(() => setCopiada(false), 1500);
    return () => window.clearTimeout(volta);
  }, [copiada]);

  async function copiar(valor: string) {
    const ok = await copiarTexto(valor);
    setCopiada(ok);
    showToast(ok ? "Chave copiada" : "Não foi possível copiar a chave", ok ? "success" : "error");
  }

  return (
    <div className="flex flex-col gap-2">
      <p className="text-meta font-semibold text-text-secondary">Chave pública</p>
      {/* Caixa, e não texto solto: sem moldura, 64 caracteres monoespaçados liam como saída de
          depuração em vez de um valor que se seleciona e se entrega. */}
      <div className="flex items-center gap-2 rounded-md border border-border-default bg-surface-app py-2 pr-2 pl-3">
        <p className="min-w-0 flex-1 select-all font-mono text-meta text-balance break-all text-text-secondary">
          {chave ?? "—"}
        </p>
        {chave !== null && (
          <Tooltip label="Copiar chave pública" side="top" className="shrink-0">
            <Button variant="icon" size="sm" aria-label="Copiar chave pública" onClick={() => void copiar(chave)}>
              {copiada ? (
                <Check size={16} strokeWidth={2} className="text-feedback-success" aria-hidden="true" />
              ) : (
                <Copy size={16} strokeWidth={2} aria-hidden="true" />
              )}
            </Button>
          </Tooltip>
        )}
      </div>
      <p className="text-meta text-text-tertiary">{TEXTO_CHAVE_PUBLICA}</p>
    </div>
  );
}

/**
 * U-01 — o backup, com o que se sabe dele. O arquivo leva as comunidades do momento em que foi
 * feito: as que vieram depois só voltam com outro, e perder a semente de uma que você hospeda
 * é perdê-la para todos. Quem fez um antes desta versão cai no convite, que não afirma nada
 * sobre o passado.
 */
function SecaoDoBackup({ onFazer }: { onFazer: () => void }) {
  const ultimo = useSettingsStore((s) => s.ultimoBackup);
  const deFora = useCommunityStore((s) =>
    ultimo === null
      ? 0
      : selectJoinedCommunities(s).filter(
          (c) => c.removedReason === undefined && c.endedAt === undefined && !ultimo.comunidades.includes(c.id),
        ).length,
  );
  const emDia = ultimo !== null && deFora === 0;

  return (
    <SettingsSection
      title="Backup da identidade"
      description="Um arquivo, protegido por uma frase secreta, que traz sua identidade e suas comunidades de volta."
    >
      <SettingsStatus
        icon={
          emDia ? (
            <ShieldCheck size={24} strokeWidth={2} className="text-feedback-success" />
          ) : (
            <ShieldAlert size={24} strokeWidth={2} className="text-conn-degraded" />
          )
        }
        title={
          ultimo === null ? "Faça um backup desta identidade" : `Último backup em ${formatDate(new Date(ultimo.em))}`
        }
        action={
          <Button variant={emDia ? "secondary" : "primary"} size="sm" onClick={onFazer}>
            {ultimo === null ? "Fazer backup" : "Fazer outro backup"}
          </Button>
        }
      >
        {ultimo === null
          ? "Se este computador falhar, só ele traz você de volta. Não existe “esqueci minha senha”."
          : deFora === 0
            ? "Ele leva todas as suas comunidades. Guarde o arquivo fora deste computador."
            : deFora === 1
              ? "1 comunidade ainda não está nele. Faça outro para incluí-la."
              : `${deFora} comunidades ainda não estão nele. Faça outro para incluí-las.`}
      </SettingsStatus>
    </SettingsSection>
  );
}

/** U-35 — remover a conta aberta. O main pede a própria confirmação e recarrega o documento. */
function RemoverConta({
  nome,
  onClose,
  onFazerBackup,
}: {
  nome: string;
  onClose: () => void;
  onFazerBackup: () => void;
}) {
  const clearIdentity = useIdentityStore((state) => state.clearIdentity);
  const resetCommunities = useCommunityStore((state) => state.resetCommunities);
  const resetMessages = useMessageStore((state) => state.reset);
  const leaveVoice = useVoiceStore((state) => state.leave);
  const clearPendingInvite = usePendingInviteStore((state) => state.clearPendingInvite);
  // U-35 — quantas comunidades deixam de existir para todos se esta conta sair.
  const hospedadas = useCommunityStore(
    (s) => selectJoinedCommunities(s).filter((c) => c.isHostedByMe && c.endedAt === undefined).length,
  );
  const [removendo, setRemovendo] = useState(false);
  const [recusa, setRecusa] = useState<string | undefined>();

  async function remover() {
    setRecusa(undefined);
    setRemovendo(true);
    try {
      await api.identityWipe();
    } catch (e) {
      setRemovendo(false);
      // Desistir na caixa do sistema é desistir da remoção.
      if (codigoDoErro(e) === "E_CANCELLED") onClose();
      else setRecusa(motivoDaRecusa(codigoDoErro(e)));
      return;
    }
    // §3.6 — o wipe é da conta. O que o renderer guardava dela sai daqui; quem tira a
    // conta do registro, apaga o diretório e recarrega o documento na próxima é o main.
    esquecerConta(contaDoDocumento());
    leaveVoice();
    if (ponteDeContas() === null) {
      // Sem o main de contas (harness, shell anterior) não há recarga: a tela se limpa aqui.
      resetCommunities();
      resetMessages();
      clearPendingInvite();
      clearIdentity();
      onClose();
    }
  }

  return (
    <Modal
      open
      onClose={onClose}
      guardClose={() => !removendo}
      title="Remover esta conta deste computador?"
      size="md"
    >
      <div className="flex flex-col gap-4">
        <p className="text-body text-text-secondary">
          A conta {nome} será apagada deste computador, com as comunidades e as mensagens dela. Sem
          um backup, não há como recuperá-la, e voltar a cada comunidade pede um convite novo.
        </p>
        {hospedadas > 0 && (
          <p role="alert" className="text-body text-feedback-danger">
            {textoDaRemocaoQueHospeda(hospedadas)}
          </p>
        )}
        {recusa !== undefined && (
          <p role="alert" className="text-meta text-feedback-danger">
            {recusa}
          </p>
        )}
        <AcoesDoModal className="mt-2">
          <Button variant="ghost" className="mr-auto -ml-3" disabled={removendo} onClick={onFazerBackup}>
            Fazer backup antes
          </Button>
          <Button variant="secondary" disabled={removendo} onClick={onClose}>
            Cancelar
          </Button>
          <Button variant="danger" loading={removendo} onClick={() => void remover()}>
            Remover conta
          </Button>
        </AcoesDoModal>
      </div>
    </Modal>
  );
}

/**
 * Nome de exibição (§10, 3.1) — rascunho local, gravado ao sair do campo ou no Enter.
 *
 * O campo gravava a cada tecla: cada letra era um `identity.update` em toda comunidade e
 * conversa, e o `trim` do caminho comia o espaço recém-digitado — "Ana" + " X" virava
 * "AnaX", porque o espaço sozinho no fim era cortado antes da próxima letra chegar.
 * Inválido (vazio, curto demais) não grava: mostra o erro no campo, como na criação (0.1).
 */
function CampoDoNome({ atual, salvar }: { atual: string; salvar: (nome: string) => void }) {
  // `null` = sem edição em curso: o campo mostra o nome gravado, que pode mudar por fora.
  const [rascunho, setRascunho] = useState<string | null>(null);
  const [erro, setErro] = useState<string | undefined>();

  function gravar() {
    if (rascunho === null) return;
    const invalido = validarNomeDeExibicao(rascunho);
    if (invalido !== undefined) {
      setErro(invalido);
      return;
    }
    if (rascunho.trim() !== atual) salvar(rascunho);
    setRascunho(null);
    setErro(undefined);
  }

  // Fechar pelo `Esc` tira o campo da tela sem passar pelo blur, e o nome digitado se perdia
  // sem aviso; pelo X, o mesmo nome era gravado.
  const aoSair = useRef(gravar);
  useLayoutEffect(() => {
    aoSair.current = gravar;
  });
  useEffect(() => () => aoSair.current(), []);

  return (
    <TextField
      label="Nome de exibição"
      value={rascunho ?? atual}
      onChange={(valor) => {
        setRascunho(valor);
        if (erro !== undefined && validarNomeDeExibicao(valor) === undefined) setErro(undefined);
      }}
      onBlur={gravar}
      onKeyDown={(evento) => {
        if (evento.key !== "Enter") return;
        evento.preventDefault();
        gravar();
      }}
      error={erro}
      limiteCp={NOME_MAX}
      showCounter
      counterWarningAt={NOME_AVISO_EM}
      autoComplete="off"
      spellCheck={false}
    />
  );
}

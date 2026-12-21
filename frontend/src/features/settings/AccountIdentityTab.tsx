import { useState } from "react";
import { ProfileHeader } from "../../components/ui/ProfileHeader";
import { Camera, Copy } from "lucide-react";
import { Avatar } from "../../components/ui/Avatar";
import { Button } from "../../components/ui/Button";
import { Modal } from "../../components/ui/Modal";
import { Select } from "../../components/ui/Select";
import { TextField } from "../../components/ui/TextField";
import { DangerZone, SettingsSection } from "./SettingsLayout";
import {
  TEXTO_CHAVE_PRIVADA,
  TEXTO_CHAVE_PUBLICA,
  chaveParaExibir,
} from "./chaveDeIdentidade";
import { useToastStore } from "../../store/toastStore";
import { copiarTexto } from "../../lib/copiar";
import { AMOSTRAS_DE_AVATAR } from "../../lib/amostrasDeCor";
import { ColorPicker } from "../../components/ui/ColorPicker";
import { FotoDePerfilModal } from "./FotoDePerfilModal";
import { useIdentityStore } from "../../store/identityStore";
import { selectJoinedCommunities, useCommunityStore } from "../../store/communityStore";
import { useMessageStore } from "../../store/messageStore";
import { useVoiceStore } from "../../store/voiceStore";
import { usePendingInviteStore } from "../../store/inviteStore";
import { api } from "../../ipc/api";
import { codigoDoErro } from "../../ipc/frames";
import { motivoDaRecusa } from "../../live/recusas";
import type { AvatarColor, Identity, PresenceStatus } from "../../domain/types";
import { TEXTO_PRESENCA_INVISIVEL } from "./avisosDeRede";
import { NOME_AVISO_EM, NOME_MAX, validarNomeDeExibicao } from "../../lib/nomeDeExibicao";
import { BackupDaIdentidadeModal } from "./BackupDaIdentidadeModal";
import { TEXTO_BACKUP_SEM_RECUPERACAO } from "./fraseDoBackup";
import { ContasNesteComputador } from "../contas/ContasNesteComputador";
import { ponteDeContas, textoDaRemocaoQueHospeda } from "../contas/contasDoComputador";
import { DmContactPolicySection } from "../dm/DmContactPolicySection";
import { contaDoDocumento, esquecerConta } from "../../store/persistenciaPorConta";

/**
 * §10, 3.1 — as contas deste computador, a identidade local e a zona de perigo.
 *
 * U-35 (emenda de 2026-12-08): a zona de perigo deixou de ser "Sair desta identidade" — que
 * apagava a instalação inteira e era a única forma de ter outra conta — e passou a ser
 * "Remover esta conta deste computador". As outras contas não são tocadas, e o backup (U-01)
 * fica a um clique antes da remoção: sem conta central, não há outra recuperação.
 */
export function AccountIdentityTab({ identity }: { identity: Identity }) {
  const updateIdentity = useIdentityStore((state) => state.updateIdentity);
  const clearIdentity = useIdentityStore((state) => state.clearIdentity);
  const setPresence = useIdentityStore((state) => state.setPresence);
  const resetCommunities = useCommunityStore((state) => state.resetCommunities);
  const resetMessages = useMessageStore((state) => state.reset);
  const leaveVoice = useVoiceStore((state) => state.leave);
  const clearPendingInvite = usePendingInviteStore(
    (state) => state.clearPendingInvite,
  );

  const showToast = useToastStore((state) => state.showToast);

  const [confirmingSignOut, setConfirmingSignOut] = useState(false);
  const [fazendoBackup, setFazendoBackup] = useState(false);
  const [escolhendoFoto, setEscolhendoFoto] = useState(false);
  const [removendoFoto, setRemovendoFoto] = useState(false);
  const [saindo, setSaindo] = useState(false);
  // U-35 — quantas comunidades deixam de existir para todos se esta conta sair.
  const hospedadas = useCommunityStore((s) => selectJoinedCommunities(s).filter((c) => c.isHostedByMe).length);
  // U-34 — a chave **inteira**. `null` só enquanto a identidade não carregou.
  const chavePublica = chaveParaExibir(identity.publicKey);

  async function signOut() {
    if (saindo) return;
    setSaindo(true);
    try {
      await api.identityWipe();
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
      }
    } catch (e) {
      if (codigoDoErro(e) !== "E_CANCELLED") {
        showToast(motivoDaRecusa(codigoDoErro(e)), "error");
      }
    } finally {
      setSaindo(false);
      setConfirmingSignOut(false);
    }
  }

  return (
    <>
      <ContasNesteComputador />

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
            <p className="truncate text-meta text-text-secondary">{identity.handle}</p>
          </div>
          <div className="flex flex-col items-end gap-1">
            <Button variant="secondary" size="sm" onClick={() => setEscolhendoFoto(true)}>
              <Camera size={16} aria-hidden="true" />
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

        <CampoDoNome
          atual={identity.displayName}
          salvar={(displayName) => updateIdentity({ displayName })}
        />

        {/*
          §5.4 define quatro estados de presença, com dot e cor; até
          aqui não havia onde escolher um. Este é o caminho principal;
          o popover do próprio perfil (§8, 1.4) é o atalho.
        */}
        <Select
          label="Presença"
          value={identity.presence}
          onChange={(value) => setPresence(value as PresenceStatus)}
          hint={
            identity.presence === "invisible"
              ? TEXTO_PRESENCA_INVISIVEL
              : undefined
          }
          options={[
            { value: "online", label: "Online" },
            { value: "idle", label: "Ausente" },
            { value: "dnd", label: "Ocupado" },
            { value: "invisible", label: "Invisível" },
          ]}
        />

        {/*
          **U-34** — a chave pública é um ENDEREÇO, e a tela precisa deixar entregá-lo.
          Truncada (`a1b2…f9e2`, como era até 2026-09-02) ela não é fornecível, e por
          **L-24** não existe outro caminho: sem diretório e sem busca, quem quiser abrir
          uma conversa direta com esta pessoa precisa destes 64 caracteres (§31.8,
          §31.16.1 `dm.open`).
        */}
        <div>
          <p className="text-caption text-text-tertiary uppercase">
            Identificador local
          </p>
          <p className="mt-1 font-mono text-body text-text-secondary">{identity.handle}</p>

          <p className="mt-4 text-caption text-text-tertiary uppercase">
            Chave pública
          </p>
          {/*
            Caixa, e não texto solto: são 64 caracteres monoespaçados que quebram no
            meio da string, e sem moldura eles liam como saída de depuração caída no
            meio da tela em vez de um valor que se seleciona e se entrega. O contorno
            é o mesmo dos campos de §6, que é o que este valor é — só que de leitura.
          */}
          <div className="mt-2 flex items-center gap-2 rounded-md border border-border-default bg-surface-app py-2 pr-2 pl-3">
            <p className="min-w-0 flex-1 select-all font-mono text-meta break-all text-text-secondary">
              {chavePublica ?? "—"}
            </p>
            {chavePublica !== null && (
              <Button
                variant="ghost"
                size="sm"
                aria-label="Copiar chave pública"
                className="shrink-0"
                onClick={() => {
                  // O que se copia é o valor exato exibido: a chave não é reformatada na
                  // tela justamente para que as duas coisas não possam divergir.
                  void copiarTexto(chavePublica).then((ok) =>
                    showToast(
                      ok ? "Chave copiada" : "Não foi possível copiar a chave",
                      ok ? "success" : "error",
                    ),
                  );
                }}
              >
                <Copy size={16} strokeWidth={2} aria-hidden="true" />
              </Button>
            )}
          </div>
          <p className="mt-2 text-meta text-text-tertiary">{TEXTO_CHAVE_PUBLICA}</p>

          {/*
            A frase que estava sob a chave PÚBLICA e é verdade só da privada. Colada ali,
            ela lia como "não compartilhe" — o oposto do que §31.8 exige. U-34 separa as
            duas, e a UI continua sem oferecer exibir, exportar ou copiar a privada
            (§3.2 item 5; `identity.export` é backup cifrado, não exibição).
          */}
          <p className="mt-2 text-meta text-text-tertiary">{TEXTO_CHAVE_PRIVADA}</p>
        </div>
      </SettingsSection>

      {/* §31.9 regra 5 — quem pode me abrir conversa é sobre a chave logo acima, não sobre
          notificação: morava na aba de Notificações (emenda de 2026-12-11 a U-33). */}
      <DmContactPolicySection />

      {/* U-01 — a recuperação que a zona de perigo negava até 2026-12-08 (§5.5). */}
      <SettingsSection title="Backup da identidade">
        <p className="text-body text-text-secondary">
          Um arquivo cifrado por uma frase secreta, para restaurar esta
          identidade — com as comunidades dela — neste ou em outro computador.
        </p>
        <p className="text-meta text-text-tertiary">{TEXTO_BACKUP_SEM_RECUPERACAO}</p>
        <Button
          variant="secondary"
          size="sm"
          onClick={() => setFazendoBackup(true)}
          className="self-start"
        >
          Fazer backup da identidade
        </Button>
      </SettingsSection>

      {escolhendoFoto && (
        <FotoDePerfilModal
          onClose={() => setEscolhendoFoto(false)}
          onSalvar={(base64) => updateIdentity({ avatarImage: base64 })}
        />
      )}

      {fazendoBackup && (
        <BackupDaIdentidadeModal onClose={() => setFazendoBackup(false)} />
      )}

      <DangerZone>
        <p className="text-body text-text-secondary">
          Remover esta conta apaga deste computador a identidade dela, as
          comunidades e as mensagens. As outras contas não são tocadas. Sem um
          backup, não há como recuperá-la — nem voltar às comunidades em que
          você entrou com ela.
        </p>
        <Button
          variant="danger"
          size="sm"
          onClick={() => setConfirmingSignOut(true)}
          className="self-start"
        >
          Remover esta conta deste computador
        </Button>
      </DangerZone>

      {removendoFoto && (
        <Modal open onClose={() => setRemovendoFoto(false)} title="Remover a foto de perfil?" size="sm">
          <div className="flex flex-col gap-4">
            <p className="text-body text-text-secondary">
              A foto sai do seu perfil em todas as comunidades e conversas, e o avatar volta a
              mostrar a cor. Quem já a recebeu continua com ela no histórico. Para usá-la de
              novo, você escolhe o arquivo outra vez.
            </p>
            <div className="mt-2 flex justify-end gap-2">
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
            </div>
          </div>
        </Modal>
      )}

      {confirmingSignOut && (
        <Modal
          open
          onClose={() => setConfirmingSignOut(false)}
          title="Remover esta conta deste computador?"
          size="sm"
        >
          <div className="flex flex-col gap-4">
            <p className="text-body text-text-secondary">
              A conta {identity.displayName} será apagada deste computador. Não
              há conta central: sem um backup, não existe recuperação, e você
              precisaria de um convite novo para voltar a qualquer comunidade.
            </p>
            {hospedadas > 0 && (
              <p role="alert" className="text-body text-feedback-danger">
                {textoDaRemocaoQueHospeda(hospedadas)}
              </p>
            )}
            <Button
              variant="secondary"
              size="sm"
              className="self-start"
              onClick={() => {
                setConfirmingSignOut(false);
                setFazendoBackup(true);
              }}
            >
              Fazer backup antes
            </Button>
            <div className="mt-2 flex justify-end gap-2">
              <Button
                variant="secondary"
                onClick={() => setConfirmingSignOut(false)}
              >
                Cancelar
              </Button>
              <Button variant="danger" onClick={signOut} disabled={saindo}>
                Remover conta
              </Button>
            </div>
          </div>
        </Modal>
      )}
    </>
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

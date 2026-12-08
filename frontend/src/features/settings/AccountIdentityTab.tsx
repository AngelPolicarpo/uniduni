import { useState } from "react";
import { Copy } from "lucide-react";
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
import { nextAvatarColor } from "../../lib/avatar";
import { useIdentityStore } from "../../store/identityStore";
import { useCommunityStore } from "../../store/communityStore";
import { useMessageStore } from "../../store/messageStore";
import { useVoiceStore } from "../../store/voiceStore";
import { usePendingInviteStore } from "../../store/inviteStore";
import { api } from "../../ipc/api";
import { codigoDoErro } from "../../ipc/frames";
import { motivoDaRecusa } from "../../live/recusas";
import type { Identity, PresenceStatus } from "../../domain/types";
import { TEXTO_PRESENCA_INVISIVEL } from "./avisosDeRede";
import { BackupDaIdentidadeModal } from "./BackupDaIdentidadeModal";
import { TEXTO_BACKUP_SEM_RECUPERACAO } from "./fraseDoBackup";

/**
 * §10, 3.1 — identidade local e a zona de perigo.
 *
 * "Sair desta identidade" diz o que ninguém pode desfazer: sem conta central, a única
 * recuperação é o backup de U-01 (§1, princípio 1; §5.5, emenda de 2026-12-08).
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
  const [saindo, setSaindo] = useState(false);
  // U-34 — a chave **inteira**. `null` só enquanto a identidade não carregou.
  const chavePublica = chaveParaExibir(identity.publicKey);

  async function signOut() {
    if (saindo) return;
    setSaindo(true);
    try {
      await api.identityWipe();
      leaveVoice();
      resetCommunities();
      resetMessages();
      clearPendingInvite();
      clearIdentity();
    } catch (e) {
      if (codigoDoErro(e) !== "E_CANCELLED") {
        showToast(motivoDaRecusa(codigoDoErro(e)));
      }
    } finally {
      setSaindo(false);
      setConfirmingSignOut(false);
    }
  }

  return (
    <>
      <SettingsSection title="Identidade">
        <div className="flex items-center gap-4">
          <Avatar
            name={identity.displayName}
            color={identity.avatarColor}
            size="lg"
            presence={identity.presence}
            presenceRingClass="border-surface-elevated"
          />
          <Button
            variant="secondary"
            size="sm"
            onClick={() =>
              updateIdentity({
                avatarColor: nextAvatarColor(identity.avatarColor),
              })
            }
          >
            Gerar outra cor
          </Button>
        </div>

        <TextField
          label="Nome de exibição"
          value={identity.displayName}
          onChange={(value) => updateIdentity({ displayName: value })}
          limiteCp={32}
          showCounter
          counterWarningAt={28}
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

      {fazendoBackup && (
        <BackupDaIdentidadeModal onClose={() => setFazendoBackup(false)} />
      )}

      <DangerZone>
        <p className="text-body text-text-secondary">
          Apagar a identidade remove o par de chaves deste dispositivo.
          Sem um backup, não há como recuperá-la — nem voltar às
          comunidades em que você entrou com ela.
        </p>
        <Button
          variant="danger"
          size="sm"
          onClick={() => setConfirmingSignOut(true)}
          className="self-start"
        >
          Sair desta identidade
        </Button>
      </DangerZone>

      {confirmingSignOut && (
        <Modal
          open
          onClose={() => setConfirmingSignOut(false)}
          title="Sair desta identidade?"
          size="sm"
        >
          <div className="flex flex-col gap-4">
            <p className="text-body text-text-secondary">
              A identidade {identity.displayName} será apagada deste
              dispositivo. Não há conta central: sem um backup, não existe
              recuperação, e você precisaria de um convite novo para voltar a
              qualquer comunidade.
            </p>
            <div className="mt-2 flex justify-end gap-2">
              <Button
                variant="secondary"
                onClick={() => setConfirmingSignOut(false)}
              >
                Cancelar
              </Button>
              <Button variant="danger" onClick={signOut} disabled={saindo}>
                Apagar identidade
              </Button>
            </div>
          </div>
        </Modal>
      )}
    </>
  );
}

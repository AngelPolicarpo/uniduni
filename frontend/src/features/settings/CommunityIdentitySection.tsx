import { useState } from "react";
import { RefreshCw } from "lucide-react";
import { Button } from "../../components/ui/Button";
import { TextArea } from "../../components/ui/TextArea";
import { TextField } from "../../components/ui/TextField";
import { SettingsSection } from "./SettingsLayout";
import { api } from "../../ipc/api";
import { codigoDoErro } from "../../ipc/frames";
import { sincronizarComunidade } from "../../live/sincronizacao";
import { dicaSemHost, motivoDaRecusa } from "../../live/recusas";
import { useHostStatus } from "../../store/connectionStore";
import { useToastStore } from "../../store/toastStore";
import { codePoints } from "../../lib/texto";
import { cn } from "../../lib/cn";
import { AVATAR_BG_CLASS, initialsFrom, nextAvatarColor } from "../../lib/avatar";
import { numeroDaCor } from "../../ipc/cores";
import type { AvatarColor, Community } from "../../domain/types";

/**
 * Nome, ícone e descrição da comunidade (§10, 3.1b — "mesmos campos de 0.4, agora em modo
 * edição").
 *
 * U-23 — este formulário também tinha auto-save; `community.update` é op ⏱ de
 * §15.4 e vale o mesmo `F-12` dos cargos e dos canais. Rascunho + botão.
 *
 * O ícone é o de 0.4: as iniciais (ou o emoji, se a comunidade tiver um) sobre uma cor, e
 * "Gerar outra cor". Faltava aqui (emenda de 2026-12-02, B15); a descrição, por sua vez,
 * existia e voltava vazia, porque `query.community` não a devolvia.
 */
export function CommunityIdentitySection({
  community,
  semHost,
}: {
  community: Community;
  /** Host offline: a op não sai daqui, e o botão diz por quê. */
  semHost: boolean;
}) {
  const dicaHost = dicaSemHost(useHostStatus(community));
  const showToast = useToastStore((state) => state.showToast);

  const [rascunho, setRascunho] = useState<{ name: string; description: string; iconColor: AvatarColor } | null>(null);
  const draft = rascunho ?? {
    name: community.name,
    description: community.description ?? "",
    iconColor: community.iconColor,
  };
  const sujo =
    draft.name !== community.name ||
    draft.description !== (community.description ?? "") ||
    draft.iconColor !== community.iconColor;
  const [salvando, setSalvando] = useState(false);
  const [recusa, setRecusa] = useState<string | null>(null);

  async function salvarIdentidade() {
    if (salvando || !sujo) return;
    // Cor é u8 na escrita (§6.4.2) — constante de protocolo, não tema.
    const cor = draft.iconColor !== community.iconColor ? numeroDaCor(draft.iconColor) : null;
    if (draft.iconColor !== community.iconColor && cor === null) {
      setRecusa("Cor fora do catálogo do protocolo.");
      return;
    }
    setSalvando(true);
    setRecusa(null);
    try {
      await api.communityUpdate({
        communityId: community.id,
        ...(draft.name !== community.name ? { name: draft.name.trim() } : {}),
        ...(cor !== null ? { iconColor: cor } : {}),
        ...(draft.description !== (community.description ?? "")
          ? { description: draft.description.trim() }
          : {}),
      });
      await sincronizarComunidade(community.id);
      setRascunho(null);
      showToast("Alterações salvas", "success");
    } catch (e) {
      setRecusa(motivoDaRecusa(codigoDoErro(e)));
    } finally {
      setSalvando(false);
    }
  }

  return (
    <SettingsSection title="Identidade da comunidade">
      <TextField
        label="Nome da comunidade"
        value={draft.name}
        onChange={(name) => setRascunho({ ...draft, name })}
        limiteCp={40}
        showCounter
        counterWarningAt={36}
        error={
          codePoints(draft.name.trim()) < 2
            ? "O nome precisa de pelo menos 2 caracteres"
            : undefined
        }
      />
      <div className="flex items-center gap-4 rounded-md border border-border-default bg-surface-sidebar p-4">
        <span
          aria-hidden="true"
          className={cn(
            "grid size-12 shrink-0 place-items-center rounded-lg text-heading-3 text-surface-app select-none",
            AVATAR_BG_CLASS[draft.iconColor],
          )}
        >
          {community.iconEmoji ? (
            <span className="text-[22px]">{community.iconEmoji}</span>
          ) : (
            initialsFrom(draft.name)
          )}
        </span>
        <div className="flex min-w-0 flex-col items-start gap-2">
          <p className="text-body-emphasis text-text-primary">Ícone da comunidade</p>
          <Button
            variant="secondary"
            size="sm"
            onClick={() => setRascunho({ ...draft, iconColor: nextAvatarColor(draft.iconColor) })}
            disabled={salvando}
            leadingIcon={<RefreshCw size={16} strokeWidth={2} />}
          >
            Gerar outra cor
          </Button>
        </div>
      </div>
      <TextArea
        label="Descrição"
        value={draft.description}
        onChange={(description) => setRascunho({ ...draft, description })}
        limiteCp={120}
        showCounter
        rows={3}
      />

      {recusa !== null && (
        <p role="alert" className="rounded-md border border-feedback-danger/40 bg-surface-primary p-3 text-meta text-feedback-danger">
          {recusa}
        </p>
      )}

      <div className="flex gap-2">
        <Button
          size="sm"
          onClick={() => void salvarIdentidade()}
          loading={salvando}
          disabled={!sujo || semHost || codePoints(draft.name.trim()) < 2}
          title={semHost ? dicaHost : undefined}
        >
          Salvar alterações
        </Button>
        {sujo && (
          <Button variant="ghost" size="sm" onClick={() => setRascunho(null)} disabled={salvando}>
            Descartar
          </Button>
        )}
      </div>
    </SettingsSection>
  );
}

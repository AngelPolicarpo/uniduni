import { useState } from "react";
import type { Dispatch, SetStateAction } from "react";
import { AvatarPicker } from "../../components/ui/AvatarPicker";
import { Button } from "../../components/ui/Button";
import { TextArea } from "../../components/ui/TextArea";
import { TextField } from "../../components/ui/TextField";
import { FotoDePerfilModal } from "./FotoDePerfilModal";
import { SettingsSection } from "./SettingsLayout";
import { api } from "../../ipc/api";
import { codigoDoErro } from "../../ipc/frames";
import { sincronizarComunidade } from "../../live/sincronizacao";
import { dicaSemHost, motivoDaRecusa } from "../../live/recusas";
import { urlDaImagem } from "../../store/avatarStore";
import { useHostStatus } from "../../store/connectionStore";
import { useToastStore } from "../../store/toastStore";
import { codePointsNormalizados } from "../../lib/texto";
import { Recusa } from "../channels/Recusa";
import { mudancasDaIdentidade, semOEnviado, type AcompanharEscrita, type RascunhoDaIdentidade } from "./rascunhosDaComunidade";
import type { Community } from "../../domain/types";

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
 *
 * A imagem (emenda de 2026-12-24) é mais um campo do rascunho: escolher ou remover só vale no
 * "Salvar alterações", e "Descartar" a desfaz.
 */
export function CommunityIdentitySection({
  community,
  semHost,
  rascunho,
  onRascunho,
  acompanhar,
}: {
  community: Community;
  /** Host offline: a op não sai daqui, e a tela diz por quê. */
  semHost: boolean;
  /** Só os campos mexidos. Mora em `CommunitySettings`, que pergunta antes de fechar. */
  rascunho: RascunhoDaIdentidade | null;
  onRascunho: Dispatch<SetStateAction<RascunhoDaIdentidade | null>>;
  acompanhar: AcompanharEscrita;
}) {
  const dicaHost = dicaSemHost(useHostStatus(community));
  const showToast = useToastStore((state) => state.showToast);

  const draft = {
    name: community.name,
    description: community.description ?? "",
    iconColor: community.iconColor,
    ...rascunho,
  };
  const mudancas = mudancasDaIdentidade(community, draft);
  const sujo = Object.keys(mudancas).length > 0;
  const nomeCurto = codePointsNormalizados(draft.name) < 2;
  const mudar = (campo: RascunhoDaIdentidade) => onRascunho({ ...rascunho, ...campo });
  // `null` no rascunho é "sem imagem", e não "a que está salva".
  const escolhida = rascunho?.iconImage;
  const [escolhendoImagem, setEscolhendoImagem] = useState(false);
  const [salvando, setSalvando] = useState(false);
  const [recusa, setRecusa] = useState<string | null>(null);

  async function salvarIdentidade() {
    if (salvando || !sujo) return;
    setSalvando(true);
    setRecusa(null);
    const enviado = rascunho ?? {};
    try {
      await acompanhar(async () => {
        await api.communityUpdate({ communityId: community.id, ...mudancas });
        await sincronizarComunidade(community.id);
      });
      onRascunho((atual) => (atual === null ? null : semOEnviado(atual, enviado)));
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
        onChange={(name) => mudar({ name })}
        limiteCp={40}
        showCounter
        counterWarningAt={36}
        error={nomeCurto ? "O nome precisa de pelo menos 2 caracteres" : undefined}
      />
      <AvatarPicker
        name={draft.name}
        emoji={community.iconEmoji}
        color={draft.iconColor}
        onChange={(iconColor) => mudar({ iconColor })}
        disabled={salvando}
        community
        imagem={{
          src: typeof escolhida === "string" ? urlDaImagem(escolhida) : undefined,
          id: escolhida === undefined ? community.iconImageId : undefined,
          onEscolher: () => setEscolhendoImagem(true),
          onRemover: () => mudar({ iconImage: null }),
        }}
      />
      <TextArea
        label="Descrição"
        value={draft.description}
        onChange={(description) => mudar({ description })}
        limiteCp={120}
        showCounter
        rows={3}
      />

      {recusa !== null ? (
        <Recusa texto={recusa} />
      ) : semHost ? (
        <p className="text-meta text-text-secondary">A identidade da comunidade {dicaHost}.</p>
      ) : null}

      <div className="flex gap-2">
        <Button
          size="sm"
          onClick={() => void salvarIdentidade()}
          loading={salvando}
          disabled={!sujo || semHost || nomeCurto}
        >
          Salvar alterações
        </Button>
        {sujo && (
          <Button variant="ghost" size="sm" onClick={() => onRascunho(null)} disabled={salvando}>
            Descartar
          </Button>
        )}
      </div>

      {escolhendoImagem && (
        <FotoDePerfilModal
          alvo="comunidade"
          onClose={() => setEscolhendoImagem(false)}
          onSalvar={(iconImage) => mudar({ iconImage })}
        />
      )}
    </SettingsSection>
  );
}

import { useState } from "react";
import type { FormEvent } from "react";
import { AlertTriangle } from "lucide-react";
import { AvatarPicker } from "../../components/ui/AvatarPicker";
import { Button } from "../../components/ui/Button";
import { AcoesDoModal, Modal } from "../../components/ui/Modal";
import { TextArea } from "../../components/ui/TextArea";
import { TextField } from "../../components/ui/TextField";
import { nextAvatarColor } from "../../lib/avatar";
import { urlDaImagem } from "../../store/avatarStore";
import { useCommunityStore, useJoinedCommunities } from "../../store/communityStore";
import { useToastStore } from "../../store/toastStore";
import { useUiStore } from "../../store/uiStore";
import { motivoDaRecusa } from "../../live/recusas";
import { useSessao } from "../../live/sessao";
import { numeroDaCor } from "../../ipc/cores";
import { codigoDoErro } from "../../ipc/frames";
import type { AvatarColor } from "../../domain/types";
import { useDescarte } from "../channels/useDescarte";
import { FotoDePerfilModal } from "../settings/FotoDePerfilModal";
import { codePoints } from "../../lib/texto";

/** §13 — Nome: obrigatório, 2-40 · Descrição: opcional, até 120. */
const NAME_MIN = 2;
const NAME_MAX = 40;
const NAME_WARNING_AT = 36;
const DESCRIPTION_MAX = 120;
const DESCRIPTION_WARNING_AT = 108;

type Phase = "editing" | "creating";

function validate(rawName: string): string | undefined {
  const name = rawName.trim();
  if (name.length === 0) return "Digite um nome para a comunidade.";
  if (codePoints(name) < NAME_MIN)
    return `O nome precisa ter pelo menos ${NAME_MIN} caracteres.`;
  return undefined;
}

/**
 * 0.4 Criar comunidade / virar host — fluxo A3.
 *
 * A decisão de produto mais importante desta tela é o aviso permanente: a
 * comunidade depende desta máquina continuar rodando. Ele não é toast, não
 * é tooltip e não é dispensável.
 */
export function CreateCommunityModal() {
  const closeOverlay = useUiStore((state) => state.closeOverlay);
  const joinedCommunities = useJoinedCommunities();
  const showToast = useToastStore((state) => state.showToast);

  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  // Sorteada, menos o cinza: é a aparência de comunidade encerrada no rail (U-17).
  const [iconColor, setIconColor] = useState<AvatarColor>(() => nextAvatarColor("role-neutral"));
  /** §6.4.2 (emenda de 2026-12-24) — a imagem escolhida, WebP em base64. */
  const [imagem, setImagem] = useState<string | null>(null);
  const [escolhendoImagem, setEscolhendoImagem] = useState(false);
  /** Já saiu de um campo com algo escrito: antes disso, cancelar acusava "Digite um nome". */
  const [tocou, setTocou] = useState(false);
  /** A criação falhou. É da ação, não do nome: fica junto dos botões. */
  const [falha, setFalha] = useState<string | undefined>();
  const [phase, setPhase] = useState<Phase>("editing");

  const invalido = validate(name);
  const error = tocou ? invalido : undefined;
  const temTexto = name.trim().length > 0 || description.trim().length > 0;
  const isDirty = temTexto || imagem !== null;
  const aoSairDoCampo = () => {
    if (temTexto) setTocou(true);
  };

  /**
   * Não há unicidade global em P2P: nome repetido é só risco de confusão
   * visual no rail, então avisa sem bloquear (§11, A3 exceções).
   */
  const duplicateName = joinedCommunities.some(
    (community) =>
      community.name.trim().toLowerCase() === name.trim().toLowerCase(),
  );

  async function criar() {
    setPhase("creating");
    setFalha(undefined);
    try {
      const r = await useSessao.getState().criarComunidade({
        name: name.trim(),
        ...(description.trim() !== "" ? { description: description.trim() } : {}),
        // Cor é u8 na escrita (§6.4.2), e o seletor só oferece as oito do catálogo.
        iconColor: numeroDaCor(iconColor) ?? 0,
        ...(imagem !== null ? { iconImage: imagem } : {}),
      });
      // §7 0.4 — "ao concluir, navega pra 1.1 já na comunidade nova", também de quem estava
      // noutra comunidade ou nas conversas diretas.
      const { setActiveCommunity, setActiveChannel } = useCommunityStore.getState();
      useUiStore.getState().abrirComunidades();
      setActiveCommunity(r.communityId);
      setActiveChannel(r.communityId, r.defaultChannelId);
      useUiStore.getState().abrirParaEscrever(r.defaultChannelId);
      showToast(`${name.trim()} criada — você é o host`, "success");
      closeOverlay();
    } catch (e) {
      setFalha(motivoDaRecusa(codigoDoErro(e)));
      setPhase("editing");
    }
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (phase !== "editing") return;
    if (invalido !== undefined) {
      setTocou(true);
      return;
    }
    void criar();
  }

  /** `Esc`/scrim com formulário preenchido pedem confirmação (§15). */
  const descarte = useDescarte({
    sujo: isDirty,
    ocupado: phase === "creating",
    fechar: closeOverlay,
    titulo: "Descartar esta comunidade?",
    texto: "Ela ainda não foi criada. Fechar agora descarta o nome, o ícone e a descrição.",
  });

  return (
    <>
      <Modal
        open
        onClose={closeOverlay}
        title="Criar comunidade"
        size="lg"
        guardClose={descarte.guardClose}
      >
        <form className="flex flex-col gap-5" onSubmit={handleSubmit}>
          <TextField
            label="Nome da comunidade"
            value={name}
            onChange={setName}
            onBlur={aoSairDoCampo}
            error={error}
            placeholder="Ex.: Clã Noturno"
            limiteCp={NAME_MAX}
            counterWarningAt={NAME_WARNING_AT}
            showCounter
            autoFocus
            autoComplete="off"
            disabled={phase !== "editing"}
          />

          {duplicateName && !error && (
            <p className="-mt-4 text-meta text-feedback-warning">
              Você já participa de uma comunidade com este nome. Dá para criar
              assim mesmo, mas vai ser difícil diferenciar as duas.
            </p>
          )}

          <AvatarPicker
            name={name}
            color={iconColor}
            onChange={setIconColor}
            disabled={phase !== "editing"}
            community
            imagem={{
              src: imagem !== null ? urlDaImagem(imagem) : undefined,
              onEscolher: () => setEscolhendoImagem(true),
              onRemover: () => setImagem(null),
            }}
          />

          <TextArea
            label="Descrição (opcional)"
            value={description}
            onChange={setDescription}
            onBlur={aoSairDoCampo}
            placeholder="Do que essa comunidade trata?"
            limiteCp={DESCRIPTION_MAX}
            counterWarningAt={DESCRIPTION_WARNING_AT}
            showCounter
            disabled={phase !== "editing"}
          />

          {/* Aviso permanente e não-dispensável (§7, 0.4). */}
          <div className="flex items-start gap-3 rounded-md border border-feedback-warning/25 bg-feedback-warning/5 p-4">
            <AlertTriangle
              size={20}
              strokeWidth={2}
              className="mt-px shrink-0 text-conn-degraded"
              aria-hidden="true"
            />
            <p className="text-meta text-text-secondary">
              Esta comunidade fica hospedada neste computador. Se ele ficar
              offline, outras pessoas não conseguem enviar novas mensagens até
              você voltar.
            </p>
          </div>

          {falha !== undefined && (
            <p role="alert" className="rounded-md border border-feedback-danger/40 bg-surface-primary p-3 text-meta text-feedback-danger">
              {falha}
            </p>
          )}

          <AcoesDoModal>
            <Button
              variant="secondary"
              size="lg"
              onClick={descarte.cancelar}
              disabled={phase !== "editing"}
            >
              Cancelar
            </Button>
            <Button
              type="submit"
              size="lg"
              disabled={invalido !== undefined}
              loading={phase === "creating"}
            >
              Criar e virar host
            </Button>
          </AcoesDoModal>
        </form>
      </Modal>

      {/* Fora do <form>: o Enter no "Aproximar" enviaria a comunidade. */}
      {escolhendoImagem && (
        <FotoDePerfilModal
          alvo="comunidade"
          onClose={() => setEscolhendoImagem(false)}
          onSalvar={setImagem}
        />
      )}

      {descarte.confirmacao}
    </>
  );
}

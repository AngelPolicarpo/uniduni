import { useState } from "react";
import { CheckCheck, Clock, Copy, Pencil, Reply, SmilePlus, Trash2 } from "lucide-react";

import { Avatar } from "../../components/ui/Avatar";
import { Button } from "../../components/ui/Button";
import { Menu } from "../../components/ui/Menu";
import type { MenuItem, PontoDeMenu } from "../../components/ui/Menu";
import { Modal } from "../../components/ui/Modal";
import { Tooltip } from "../../components/ui/Tooltip";
import { useGestoDeContexto } from "../../components/ui/useGestoDeContexto";
import { cn } from "../../lib/cn";
import { copiarTexto } from "../../lib/copiar";
import { useToastStore } from "../../store/toastStore";
import { formatClock } from "../../lib/format";
import { EmojiPicker } from "../channel/EmojiPicker";
import { apagarMensagem, editarMensagem, reagir } from "../../live/dm";
import { DmAttachmentCard } from "./DmAttachmentCard";
import { aparenciaDoPar, corDoPar, marcasDaMensagem, rotuloDeEntrega } from "./dmRegras";
import type { DmMessageDto } from "../../ipc/dto";

/**
 * Uma mensagem da conversa direta, na anatomia de §9 2.1.
 *
 * As três coisas que este componente **não** faz, e que são o conteúdo normativo de
 * U-33 (a lógica está em `dmRegras.ts`, que é onde o teste a alcança):
 *
 * - não afirma a causa de "não entregue" (**L-26**, **L-28**);
 * - não escreve "lido" em lugar nenhum (§31.11: o `ack` é chegada, não leitura);
 * - não esconde nem corrige a marca de ordem provisória (**L-27**).
 */
export interface DmMessageRowProps {
  mensagem: DmMessageDto;
  /** Continuação do mesmo autor dentro da janela de agrupamento (§9, 2.1). */
  agrupada: boolean;
  agora: number;
  propria?: boolean;
  /**
   * Como nomear um autor. O padrão é o nome que ele escolheu; a conversa passa o nome do
   * contato (emenda de 2026-09-13), que vale só para o par.
   */
  nomeDe?: (autor: DmMessageDto["author"]) => string;
  onResponder?: (mensagem: DmMessageDto) => void;
  /** O avatar e o nome do PAR abrem o cartão da pessoa (emenda de 2026-12-10 a U-33). */
  onAbrirAutor?: (ancora: DOMRect) => void;
}

const ICONE = 16;

export function DmMessageRow({
  mensagem,
  agrupada,
  agora,
  propria = false,
  nomeDe = (autor) => autor.displayName,
  onResponder,
  onAbrirAutor,
}: DmMessageRowProps) {
  const [editando, setEditando] = useState(false);
  const [textoEdicao, setTextoEdicao] = useState(mensagem.content ?? "");
  const [pickerAberto, setPickerAberto] = useState(false);
  // §9 2.1 — a mesma anatomia do canal: menu no botão direito e no long-press, e apagar
  // passa por confirmação (o tombstone não se desfaz, A26).
  const [menu, setMenu] = useState<PontoDeMenu | null>(null);
  const [confirmandoApagar, setConfirmandoApagar] = useState(false);
  const showToast = useToastStore((st) => st.showToast);
  const apagada = mensagem.deleted || mensagem.content === null;
  const gesto = useGestoDeContexto((ponto) => setMenu(ponto), !apagada && !editando);

  function comecarEdicao() {
    setTextoEdicao(mensagem.content ?? "");
    setEditando(true);
  }

  const itens: MenuItem[] = [];
  if (onResponder)
    itens.push({
      id: "reply",
      label: "Responder",
      icon: <Reply size={ICONE} strokeWidth={2} />,
      onSelect: () => onResponder(mensagem),
    });
  itens.push({
    id: "react",
    label: "Adicionar reação",
    icon: <SmilePlus size={ICONE} strokeWidth={2} />,
    onSelect: () => setPickerAberto(true),
  });
  const texto = (mensagem.content ?? "").trim();
  if (texto !== "")
    itens.push({
      id: "copy-text",
      label: "Copiar texto",
      icon: <Copy size={ICONE} strokeWidth={2} />,
      onSelect: () =>
        void copiarTexto(texto).then((ok) =>
          showToast(ok ? "Texto copiado" : "Não foi possível copiar o texto", ok ? "success" : "error"),
        ),
    });
  if (propria) {
    itens.push({
      id: "edit",
      label: "Editar mensagem",
      icon: <Pencil size={ICONE} strokeWidth={2} />,
      onSelect: comecarEdicao,
    });
    itens.push({
      id: "delete",
      label: "Apagar mensagem",
      icon: <Trash2 size={ICONE} strokeWidth={2} />,
      danger: true,
      onSelect: () => setConfirmandoApagar(true),
    });
  }
  const barraPresa = pickerAberto || menu !== null;

  const entrega = rotuloDeEntrega(mensagem, agora);
  const marcas = marcasDaMensagem(mensagem);

  return (
    <article
      {...gesto}
      className={cn(
        "group relative flex gap-3 px-4 transition-colors duration-(--duration-fast) hover:bg-surface-elevated/30",
        agrupada ? "py-0.5" : "pt-4 pb-0.5",
      )}
    >
      <div className="w-8 shrink-0">
        {!agrupada &&
          (onAbrirAutor ? (
            <button
              type="button"
              onClick={(e) => onAbrirAutor(e.currentTarget.getBoundingClientRect())}
              className="rounded-full"
              aria-label={`Sobre ${nomeDe(mensagem.author)}`}
            >
              <Avatar
                name={nomeDe(mensagem.author)}
                color={corDoPar(mensagem.author.avatarColor)}
                {...aparenciaDoPar(mensagem.author)}
                size="md"
              />
            </button>
          ) : (
            <Avatar
              name={nomeDe(mensagem.author)}
              color={corDoPar(mensagem.author.avatarColor)}
              {...aparenciaDoPar(mensagem.author)}
              size="md"
            />
          ))}
      </div>

      <div className="min-w-0 flex-1">
        {mensagem.replyTo && (
          <p className="mb-0.5 flex items-center gap-1.5 text-caption text-text-secondary">
            <Reply size={12} strokeWidth={2} aria-hidden="true" className="shrink-0 text-text-tertiary" />
            <span className="shrink-0">respondendo a</span>
            <span className="max-w-[45%] truncate text-body-emphasis text-text-primary">
              {nomeDe(mensagem.replyTo.author)}
            </span>
            <span className="truncate text-text-tertiary italic">
              {mensagem.replyTo.deleted ? "Mensagem apagada" : (mensagem.replyTo.excerpt ?? "")}
            </span>
          </p>
        )}

        {!agrupada && (
          <p className="flex flex-wrap items-baseline gap-1.5 [overflow-wrap:anywhere]">
            {onAbrirAutor ? (
              <button
                type="button"
                onClick={(e) => onAbrirAutor(e.currentTarget.getBoundingClientRect())}
                className="text-body-emphasis text-text-primary hover:underline"
              >
                {nomeDe(mensagem.author)}
              </button>
            ) : (
              <span className="text-body-emphasis text-text-primary">
                {nomeDe(mensagem.author)}
              </span>
            )}
            <span className="text-meta text-text-tertiary">{mensagem.author.handle}</span>
            <span className="inline-flex items-center gap-1.5 text-meta text-text-tertiary tabular-nums before:size-0.5 before:rounded-full before:bg-current">
              {formatClock(new Date(mensagem.ts))}
            </span>
          </p>
        )}

        {editando ? (
          <div className="mt-1">
            <textarea
              value={textoEdicao}
              onChange={(e) => setTextoEdicao(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey) {
                  e.preventDefault();
                  if (textoEdicao.trim() !== "") {
                    void editarMensagem(mensagem.conversationId, mensagem.id, textoEdicao.trim());
                    setEditando(false);
                  }
                } else if (e.key === "Escape") {
                  setEditando(false);
                }
              }}
              rows={2}
              // Sem estado de foco com `outline-none` (§6); a borda do editor do canal.
              className="w-full rounded-sm border border-border-subtle bg-surface-app p-2 text-body text-text-primary focus:border-border-strong focus:outline-none"
            />
            <div className="mt-1 flex gap-2 text-meta">
              <button
                type="button"
                onClick={() => {
                  if (textoEdicao.trim() !== "") {
                    void editarMensagem(mensagem.conversationId, mensagem.id, textoEdicao.trim());
                    setEditando(false);
                  }
                }}
                disabled={textoEdicao.trim() === ""}
                className="text-accent-readable hover:underline disabled:cursor-not-allowed disabled:text-text-disabled disabled:no-underline"
              >
                Salvar
              </button>
              <button
                type="button"
                onClick={() => setEditando(false)}
                className="text-text-tertiary hover:underline"
              >
                Cancelar
              </button>
            </div>
          </div>
        ) : apagada ? (
          // A26 — o tombstone apaga o conteúdo da projeção, não os bytes. "Apagada" é a
          // verdade da interface, e a spec é explícita em não prometer mais que isso.
          <p className="text-body text-text-tertiary italic">Mensagem apagada</p>
        ) : (
          <p className="text-message whitespace-pre-wrap [overflow-wrap:anywhere] text-text-primary">{mensagem.content}</p>
        )}

        {/*
          §31.14 — o anexo sobrevive ao tombstone da mensagem? Não: `dm.delete` apaga o
          `content` da projeção, e mostrar o arquivo de uma mensagem apagada devolveria o
          que a pessoa mandou tirar da vista.
        */}
        {mensagem.hasAttachment && !mensagem.deleted && (
          <DmAttachmentCard
            conversationId={mensagem.conversationId}
            messageId={mensagem.id}
          />
        )}

        <p className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 empty:hidden">
          {mensagem.editedAt !== undefined && (
            // §6 — o mesmo rótulo do canal.
            <span className="text-caption text-text-tertiary">(editado)</span>
          )}

          {/* L-27 — marcado, nunca corrigido e nunca escondido. */}
          {marcas.map((marca) => (
            <Tooltip key={marca.id} label={marca.detalhe}>
              <span
                className={cn(
                  "rounded-sm px-1 py-px text-caption",
                  "bg-conn-degraded/15 text-text-secondary",
                )}
              >
                {marca.rotulo}
              </span>
            </Tooltip>
          ))}

          {entrega && (
            <Tooltip label={entrega.detalhe}>
              <span
                className={cn(
                  "inline-flex items-center gap-1 text-meta",
                  entrega.texto === "Entregue"
                    ? "text-text-tertiary"
                    : "text-conn-offline",
                )}
              >
                {entrega.texto === "Entregue" ? (
                  <CheckCheck size={14} aria-hidden="true" className="text-accent-readable" />
                ) : (
                  <Clock size={13} aria-hidden="true" />
                )}
                {entrega.texto}
              </span>
            </Tooltip>
          )}
        </p>
      </div>

      {/* Barra de ações no hover e no foco (§9 2.1, §19.4 e U-33: responder, editar, apagar,
          reagir). Era `hidden` fora do hover: pelo teclado, nenhuma ação existia. */}
      {!editando && !mensagem.deleted && (
        <div
          className={cn(
            "message-actions absolute right-4 z-20 flex items-center gap-0.5 rounded-md border border-border-default bg-surface-elevated p-0.5",
            agrupada ? "-top-3" : "top-0",
            "transition-opacity duration-(--duration-fast) ease-out",
            barraPresa
              ? "opacity-100"
              : "pointer-events-none opacity-0 group-hover:pointer-events-auto group-hover:opacity-100 group-focus-within:pointer-events-auto group-focus-within:opacity-100",
          )}
        >
          {onResponder && (
            <button
              type="button"
              onClick={() => onResponder(mensagem)}
              title="Responder"
              aria-label="Responder"
              className="grid size-7 place-items-center rounded-sm text-text-secondary hover:bg-surface-primary hover:text-text-primary"
            >
              <Reply size={16} strokeWidth={2} aria-hidden="true" />
            </button>
          )}
          <div className="relative">
            <button
              type="button"
              onClick={() => setPickerAberto((v) => !v)}
              title="Reagir"
              aria-label="Reagir"
              className="grid size-7 place-items-center rounded-sm text-text-secondary hover:bg-surface-primary hover:text-text-primary"
            >
              <SmilePlus size={16} strokeWidth={2} aria-hidden="true" />
            </button>
            {pickerAberto && (
              <EmojiPicker
                onPick={(emoji) => {
                  void reagir(mensagem.conversationId, mensagem.id, emoji, true);
                  setPickerAberto(false);
                }}
                onClose={() => setPickerAberto(false)}
                side="top"
              />
            )}
          </div>
          {propria && (
            <>
              <button
                type="button"
                onClick={comecarEdicao}
                title="Editar"
                aria-label="Editar"
                className="grid size-7 place-items-center rounded-sm text-text-secondary hover:bg-surface-primary hover:text-text-primary"
              >
                <Pencil size={16} strokeWidth={2} aria-hidden="true" />
              </button>
              <button
                type="button"
                onClick={() => setConfirmandoApagar(true)}
                title="Apagar"
                aria-label="Apagar"
                className="grid size-7 place-items-center rounded-sm text-text-secondary hover:bg-surface-primary hover:text-feedback-danger"
              >
                <Trash2 size={16} strokeWidth={2} aria-hidden="true" />
              </button>
            </>
          )}
          <Menu
            open={menu !== null}
            onClose={() => setMenu(null)}
            items={itens}
            ponto={menu}
            label="Ações da mensagem"
          />
        </div>
      )}

      {confirmandoApagar && (
        <Modal open onClose={() => setConfirmandoApagar(false)} title="Apagar mensagem" size="sm">
          <div className="flex flex-col gap-4">
            <p className="text-body text-text-secondary">
              A mensagem some da conversa dos dois ao sincronizar — no lugar dela fica
              "Mensagem apagada". Não pode ser desfeito.
            </p>
            {/* A26 — a nota de honestidade do canal vale aqui: o tombstone apaga a projeção. */}
            <p className="rounded-md border border-border-default bg-surface-sidebar p-3 text-meta text-text-tertiary">
              Os bytes continuam no registro da conversa: quem inspecionar uma cópia dele
              ainda os encontra.
            </p>
          </div>
          <div className="mt-6 flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setConfirmandoApagar(false)}>
              Cancelar
            </Button>
            <Button
              variant="danger"
              onClick={() => {
                setConfirmandoApagar(false);
                void apagarMensagem(mensagem.conversationId, mensagem.id);
              }}
            >
              Apagar mensagem
            </Button>
          </div>
        </Modal>
      )}
    </article>
  );
}

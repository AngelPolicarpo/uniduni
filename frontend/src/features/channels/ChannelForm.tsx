import { useEffect, useRef } from "react";
import { Check, Hash, Volume2 } from "lucide-react";
import { Checkbox } from "../../components/ui/Checkbox";
import { Select } from "../../components/ui/Select";
import { TextArea } from "../../components/ui/TextArea";
import { TextField } from "../../components/ui/TextField";
import { Toggle } from "../../components/ui/Toggle";
import { cn } from "../../lib/cn";
import { movimentoReduzido } from "../../lib/movimentoReduzido";
import { channelName } from "../../lib/channelName";
import type { Category, ChannelType, Role, SpeechMode } from "../../domain/types";
import {
  NAME_MAX,
  NEW_CATEGORY,
  QUEUE_TURN_MAX,
  QUEUE_TURN_MIN,
  SPEECH_MODE_OPTIONS,
  TOPIC_MAX,
} from "./channelFormModel";
import type { ChannelFormErrors, ChannelFormValue } from "./channelFormModel";

interface TypeOptionProps {
  type: ChannelType;
  active: boolean;
  disabled?: boolean;
  onSelect: () => void;
}

function TypeOption({ type, active, disabled, onSelect }: TypeOptionProps) {
  const isText = type === "text";
  const Icon = isText ? Hash : Volume2;

  return (
    <button
      type="button"
      role="radio"
      tabIndex={active ? 0 : -1}
      aria-checked={active}
      disabled={disabled}
      onClick={onSelect}
      className={cn(
        "flex min-h-12 flex-1 items-center gap-2 rounded-lg border px-3 py-2",
        "text-body-emphasis",
        "transition-colors duration-(--duration-fast) ease-out",
        "focus-visible:z-10 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-default",
        "disabled:cursor-not-allowed disabled:text-text-disabled",
        active
          ? "border-accent-readable bg-accent-muted-bg text-accent-readable"
          : "border-border-default bg-surface-sidebar text-text-secondary hover:border-border-strong hover:text-text-primary",
      )}
    >
      <Icon size={16} strokeWidth={2} aria-hidden="true" />
      {isText ? "Texto" : "Voz"}
      {active && <Check size={16} className="ml-auto" aria-hidden="true" />}
    </button>
  );
}

const EFEITO_DO_MODO: Record<SpeechMode, string> = {
  free: "Todo mundo na chamada pode deixar o microfone aberto.",
  queue: "Uma pessoa fala por vez, na ordem da fila.",
  admins: "Só quem pode silenciar os outros deixa o microfone aberto.",
};

export interface ChannelFormProps {
  value: ChannelFormValue;
  onChange: (patch: Partial<ChannelFormValue>) => void;
  errors: ChannelFormErrors;
  onBlurName: () => void;
  categories: Category[];
  roles: Role[];
  /** Edição não troca o tipo do canal (Apêndice A). */
  lockType?: boolean;
  disabled?: boolean;
  /** O que a troca de categoria muda além do lugar, dito antes de salvar. */
  efeitoDaCategoria?: string;
}

/**
 * Corpo compartilhado por "Criar canal" e "Editar canal" (§10, 3.4): os mesmos campos, com o
 * tipo travado na edição. Duas colunas quando a janela dá, porque a edição é mais larga.
 */
export function ChannelForm({
  value,
  onChange,
  errors,
  onBlurName,
  categories,
  roles,
  lockType = false,
  disabled = false,
  efeitoDaCategoria,
}: ChannelFormProps) {
  const isText = value.type === "text";
  const resolved = channelName(value.type, value.name);
  // Um conjunto para a lista inteira de cargos, em vez de uma varredura por caixa.
  const podemPostar = new Set(value.canPostRoleIds);
  const base = roles.find((role) => role.isDefault);

  // Ligar o somente-leitura abre a lista de cargos abaixo do que a janela mostra. Só no gesto:
  // abrir a edição de um canal que já é assim não pode começar rolada.
  const quemPosta = useRef<HTMLFieldSetElement>(null);
  const acabouDeLigar = useRef(false);
  useEffect(() => {
    if (!acabouDeLigar.current) return;
    acabouDeLigar.current = false;
    quemPosta.current?.scrollIntoView?.({ block: "nearest", behavior: movimentoReduzido() ? "auto" : "smooth" });
  }, [value.readOnly]);

  return (
    <div className="@container">
      <div className="flex flex-col gap-6">
        {!lockType && (
          <div className="flex flex-col gap-2">
            <span className="text-meta font-semibold text-text-secondary">
              Tipo de canal
            </span>
            <div
              role="radiogroup"
              aria-label="Tipo de canal"
              onKeyDown={(event) => {
                if (!["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(event.key)) return;
                event.preventDefault();
                const alvo = event.currentTarget.querySelector<HTMLButtonElement>('[aria-checked="false"]:enabled');
                alvo?.focus();
                alvo?.click();
              }}
              className="flex gap-2"
            >
              <TypeOption
                type="text"
                active={isText}
                disabled={disabled}
                onSelect={() => onChange({ type: "text" })}
              />
              <TypeOption
                type="voice"
                active={!isText}
                disabled={disabled}
                onSelect={() => onChange({ type: "voice" })}
              />
            </div>
          </div>
        )}

        <div className="grid items-start gap-6 @min-[560px]:grid-cols-2">
          <TextField
            label="Nome do canal"
            value={value.name}
            onChange={(name) => onChange({ name })}
            onBlur={onBlurName}
            error={errors.name}
            // A prévia do slug é a explicação do que vai acontecer, e some quando
            // o campo está em erro para não competir com a mensagem (§12).
            hint={
              isText && resolved.length > 0
                ? `Vai aparecer como #${resolved}`
                : !isText
                  ? "Canal de voz mantém maiúsculas e espaços."
                  : undefined
            }
            placeholder={isText ? "Ex.: Ajuda Design" : "Ex.: Sala de Estudos"}
            limiteCp={NAME_MAX}
            counterWarningAt={NAME_MAX - 4}
            showCounter
            autoFocus
            autoComplete="off"
            disabled={disabled}
          />

          <div className="flex flex-col gap-3">
            <Select
              label="Categoria"
              value={value.categoryId}
              onChange={(categoryId) => onChange({ categoryId })}
              disabled={disabled}
              hint={efeitoDaCategoria}
              options={[
                ...categories.map((category) => ({
                  value: category.id,
                  label: category.name,
                })),
                { value: NEW_CATEGORY, label: "+ Nova categoria…" },
              ]}
            />
            {value.categoryId === NEW_CATEGORY && (
              <TextField
                label="Nome da nova categoria"
                value={value.newCategoryName}
                onChange={(newCategoryName) => onChange({ newCategoryName })}
                error={errors.category}
                placeholder="Ex.: Projetos"
                limiteCp={NAME_MAX}
                autoFocus
                autoComplete="off"
                disabled={disabled}
              />
            )}
          </div>
        </div>

        {/* §2 não dá tópico a canal de voz. */}
        {isText && (
          <TextArea
            label="Tópico (opcional)"
            value={value.topic}
            onChange={(topic) => onChange({ topic })}
            placeholder="Sobre o que se fala aqui?"
            limiteCp={TOPIC_MAX}
            counterWarningAt={TOPIC_MAX - 12}
            showCounter
            rows={2}
            disabled={disabled}
          />
        )}

        {/* §6.6 (emenda de 2026-08-28) — modo de fala, só em canal de voz. */}
        {!isText && (
          <div className="grid items-start gap-6 @min-[560px]:grid-cols-2">
            <Select
              label="Modo de fala"
              value={value.speechMode}
              onChange={(mode) => onChange({ speechMode: mode as SpeechMode })}
              disabled={disabled}
              options={SPEECH_MODE_OPTIONS}
              hint={EFEITO_DO_MODO[value.speechMode]}
            />
            {value.speechMode === "queue" && (
              <TextField
                label="Duração do turno (segundos)"
                value={String(value.queueTurnSeconds)}
                onChange={(raw) => {
                  const n = Number(raw);
                  onChange({ queueTurnSeconds: raw.trim() === "" || Number.isNaN(n) ? 0 : Math.floor(n) });
                }}
                onBlur={() =>
                  onChange({
                    queueTurnSeconds: Math.min(
                      QUEUE_TURN_MAX,
                      Math.max(QUEUE_TURN_MIN, Math.floor(value.queueTurnSeconds) || QUEUE_TURN_MIN),
                    ),
                  })
                }
                error={errors.queueTurnSeconds}
                hint="Quem pode silenciar os outros consegue dar mais tempo antes de acabar."
                inputMode="numeric"
                maxLength={4}
                autoComplete="off"
                disabled={disabled}
              />
            )}
            {/*
              §6.6 (emenda de 2026-12-01, B38) — sem valor sugerido: a capacidade da malha não
              foi medida (§17.6), e um número aqui pareceria recomendação.
            */}
            <TextField
              label="Limite de participantes"
              value={value.maxParticipants}
              onChange={(raw) => onChange({ maxParticipants: raw })}
              error={errors.maxParticipants}
              hint="Vazio: sem limite. Baixar o limite não tira ninguém da chamada, e quem gerencia canais entra mesmo com a sala cheia."
              inputMode="numeric"
              maxLength={5}
              autoComplete="off"
              disabled={disabled}
            />
          </div>
        )}

        {isText && (
          <div className="flex flex-col gap-3">
            <Toggle
              checked={value.readOnly}
              onChange={(readOnly) => {
                acabouDeLigar.current = readOnly;
                onChange({ readOnly });
              }}
              label="Somente-leitura"
              description="Só os cargos que você escolher postam aqui, como num canal de avisos."
              disabled={disabled}
            />

            {value.readOnly && (
              <fieldset
                ref={quemPosta}
                disabled={disabled}
                className="min-w-0 rounded-md border border-border-default px-3 pt-1 pb-3"
              >
                <legend className="px-1 text-meta font-semibold text-text-secondary">
                  Quem pode postar
                </legend>
                <div className="grid gap-x-4 @min-[440px]:grid-cols-2">
                  {roles.map((role) => (
                    <Checkbox
                      key={role.id}
                      className="min-h-8 min-w-0 [overflow-wrap:anywhere]"
                      checked={podemPostar.has(role.id)}
                      onChange={(checked) =>
                        onChange({
                          canPostRoleIds: checked
                            ? [...value.canPostRoleIds, role.id]
                            : value.canPostRoleIds.filter((id) => id !== role.id),
                        })
                      }
                      label={role.isDefault ? `${role.name} (todo mundo)` : role.name}
                    />
                  ))}
                </div>
                {value.canPostRoleIds.length === 0 ? (
                  <p role="alert" className="mt-2 text-meta text-feedback-danger">
                    Selecione ao menos um cargo com permissão para postar.
                  </p>
                ) : base !== undefined && podemPostar.has(base.id) ? (
                  <p role="status" className="mt-2 text-meta text-feedback-warning">
                    Todo mundo tem o cargo {base.name}. Com ele marcado, o canal continua aberto.
                  </p>
                ) : null}
              </fieldset>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

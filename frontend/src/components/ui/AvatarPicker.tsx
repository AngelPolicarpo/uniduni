import { Check, ImageUp, Shuffle, UserRound, UsersRound } from "lucide-react";
import type { AvatarColor } from "../../domain/types";
import { AVATAR_BG_CLASS, AVATAR_COLORS, nextAvatarColor } from "../../lib/avatar";
import { NOME_DA_COR } from "../../lib/amostrasDeCor";
import { cn } from "../../lib/cn";
import { Avatar } from "./Avatar";
import { Button } from "./Button";

interface AvatarPickerProps {
  name: string;
  color: AvatarColor;
  onChange: (color: AvatarColor) => void;
  disabled: boolean;
  community?: boolean;
  emoji?: string;
  /**
   * §6.4.2 (emenda de 2026-12-24) — a imagem da comunidade: `src` é a escolhida e ainda não
   * salva, `id` a que já está no log. Quem usa o seletor abre o modal de enquadramento, fora do
   * próprio formulário.
   */
  imagem?: {
    src?: string | undefined;
    id?: string | undefined;
    onEscolher: () => void;
    onRemover: () => void;
  };
}

/** Na criação só entram as oito cores do catálogo. A foto de perfil e o RGB ficam na conta. */
export function AvatarPicker({ name, color, onChange, disabled, community, emoji, imagem }: AvatarPickerProps) {
  const Placeholder = community ? UsersRound : UserRound;
  const temImagem = imagem?.src !== undefined || imagem?.id !== undefined;
  return (
    <fieldset disabled={disabled} className="flex min-w-0 items-center gap-4">
      <legend className="sr-only">{imagem ? "Ícone da comunidade" : community ? "Cor do ícone" : "Cor do avatar"}</legend>
      {name.trim() || emoji || temImagem ? (
        <Avatar
          name={name}
          emoji={emoji}
          color={color}
          imageSrc={imagem?.src}
          imageId={imagem?.id}
          size="lg"
          shape={community ? "squircle" : "circle"}
        />
      ) : (
        <span className={cn(
          "grid size-20 shrink-0 place-items-center text-surface-app",
          AVATAR_BG_CLASS[color], community ? "rounded-lg" : "rounded-full",
        )}>
          <Placeholder size={32} aria-hidden="true" />
        </span>
      )}
      <div className="min-w-0 flex-1">
        <div className="mb-1 flex items-center justify-between">
          <span className="text-body-emphasis">{community ? "Ícone da comunidade" : "Seu avatar"}</span>
          <button
            type="button"
            aria-label="Gerar outra cor"
            title="Gerar outra cor"
            className="grid size-8 shrink-0 place-items-center rounded-md text-text-secondary hover:bg-accent-muted-bg hover:text-accent-readable"
            onClick={() => onChange(nextAvatarColor(color))}
          >
            <Shuffle size={16} aria-hidden="true" />
          </button>
        </div>
        <div className="flex flex-wrap gap-1.5">
          {AVATAR_COLORS.map((option) => (
            <button
              key={option}
              type="button"
              aria-label={NOME_DA_COR[option]}
              aria-pressed={option === color}
              title={NOME_DA_COR[option]}
              onClick={() => onChange(option)}
              className={cn(
                "grid size-6 place-items-center rounded-full text-surface-app hover:brightness-110",
                AVATAR_BG_CLASS[option],
                option === color && "ring-2 ring-text-primary ring-offset-2 ring-offset-surface-primary",
              )}
            >
              {option === color && <Check size={15} strokeWidth={3} aria-hidden="true" />}
            </button>
          ))}
        </div>
        {imagem && (
          <>
            <div className="mt-3 flex flex-wrap gap-2">
              <Button
                variant="secondary"
                size="sm"
                leadingIcon={<ImageUp size={16} strokeWidth={2} />}
                onClick={imagem.onEscolher}
                disabled={disabled}
              >
                {temImagem ? "Trocar imagem" : "Escolher imagem"}
              </Button>
              {temImagem && (
                <Button variant="ghost" size="sm" onClick={imagem.onRemover} disabled={disabled}>
                  Remover imagem
                </Button>
              )}
            </div>
            {temImagem && (
              <p className="mt-2.5 text-meta text-text-tertiary">
                Quem recebe um convite vê as iniciais e a cor até entrar.
              </p>
            )}
          </>
        )}
        {!community && <p className="mt-2.5 text-meta text-text-tertiary">Foto e outras cores ficam em Minha conta.</p>}
      </div>
    </fieldset>
  );
}

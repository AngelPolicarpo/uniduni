import { Check, Shuffle, UserRound, UsersRound } from "lucide-react";
import type { AvatarColor } from "../../domain/types";
import { AVATAR_BG_CLASS, AVATAR_COLORS, nextAvatarColor } from "../../lib/avatar";
import { NOME_DA_COR } from "../../lib/amostrasDeCor";
import { cn } from "../../lib/cn";
import { Avatar } from "./Avatar";

interface AvatarPickerProps {
  name: string;
  color: AvatarColor;
  onChange: (color: AvatarColor) => void;
  disabled: boolean;
  community?: boolean;
  emoji?: string;
}

/** Na criação só entram as oito cores do catálogo. A foto e o RGB ficam na conta. */
export function AvatarPicker({ name, color, onChange, disabled, community, emoji }: AvatarPickerProps) {
  const Placeholder = community ? UsersRound : UserRound;
  return (
    <fieldset disabled={disabled} className="flex min-w-0 items-center gap-4">
      <legend className="sr-only">{community ? "Cor do ícone" : "Cor do avatar"}</legend>
      {name.trim() || emoji ? (
        <Avatar name={name} emoji={emoji} color={color} size="lg" shape={community ? "squircle" : "circle"} />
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
        {!community && <p className="mt-2.5 text-meta text-text-tertiary">Foto e outras cores ficam em Minha conta.</p>}
      </div>
    </fieldset>
  );
}

import type { CSSProperties } from "react";
import { UsersRound } from "lucide-react";

import { cn } from "../../lib/cn";
import { useFindMember, useMemberLabel } from "../../store/communityStore";

/**
 * §6.1 **L-5** — nome livre e `handle` de 40 bits permitem personificação, e as duas
 * mitigações são da tela: (a) o `handle` junto do nome em perfil, log de moderação, lista de
 * banidos e prévia de convite; (b) o aviso em todo membro que o `fold` marcou com nome
 * repetido (`collision`), que a UI é **obrigada** a mostrar.
 */
export const TEXTO_NOME_REPETIDO =
  "Outro membro desta comunidade usa este mesmo nome. O identificador ao lado diz quem é quem.";

/**
 * A marca de L-5 (b): ícone e `handle` à vista, na cor de atenção. A frase fica no título e no
 * texto de leitor de tela — o que identifica a pessoa, o `handle`, nunca fica escondido.
 */
export function MarcaDeNomeRepetido({ handle, className }: { handle: string; className?: string }) {
  return (
    <span
      title={TEXTO_NOME_REPETIDO}
      className={cn(
        "inline-flex shrink-0 items-center gap-0.5 text-meta text-feedback-warning",
        className,
      )}
    >
      <UsersRound size={12} strokeWidth={2} aria-hidden="true" />
      <span className="sr-only">Nome repetido nesta comunidade:</span>
      {handle}
    </span>
  );
}

/**
 * Como um membro aparece numa linha: o rótulo da comunidade (apelido, senão nome — §8, 1.4),
 * e o `handle` quando pedido (`mostrarHandle`, L-5 a) ou quando o nome colide (L-5 b, sempre).
 */
export function NomeDeMembro({
  communityId,
  identityId,
  mostrarHandle = false,
  className,
  nomeClassName,
  nomeStyle,
}: {
  communityId: string;
  identityId: string;
  mostrarHandle?: boolean;
  className?: string;
  nomeClassName?: string;
  nomeStyle?: CSSProperties;
}) {
  const membro = useFindMember()(communityId, identityId);
  const rotulo = useMemberLabel(communityId, identityId);
  return (
    <span className={cn("inline-flex min-w-0 items-baseline gap-1.5", className)}>
      <span className={cn("truncate", nomeClassName)} style={nomeStyle}>
        {rotulo}
      </span>
      {membro?.collision === true ? (
        <MarcaDeNomeRepetido handle={membro.handle} />
      ) : (
        mostrarHandle &&
        membro !== undefined && (
          <span className="shrink-0 text-meta text-text-tertiary">{membro.handle}</span>
        )
      )}
    </span>
  );
}

import type { CSSProperties } from "react";
import { CornerUpLeft } from "lucide-react";
import { Spinner } from "../../components/ui/Spinner";
import { cn } from "../../lib/cn";

export interface LinhaDeRespostaProps {
  autor: string;
  classeDoAutor?: string;
  estiloDoAutor?: CSSProperties | undefined;
  texto: string;
  /** O texto é uma nota da tela ("Mensagem apagada"), e não o trecho citado. */
  nota?: boolean;
  /** Leva à mensagem citada. Sem ele, a citação é só texto. */
  aoIr?: (() => void) | undefined;
  /** A citada é antiga e ainda está vindo. */
  indo?: boolean;
}

/** "Respondendo a X", acima do nome: a quem a mensagem responde e o que a pessoa tinha dito. */
export function LinhaDeResposta({
  autor,
  classeDoAutor = "text-text-primary",
  estiloDoAutor,
  texto,
  nota = false,
  aoIr,
  indo = false,
}: LinhaDeRespostaProps) {
  const conteudo = (
    <>
      {indo ? (
        <Spinner label="Indo até a mensagem" className="size-3 shrink-0 text-accent-readable" />
      ) : (
        <CornerUpLeft size={12} strokeWidth={2} aria-hidden="true" className="shrink-0 text-text-tertiary" />
      )}
      <span className="shrink-0">respondendo a</span>
      <span className={cn("max-w-[45%] shrink-0 truncate font-semibold", classeDoAutor)} style={estiloDoAutor}>
        {autor}
      </span>
      <span
        className={cn(
          "truncate text-text-tertiary transition-colors duration-(--duration-fast) group-hover/citada:text-text-primary",
          nota && "italic",
        )}
      >
        {texto}
      </span>
    </>
  );
  const classe = "flex min-w-0 items-center gap-1 text-meta text-text-secondary";
  if (aoIr === undefined) return <p className={cn(classe, "mb-0.5")}>{conteudo}</p>;
  return (
    <button
      type="button"
      onClick={aoIr}
      title="Ir até a mensagem"
      // Alvo de 24px na altura de uma linha de 16: a margem negativa devolve a diferença.
      className={cn(classe, "group/citada -mt-1 -mb-0.5 max-w-full rounded-sm py-1 text-left")}
    >
      {conteudo}
    </button>
  );
}

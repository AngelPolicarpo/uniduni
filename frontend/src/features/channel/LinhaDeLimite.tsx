import { TriangleAlert } from "lucide-react";
import { cn } from "../../lib/cn";
import { LIMITE_DA_MENSAGEM } from "./edicaoDoCampo";

const emTexto = (n: number) => `${n.toLocaleString("pt-BR")} ${n === 1 ? "caractere" : "caracteres"}`;

/**
 * Quanto falta para o teto da mensagem, ou quanto passou dele (§8.6 · §13). O texto nunca é
 * cortado: quem colou demais escolhe o que tirar.
 */
export function LinhaDeLimite({ restam, acao }: { restam: number; acao: "enviar" | "salvar" }) {
  const teto = LIMITE_DA_MENSAGEM.toLocaleString("pt-BR");
  const passou = restam < 0;
  return (
    <span className={cn("flex min-w-0 items-center gap-1.5", passou && "text-feedback-danger")}>
      {passou && <TriangleAlert size={16} strokeWidth={2} aria-hidden="true" className="shrink-0" />}
      {/* O número muda a cada tecla; o leitor de tela ouve só quando a situação muda. */}
      <span aria-hidden="true">
        {passou
          ? `${emTexto(-restam)} acima do limite de ${teto}. Encurte para ${acao}.`
          : `${restam === 1 ? "Resta" : "Restam"} ${emTexto(restam)}.`}
      </span>
      <span role="status" className="sr-only">
        {passou
          ? `Texto acima do limite de ${teto} caracteres. Encurte para ${acao}.`
          : `Perto do limite de ${teto} caracteres.`}
      </span>
    </span>
  );
}

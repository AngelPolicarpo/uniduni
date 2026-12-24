import { Bold, Code, Italic } from "lucide-react";
import { BotaoDaCaixa } from "./BotaoDaCaixa";
import type { Marca } from "./edicaoDoCampo";

const MARCAS = [
  { rotulo: "Negrito", icone: Bold, marca: "**", tecla: "B" },
  { rotulo: "Itálico", icone: Italic, marca: "*", tecla: "I" },
  { rotulo: "Código", icone: Code, marca: "`", tecla: "E" },
] as const;

/** Formatação (§6): atalho para o markdown que C9 descreve digitado. */
export function ComposerFormatting({
  desabilitado,
  onMarca,
}: {
  desabilitado: boolean;
  onMarca: (marca: Marca) => void;
}) {
  return (
    <div className="flex items-center gap-1">
      {MARCAS.map(({ rotulo, icone: Icone, marca, tecla }) => (
        <BotaoDaCaixa
          key={marca}
          rotulo={rotulo}
          dica={`${rotulo} (Ctrl+${tecla})`}
          aria-keyshortcuts={`Control+${tecla}`}
          disabled={desabilitado}
          // O foco e a seleção ficam no campo.
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => onMarca(marca)}
        >
          <Icone size={20} strokeWidth={2} aria-hidden="true" />
        </BotaoDaCaixa>
      ))}
    </div>
  );
}

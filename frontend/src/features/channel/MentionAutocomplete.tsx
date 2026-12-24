import { useEffect, useRef } from "react";
import { AtSign } from "lucide-react";
import { cn } from "../../lib/cn";
import { Avatar } from "../../components/ui/Avatar";
import { corDoCargoComoFundo, corDoCargoComoTexto, type CorAplicada } from "../../lib/role";
import type { MentionCandidate } from "./mentions";

function SectionHeader({ children }: { children: string }) {
  return (
    <li
      className="px-3 pt-2 pb-1 text-caption text-text-tertiary uppercase"
      role="presentation"
    >
      {children}
    </li>
  );
}

/** O `id` da opção na tela, que o campo aponta com `aria-activedescendant`. */
export function idDaOpcao(listaId: string, candidate: MentionCandidate): string {
  return `${listaId}-${candidate.id}`;
}

function CandidateRow({
  id,
  candidate,
  selected,
  onSelect,
  onHover,
}: {
  id: string;
  candidate: MentionCandidate;
  selected: boolean;
  onSelect: () => void;
  onHover: () => void;
}) {
  const ref = useRef<HTMLLIElement>(null);
  const recem = useRef(true);

  useEffect(() => {
    const linha = ref.current;
    const lista = linha?.parentElement;
    const abrindo = recem.current;
    recem.current = false;
    if (!selected || !linha || !lista) return;
    // Muitos cargos deixam a primeira pessoa fora da vista: a lista abre com ela no meio, e não
    // colada na borda de baixo, sem ninguém depois.
    if (abrindo && linha.offsetTop + linha.offsetHeight > lista.clientHeight)
      lista.scrollTop = linha.offsetTop - (lista.clientHeight - linha.offsetHeight) / 2;
    else linha.scrollIntoView({ block: "nearest" });
  }, [selected]);

  const corDoRotulo: CorAplicada =
    candidate.kind === "member"
      ? corDoCargoComoTexto({ color: candidate.roleColor, colorRgb: candidate.roleColorRgb })
      : candidate.kind === "role"
        ? corDoCargoComoTexto(candidate)
        : { className: "text-text-primary" };

  return (
    <li
      ref={ref}
      id={id}
      role="option"
      aria-selected={selected}
      // Só o mouse que se move escolhe: a lista abre debaixo de um cursor parado, e o `Enter`
      // confirmaria quem estivesse ali.
      onMouseMove={(event) => {
        if (event.movementX || event.movementY) onHover();
      }}
      onMouseDown={onSelect}
      className={cn(
        "relative flex cursor-pointer items-center gap-2 px-3 py-1.5",
        selected && "bg-accent-muted-bg",
      )}
    >
      {/* O fundo sozinho mal se separa das vizinhas (1,2:1). O traço é o do item aberto no rail. */}
      {selected && (
        <span
          aria-hidden="true"
          className="absolute inset-y-1.5 left-0 w-1 rounded-r-full bg-accent-default"
        />
      )}
      {candidate.kind === "member" ? (
        <Avatar
          name={candidate.label}
          color={candidate.avatarColor}
          rgb={candidate.avatarRgb}
          imageId={candidate.avatarImageId}
          size="sm"
          presence={candidate.presence}
          presenceRingClass="border-surface-elevated"
        />
      ) : candidate.kind === "role" ? (
        /* Swatch circular de 16px preenchido com a cor do cargo (§9, 2.1.1). */
        <span
          className={cn(
            "size-4 shrink-0 rounded-full",
            corDoCargoComoFundo(candidate).className,
          )}
          style={corDoCargoComoFundo(candidate).style}
          aria-hidden="true"
        />
      ) : (
        <AtSign
          size={16}
          strokeWidth={2}
          aria-hidden="true"
          className="shrink-0 text-text-secondary"
        />
      )}

      <span
        className={cn("max-w-[65%] shrink-0 truncate text-body-emphasis", corDoRotulo.className)}
        style={corDoRotulo.style}
      >
        {candidate.label}
      </span>
      <span className="min-w-0 truncate text-meta text-text-tertiary">
        {candidate.secondary}
      </span>
    </li>
  );
}

export interface MentionAutocompleteProps {
  id: string;
  candidates: MentionCandidate[];
  selecionado: MentionCandidate | undefined;
  query: string;
  onSelect: (candidate: MentionCandidate) => void;
  onHover: (candidate: MentionCandidate) => void;
}

/**
 * Autocomplete de menção (§9, 2.1.1) — ancorado imediatamente acima do
 * composer, com a mesma largura dele. Sem resultado, uma linha compacta, e
 * não o empty state de tela cheia.
 */
export function MentionAutocomplete({
  id,
  candidates,
  selecionado,
  query,
  onSelect,
  onHover,
}: MentionAutocompleteProps) {
  const linhas = (kind: MentionCandidate["kind"]) =>
    candidates
      .filter((c) => c.kind === kind)
      .map((candidate) => (
        <CandidateRow
          key={candidate.id}
          id={idDaOpcao(id, candidate)}
          candidate={candidate}
          selected={candidate === selecionado}
          onSelect={() => onSelect(candidate)}
          onHover={() => onHover(candidate)}
        />
      ));
  const cargos = linhas("role");
  const membros = linhas("member");

  return (
    <div
      // Clicar ou rolar aqui não tira o cursor do campo: sair dele fecha a lista.
      onMouseDown={(event) => event.preventDefault()}
      className={cn(
        "absolute right-0 bottom-full left-0 mb-2 overflow-hidden",
        "rounded-lg border border-border-default bg-surface-elevated shadow-elevated",
      )}
    >
      {candidates.length === 0 ? (
        <p className="truncate px-3 py-2 text-body text-text-tertiary">
          Nenhum resultado para “@{query}”
        </p>
      ) : (
        <ul id={id} role="listbox" aria-label="Menções" className="max-h-64 overflow-y-auto py-1">
          {linhas("everyone")}
          {cargos.length > 0 && <SectionHeader>Cargos</SectionHeader>}
          {cargos}
          {membros.length > 0 && <SectionHeader>Membros</SectionHeader>}
          {membros}
        </ul>
      )}
    </div>
  );
}

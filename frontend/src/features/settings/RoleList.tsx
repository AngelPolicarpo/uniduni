import { useRef } from "react";
import type { KeyboardEvent, ReactNode } from "react";
import { ChevronDown, ChevronUp } from "lucide-react";
import { cn } from "../../lib/cn";
import { Tooltip } from "../../components/ui/Tooltip";
import { useArrastarParaOrdenar } from "../../components/ui/useArrastarParaOrdenar";
import { corDoCargoComoFundo, corDoCargoComoTexto } from "../../lib/role";
import { destinoNaFresta, frestaNoPonto, porQueNaoMove } from "./ordemDosCargos";
import { ID_DO_CARGO_NOVO } from "./rascunhosDaComunidade";
import type { Role } from "../../domain/types";

export interface RoleListProps {
  roles: Role[];
  selectedId: string;
  /** Como em `Tabs`: a seta só troca a seleção; o clique também leva ao editor em janela estreita. */
  onSelect: (roleId: string, origem: "clique" | "teclado") => void;
  /** Uma op de §15.4 por movimento, com o índice em que o cargo fica. */
  mover: (roleId: string, paraIndice: number) => void;
  /** Por que a ordem não muda agora (a comunidade parada neste computador); `null` libera. */
  motivoParado: string | null;
  /** Cargo com a mudança de ordem no ar. */
  movendoId: string | null;
  /**
   * `topRank(autor)` na ordinalização de `adaptadores.cargo` (§9.3). Cargo com posição maior
   * ou igual a esta não é movível pelo autor — `E_HIERARCHY` no núcleo (R-4).
   */
  minhaPosicao: number;
  /** O cargo que está sendo criado, na posição em que vai nascer: logo acima do cargo base. */
  novo: Role | null;
  naoSalvos: ReadonlySet<string>;
}

/**
 * Lista de cargos ordenada por hierarquia, do topo para baixo. Reordenável por arrasto (§10, 3.2)
 * e pelos botões de mover, que são o caminho de teclado que §19.4 exige. Uma parada de Tab: as
 * setas andam entre os cargos.
 */
export function RoleList({
  roles,
  selectedId,
  onSelect,
  mover,
  motivoParado,
  movendoId,
  minhaPosicao,
  novo,
  naoSalvos,
}: RoleListProps) {
  const lista = useRef<HTMLUListElement>(null);

  /** As frestas são as da lista gravada: a linha do cargo novo não conta, porque ele não tem ordem ainda. */
  function linhas() {
    return [...(lista.current?.querySelectorAll<HTMLElement>("[data-movel]") ?? [])].map((el) =>
      el.getBoundingClientRect(),
    );
  }

  const { arrasto, iniciar } = useArrastarParaOrdenar<number>({
    ativo: motivoParado === null && movendoId === null,
    rolagem: lista,
    destinoEm: (_x, y, id) => destinoNaFresta(roles, id, frestaNoPonto(linhas(), y), minhaPosicao),
    aoSoltar: mover,
  });

  const base = roles.findIndex((r) => r.isDefault);
  const visiveis =
    novo === null ? roles : roles.toSpliced(base < 0 ? roles.length : base, 0, novo);

  function teclado(event: KeyboardEvent<HTMLUListElement>) {
    const daLinha = event.target instanceof HTMLElement ? event.target.dataset["cargo"] : undefined;
    if (daLinha === undefined) return;
    const i = visiveis.findIndex((r) => r.id === daLinha);
    const alvo =
      event.key === "ArrowDown"
        ? i + 1
        : event.key === "ArrowUp"
          ? i - 1
          : event.key === "Home"
            ? 0
            : event.key === "End"
              ? visiveis.length - 1
              : -1;
    const proximo = visiveis[alvo];
    if (proximo === undefined) return;
    event.preventDefault();
    onSelect(proximo.id, "teclado");
    lista.current?.querySelector<HTMLElement>(`[data-cargo="${CSS.escape(proximo.id)}"]`)?.focus();
  }

  return (
    // A margem negativa devolve ao anel de foco o espaço que `overflow` cortaria.
    <ul
      ref={lista}
      aria-label="Cargos, do mais alto para o mais baixo"
      onKeyDown={teclado}
      className="-m-1 flex min-h-0 flex-col gap-1 overflow-y-auto p-1"
    >
      {visiveis.map((role) => {
        const index = roles.indexOf(role);
        const criando = role.id === ID_DO_CARGO_NOVO;
        const active = role.id === selectedId;
        const bloqueio = criando ? null : (porQueNaoMove(role, minhaPosicao) ?? motivoParado);
        const nome = role.name || (criando ? "Novo cargo" : "Cargo sem nome");
        const cor = corDoCargoComoFundo(role);
        const texto = corDoCargoComoTexto(role);
        const de = arrasto === null ? -1 : roles.findIndex((r) => r.id === arrasto.id);
        const sobAMarca = arrasto?.destino === index && !criando;
        const cima = destinoNaFresta(roles, role.id, index - 1, minhaPosicao);
        const baixo = destinoNaFresta(roles, role.id, index + 2, minhaPosicao);

        return (
          <li
            key={role.id}
            {...(criando ? {} : { "data-movel": "" })}
            aria-busy={movendoId === role.id || undefined}
            onPointerDown={bloqueio === null && !criando ? (e) => iniciar(e, role.id) : undefined}
            className={cn(
              "relative flex shrink-0 items-center rounded-md select-none",
              // No arrasto, a linha sob o ponteiro só mostra a marca de onde o cargo cai.
              arrasto === null && "group",
              arrasto?.id === role.id
                ? "bg-surface-elevated shadow-elevated ring-1 ring-border-strong"
                : active
                  ? "bg-accent-muted-bg"
                  : arrasto === null && "hover:bg-surface-elevated",
              movendoId === role.id && "opacity-60",
            )}
          >
            {sobAMarca && (
              <span
                aria-hidden="true"
                data-marca-de-destino=""
                className={cn(
                  "pointer-events-none absolute inset-x-1 h-0.5 rounded-full bg-accent-default",
                  index < de ? "-top-[3px]" : "-bottom-[3px]",
                )}
              />
            )}
            <Tooltip label={nome} soSeCortado className="min-w-0 flex-1">
              <button
                type="button"
                data-cargo={role.id}
                tabIndex={active ? 0 : -1}
                onClick={() => onSelect(role.id, "clique")}
                aria-current={active ? "true" : undefined}
                className={cn(
                  "flex h-9 min-w-0 flex-1 items-center gap-2 rounded-md px-2 text-left",
                  !criando &&
                    "group-hover:pr-14 group-has-focus-visible:pr-14 [@media(hover:none)]:pr-14",
                )}
              >
                <span
                  className={cn("size-2.5 shrink-0 rounded-full", cor.className)}
                  style={cor.style}
                  aria-hidden="true"
                />
                <span
                  className={cn(
                    "min-w-0 truncate text-body",
                    role.name ? texto.className : "text-text-secondary italic",
                  )}
                  style={role.name ? texto.style : undefined}
                >
                  {nome}
                </span>
                {(naoSalvos.has(role.id) || criando) && (
                  <span className="size-1.5 shrink-0 rounded-full bg-accent-readable">
                    <span className="sr-only">
                      {criando ? "Ainda não foi criado" : "Alterações não salvas"}
                    </span>
                  </span>
                )}
              </button>
            </Tooltip>

            {!criando && (
              <span
                data-sem-arrasto
                className="absolute right-1 flex opacity-0 group-hover:opacity-100 group-has-focus-visible:opacity-100 [@media(hover:none)]:opacity-100"
              >
                <Mover
                  rotulo={`Mover ${nome} para cima`}
                  foco={active}
                  motivo={bloqueio}
                  {...(cima !== null ? { onClick: () => mover(role.id, cima) } : {})}
                >
                  <ChevronUp size={16} strokeWidth={2} aria-hidden="true" />
                </Mover>
                <Mover
                  rotulo={`Mover ${nome} para baixo`}
                  foco={active}
                  motivo={bloqueio}
                  {...(baixo !== null ? { onClick: () => mover(role.id, baixo) } : {})}
                >
                  <ChevronDown size={16} strokeWidth={2} aria-hidden="true" />
                </Mover>
              </span>
            )}
          </li>
        );
      })}
    </ul>
  );
}

function Mover({
  rotulo,
  foco,
  motivo,
  onClick,
  children,
}: {
  rotulo: string;
  foco: boolean;
  motivo: string | null;
  /** Ausente no limite da lista, onde o botão continua focável: `disabled` largava o foco de quem
   * vinha subindo o cargo pelo teclado. */
  onClick?: () => void;
  children: ReactNode;
}) {
  const parado = motivo !== null || onClick === undefined;
  return (
    <button
      type="button"
      tabIndex={foco ? 0 : -1}
      disabled={motivo !== null}
      aria-disabled={parado || undefined}
      title={motivo ?? undefined}
      onClick={onClick}
      aria-label={rotulo}
      className={cn(
        "grid size-6 place-items-center rounded-sm",
        parado ? "cursor-not-allowed text-text-disabled" : "text-text-secondary hover:text-text-primary",
      )}
    >
      {children}
    </button>
  );
}

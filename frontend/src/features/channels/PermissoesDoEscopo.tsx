import { useEffect, useMemo, useRef, useState } from "react";
import type { KeyboardEvent } from "react";
import { Check, Lock, Plus, Slash, X } from "lucide-react";
import { Button } from "../../components/ui/Button";
import { Menu } from "../../components/ui/Menu";
import { Modal } from "../../components/ui/Modal";
import { Tooltip } from "../../components/ui/Tooltip";
import { cn } from "../../lib/cn";
import { corDoCargoComoFundo } from "../../lib/role";
import { api } from "../../ipc/api";
import { codigoDoErro } from "../../ipc/frames";
import { sincronizarComunidade } from "../../live/sincronizacao";
import { CARGO_SUMIU, dicaSemHost, motivoDaRecusa } from "../../live/recusas";
import { PERMISSION_GROUPS } from "../../mocks/dataset";
import { PROIBIDAS_NO_BASE, permissoesNoCanal } from "../../domain/permissoes";
import {
  selectLocalMemberRoleIds,
  selectLocalTopPosition,
  useCategory,
  useCommunityStore,
  useRoles,
} from "../../store/communityStore";
import { useHostStatus } from "../../store/connectionStore";
import { useToastStore } from "../../store/toastStore";
import { useShallow } from "zustand/react/shallow";
import { rotuloDoCanal } from "./channelFormModel";
import { AcoesComMotivo } from "./Recusa";
import {
  cargosMudados,
  comToques,
  entradaDe,
  estadoDe,
  listaDe,
  permissoesDoEscopo,
  rascunhoDe,
  type EstadoDaPermissao,
  type EstadoDoRascunho,
  type Toques,
} from "./sobrescritas";
import type { Category, Channel, Community, Permission, Role, Sobrescrita } from "../../domain/types";

const VAZIA: readonly Sobrescrita[] = [];

const ROTULO: ReadonlyMap<Permission, string> = new Map(
  PERMISSION_GROUPS.flatMap((g) => g.permissions.map((p) => [p.id, p.label] as const)),
);

export type EscopoDePermissao =
  | { tipo: "canal"; channel: Channel }
  | { tipo: "categoria"; category: Category };

export interface PermissoesDoEscopoProps {
  community: Community;
  escopo: EscopoDePermissao;
  /** O que há por salvar aqui, para quem abriu o modal não o fechar por cima. */
  onRascunho?: (estado: EstadoDoRascunho) => void;
  /** Salvou ou sincronizou: quem abriu o modal o fecha. */
  onConcluido: () => void;
  onCancelar: () => void;
}

/**
 * §10 3.4 (emenda de 2026-12-11) — a aba Permissões de "Editar canal" e de "Editar categoria"
 * (`backend-v2.md` §9.6). Rascunho local com salvar explícito, como o editor de cargos; cada
 * cargo mexido vira uma `overwrite.set` com a entrada inteira dele. Nada muda na tela antes de
 * o núcleo aceitar (A25): o que aparece depois vem da reconsulta.
 */
export function PermissoesDoEscopo({ community, escopo, onRascunho, onConcluido, onCancelar }: PermissoesDoEscopoProps) {
  const roles = useRoles(community.id);
  const hostStatus = useHostStatus(community);
  const showToast = useToastStore((state) => state.showToast);
  const categoria = useCategory(escopo.tipo === "canal" ? escopo.channel.categoryId : escopo.category.id);
  const meusCargos = useCommunityStore(useShallow((state) => selectLocalMemberRoleIds(state, community.id)));
  const meuTopo = useCommunityStore((state) => selectLocalTopPosition(state, community.id));
  const semHost = hostStatus !== "online";
  const motivoSemHost = semHost ? `A estrutura de canais ${dicaSemHost(hostStatus)}.` : null;

  const canal = escopo.tipo === "canal" ? escopo.channel : null;
  const sincronizado = canal !== null && canal.permissionsSynced !== false;
  // A lista que vale agora: a própria, ou a da categoria para o canal sincronizado (§9.6).
  const lista: readonly Sobrescrita[] =
    canal === null
      ? (escopo.tipo === "categoria" ? escopo.category.overwrites : undefined) ?? VAZIA
      : sincronizado
        ? (categoria?.overwrites ?? VAZIA)
        : (canal.overwrites ?? VAZIA);

  const original = useMemo(() => rascunhoDe(lista), [lista]);
  const [toques, setToques] = useState<Toques>({});
  const rascunho = useMemo(() => comToques(original, toques), [original, toques]);
  const [adicionados, setAdicionados] = useState<string[]>([]);
  const base = roles.find((r) => r.isDefault);
  const [selecionadoId, setSelecionadoId] = useState<string | undefined>(base?.id);
  const [menuAberto, setMenuAberto] = useState(false);
  const [confirmandoSync, setConfirmandoSync] = useState(false);
  const [salvando, setSalvando] = useState(false);
  const [recusa, setRecusa] = useState<string | null>(null);
  const ocupado = useRef(false);

  const cargoDe = useMemo(() => {
    const porId = new Map(roles.map((r) => [r.id, r]));
    return (id: string) => porId.get(id);
  }, [roles]);
  // R-5 por canal: o que quem edita tem AQUI, pela lista que vale agora (é a que o núcleo usa).
  const minhas = useMemo(() => permissoesNoCanal(meusCargos, cargoDe, lista), [meusCargos, cargoDe, lista]);

  const visiveis: Role[] = roles
    .filter((r) => !r.isFounder)
    .filter((r) => r.isDefault || original[r.id] !== undefined || rascunho[r.id] !== undefined || adicionados.includes(r.id))
    .sort((a, b) => (a.isDefault ? -1 : b.isDefault ? 1 : b.position - a.position));
  const disponiveis = roles.filter((r) => !r.isFounder && !r.isDefault && !visiveis.includes(r));
  const selecionado = visiveis.find((r) => r.id === selecionadoId) ?? visiveis[0];

  const permissoes = permissoesDoEscopo(canal === null ? "categoria" : canal.type);
  // Sem o cargo que outra pessoa excluiu: a recusa dele impediria salvar os outros, sempre.
  const mudados = cargosMudados(original, rascunho).filter((id) => cargoDe(id) !== undefined);
  const estadoDoRascunho: EstadoDoRascunho = salvando ? "salvando" : mudados.length > 0 ? "sujo" : "limpo";
  useEffect(() => onRascunho?.(estadoDoRascunho), [estadoDoRascunho, onRascunho]);
  const nomeDoEscopo = canal === null ? (escopo.tipo === "categoria" ? escopo.category.name : "") : rotuloDoCanal(canal);
  const nomeDaCategoria = categoria?.name ?? "a categoria";
  const acimaDoMeu = selecionado !== undefined && meuTopo <= selecionado.position;
  const leitura = semHost || acimaDoMeu;

  // O resultado para quem tem só o cargo base e o escolhido, com o rascunho aplicado.
  const resultado = useMemo(() => {
    if (selecionado === undefined || base === undefined) return new Set<Permission>();
    const ids = selecionado.isDefault ? [base.id] : [base.id, selecionado.id];
    return permissoesNoCanal(ids, cargoDe, listaDe(rascunho));
  }, [selecionado, base, cargoDe, rascunho]);

  async function salvar() {
    if (ocupado.current || mudados.length === 0) return;
    ocupado.current = true;
    setSalvando(true);
    setRecusa(null);
    try {
      for (const roleId of mudados) {
        await api.overwriteSet({
          communityId: community.id,
          scope: canal === null ? "category" : "channel",
          scopeId: canal === null ? (escopo.tipo === "categoria" ? escopo.category.id : "") : canal.id,
          roleId,
          ...entradaDe(rascunho, roleId),
        });
      }
      await sincronizarComunidade(community.id);
      setToques({});
      showToast("Permissões salvas", "success");
      onConcluido();
    } catch (e) {
      const code = codigoDoErro(e);
      setRecusa(code === "E_NOT_FOUND" ? CARGO_SUMIU : motivoDaRecusa(code));
      // Parte pode ter entrado: a reconsulta traz o que o log tem, e o rascunho fica.
      await sincronizarComunidade(community.id).catch(() => undefined);
    } finally {
      ocupado.current = false;
      setSalvando(false);
    }
  }

  async function sincronizar() {
    if (ocupado.current || canal === null) return;
    ocupado.current = true;
    setSalvando(true);
    setRecusa(null);
    try {
      await api.channelSyncPermissions({ communityId: community.id, channelId: canal.id });
      await sincronizarComunidade(community.id);
      showToast(`${nomeDoEscopo} agora segue as permissões de ${nomeDaCategoria}`, "success");
      onConcluido();
    } catch (e) {
      setRecusa(motivoDaRecusa(codigoDoErro(e)));
    } finally {
      ocupado.current = false;
      setSalvando(false);
    }
  }

  function motivoDaLinha(p: Permission): string | null {
    if (!minhas.has(p)) return canal === null ? "Você não tem esta permissão nesta categoria" : "Você não tem esta permissão neste canal";
    return null;
  }

  return (
    <div className="flex flex-1 flex-col gap-4">
      {canal !== null &&
        (sincronizado ? (
          <p className="rounded-md border border-border-default bg-surface-sidebar p-3 text-meta text-text-secondary">
            Sincronizado com a categoria {nomeDaCategoria}. Mudar algo aqui faz este canal ter permissões próprias.
          </p>
        ) : (
          <div className="flex flex-col gap-2 rounded-md border border-border-default bg-surface-sidebar p-3 tablet:flex-row tablet:items-center tablet:justify-between">
            <p className="text-meta text-text-secondary">Este canal tem permissões próprias.</p>
            <Button
              variant="secondary"
              size="sm"
              onClick={() => {
                setRecusa(null);
                setConfirmandoSync(true);
              }}
              disabled={semHost || salvando}
            >
              Sincronizar com {nomeDaCategoria}
            </Button>
          </div>
        ))}

      <div className="flex flex-col gap-4 tablet:flex-row tablet:gap-6">
        <div className="flex shrink-0 flex-col gap-1 tablet:w-48">
          <p id="permissoes-cargos" className="pb-1 text-meta font-semibold text-text-secondary">
            Cargos
          </p>
          <ul aria-labelledby="permissoes-cargos" className="flex flex-col gap-0.5">
            {visiveis.map((r) => (
              <li key={r.id}>
                {/* A linha do cargo base não mostra o nome dele: ali a dica aparece sempre. */}
                <Tooltip label={r.name} soSeCortado={r.isDefault !== true} className="w-full">
                  <button
                    type="button"
                    aria-pressed={r.id === selecionado?.id}
                    onClick={() => setSelecionadoId(r.id)}
                    className={cn(
                      "flex h-8 w-full items-center gap-2 rounded-md px-2 text-left text-body",
                      "transition-colors duration-(--duration-fast) ease-out",
                      r.id === selecionado?.id
                        ? "bg-accent-muted-bg text-text-primary"
                        : "text-text-secondary hover:bg-surface-elevated hover:text-text-primary",
                    )}
                  >
                    <span
                      aria-hidden="true"
                      className={cn("size-2.5 shrink-0 rounded-full", corDoCargoComoFundo(r).className)}
                      style={corDoCargoComoFundo(r).style}
                    />
                    <span className="min-w-0 flex-1 truncate">{r.isDefault ? "Todos (cargo base)" : r.name}</span>
                    {mudados.includes(r.id) && (
                      <>
                        <span aria-hidden="true" title="Não salvo" className="size-1.5 shrink-0 rounded-full bg-accent-readable" />
                        <span className="sr-only"> (não salvo)</span>
                      </>
                    )}
                  </button>
                </Tooltip>
              </li>
            ))}
          </ul>
          {disponiveis.length > 0 && !semHost && (
            <div className="relative">
              <Button
                variant="ghost"
                size="sm"
                leadingIcon={<Plus size={16} strokeWidth={2} aria-hidden="true" />}
                aria-haspopup="menu"
                aria-expanded={menuAberto}
                onClick={() => setMenuAberto((aberto) => !aberto)}
              >
                Adicionar cargo
              </Button>
              <Menu
                open={menuAberto}
                onClose={() => setMenuAberto(false)}
                label="Adicionar cargo"
                side="bottom"
                // Com muitos cargos ele cobria o próprio botão, e o segundo clique escolhia um. A
                // altura corta uma linha ao meio: é a pista de que a lista continua.
                className="max-h-58!"
                items={disponiveis.map((r) => ({
                  id: r.id,
                  label: r.name,
                  onSelect: () => {
                    setAdicionados((a) => [...a, r.id]);
                    setSelecionadoId(r.id);
                  },
                }))}
              />
            </div>
          )}
        </div>

        {selecionado !== undefined && (
          <div className="flex min-w-0 flex-1 flex-col">
            {acimaDoMeu ? (
              <p className="mb-2 flex items-start gap-2 text-meta text-text-secondary">
                <Lock size={16} strokeWidth={2} aria-hidden="true" className="shrink-0 text-text-tertiary" />
                Este cargo está acima do seu na hierarquia
              </p>
            ) : (
              <p className="mb-2 text-meta text-text-secondary">
                {canal === null
                  ? "Vale nos canais que seguem esta categoria. Em Herdar, fica o que o cargo já pode na comunidade."
                  : "Vale só neste canal. Em Herdar, fica o que o cargo já pode na comunidade."}
              </p>
            )}
            {/* Os ícones das linhas ganham nome aqui, uma vez, em vez de repetido em cada uma. */}
            <div aria-hidden="true" className="sticky -top-6 z-10 flex justify-end border-b border-border-subtle bg-surface-primary py-2">
              <div className={COLUNAS}>
                {OPCOES.map(({ estado, rotulo }) => (
                  <span key={estado} className="text-center text-caption text-text-secondary">{rotulo}</span>
                ))}
              </div>
            </div>
            {permissoes.map((p) => {
              const motivo = motivoDaLinha(p);
              const baseProibida = selecionado.isDefault === true && PROIBIDAS_NO_BASE.has(p);
              const somenteLeitura =
                p === "send_messages" && canal !== null && (canal.readOnlyForRoleIds ?? []).includes(selecionado.id);
              return (
                <LinhaDePermissao
                  key={`${selecionado.id}-${p}`}
                  permissao={p}
                  rotulo={ROTULO.get(p) ?? p}
                  estado={estadoDe(rascunho, selecionado.id, p)}
                  resultado={resultado.has(p)}
                  desligada={leitura || salvando || motivo !== null}
                  permitirDesligado={baseProibida}
                  notas={[
                    motivo,
                    baseProibida ? "O cargo base não pode receber esta permissão" : null,
                    somenteLeitura ? "Somente-leitura também vale aqui" : null,
                  ]}
                  onChange={(estado) => {
                    setToques((t) => ({ ...t, [selecionado.id]: { ...t[selecionado.id], [p]: estado } }));
                    if (recusa !== null) setRecusa(null);
                  }}
                />
              );
            })}
          </div>
        )}
      </div>

      <AcoesComMotivo recusa={recusa} motivo={motivoSemHost} className="mt-auto">
        <Button variant="secondary" onClick={onCancelar} disabled={salvando}>
          Cancelar
        </Button>
        <Button
          onClick={() => void salvar()}
          loading={salvando && !confirmandoSync}
          disabled={mudados.length === 0 || semHost}
        >
          Salvar permissões
        </Button>
      </AcoesComMotivo>

      {confirmandoSync && canal !== null && (
        <Modal
          open
          onClose={() => setConfirmandoSync(false)}
          title={`Sincronizar ${nomeDoEscopo} com ${nomeDaCategoria}?`}
          size="sm"
          guardClose={() => !salvando}
        >
          <div className="flex flex-col gap-4">
            <p className="text-body text-text-secondary">
              As permissões próprias de {nomeDoEscopo} são descartadas e o canal passa a seguir as de {nomeDaCategoria}.
            </p>
            <AcoesComMotivo recusa={recusa} className="mt-2">
              <Button variant="secondary" onClick={() => setConfirmandoSync(false)} disabled={salvando} autoFocus>
                Cancelar
              </Button>
              <Button onClick={() => void sincronizar()} loading={salvando}>
                Sincronizar
              </Button>
            </AcoesComMotivo>
          </div>
        </Modal>
      )}
    </div>
  );
}

/** As três colunas de estado: o cabeçalho e cada linha usam a mesma medida, e por isso se alinham. */
const COLUNAS = "grid w-48 shrink-0 grid-cols-3 gap-1";

const OPCOES: { estado: EstadoDaPermissao; rotulo: string; Icone: typeof X; marcado: string }[] = [
  { estado: "negar", rotulo: "Negar", Icone: X, marcado: "bg-feedback-danger/15 text-feedback-danger ring-1 ring-feedback-danger/40" },
  { estado: "herdar", rotulo: "Herdar", Icone: Slash, marcado: "bg-surface-elevated text-text-primary ring-1 ring-border-strong" },
  { estado: "permitir", rotulo: "Permitir", Icone: Check, marcado: "bg-feedback-success/15 text-feedback-success ring-1 ring-feedback-success/40" },
];

interface LinhaDePermissaoProps {
  permissao: Permission;
  rotulo: string;
  estado: EstadoDaPermissao;
  resultado: boolean;
  desligada: boolean;
  permitirDesligado: boolean;
  notas: (string | null)[];
  onChange: (estado: EstadoDaPermissao) => void;
}

/**
 * Uma permissão com os três estados (§10 3.4): `radiogroup` com setas, uma parada de Tab (a
 * opção marcada). O ícone muda de forma entre os três, então a cor nunca é a única pista
 * (§5.4); o nome acessível de cada opção é o estado por extenso.
 */
function LinhaDePermissao({
  permissao,
  rotulo,
  estado,
  resultado,
  desligada,
  permitirDesligado,
  notas,
  onChange,
}: LinhaDePermissaoProps) {
  const idRotulo = `permissao-${permissao}`;
  const habilitadas = OPCOES.filter((o) => !desligada && !(o.estado === "permitir" && permitirDesligado));

  function teclado(event: KeyboardEvent<HTMLDivElement>) {
    const passo =
      event.key === "ArrowRight" || event.key === "ArrowDown" ? 1 : event.key === "ArrowLeft" || event.key === "ArrowUp" ? -1 : 0;
    if (passo === 0 || habilitadas.length === 0) return;
    event.preventDefault();
    const atual = habilitadas.findIndex((o) => o.estado === estado);
    const proxima = habilitadas[(atual + passo + habilitadas.length) % habilitadas.length];
    if (proxima === undefined) return;
    onChange(proxima.estado);
    event.currentTarget.querySelector<HTMLElement>(`[data-estado="${proxima.estado}"]`)?.focus();
  }

  return (
    <div className="flex items-start justify-between gap-3 border-b border-border-subtle py-2 last:border-b-0">
      <div className="min-w-0">
        <p id={idRotulo} className="text-body text-text-primary">
          {rotulo}
        </p>
        <p className="text-meta text-text-tertiary">Resultado: {resultado ? "permitido" : "negado"}</p>
        {notas
          .filter((n): n is string => n !== null)
          .map((n) => (
            <p key={n} className="text-meta text-text-secondary">
              {n}
            </p>
          ))}
      </div>
      <div role="radiogroup" aria-labelledby={idRotulo} onKeyDown={teclado} className={COLUNAS}>
        {OPCOES.map(({ estado: e, rotulo: r, Icone, marcado }) => {
          const off = desligada || (e === "permitir" && permitirDesligado);
          const ativa = e === estado;
          return (
            <button
              key={e}
              type="button"
              role="radio"
              aria-checked={ativa}
              aria-label={r}
              title={r}
              data-estado={e}
              tabIndex={ativa ? 0 : -1}
              disabled={off}
              onClick={() => onChange(e)}
              className={cn(
                "grid h-8 place-items-center rounded-md",
                "transition-colors duration-(--duration-fast) ease-out",
                ativa ? marcado : cn("text-text-tertiary", !off && "hover:bg-surface-elevated hover:text-text-primary"),
                // Bloqueado apaga o que não vale; o estado em uso continua se lendo.
                off && (ativa ? "cursor-not-allowed" : "cursor-not-allowed opacity-30"),
              )}
            >
              <Icone size={16} strokeWidth={2} aria-hidden="true" />
            </button>
          );
        })}
      </div>
    </div>
  );
}

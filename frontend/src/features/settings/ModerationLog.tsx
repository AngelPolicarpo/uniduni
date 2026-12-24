import { useRef, useState } from "react";
import { History } from "lucide-react";
import { Button } from "../../components/ui/Button";
import { EmptyState } from "../../components/ui/EmptyState";
import { Select } from "../../components/ui/Select";
import { Skeleton } from "../../components/ui/Skeleton";
import { formatFullTimestamp, formatRelativeTime } from "../../lib/format";
import { useFindMembers, useRoles } from "../../store/communityStore";
import { useAuditLog } from "../../store/moderationStore";
import { useToastStore } from "../../store/toastStore";
import type { Community, ModerationAction } from "../../domain/types";
import {
  acaoDoLog,
  ACOES_DO_FILTRO,
  PERIODOS_DO_FILTRO,
  responsaveis,
  SEM_FILTRO,
  semFiltro,
  TODOS,
  type FiltrosDoLog,
} from "./logDeAuditoria";
import { SettingsRow } from "./SettingsLayout";
import { useLogDeAuditoria } from "./useLogDeAuditoria";

/** Log de auditoria (§10, 3.3), do mais recente para o mais antigo. */
export function ModerationLog({
  community,
  lido,
}: {
  community: Community;
  /** A primeira leitura desde a abertura já voltou: antes dela, vazio não quer dizer "nada". */
  lido: boolean;
}) {
  const [filtros, setFiltros] = useState(SEM_FILTRO);
  const [buscando, setBuscando] = useState(false);
  const campos = useRef<HTMLDivElement>(null);
  const showToast = useToastStore((state) => state.showToast);
  const log = useLogDeAuditoria(community.id, filtros);
  const esperando = log.carregando || (!lido && log.itens.length === 0);

  const membros = useFindMembers()(community.id);
  const cargos = useRoles(community.id);
  const espelho = useAuditLog(community.id);
  const pessoas = responsaveis(membros, cargos, [...espelho, ...log.itens], filtros.pessoa);

  const filtrar = (parte: Partial<FiltrosDoLog>) => setFiltros((antes) => ({ ...antes, ...parte }));

  async function mais(): Promise<void> {
    if (buscando) return;
    setBuscando(true);
    const veio = await log.carregarMais();
    setBuscando(false);
    if (veio === false) showToast("Não foi possível carregar mais registros. Tente de novo.", "error");
  }

  return (
    <div className="flex flex-col gap-4">
      {/* U-07 — o texto literal mora na permissão, no editor de cargos; aqui é o mesmo, dito do log. */}
      <p className="text-meta text-text-secondary">
        Só quem tem a permissão “Ver log de auditoria” vê esta lista. Como cada membro guarda uma
        cópia da comunidade, ela não é um segredo técnico.
      </p>

      <div className="@container">
        <div
          ref={campos}
          role="group"
          aria-label="Filtros do log"
          className="grid grid-cols-2 gap-3 @min-[640px]:grid-cols-[minmax(0,1.7fr)_minmax(0,1.2fr)_minmax(0,1fr)]"
        >
          <div className="col-span-2 @min-[640px]:col-span-1">
            <Select
              label="Ação"
              value={filtros.acao ?? TODOS}
              options={ACOES_DO_FILTRO}
              onChange={(valor) => filtrar({ acao: valor === TODOS ? null : (valor as FiltrosDoLog["acao"]) })}
            />
          </div>
          <Select
            label="Responsável"
            value={filtros.pessoa?.value ?? TODOS}
            options={[{ value: TODOS, label: "Todas as pessoas" }, ...pessoas]}
            onChange={(valor) => filtrar({ pessoa: pessoas.find((p) => p.value === valor) ?? null })}
          />
          <Select
            label="Período"
            value={filtros.periodo ?? TODOS}
            options={PERIODOS_DO_FILTRO}
            onChange={(valor) => filtrar({ periodo: valor === TODOS ? null : (valor as FiltrosDoLog["periodo"]) })}
          />
        </div>
      </div>

      {esperando ? (
        <div role="status" aria-label="Carregando o log" className="flex flex-col gap-2">
          {[0, 1, 2].map((i) => (
            <SettingsRow key={i}>
              <span className="flex items-center gap-3">
                <Skeleton className="size-8 shrink-0 rounded-lg" />
                <span className="flex flex-1 flex-col gap-2">
                  <Skeleton className="h-3.5 w-2/3" />
                  <Skeleton className="h-3 w-24" />
                </span>
              </span>
            </SettingsRow>
          ))}
        </div>
      ) : log.falhou ? (
        <div className="flex flex-col items-start gap-3">
          <p role="alert" className="text-body text-text-secondary">
            Não foi possível consultar o log agora.
          </p>
          <Button variant="secondary" size="sm" onClick={log.tentarDeNovo}>
            Tentar de novo
          </Button>
        </div>
      ) : log.itens.length === 0 ? (
        semFiltro(filtros) ? (
          <EmptyState icon={History} title="Nenhuma ação de moderação registrada ainda">
            {`O que for feito em ${community.name} aparece aqui, com quem fez e quando.`}
          </EmptyState>
        ) : (
          <div className="flex flex-col items-center pb-8">
            <EmptyState icon={History} title="Nenhum registro com estes filtros">
              {`O log inteiro de ${community.name} foi consultado.`}
            </EmptyState>
            <Button
              variant="secondary"
              size="sm"
              className="-mt-5"
              onClick={() => {
                setFiltros(SEM_FILTRO);
                // O botão some com os filtros: o foco volta para o primeiro deles.
                campos.current?.querySelector("select")?.focus();
              }}
            >
              Limpar filtros
            </Button>
          </div>
        )
      ) : (
        <ul className="flex flex-col gap-2">
          {log.itens.map((entry) => (
            <li key={entry.id}>
              <SettingsRow>
                <Registro entry={entry} />
              </SettingsRow>
            </li>
          ))}
        </ul>
      )}

      {/* §14 — o botão paga o lote seguinte NA FONTE, e some quando a consulta responde sem cursor. */}
      {log.temMais && !esperando && (
        <Button
          variant="secondary"
          size="sm"
          className="self-start"
          loading={buscando}
          onClick={() => void mais()}
        >
          Carregar mais
        </Button>
      )}
    </div>
  );
}

function Registro({ entry }: { entry: ModerationAction }) {
  const { icone: Icone, verbo, depois, semAlvo } = acaoDoLog(entry);
  const quando = new Date(entry.timestamp);
  return (
    <span className="flex items-start gap-3">
      <Icone
        size={16}
        strokeWidth={2}
        aria-hidden="true"
        className="size-8 shrink-0 rounded-lg bg-accent-muted-bg p-2 text-accent-readable"
      />
      <span className="min-w-0 wrap-anywhere">
        <span className="block text-body text-text-secondary">
          <Nome
            nome={entry.authorLabel ?? `${entry.authorId.slice(0, 8)}…`}
            handle={entry.authorHandle}
          />{" "}
          {verbo}
          {!semAlvo && (
            <>
              {" "}
              <Nome nome={entry.targetLabel} handle={entry.targetHandle} />
            </>
          )}
          {depois !== undefined && ` ${depois}`}
        </span>
        {entry.reason && (
          <span className="block text-meta text-text-secondary">Motivo: {entry.reason}</span>
        )}
        <time
          dateTime={entry.timestamp}
          title={formatFullTimestamp(quando)}
          className="block w-fit text-meta text-text-tertiary"
        >
          {formatRelativeTime(entry.timestamp)}
        </time>
      </span>
    </span>
  );
}

/**
 * Pessoa leva o `handle` junto do nome (§6.1 L-5 a): um nome livre sozinho deixaria "Ana baniu
 * Ana" ambíguo. Cargo, canal e categoria não têm.
 */
function Nome({ nome, handle }: { nome: string; handle: string | undefined }) {
  return (
    <>
      <span className="font-semibold text-text-primary">{nome}</span>
      {handle !== undefined && <span className="text-meta text-text-tertiary"> ({handle})</span>}
    </>
  );
}

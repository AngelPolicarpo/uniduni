import { useEffect, useState } from "react";
import { Button } from "../../components/ui/Button";
import { Tabs } from "../../components/ui/Tabs";
import {
  useBans,
  useModeracaoNegadas,
  useModeracaoSemPermissao,
  useTimeouts,
} from "../../store/moderationStore";
import { useHasPermission } from "../../store/communityStore";
import { sincronizarModeracao } from "../../live/sincronizacao";
import type { Community } from "../../domain/types";
import { ModerationBans, ModerationTimeouts } from "./ModerationLists";
import { ModerationLog } from "./ModerationLog";
import { useVigentes } from "./useVigentes";

export interface ModerationTabProps {
  community: Community;
}

/**
 * 3.3 Ferramentas de moderação — log de auditoria, banidos e timeouts.
 *
 * As três leituras vêm do núcleo (`query.auditLog/bans/timeouts`, §15.6) e cada uma tem a
 * SUA permissão: log é `view_audit_log`; banidos aceita `view_audit_log` ou `ban_members`;
 * timeouts aceita `view_audit_log` ou `timeout_members`. Sub-aba cuja consulta foi recusada
 * não aparece, e a tela só vira "sem permissão" inteira quando as três negam.
 *
 * O botão de cada linha depende da permissão de ESCRITA, não da de leitura (§9.1 —
 * `mod.revokeBan` é de `ban_members`, `mod.removeTimeout` é de `timeout_members`): quem só
 * lê o log não vê botão nenhum, porque ação de moderação sem permissão some (§15).
 *
 * Escopo por-comunidade via cargos, nunca reputação global: `CLAUDE.md:49` marca moderação
 * em escala como problema em aberto, e a nota de honestidade do topo da lista de banidos diz
 * isso com todas as letras.
 */
export function ModerationTab({ community }: ModerationTabProps) {
  const [tab, setTab] = useState("log");
  const [lido, setLido] = useState(false);

  const bans = useBans(community.id);
  const timeouts = useVigentes(useTimeouts(community.id));
  const semPermissao = useModeracaoSemPermissao();
  const negadas = useModeracaoNegadas();
  const canBan = useHasPermission(community.id, "ban_members");
  const canTimeout = useHasPermission(community.id, "timeout_members");

  // Relê ao abrir: a lista vazia do espelho pode ser só a leitura que ainda não voltou.
  useEffect(() => {
    let vivo = true;
    void sincronizarModeracao(community.id).finally(() => {
      if (vivo) setLido(true);
    });
    return () => {
      vivo = false;
    };
  }, [community.id]);

  if (semPermissao) {
    return (
      <div className="flex flex-col items-start gap-3">
        <p className="text-body text-text-secondary">
          Seu cargo não dá acesso ao log, aos banidos nem aos timeouts de {community.name}. Peça a
          quem cuida dos cargos.
        </p>
        <Button variant="secondary" size="sm" onClick={() => void sincronizarModeracao(community.id)}>
          Tentar de novo
        </Button>
      </div>
    );
  }

  // Sub-aba cuja consulta foi recusada não aparece (§15). Se a ativa sumiu — porque a
  // permissão mudou embaixo da tela —, a primeira disponível assume.
  const subAbas = [
    ...(negadas.auditLog ? [] : [{ id: "log", label: "Log de auditoria" }]),
    ...(negadas.bans ? [] : [{ id: "bans", label: `Banidos (${bans.length})` }]),
    ...(negadas.timeouts ? [] : [{ id: "timeouts", label: `Timeouts (${timeouts.length})` }]),
  ];
  const abaVisivel = subAbas.some((a) => a.id === tab) ? tab : (subAbas[0]?.id ?? "log");

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-4">
      <Tabs orientation="horizontal" activeId={abaVisivel} onSelect={setTab} items={subAbas} />
      {abaVisivel === "log" && <ModerationLog community={community} lido={lido} />}
      {abaVisivel === "bans" && (
        <ModerationBans community={community} registros={bans} lido={lido} podeDesfazer={canBan} />
      )}
      {abaVisivel === "timeouts" && (
        <ModerationTimeouts
          community={community}
          registros={timeouts}
          lido={lido}
          podeDesfazer={canTimeout}
        />
      )}
    </div>
  );
}

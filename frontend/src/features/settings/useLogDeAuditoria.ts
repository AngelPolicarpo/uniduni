import { useEffect, useState } from "react";
import { api } from "../../ipc/api";
import { entradaDeAuditoria } from "../../live/adaptadores";
import { carregarMaisAuditoria } from "../../live/sincronizacao";
import { juntarAoLido, useAuditCursor, useAuditLog, type TrechoDoLog } from "../../store/moderationStore";
import { inicioDoPeriodo, semFiltro, type FiltrosDoLog } from "./logDeAuditoria";

type Consulta = Parameters<typeof api.auditLog>[0];

interface Pagina extends TrechoDoLog {
  filtros: FiltrosDoLog;
  /** A página seguinte repete a consulta desta: o começo do período não anda no meio da lista. */
  consulta: Consulta;
  falhou: boolean;
}

function consultaDe(communityId: string, { acao, pessoa, periodo }: FiltrosDoLog): Consulta {
  return {
    communityId,
    ...(acao !== null ? { type: acao } : {}),
    ...(pessoa !== null ? { byKey: pessoa.value } : {}),
    ...(periodo !== null ? { from: inicioDoPeriodo(periodo) } : {}),
  };
}

/**
 * O log de 3.3. Sem filtro é o do espelho; com filtro, a consulta vai ao núcleo (§14, §15.6). O
 * filtro peneirava só o que já tinha sido carregado, e dizia que um banimento antigo não existia.
 */
export function useLogDeAuditoria(communityId: string, filtros: FiltrosDoLog) {
  const espelho = useAuditLog(communityId);
  const cursorDoEspelho = useAuditCursor();
  const [pagina, setPagina] = useState<Pagina | null>(null);
  const [tentativa, setTentativa] = useState(0);
  // Registro novo no log refaz a consulta: o espelho é que recebe o evento.
  const maisNovo = espelho[0]?.id;
  const inteiro = semFiltro(filtros);

  useEffect(() => {
    if (inteiro) return;
    let vivo = true;
    const consulta = consultaDe(communityId, filtros);
    void api.auditLog(consulta).then(
      (r) => {
        if (!vivo) return;
        const itens = r.items.map((item) => entradaDeAuditoria(item, communityId));
        const nova = { itens, cursor: r.nextCursor ?? null };
        setPagina((antes) => ({
          ...(antes?.filtros === filtros ? juntarAoLido(nova, antes) : nova),
          filtros,
          consulta,
          falhou: false,
        }));
      },
      () => {
        // Uma releitura que falha não apaga o que já está na tela.
        if (vivo)
          setPagina((antes) =>
            antes?.filtros === filtros ? antes : { filtros, consulta, itens: [], cursor: null, falhou: true },
          );
      },
    );
    return () => {
      vivo = false;
    };
  }, [communityId, filtros, inteiro, maisNovo, tentativa]);

  const atual = pagina?.filtros === filtros ? pagina : null;

  /** `false` quando o lote não veio: quem chama diz, em vez de o botão parecer mudo. */
  async function carregarMais(): Promise<boolean> {
    if (inteiro) return carregarMaisAuditoria(communityId);
    if (atual === null || atual.cursor === null) return false;
    const { cursor } = atual;
    const r = await api.auditLog({ ...atual.consulta, cursor }).catch(() => null);
    if (r === null) return false;
    const novos = r.items.map((item) => entradaDeAuditoria(item, communityId));
    setPagina((antes) =>
      // Só continua a lista que pediu: o filtro pode ter mudado, ou a lista recomeçado.
      antes?.filtros === filtros && antes.cursor === cursor
        ? { ...antes, itens: [...antes.itens, ...novos], cursor: r.nextCursor ?? null }
        : antes,
    );
    return true;
  }

  return inteiro
    ? { itens: espelho, temMais: cursorDoEspelho !== null, falhou: false, carregando: false, carregarMais }
    : {
        itens: atual?.itens ?? [],
        temMais: atual !== null && atual.cursor !== null,
        falhou: atual?.falhou ?? false,
        carregando: atual === null,
        carregarMais,
        tentarDeNovo: () => {
          setPagina(null);
          setTentativa((n) => n + 1);
        },
      };
}

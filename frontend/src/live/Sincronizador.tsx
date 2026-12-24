/**
 * Ponte entre o ciclo do núcleo e a árvore de componentes do produto.
 *
 * Não desenha interface do produto: as telas são as do mock, intactas. O que este componente
 * faz é (a) subir a sessão IPC-R, (b) manter o espelho das stores em dia conforme a
 * comunidade e o canal ativos mudam, e (c) segurar a árvore enquanto não há núcleo — porque
 * mostrar o shell sem dado nenhum seria pior que dizer que ainda está conectando.
 *
 * O gate de primeiro uso **não** é daqui: `identityStore.identity === null` já leva o
 * `RootRoute` do mock ao Onboarding, e é o `query.identity` que decide isso agora.
 */

import { useEffect, useState, type ReactNode } from "react";
import { UniduniMark } from "../components/brand/UniduniMark";
import { useSessao } from "./sessao";
import {
  abrirComunidade,
  assinarTypingDoCanal,
  iniciarSincronizacao,
  reconectarSincronizacao,
  sincronizarMensagens,
} from "./sincronizacao";
import { useCommunityStore } from "../store/communityStore";
import { contaAberta, useContasDoComputador } from "../features/contas/contasDoComputador";
import { Button } from "../components/ui/Button";
import { Spinner } from "../components/ui/Spinner";
import { StatusBanner } from "../components/ui/StatusBanner";
import { cn } from "../lib/cn";

function Aviso({
  titulo,
  texto,
  detalhe,
  acao,
  abrindo = false,
}: {
  titulo: string;
  texto?: string;
  /** Diagnóstico como veio, não texto de produto: fica à parte, em monoespaçada (§12). */
  detalhe?: string | null;
  acao?: ReactNode;
  /** Ainda abrindo: o cartão só surge se demorar, para não piscar em toda partida rápida. */
  abrindo?: boolean;
}) {
  return (
    <div className="welcome flex h-full overflow-auto p-6">
      <div
        className={cn(
          "m-auto w-full max-w-md rounded-2xl border border-border-default bg-surface-primary p-8 text-center shadow-elevated",
          abrindo && "animate-se-demorar",
        )}
      >
        <div className="mb-5 flex justify-center">
          <UniduniMark size={48} />
        </div>
        <h1 className="text-heading-1 text-text-primary">{titulo}</h1>
        {texto !== undefined && <p className="mt-2 text-body text-text-secondary">{texto}</p>}
        {abrindo && <Spinner className="mt-4 size-5 text-text-secondary" label="Abrindo" />}
        {acao !== undefined && <div className="mt-5 flex justify-center">{acao}</div>}
        {detalhe && (
          <p className="mt-5 border-t border-border-subtle pt-4 font-mono text-meta wrap-anywhere text-text-tertiary">
            {detalhe}
          </p>
        )}
      </div>
    </div>
  );
}

/**
 * §15.2 — o núcleo pode voltar depois de a tela desistir de esperar, e antes deste botão a
 * única saída era recarregar a janela inteira (que, por §15.2, é o caminho MAIS caro:
 * derruba as conexões P2P e paga a barreira de §18.7).
 */
function BotaoDeReconectar() {
  const [tentando, setTentando] = useState(false);
  return (
    <Button
      loading={tentando}
      onClick={() => {
        setTentando(true);
        void reconectarSincronizacao().finally(() => setTentando(false));
      }}
    >
      Tentar novamente
    </Button>
  );
}

export function Sincronizador({ children }: { children: ReactNode }) {
  const estado = useSessao((s) => s.estado);
  const motivo = useSessao((s) => s.motivo);
  // U-35 — com mais de uma conta no computador, a tela de conexão diz QUAL está abrindo: é
  // a tela que aparece logo depois de uma troca, e "Abrindo o Uniduni" não diz de quem.
  const contas = useContasDoComputador((s) => s.lista);
  const carregarContas = useContasDoComputador((s) => s.carregar);
  useEffect(() => {
    void carregarContas();
  }, [carregarContas]);
  const abrindo = contas !== null && contas.length > 1 ? contaAberta(contas)?.resumo?.displayName : undefined;
  const communityId = useCommunityStore((s) => s.activeCommunityId);
  const channelId = useCommunityStore((s) =>
    s.activeCommunityId ? (s.activeChannelByCommunity[s.activeCommunityId] ?? null) : null,
  );
  // O zustand persist restaura comunidade/canal ativos ANTES da porta IPC-R chegar:
  // consultar nesse instante é E_NO_PORT na primeira carga (§59). As consultas de
  // mensagem não têm o resync de rede para tentar de novo — só quando há sessão.
  const pronto = estado === "pronto";

  useEffect(() => {
    void iniciarSincronizacao();
  }, []);

  useEffect(() => {
    if (pronto && communityId !== null) void abrirComunidade(communityId);
  }, [pronto, communityId]);

  useEffect(() => {
    if (pronto && communityId !== null && channelId !== null) void sincronizarMensagens(communityId, channelId);
  }, [pronto, communityId, channelId]);

  // §17.6/§15.4 — o interesse em "digitando…" é declarado por quem abre o canal, e desfeito
  // por quem o fecha. Sem isto o host não tinha a quem mandar `typing.changed`.
  useEffect(() => {
    if (!pronto || communityId === null) return;
    assinarTypingDoCanal(communityId, channelId);
  }, [pronto, communityId, channelId]);

  if (estado === "sem-shell") {
    return (
      <Aviso
        titulo="Abra o Uniduni no computador"
        texto={motivo ?? "Esta janela não está rodando dentro do aplicativo."}
      />
    );
  }
  if (estado === "falhou") {
    return (
      <Aviso
        titulo="O Uniduni não respondeu"
        texto="Suas conversas estão guardadas neste computador, mas não foi possível abri-las agora. Tente de novo. Se não adiantar, feche e abra o aplicativo."
        detalhe={motivo}
        acao={<BotaoDeReconectar />}
      />
    );
  }
  if (estado === "inicial" || estado === "conectando") {
    return (
      <Aviso
        abrindo
        titulo={abrindo !== undefined ? `Abrindo a conta de ${abrindo}…` : "Abrindo o Uniduni…"}
      />
    );
  }
  // §15.2 4e — no instante em que o núcleo cai, mostra o estado conn-reconnecting full-width
  // no topo da árvore de componentes, mantendo os dados locais em leitura (§1, princípio 2; §6).
  return (
    <div className="flex h-full w-full flex-col">
      {estado === "reconectando" && (
        <StatusBanner tone="reconnecting">Reconectando… Você pode continuar lendo.</StatusBanner>
      )}
      <div className="min-h-0 flex-1">{children}</div>
    </div>
  );
}

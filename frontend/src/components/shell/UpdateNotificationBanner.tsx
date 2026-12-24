import { useState, useEffect } from "react";
import { ArrowUpCircle, CircleAlert, Download, RefreshCw, Sparkles, X } from "lucide-react";
import { motivoDaFalhaDeAtualizacao } from "../../features/settings/textosDaAtualizacao";
import { useUpdateStore } from "../../store/updateStore";
import { useUiStore } from "../../store/uiStore";
import { cn } from "../../lib/cn";
import { Button } from "../ui/Button";
import { Tooltip } from "../ui/Tooltip";

const APARENCIA = {
  available: { Icone: Sparkles, faixa: "border-conn-reconnecting/40 bg-conn-reconnecting/15", cor: "text-conn-reconnecting" },
  downloading: { Icone: Download, faixa: "border-conn-reconnecting/40 bg-conn-reconnecting/15", cor: "text-conn-reconnecting" },
  ready: { Icone: ArrowUpCircle, faixa: "border-conn-ok/40 bg-conn-ok/15", cor: "text-conn-ok" },
  error: { Icone: CircleAlert, faixa: "border-feedback-danger/40 bg-feedback-danger/15", cor: "text-feedback-danger" },
} as const;

export function UpdateNotificationBanner() {
  const { status, verificarAtualizacao, baixarAtualizacao, aplicarAtualizacao, baixando, inicializar } =
    useUpdateStore();
  const openAccountSettings = useUiStore((state) => state.openAccountSettings);
  const [dispensadoParaVersao, setDispensadoParaVersao] = useState<string | null>(null);
  /**
   * A versão que a pessoa mandou baixar por esta faixa. Ela some da vista de quem não pediu
   * nada, mas quem clicou em "Baixar" vê o download andar e fica sabendo se ele falhou.
   */
  const [pedida, setPedida] = useState<string | null>(null);

  useEffect(() => {
    void inicializar();
  }, [inicializar]);

  const anunciada = status.status === "available" || status.status === "ready" ? status.version : null;
  const acompanhada = status.status === "downloading" || status.status === "error" ? pedida : null;
  const versao = anunciada ?? acompanhada;
  if (versao === null || versao === dispensadoParaVersao) return null;
  if (status.status === "idle" || status.status === "store" || status.status === "checking" || status.status === "not-available")
    return null;

  const { Icone, faixa, cor } = APARENCIA[status.status];

  function dispensar() {
    // Dispensar a falha não cala a versão: ela volta a ser anunciada na próxima busca.
    if (status.status === "error") setPedida(null);
    else setDispensadoParaVersao(versao);
  }

  return (
    <aside
      aria-label="Aviso de atualização"
      className={cn("flex shrink-0 items-center gap-3 border-b px-4 py-1.5 text-meta text-text-primary", faixa)}
    >
      <Icone size={16} strokeWidth={2} aria-hidden="true" className={cn("shrink-0", cor)} />
      <p className="min-w-0 flex-1 tabular-nums">
        {status.status === "available" && `A versão ${versao} está disponível.`}
        {status.status === "downloading" && `Baixando a versão ${versao}: ${status.percent}%`}
        {status.status === "ready" && `A versão ${versao} está pronta. Reinicie o Uniduni para usar.`}
        {status.status === "error" &&
          `Não foi possível baixar a versão ${versao}. ${motivoDaFalhaDeAtualizacao(status.message)}`}
      </p>

      {status.status !== "ready" && (
        // "Detalhes" da atualização: a aba Sobre, onde estão versão e notas — não Minha conta.
        <Button variant="ghost" size="sm" className="shrink-0" onClick={() => openAccountSettings("about")}>
          Detalhes
        </Button>
      )}
      {status.status === "available" && (
        <Button
          variant="secondary"
          size="sm"
          className="shrink-0"
          leadingIcon={<Download size={16} strokeWidth={2} />}
          loading={baixando}
          onClick={() => {
            setPedida(versao);
            void baixarAtualizacao();
          }}
        >
          Baixar
        </Button>
      )}
      {status.status === "error" && (
        <Button
          variant="secondary"
          size="sm"
          className="shrink-0"
          leadingIcon={<RefreshCw size={16} strokeWidth={2} />}
          onClick={() => void verificarAtualizacao()}
        >
          Tentar de novo
        </Button>
      )}
      {status.status === "ready" && (
        <Button
          variant="secondary"
          size="sm"
          className="shrink-0"
          leadingIcon={<RefreshCw size={16} strokeWidth={2} />}
          onClick={() => void aplicarAtualizacao()}
        >
          Reiniciar agora
        </Button>
      )}

      {status.status !== "downloading" && (
        <Tooltip label="Dispensar" side="bottom" className="shrink-0">
          <Button variant="icon" size="sm" aria-label="Dispensar aviso de atualização" onClick={dispensar}>
            <X size={16} strokeWidth={2} aria-hidden="true" />
          </Button>
        </Tooltip>
      )}
    </aside>
  );
}

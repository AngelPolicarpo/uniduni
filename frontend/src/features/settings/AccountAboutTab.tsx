import { useEffect } from "react";
import {
  AlertCircle,
  ArrowUpCircle,
  CheckCircle2,
  Download,
  RefreshCw,
  Sparkles,
  ShieldCheck,
} from "lucide-react";
import { UniduniMark } from "../../components/brand/UniduniMark";
import { Button } from "../../components/ui/Button";
import { SettingsSection } from "./SettingsLayout";
import { useUpdateStore } from "../../store/updateStore";

export function AccountAboutTab() {
  const {
    status,
    appVersion,
    verificando,
    baixando,
    inicializar,
    verificarAtualizacao,
    baixarAtualizacao,
    aplicarAtualizacao,
  } = useUpdateStore();

  useEffect(() => {
    void inicializar();
  }, [inicializar]);

  return (
    <>
      <section aria-label="Versão instalada" className="mb-6 overflow-hidden rounded-lg border border-border-default">
        <div className="about-cover flex min-h-32 items-center gap-3 px-5 py-6">
          <UniduniMark size={48} />
          <div>
            <h4 className="text-heading-1 text-text-primary">Uniduni</h4>
            <p className="mt-1 text-meta font-medium text-text-secondary">
              {appVersion ? `Versão ${appVersion}` : "Versão indisponível"}
            </p>
          </div>
        </div>
        <p className="bg-surface-sidebar px-5 py-3 text-body text-text-secondary">
          Voz, vídeo e mensagens em comunidades sem servidor central.
        </p>
      </section>
      <SettingsSection title="Atualizações">
        {status.status === "checking" && (
          <div className="flex items-center gap-2 text-text-secondary">
            <RefreshCw size={16} className="animate-spin text-conn-reconnecting" />
            <p className="text-body">Verificando se há atualizações…</p>
          </div>
        )}

        {status.status === "not-available" && (
          <div className="flex flex-col gap-3">
            <div className="flex items-center gap-2.5 rounded-md border border-conn-ok/20 bg-conn-ok/5 p-3">
              <CheckCircle2 size={18} className="shrink-0 text-conn-ok" />
              <p className="text-body text-text-primary">
                Você está usando a versão mais recente.
              </p>
            </div>
            <Button
              variant="secondary"
              size="sm"
              onClick={() => void verificarAtualizacao()}
              loading={verificando}
              className="self-start"
            >
              <RefreshCw size={14} className="mr-1.5" />
              Verificar novamente
            </Button>
          </div>
        )}

        {status.status === "available" && (
          <div className="flex flex-col gap-3 rounded-lg border border-conn-reconnecting/40 bg-surface-primary p-4">
            <div className="flex items-start gap-2.5">
              <Sparkles size={20} className="mt-0.5 shrink-0 text-conn-reconnecting" />
              <div className="min-w-0 flex-1">
                <p className="text-body-emphasis text-text-primary">
                  Versão {status.version} disponível
                </p>
                {status.releaseDate && (
                  <p className="text-meta text-text-tertiary">
                    Publicada em {new Date(status.releaseDate).toLocaleDateString()}
                  </p>
                )}
                {status.releaseNotes && (
                  <div className="mt-2 max-h-32 overflow-y-auto rounded-sm border border-border-subtle bg-surface-sidebar p-2 text-meta text-text-secondary whitespace-pre-wrap">
                    {status.releaseNotes}
                  </div>
                )}
              </div>
            </div>

            <Button
              variant="primary"
              size="sm"
              onClick={() => void baixarAtualizacao()}
              loading={baixando}
              className="self-start"
            >
              <Download size={14} className="mr-1.5" />
              Baixar atualização
            </Button>
          </div>
        )}

        {status.status === "downloading" && (
          <div className="flex flex-col gap-2 rounded-lg border border-border-subtle bg-surface-primary p-4">
            <div className="flex items-center justify-between text-body">
              <span className="text-body-emphasis text-text-primary">
                Baixando atualização…
              </span>
              <span className="font-mono text-text-secondary">
                {status.percent}%
              </span>
            </div>

            {/* Trilho de progresso: `border-default`, o mesmo do `AttachmentCard`.
                `surface-secondary` não existe, e sem trilho a barra de download
                não mostrava quanto FALTA — só a parte já preenchida. */}
            <div
              role="progressbar"
              aria-label="Download da atualização"
              aria-valuenow={status.percent}
              className="h-2 w-full overflow-hidden rounded-full bg-border-default">
              <div
                className="h-full bg-accent-readable transition-[width] duration-(--duration-base) ease-out"
                style={{ width: `${status.percent}%` }}
              />
            </div>

            <div className="flex flex-wrap justify-between gap-1 text-meta text-text-secondary tabular-nums">
              <span>
                {(status.transferred / 1024 / 1024).toFixed(1)} MB de{" "}
                {(status.total / 1024 / 1024).toFixed(1)} MB
              </span>
              <span>
                {(status.bytesPerSecond / 1024 / 1024).toFixed(2)} MB/s
              </span>
            </div>
          </div>
        )}

        {status.status === "ready" && (
          <div className="flex flex-col gap-3 rounded-lg border border-conn-ok/40 bg-surface-primary p-4">
            <div className="flex items-start gap-2.5">
              <ArrowUpCircle size={20} className="mt-0.5 shrink-0 text-conn-ok" />
              <div className="min-w-0 flex-1">
                <p className="text-body-emphasis text-text-primary">
                  Versão {status.version} pronta para instalar
                </p>
                <p className="text-meta text-text-secondary">
                  O Uniduni vai encerrar as conexões e reiniciar. Envie suas mensagens pendentes antes de continuar.
                </p>
              </div>
            </div>

            <Button
              variant="primary"
              size="sm"
              onClick={() => void aplicarAtualizacao()}
              className="self-start"
            >
              <RefreshCw size={14} className="mr-1.5" />
              Reiniciar e atualizar agora
            </Button>
          </div>
        )}

        {status.status === "error" && (
          <div className="flex flex-col gap-3">
            <div className="flex items-start gap-2.5 rounded-lg border border-conn-failed/40 bg-conn-failed/10 p-3">
              <AlertCircle size={18} className="mt-0.5 shrink-0 text-conn-failed" />
              <div className="min-w-0 flex-1">
                <p className="text-body-emphasis text-conn-failed">
                  Falha na atualização
                </p>
                <p className="text-meta text-text-secondary break-words">
                  {status.message}
                </p>
              </div>
            </div>
            <Button
              variant="secondary"
              size="sm"
              onClick={() => void verificarAtualizacao()}
              loading={verificando}
              className="self-start"
            >
              <RefreshCw size={14} className="mr-1.5" />
              Tentar novamente
            </Button>
          </div>
        )}

        {status.status === "idle" && (
          <Button
            variant="secondary"
            size="sm"
            onClick={() => void verificarAtualizacao()}
            loading={verificando}
            className="self-start"
          >
            <RefreshCw size={14} className="mr-1.5" />
            Verificar se há atualizações
          </Button>
        )}
      </SettingsSection>

      <SettingsSection title="Como funciona" icon={ShieldCheck}>
        <p className="text-body text-text-secondary">
          O Uniduni consulta as versões publicadas no GitHub. Você escolhe quando baixar a atualização e reiniciar o aplicativo.
        </p>
      </SettingsSection>
    </>
  );
}

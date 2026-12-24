import { useEffect, useMemo } from "react";
import { ArrowUpCircle, CheckCircle2, CircleAlert, Download, RefreshCw, Sparkles, Store } from "lucide-react";
import { UniduniMark } from "../../components/brand/UniduniMark";
import { Button } from "../../components/ui/Button";
import { Detalhes } from "../../components/ui/Detalhes";
import { SettingsSection, SettingsStatus } from "./SettingsLayout";
import { formatDate, formatFileSize } from "../../lib/format";
import { useUpdateStore } from "../../store/updateStore";
import { lerNotasDaVersao, motivoDaFalhaDeAtualizacao } from "./textosDaAtualizacao";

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

  const procurar = (rotulo: string) => (
    <Button
      variant="secondary"
      size="sm"
      loading={verificando || status.status === "checking"}
      onClick={() => void verificarAtualizacao()}
    >
      {rotulo}
    </Button>
  );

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
        <div className="bg-surface-sidebar px-5 py-3">
          <p className="text-body text-text-secondary">
            Voz, vídeo e mensagens em comunidades sem servidor central.
          </p>
          {/* U-31, texto obrigatório. */}
          <p className="mt-1 text-meta text-text-tertiary">
            Este aplicativo roda em Windows e Linux. Não há versão para Mac.
          </p>
        </div>
      </section>

      <SettingsSection
        title="Atualizações"
        description={
          status.status === "store"
            ? "Para procurar uma versão nova, abra a Microsoft Store e verifique as atualizações em Downloads ou na Biblioteca."
            : "O Uniduni consulta as versões publicadas no GitHub. Você escolhe quando baixar e quando reiniciar."
        }
      >
        {status.status === "store" && (
          <SettingsStatus
            icon={<Store size={24} strokeWidth={2} className="text-text-secondary" />}
            title="A Microsoft Store gerencia as atualizações desta instalação."
          />
        )}

        {status.status === "idle" && (
          <SettingsStatus
            icon={<RefreshCw size={24} strokeWidth={2} className="text-text-secondary" />}
            title="Nenhuma busca feita ainda"
            action={procurar("Procurar atualizações")}
          >
            O Uniduni procura uma versão nova pouco depois de abrir.
          </SettingsStatus>
        )}

        {status.status === "checking" && (
          <SettingsStatus
            icon={<RefreshCw size={24} strokeWidth={2} className="text-text-secondary" />}
            title="Procurando atualizações…"
            action={procurar("Procurar atualizações")}
          />
        )}

        {status.status === "not-available" && (
          <SettingsStatus
            icon={<CheckCircle2 size={24} strokeWidth={2} className="text-conn-ok" />}
            title="Você está usando a versão mais recente"
            action={procurar("Procurar atualizações")}
          />
        )}

        {status.status === "available" && (
          <>
            <SettingsStatus
              icon={<Sparkles size={24} strokeWidth={2} className="text-accent-readable" />}
              title={`Versão ${status.version} disponível`}
              action={
                <Button
                  size="sm"
                  loading={baixando}
                  leadingIcon={<Download size={16} strokeWidth={2} />}
                  onClick={() => void baixarAtualizacao()}
                >
                  Baixar
                </Button>
              }
            >
              {status.releaseDate && `Publicada em ${formatDate(new Date(status.releaseDate))}`}
            </SettingsStatus>
            {status.releaseNotes && <NotasDaVersao versao={status.version} notas={status.releaseNotes} />}
          </>
        )}

        {status.status === "downloading" && (
          <SettingsStatus
            icon={<Download size={24} strokeWidth={2} className="text-accent-readable" />}
            title="Baixando a versão nova"
          >
            {/* Trilho de progresso: `border-default`, o mesmo do `AttachmentCard`. */}
            <div
              role="progressbar"
              aria-label="Download da atualização"
              aria-valuenow={status.percent}
              className="mt-1.5 h-2 w-full overflow-hidden rounded-full bg-border-default"
            >
              <div
                className="h-full bg-accent-readable transition-[width] duration-(--duration-base) ease-out"
                style={{ width: `${status.percent}%` }}
              />
            </div>
            <div className="mt-1.5 flex flex-wrap justify-between gap-x-3 tabular-nums">
              <span>
                {formatFileSize(status.transferred)} de {formatFileSize(status.total)}, a{" "}
                {formatFileSize(status.bytesPerSecond)}/s
              </span>
              <span>{status.percent}%</span>
            </div>
          </SettingsStatus>
        )}

        {status.status === "ready" && (
          <SettingsStatus
            icon={<ArrowUpCircle size={24} strokeWidth={2} className="text-conn-ok" />}
            title={`Versão ${status.version} pronta para instalar`}
            action={
              <Button size="sm" onClick={() => void aplicarAtualizacao()}>
                Reiniciar e atualizar
              </Button>
            }
          >
            O Uniduni encerra as conexões e reinicia. Envie as mensagens pendentes antes.
          </SettingsStatus>
        )}

        {status.status === "error" && (
          <>
            <SettingsStatus
              icon={<CircleAlert size={24} strokeWidth={2} className="text-conn-failed" />}
              title="Não foi possível atualizar"
              action={procurar("Tentar de novo")}
            >
              {motivoDaFalhaDeAtualizacao(status.message)}
            </SettingsStatus>
            <Detalhes resumo="Detalhe técnico">
              <p className="max-h-32 overflow-y-auto font-mono break-words select-text">{status.message}</p>
            </Detalhes>
          </>
        )}
      </SettingsSection>
    </>
  );
}

function NotasDaVersao({ versao, notas }: { versao: string; notas: string }) {
  const linhas = useMemo(() => lerNotasDaVersao(notas), [notas]);
  if (linhas.length === 0) return null;
  return (
    <div
      role="region"
      aria-label={`Novidades da versão ${versao}`}
      tabIndex={0}
      className="flex max-h-60 flex-col gap-1.5 overflow-y-auto rounded-md border border-border-subtle bg-surface-sidebar p-3 text-meta text-text-secondary"
    >
      {linhas.map((linha, i) =>
        linha.tipo === "titulo" ? (
          <p key={i} className="mt-2 font-semibold text-text-primary first:mt-0">
            {linha.texto}
          </p>
        ) : linha.tipo === "item" ? (
          <p key={i} className="flex gap-2">
            <span aria-hidden="true">•</span>
            <span className="min-w-0">{linha.texto}</span>
          </p>
        ) : (
          <p key={i}>{linha.texto}</p>
        ),
      )}
    </div>
  );
}

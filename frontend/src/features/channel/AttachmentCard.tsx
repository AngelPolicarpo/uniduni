import { useState } from "react";
import {
  Download,
  File,
  FileAudio,
  FileImage,
  FileText,
  FileVideo,
  FolderOpen,
  RotateCw,
  X,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { Button } from "../../components/ui/Button";
import { Skeleton } from "../../components/ui/Skeleton";
import { Tooltip } from "../../components/ui/Tooltip";
import { cn } from "../../lib/cn";
import { formatFileSize, partirNomeDeArquivo } from "../../lib/format";
import { useDownloadStore, useLiveAttachment } from "../../store/downloadStore";
import { api } from "../../ipc/api";
import { quemTem } from "./quemTem";
import type { Attachment, AttachmentKind } from "../../domain/types";

const KIND_ICON: Record<AttachmentKind, LucideIcon> = {
  video: FileVideo,
  image: FileImage,
  audio: FileAudio,
  document: FileText,
  other: File,
};

const MOLDURA = "mt-2 mb-1 max-w-md rounded-md border border-border-default bg-surface-sidebar p-3";

/** O cartão enquanto o anexo não veio: a mesma altura, para nada pular quando ele chega. */
export function AttachmentCardSkeleton() {
  return (
    <div role="status" aria-label="Carregando anexo" className={cn("flex items-center gap-3", MOLDURA)}>
      <Skeleton className="size-9 shrink-0 rounded-md" />
      <div className="flex flex-1 flex-col gap-2">
        <Skeleton className="h-3 w-40 max-w-full" />
        <Skeleton className="h-3 w-24" />
      </div>
    </div>
  );
}

/** A consulta do anexo falhou: a mensagem diz que há um arquivo ali e oferece pedir de novo. */
export function AttachmentCardFailed({ onRetry }: { onRetry: () => void }) {
  return (
    <div className={cn("flex items-center gap-3", MOLDURA)}>
      <p className="min-w-0 flex-1 text-meta text-text-secondary">Não foi possível carregar este anexo.</p>
      <Button variant="secondary" size="sm" onClick={onRetry}>
        Tentar de novo
      </Button>
    </div>
  );
}

export interface AttachmentCardProps {
  attachment: Attachment;
  /** Anexo da própria Ana subindo junto com a mensagem (§11, C9 passo 3). */
  uploading?: boolean;
  /** Arquivo de quem está olhando: ele nunca foi baixado, só está disponível para os outros. */
  own?: boolean;
}

/**
 * Card de anexo/arquivo (§6, §11 B8) — nome, tamanho, ícone por tipo, o que está
 * acontecendo com o arquivo e a ação que cabe agora.
 *
 * Sem ninguém com o arquivo online ele fica indisponível: o card diz isso em vez
 * de deixar o progresso travado em 0% (§11, B8).
 */
export function AttachmentCard({ attachment: daMensagem, uploading = false, own = false }: AttachmentCardProps) {
  const attachment = useLiveAttachment(daMensagem);
  const iniciar = useDownloadStore((state) => state.iniciar);
  const cancelar = useDownloadStore((state) => state.cancelar);
  const emCurso = useDownloadStore((state) => state.emCursoById[daMensagem.id] === true);
  const cancelado = useDownloadStore((state) => state.canceladoById[daMensagem.id] === true);
  const notice = useDownloadStore((state) => state.noticeById[daMensagem.id]);
  const indisponivel = useDownloadStore((state) => state.indisponivelById[daMensagem.id] === true);
  const corrompido = useDownloadStore((state) => state.corrompidoById[daMensagem.id] !== undefined);
  const baixado = useDownloadStore((state) => state.caminhoById[daMensagem.id] === true);
  const falhou = useDownloadStore((state) => state.falhaById[daMensagem.id] === true);

  const Icon = KIND_ICON[attachment.kind];
  const progresso = attachment.downloadProgress;
  // O 100% chega antes da conferência do arquivo (§13.4 passo 6): com o pedido em voo ele
  // ainda não está pronto, e "Abrir" seria recusado.
  const complete = !uploading && !emCurso && !corrompido && (progresso >= 100 || baixado);
  // §11, B8 passo 2: baixar é decisão de quem recebe. Receber a mensagem NÃO
  // pede blob.download — só o clique pede, e o card só mostra progresso do que
  // esta sessão pediu.
  const baixando = !uploading && emCurso;
  const parado = !uploading && !complete && !emCurso;
  const semFonte = parado && (attachment.origem === undefined || indisponivel);
  /** Bytes que já chegaram numa sessão anterior — o Hypercore retoma daí (§13.4). */
  const parcial = parado && !cancelado && progresso > 0;

  /*
   * §13.6 regra 1 — o que ESTE arquivo permite, decidido pelo núcleo. Ausente é lido como
   * `folder`: mostrar na pasta não entrega arquivo a programa nenhum, então é o desfecho
   * conservador para um núcleo que ainda não manda o campo.
   */
  const abrivel = attachment.revealMode === "open";
  const [recusa, setRecusa] = useState<string | null>(null);
  /**
   * A recusa do núcleo **aparece**. Antes a chamada era `void` sem `catch`: um
   * `E_TYPE_NOT_OPENABLE` ou o cancelamento da caixa nativa de §15.3 viravam um botão que
   * parecia não fazer nada. `E_CANCELLED` é desistência, não erro — não vira mensagem.
   */
  function revelar(mode: "open" | "folder"): void {
    setRecusa(null);
    void api
      .blobReveal({
        blobsCoreKey: attachment.origem!.blobsCoreKey,
        blobId: attachment.origem!.blobId,
        mode,
      })
      .catch((e: unknown) => {
        const code = (e as { code?: string }).code;
        if (code === "E_CANCELLED") return;
        setRecusa(
          code === "E_TYPE_NOT_OPENABLE"
            ? "O Uniduni não abre este tipo de arquivo."
            : code === "E_NOT_DOWNLOADED"
              ? "O arquivo não está mais neste computador."
              : mode === "open"
                ? "Não foi possível abrir o arquivo."
                : "Não foi possível abrir a pasta.",
        );
      });
  }

  const situacao = uploading
    ? "Enviando…"
    : complete
      ? own
        ? "Disponibilizando para outros"
        : "Baixado · Disponibilizando para outros"
      : baixando
        ? progresso >= 100
          ? "conferindo o arquivo…"
          : (notice ?? quemTem(attachment) ?? "procurando quem tem o arquivo…")
        : cancelado
          ? "Download cancelado"
          : parcial
            ? `${progresso}% baixado`
            : null;

  const erro = corrompido
    ? "O arquivo chegou corrompido. Baixe de novo ou peça que enviem outra vez."
    : falhou
      ? "Não foi possível começar o download."
      : recusa;
  const aviso =
    erro !== null
      ? null
      : semFonte
        ? "Indisponível no momento: ninguém com este arquivo está online."
        : // §13.6 regra 2 — o que o Uniduni não abre (programas, inclusive) sai com aviso de origem.
          complete && !own && attachment.revealMode === "folder"
          ? "O Uniduni não abre este tipo de arquivo. Só abra pela pasta se você confia em quem enviou."
          : null;

  const [inicioDoNome, fimDoNome] = partirNomeDeArquivo(attachment.name);

  return (
    <div className={MOLDURA}>
      {/* Sem largura para os dois, a ação desce inteira em vez de espremer o nome. */}
      <div className="flex flex-wrap items-center justify-end gap-x-3 gap-y-2">
        <Icon
          size={20}
          strokeWidth={2}
          aria-hidden="true"
          className={cn(
            "size-9 shrink-0 rounded-md bg-accent-muted-bg p-2",
            semFonte ? "text-text-tertiary" : "text-accent-readable",
          )}
        />

        <div className="min-w-0 flex-1 basis-36">
          <p title={attachment.name} className="flex overflow-hidden text-body-emphasis text-text-primary">
            <span className="overflow-hidden text-ellipsis whitespace-pre">{inicioDoNome}</span>
            {fimDoNome !== "" && <span className="shrink-0 whitespace-pre">{fimDoNome}</span>}
          </p>
          <p className="text-meta text-text-tertiary">
            {formatFileSize(attachment.sizeBytes)}
            {situacao !== null && ` · ${situacao}`}
          </p>
        </div>

        {parado && attachment.origem !== undefined && (
          <Button
            variant="secondary"
            size="sm"
            leadingIcon={
              indisponivel || corrompido || falhou || cancelado ? (
                <RotateCw size={16} strokeWidth={2} aria-hidden="true" />
              ) : (
                <Download size={16} strokeWidth={2} aria-hidden="true" />
              )
            }
            onClick={() => iniciar(daMensagem)}
          >
            {indisponivel || corrompido || falhou
              ? "Tentar novamente"
              : cancelado
                ? "Baixar novamente"
                : parcial
                  ? "Retomar download"
                  : "Baixar"}
          </Button>
        )}

        {/*
          §13.6 regra 1 — "Abrir" entrega o arquivo ao handler do SO e vale para
          `image`/`audio`/`video`/`document` e, com a confirmação nativa de §15.3, para
          `archive`. "Mostrar na pasta" não entrega o arquivo a programa nenhum (apenas
          o localiza no gerenciador de arquivos do SO) e está sempre presente para
          qualquer anexo baixado (inclusive executáveis e outros formatos).
        */}
        {complete && attachment.origem !== undefined && (
          <div className="flex items-center gap-1">
            {abrivel ? (
              <>
                <Button variant="secondary" size="sm" onClick={() => revelar("open")}>
                  Abrir
                </Button>
                <Tooltip label="Mostrar na pasta" side="top">
                  <Button variant="icon" size="sm" aria-label="Mostrar na pasta" onClick={() => revelar("folder")}>
                    <FolderOpen size={16} strokeWidth={2} aria-hidden="true" />
                  </Button>
                </Tooltip>
              </>
            ) : (
              <Button
                variant="secondary"
                size="sm"
                leadingIcon={<FolderOpen size={16} strokeWidth={2} aria-hidden="true" />}
                onClick={() => revelar("folder")}
              >
                Mostrar na pasta
              </Button>
            )}
          </div>
        )}
      </div>

      {uploading && (
        <div className="mt-2 h-1 overflow-hidden rounded-full bg-border-default">
          {/* Indeterminada: o staging do núcleo não publica progresso (§13.5). */}
          <div className="h-full w-1/3 animate-conn-pulse rounded-full bg-accent-default" />
        </div>
      )}

      {baixando && (
        <div className="mt-2 flex items-center gap-2">
          <div
            role="progressbar"
            aria-valuenow={progresso}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-label={`Baixando ${attachment.name}`}
            className="h-1 flex-1 overflow-hidden rounded-full bg-border-default"
          >
            <div
              className="h-full rounded-full bg-accent-default transition-[width] duration-(--duration-base) ease-out"
              style={{ width: `${progresso}%` }}
            />
          </div>
          <span className="w-9 text-right text-meta text-text-secondary tabular-nums">{progresso}%</span>
          {/* §13.4 — cancelar é da pessoa que baixa; o núcleo para o job e o
              card oferece recomeçar, sem apagar o que já chegou. */}
          <Tooltip label="Cancelar download" side="top">
            <Button variant="icon" size="sm" aria-label="Cancelar download" onClick={() => cancelar(daMensagem)}>
              <X size={16} strokeWidth={2} aria-hidden="true" />
            </Button>
          </Tooltip>
        </div>
      )}

      {(erro ?? aviso) !== null && (
        <p
          role={erro !== null ? "alert" : undefined}
          className={cn("mt-2 text-meta", erro !== null ? "text-feedback-danger" : "text-text-secondary")}
        >
          {erro ?? aviso}
        </p>
      )}
    </div>
  );
}

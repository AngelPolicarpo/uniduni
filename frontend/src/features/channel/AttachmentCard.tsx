import { useEffect, useState } from "react";
import { PreviaDeMidia } from "./PreviaDeMidia";
import { useVisivel } from "./carregarMidia";
import { chaveAnexo, MAX_PREVIA_MB, MB, opcao, tipoAnexo, useStorageStore } from "../../store/storageStore";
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
import { Tooltip } from "../../components/ui/Tooltip";
import { cn } from "../../lib/cn";
import { formatFileSize, partirNomeDeArquivo } from "../../lib/format";
import { useDownloadStore, useLiveAttachment } from "../../store/downloadStore";
import { useUiStore } from "../../store/uiStore";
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

export interface AttachmentCardProps {
  attachment: Attachment;
  /** Anexo da própria Ana subindo junto com a mensagem (§11, C9 passo 3). */
  uploading?: boolean;
  /** Arquivo de quem está olhando: ele nunca foi baixado, só está disponível para os outros. */
  own?: boolean;
  manual?: boolean;
}

/**
 * Card de anexo/arquivo (§6, §11 B8) — nome, tamanho, ícone por tipo, o que está
 * acontecendo com o arquivo e a ação que cabe agora.
 *
 * Sem ninguém com o arquivo online o download espera: o card diz isso em vez de deixar o
 * progresso travado em 0% (§11, B8), e ele começa sozinho quando alguém aparecer.
 */
export function AttachmentCard({ attachment: daMensagem, uploading = false, own = false, manual = false }: AttachmentCardProps) {
  const tipo = tipoAnexo(daMensagem);
  const id = chaveAnexo(daMensagem);
  const exibir = useStorageStore((s) => opcao(s.exibir, tipo, id, true));
  const [ver, mostrar] = useState(false);
  if (!uploading && !exibir && !ver) return <div className={MOLDURA}>
    <Button variant="ghost" size="sm" onClick={() => mostrar(true)}>Mostrar anexo oculto</Button>
  </div>;
  return <AnexoVisivel key={id} attachment={daMensagem} own={own} uploading={uploading} manual={manual || !exibir} />;
}

function AnexoVisivel({ attachment: daMensagem, uploading, own, manual }: AttachmentCardProps) {
  const attachment = useLiveAttachment(daMensagem);
  const iniciar = useDownloadStore((state) => state.iniciar);
  const cancelar = useDownloadStore((state) => state.cancelar);
  const emCurso = useDownloadStore((state) => state.emCursoById[daMensagem.id] === true);
  const cancelado = useDownloadStore((state) => state.canceladoById[daMensagem.id] === true);
  const notice = useDownloadStore((state) => state.noticeById[daMensagem.id]);
  const indisponivel = useDownloadStore((state) => state.indisponivelById[daMensagem.id] === true);
  const pares = useDownloadStore((state) => state.peersById[daMensagem.id]);
  const corrompido = useDownloadStore((state) => state.corrompidoById[daMensagem.id] !== undefined);
  const baixado = useDownloadStore((state) => state.caminhoById[daMensagem.id] === true);
  const falha = useDownloadStore((state) => state.falhaById[daMensagem.id]);

  const Icon = KIND_ICON[attachment.kind];
  const progresso = attachment.downloadProgress;
  // O 100% chega antes da conferência do arquivo (§13.4 passo 6): com o pedido em voo ele
  // ainda não está pronto, e "Abrir" seria recusado.
  const complete = !uploading && !emCurso && !corrompido && (progresso >= 100 || baixado);
  // Só a preferência explícita autoriza baixar mídia ao entrar na janela visível.
  const baixando = !uploading && emCurso;
  const parado = !uploading && !complete && !emCurso;
  const falhou = falha !== undefined;
  const semFonte = parado && !cancelado && !corrompido && !falhou && (indisponivel || attachment.esperando === true);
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
          : (notice ?? quemTem(pares) ?? "procurando quem tem o arquivo…")
        : cancelado
          ? "Download cancelado"
          : parcial
            ? `${progresso}% baixado`
            : null;

  const erro = corrompido
    ? "O arquivo chegou corrompido. Baixe de novo ou peça para enviarem outra vez."
    : falhou
      ? falha === "E_STORAGE_FULL"
        ? "Não há espaço em disco para este arquivo."
        : "Não foi possível baixar o arquivo."
      : recusa;
  const aviso =
    erro !== null
      ? null
      : semFonte
        ? "Ninguém com este arquivo está online agora. O download começa sozinho quando alguém aparecer."
        : // §13.6 regra 2 — o que o Uniduni não abre (programas, inclusive) sai com aviso de origem.
          complete && !own && attachment.revealMode === "folder"
          ? "O Uniduni não abre este tipo de arquivo. Só abra pela pasta se você confia em quem enviou."
          : null;

  const [inicioDoNome, fimDoNome] = partirNomeDeArquivo(attachment.name);
  const { ref, visivel } = useVisivel();
  const tipo = tipoAnexo(attachment);
  const regra = useStorageStore((s) => tipo === "file" ? null : s.midia[tipo]);
  const bloqueado = !own && regra !== null && attachment.sizeBytes > regra.limite * MB;
  const formato = tipo === "image" ? /\.(png|jpe?g|webp|gif|avif)$/i.test(attachment.name)
    : tipo === "video" && /\.(webm|mp4|mov|m4v)$/i.test(attachment.name);
  const previa = regra && attachment.origem && formato && attachment.sizeBytes > 0 && attachment.sizeBytes <= MAX_PREVIA_MB * MB;
  const [aberto, abrir] = useState(false);
  const [previaFalhou, falhouPrevia] = useState(false);
  const automatico = !!regra?.automatico && !bloqueado && !manual && formato && attachment.sizeBytes > 0 &&
    daMensagem.origem?.blobId.byteLength === attachment.sizeBytes;
  const mostrar = previa && complete && !bloqueado && !previaFalhou && (own || automatico || aberto);
  const rotulo = tipo === "image" ? "Ver imagem" : "Ver vídeo";
  useEffect(() => {
    if (automatico && visivel && parado && !cancelado && !corrompido && !falhou && !semFonte && !own && daMensagem.origem)
      iniciar(daMensagem);
  }, [automatico, visivel, parado, cancelado, corrompido, falhou, semFonte, own, iniciar, daMensagem]);

  // A mesma div continua observada depois do download. Não duplicar o arquivo
  // na conversa com uma segunda linha de metadados sob a imagem ou o vídeo.
  if (mostrar) return (
    <div ref={ref} className="mt-1.5 mb-1 w-fit max-w-full">
      <PreviaDeMidia
        anexo={attachment}
        visivel={visivel}
        situacao={situacao}
        revelar={revelar}
        onFalha={falhouPrevia}
      />
      {erro && <p role="alert" className="mt-1 text-meta text-feedback-danger">{erro}</p>}
    </div>
  );

  return (
    <div className={MOLDURA} ref={ref}>
      {previaFalhou && complete && (
        <p role="status" className="mb-2 text-meta text-text-secondary">Prévia indisponível. Confira o formato ou abra pela pasta.</p>
      )}
      {bloqueado && <p className="mb-2 text-meta text-text-secondary">
        Acima do limite de {regra.limite} MB.{" "}
        <button className="text-accent-readable hover:underline" onClick={() => useUiStore.getState().openAccountSettings("storage")}>
          Ajustar limite em Armazenamento
        </button>
      </p>}
      {regra && !bloqueado && attachment.sizeBytes > MAX_PREVIA_MB * MB &&
        <p className="mb-2 text-meta text-text-secondary">Prévia disponível até {MAX_PREVIA_MB} MB. Abra pela pasta depois de baixar.</p>}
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

        {semFonte && attachment.origem !== undefined && (
          <Button variant="secondary" size="sm" onClick={() => cancelar(daMensagem)}>
            Cancelar
          </Button>
        )}

        {previa && complete && !previaFalhou && !bloqueado &&
          <Button variant="secondary" size="sm" onClick={() => abrir(true)}>{rotulo}</Button>}
        {parado && !bloqueado && !semFonte && attachment.origem !== undefined && (
          <Button
            variant="secondary"
            size="sm"
            leadingIcon={
              corrompido || falhou || cancelado ? (
                <RotateCw size={16} strokeWidth={2} aria-hidden="true" />
              ) : (
                <Download size={16} strokeWidth={2} aria-hidden="true" />
              )
            }
            onClick={() => { abrir(true); iniciar(daMensagem); }}
          >
            {corrompido || falhou
              ? "Tentar de novo"
              : cancelado
                ? "Baixar de novo"
                : parcial
                  ? "Retomar download"
                  : previa ? rotulo : "Baixar"}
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
          {/* §13.4 — cancelar é da pessoa que baixa: o núcleo para e apaga o que já tinha vindo. */}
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

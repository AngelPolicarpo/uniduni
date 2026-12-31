import { useEffect, useRef, useState } from "react";
import { ExternalLink, FolderOpen, Maximize2, MoreHorizontal, Pause, Play } from "lucide-react";
import { useContextMenu } from "../../components/shell/useContextMenu";
import { Menu, type MenuItem } from "../../components/ui/Menu";
import { Modal } from "../../components/ui/Modal";
import { useGestoDeContexto } from "../../components/ui/useGestoDeContexto";
import type { Attachment } from "../../domain/types";
import { formatFileSize } from "../../lib/format";
import { montarPrevia } from "./carregarMidia";

interface Props {
  anexo: Attachment;
  visivel: boolean;
  situacao: string | null;
  revelar: (modo: "open" | "folder") => void;
  onFalha: (falhou: boolean) => void;
}

export function PreviaDeMidia({ anexo, visivel, situacao, revelar, onFalha }: Props) {
  const { origem, sizeBytes, name, kind } = anexo;
  const menu = useContextMenu();
  const gesto = useGestoDeContexto(menu.abrirNoPonto);
  const [url, definir] = useState<string | null>(null);
  const [grande, abrir] = useState(false);
  const [tocando, tocar] = useState(false);
  const video = useRef<HTMLVideoElement>(null);
  const [iniciado, iniciar] = useState<string | null>(null);
  const [medida, medir] = useState<{ width: number; aspectRatio: number }>();
  const mostrar = visivel || tocando || grande || menu.open;
  const chave = JSON.stringify(origem);
  useEffect(() => {
    if (!mostrar || !chave) return;
    const abortar = new AbortController();
    let endereco: string | undefined;
    void montarPrevia(JSON.parse(chave), sizeBytes, abortar.signal).then((blob) => {
      if (abortar.signal.aborted) return;
      if (!blob.type.startsWith(kind + "/")) throw new Error("Tipo inválido");
      endereco = URL.createObjectURL(blob);
      definir(endereco);
    }).catch(() => { if (!abortar.signal.aborted) onFalha(true); });
    return () => {
      abortar.abort();
      if (endereco) URL.revokeObjectURL(endereco);
      definir(null);
    };
  }, [chave, sizeBytes, mostrar, kind, onFalha]);

  // Quando a mídia sai da tela, liberar os bytes sem encolher a mensagem e
  // deslocar o histórico. As duas dimensões limitam retratos e paisagens.
  function dimensoes(w: number, h: number) {
    if (!w || !h) return;
    medir({ width: Math.min(w, 448, 320 * w / h), aspectRatio: w / h });
  }

  function alternarVideo() {
    const el = video.current;
    if (!el) return;
    if (!el.paused) {
      el.pause();
      return;
    }
    void el.play().then(() => el.focus({ preventScroll: true })).catch(() => {
      if (el.isConnected && el.error) onFalha(true);
    });
  }

  const imagem = kind === "image";
  const rotulo = imagem ? "Opções da imagem" : "Opções do vídeo";
  const itens: MenuItem[] = [imagem ? {
    id: "ampliar", label: "Ampliar imagem", icon: <Maximize2 size={16} />, onSelect: () => abrir(true),
  } : {
    id: "reproduzir", label: tocando ? "Pausar vídeo" : "Reproduzir vídeo",
    icon: tocando ? <Pause size={16} /> : <Play size={16} />, onSelect: alternarVideo,
  }];
  if (anexo.revealMode === "open") itens.push({
    id: "abrir", label: "Abrir no sistema", icon: <ExternalLink size={16} />, onSelect: () => revelar("open"),
  });
  itens.push({
    id: "pasta", label: "Mostrar na pasta", icon: <FolderOpen size={16} />, onSelect: () => revelar("folder"),
  });

  return (
    <div {...gesto} style={medida} className="group/previa relative w-md max-w-full min-w-12 max-h-80 min-h-12">
      {!url ? (
        <div role="status" className="grid h-full min-h-12 place-items-center rounded-md bg-surface-sidebar text-meta text-text-tertiary">
          {!medida && <span className="py-9">Carregando prévia…</span>}
        </div>
      ) : imagem ? (
        <button className="block w-full cursor-zoom-in rounded-md" type="button" aria-label={`Ampliar ${name}`} onClick={() => abrir(true)}>
          <img className="block max-h-80 min-h-12 w-full rounded-md object-contain" alt={name} src={url}
            onLoad={({ currentTarget: img }) => dimensoes(img.naturalWidth, img.naturalHeight)}
            onError={() => onFalha(true)} />
        </button>
      ) : (
        <>
          {/* O primeiro quadro vem do arquivo local. Só o gesto libera a reprodução e os controles nativos. */}
          <video ref={video} className="block max-h-80 min-h-12 w-full rounded-md object-contain" src={url}
            aria-label={name} playsInline controls={iniciado === url} preload="auto"
            onLoadedMetadata={({ currentTarget: v }) => dimensoes(v.videoWidth, v.videoHeight)}
            onPlay={() => { iniciar(url); tocar(true); }}
            onPause={() => tocar(false)}
            onEnded={() => { tocar(false); iniciar(null); }}
            onError={() => onFalha(true)} />
          {iniciado !== url && (
            <button type="button" aria-label={`Reproduzir ${name}`} className="absolute inset-0 cursor-pointer rounded-md"
              onClick={alternarVideo} />
          )}
        </>
      )}
      {/* Em miniaturas estreitas o menu fica ao lado. O espaço entre os dois
          continua sob o ponteiro durante o caminho até o botão. */}
      {url && (
        <div className={medida && medida.width < 96 ? "absolute top-2 left-full pl-1" : "absolute top-2 right-2"}>
          <button type="button" aria-label={rotulo} aria-haspopup="menu" aria-expanded={menu.open} onClick={menu.toggle}
            className="grid size-8 place-items-center rounded-md border border-white/15 bg-surface-app/85 text-text-primary
              opacity-0 transition-opacity duration-(--duration-fast) hover:bg-surface-app
              group-[:hover]/previa:opacity-100 group-has-focus-visible/previa:opacity-100
              focus-visible:opacity-100 aria-expanded:opacity-100 pointer-coarse:opacity-100">
            <MoreHorizontal size={18} aria-hidden="true" />
          </button>
          <Menu label={rotulo} open={menu.open} onClose={menu.close} ponto={menu.ponto} side="bottom-end" items={itens}
            cabecalho={<>
              <p title={name} className="max-w-60 truncate text-body-emphasis text-text-primary">{name}</p>
              <p className="max-w-60 text-meta text-text-tertiary">{formatFileSize(sizeBytes)}{situacao && ` · ${situacao}`}</p>
              {anexo.revealMode === "folder" && <p className="mt-1 max-w-60 text-meta text-text-secondary">
                Só abra pela pasta se você confia em quem enviou.
              </p>}
            </>}
          />
        </div>
      )}
      {grande && url && <Modal title={name} size="wide" open onClose={() => abrir(false)}>
        <img className="max-h-[75vh] w-full object-contain" alt={name} src={url} />
      </Modal>}
    </div>
  );
}

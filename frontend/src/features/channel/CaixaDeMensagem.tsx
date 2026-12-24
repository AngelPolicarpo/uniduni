import { useEffect, useEffectEvent, useRef, useState } from "react";
import type { ClipboardEvent, KeyboardEvent, ReactNode } from "react";
import { CornerUpLeft, Paperclip, SendHorizontal, Smile, TriangleAlert, X } from "lucide-react";
import { cn } from "../../lib/cn";
import { formatFileSize, partirNomeDeArquivo } from "../../lib/format";
import { useReservaInferior } from "../../lib/reservaInferior";
import { Spinner } from "../../components/ui/Spinner";
import { useToastStore } from "../../store/toastStore";
import { useUiStore } from "../../store/uiStore";
import { BotaoDaCaixa } from "./BotaoDaCaixa";
import { CampoDeMensagem } from "./CampoDeMensagem";
import type { CampoDeMensagemProps } from "./CampoDeMensagem";
import { ComposerFormatting } from "./ComposerFormatting";
import { EmojiPicker } from "./EmojiPicker";
import { LinhaDeLimite } from "./LinhaDeLimite";
import type { AnexoDoRascunho } from "./composerAttachment";
import { aplicarMarca, conteudoDaMensagem, restamPertoDoLimite, trocarTrecho } from "./edicaoDoCampo";

/** Uma linha de contexto dentro da caixa, alinhada ao clipe e ao texto. */
function Faixa({
  icone,
  children,
  onFechar,
  fechar,
}: {
  icone: ReactNode;
  children: ReactNode;
  onFechar: () => void;
  fechar: string;
}) {
  return (
    <div className="flex min-h-9 items-center gap-1 border-b border-border-subtle px-2 py-0.5">
      <span
        aria-hidden="true"
        className="grid w-9 shrink-0 place-items-center text-text-tertiary @max-[400px]:w-8"
      >
        {icone}
      </span>
      <p className="flex min-w-0 flex-1 items-baseline gap-1.5 pl-2 text-meta text-text-secondary @max-[400px]:pl-0">
        {children}
      </p>
      <BotaoDaCaixa rotulo={fechar} onClick={onFechar} className="mr-0.5 size-8">
        <X size={16} strokeWidth={2} aria-hidden="true" />
      </BotaoDaCaixa>
    </div>
  );
}

/** §18 — nome comprido corta no meio: a extensão diz o que o arquivo é. */
function NomeDeArquivo({ nome }: { nome: string }) {
  const [inicio, fim] = partirNomeDeArquivo(nome);
  return (
    <span className="flex min-w-0 text-text-primary" title={nome}>
      <span className="truncate whitespace-pre">{inicio}</span>
      <span className="shrink-0 whitespace-pre">{fim}</span>
    </span>
  );
}

export interface CaixaDeMensagemProps
  extends Pick<CampoDeMensagemProps, "campo" | "rotulo" | "valor" | "onMudar" | "onCursor" | "onSair" | "lista" | "realces"> {
  onTecla?: ((event: KeyboardEvent<HTMLTextAreaElement>) => void) | undefined;
  /** O `id` da linha da minha última mensagem que dá para editar: é a que ↑ com o campo vazio abre. */
  minhaUltima?: (() => string | undefined) | undefined;
  onEnviar: () => void;
  /** Pela regra do destino: há o que enviar. Limite e anexo em preparo a caixa confere sozinha. */
  podeEnviar: boolean;
  desabilitado?: boolean;
  resposta?: { nome: ReactNode; trecho: ReactNode } | null | undefined;
  onCancelarResposta?: (() => void) | undefined;
  anexo?: AnexoDoRascunho | null | undefined;
  /** O que falta para o anexo pronto sair. Sem ela, nada. */
  faltaNoAnexo?: string | undefined;
  /** Sem ela o clipe some: é a regra de quem não pode anexar (§15). */
  onAnexar?: (() => void) | undefined;
  onRemoverAnexo?: (() => void) | undefined;
  /** Ancorado acima da caixa, com a largura dela: o autocomplete de menção. */
  sugestoes?: ReactNode;
  /** Antes da caixa: quem está digitando, por que ela está desligada. */
  children?: ReactNode;
}

/**
 * A caixa de escrever (§6 · §9, 2.1): a mesma no canal, na thread e na conversa direta.
 *
 * Aqui moram o campo, os botões, a resposta, o anexo em preparo e as teclas que valem em todo
 * lugar. O que é regra de cada destino (menção, permissão, fila, anexo sem texto) fica com quem a
 * usa: `Composer` e `DmComposer`. Eram duas caixas, e a da conversa direta tinha ficado sem emoji
 * e sem formatação.
 */
export function CaixaDeMensagem({
  campo,
  rotulo,
  valor,
  onMudar,
  onCursor,
  onSair,
  lista,
  onTecla,
  minhaUltima,
  realces,
  onEnviar,
  podeEnviar,
  desabilitado = false,
  resposta,
  onCancelarResposta,
  anexo,
  faltaNoAnexo,
  onAnexar,
  onRemoverAnexo,
  sugestoes,
  children,
}: CaixaDeMensagemProps) {
  // A pilha de toasts sobe acima desta caixa (§6).
  const raiz = useRef<HTMLDivElement>(null);
  useReservaInferior(raiz);
  const [emojiAberto, setEmojiAberto] = useState(false);
  const restam = restamPertoDoLimite(conteudoDaMensagem(valor));
  const passou = restam !== null && restam < 0;
  const escolhendo = anexo?.fase === "escolhendo";
  // Enviar antes de ele ficar pronto mandava a mensagem sem ele, e o arquivo ia na seguinte.
  const esperandoAnexo = escolhendo || anexo?.fase === "preparando";
  const enviavel = podeEnviar && !desabilitado && !esperandoAnexo && !passou;
  const temArquivo = Boolean(anexo) && anexo?.fase !== "recusado";

  function enviar() {
    if (enviavel) onEnviar();
  }

  // Fechada a caixa do sistema, o que vem a seguir é escrever e enviar.
  const estavaEscolhendo = useRef(escolhendo);
  useEffect(() => {
    if (estavaEscolhendo.current && !escolhendo) campo.current?.focus();
    estavaEscolhendo.current = escolhendo;
  }, [campo, escolhendo]);

  /** O "X" de uma faixa some com ela, e o teclado ficaria sem lugar. */
  const fecharFaixa = (acao: (() => void) | undefined) => () => {
    acao?.();
    campo.current?.focus();
  };

  /** Colar ou soltar não anexa: o caminho do arquivo só vem da caixa do sistema (A15, B93). */
  function apontarOClipe() {
    useToastStore.getState().showToast(
      onAnexar === undefined
        ? "Você não pode anexar arquivos aqui"
        : temArquivo
          ? "Cada mensagem leva um arquivo só"
          : "Para anexar, use o clipe",
      "info",
    );
  }

  function aoColar(event: ClipboardEvent<HTMLDivElement>) {
    const { files, types } = event.clipboardData;
    // Planilha e editor de texto põem junto uma imagem do que se copiou: ali o que se cola é o texto.
    if (files.length === 0 || (types.includes("text/plain") && types.includes("text/html"))) return;
    event.preventDefault();
    apontarOClipe();
  }

  const aoArrastarArquivo = useEffectEvent((event: DragEvent) => {
    if (!event.dataTransfer?.types.includes("Files")) return;
    // Sem isto no `dragover` não há `drop`.
    event.preventDefault();
    if (event.type === "drop" && !desabilitado) apontarOClipe();
  });
  // Quem solta um arquivo mira a conversa, e não o campo.
  useEffect(() => {
    const conversa = raiz.current!.parentElement!;
    conversa.addEventListener("dragover", aoArrastarArquivo);
    conversa.addEventListener("drop", aoArrastarArquivo);
    return () => {
      conversa.removeEventListener("dragover", aoArrastarArquivo);
      conversa.removeEventListener("drop", aoArrastarArquivo);
    };
  }, []);

  function aoTeclar(event: KeyboardEvent<HTMLTextAreaElement>) {
    onTecla?.(event);
    if (event.defaultPrevented) return;
    // §9 2.1 (emenda de 2026-12-10) — `Esc` desfaz a resposta antes de qualquer outra camada.
    if (event.key === "Escape" && resposta && onCancelarResposta) {
      event.preventDefault();
      onCancelarResposta();
    }
    const semModificador = !event.shiftKey && !event.altKey && !event.ctrlKey && !event.metaKey;
    if (event.key === "ArrowUp" && semModificador && valor === "") {
      const linhaId = minhaUltima?.();
      if (linhaId === undefined) return;
      event.preventDefault();
      useUiStore.getState().pedirEdicao(linhaId);
    }
  }

  return (
    <div ref={raiz} onPaste={aoColar} className="@container shrink-0 px-4 pb-4">
      {children}

      <div className="relative">
        {sugestoes}

        <div
          className={cn(
            "composer-box rounded-lg border border-border-default bg-surface-elevated",
            // O textarea leva `outline-none` para o anel do sistema não desenhar dentro da
            // moldura: quem tem a borda é a caixa, e é ela que mostra o foco (§6).
            "focus-within:border-accent-default focus-within:ring-2 focus-within:ring-accent-muted-bg",
            desabilitado && "opacity-60",
          )}
        >
          {resposta && (
            <Faixa
              icone={<CornerUpLeft size={16} strokeWidth={2} />}
              fechar="Cancelar resposta"
              onFechar={fecharFaixa(onCancelarResposta)}
            >
              <span className="shrink-0">Respondendo a</span>
              <span className="max-w-[45%] shrink-0 truncate font-semibold text-text-primary">
                {resposta.nome}
              </span>
              <span className="min-w-0 truncate text-text-tertiary">{resposta.trecho}</span>
            </Faixa>
          )}

          {/* A região existe antes da faixa: é o que faz o leitor de tela anunciar cada passo. */}
          <div role="status">
            {anexo?.fase === "recusado" ? (
              <Faixa
                icone={<TriangleAlert size={16} strokeWidth={2} className="text-feedback-danger" />}
                fechar="Fechar aviso"
                onFechar={fecharFaixa(onRemoverAnexo)}
              >
                <span className="min-w-0 py-1.5 text-pretty">{anexo.motivo}</span>
              </Faixa>
            ) : (
              anexo &&
              anexo.fase !== "escolhendo" && (
                /*
                  Tirar o anexo daqui não apaga os bytes do núcleo nem para a cópia: §13.5/§22.4 é
                  quem os poda depois, como órfão de staging. Nada na tela promete o contrário.
                */
                <Faixa
                  icone={anexo.fase === "preparando" ? <Spinner /> : <Paperclip size={16} strokeWidth={2} />}
                  fechar={anexo.fase === "preparando" ? "Cancelar anexo" : "Remover anexo"}
                  onFechar={fecharFaixa(onRemoverAnexo)}
                >
                  {/* Quem encolhe é o nome. Na coluna estreita ele fica com a linha de cima inteira. */}
                  <span className="flex min-w-0 gap-1.5 @max-[400px]:flex-col @max-[400px]:gap-0 @max-[400px]:py-1.5">
                    <NomeDeArquivo nome={anexo.nome} />
                    <span className="shrink-0 text-text-tertiary tabular-nums">
                      {formatFileSize(anexo.tamanho)} ·{" "}
                      {anexo.fase === "preparando" ? "preparando…" : (faltaNoAnexo ?? "pronto para enviar")}
                    </span>
                  </span>
                </Faixa>
              )
            )}
          </div>

          {restam !== null && (
            <p className="flex min-h-9 items-center border-b border-border-subtle px-4 py-1 text-meta text-text-secondary">
              <LinhaDeLimite restam={restam} acao="enviar" />
            </p>
          )}

          {/*
            Na coluna estreita (a thread, ou o canal numa janela pequena) o texto fica com a linha
            inteira e os botões descem. Entre eles sobravam 130px na thread e 200px no canal, e uma
            frase curta virava quatro linhas.
          */}
          <div className="flex items-end gap-1 p-2 @max-[560px]:flex-wrap">
            {onAnexar && (
              <BotaoDaCaixa
                rotulo="Anexar arquivo"
                dica={temArquivo ? "Cada mensagem leva um arquivo só" : "Anexar arquivo"}
                onClick={onAnexar}
                disabled={desabilitado || temArquivo}
              >
                <Paperclip size={20} strokeWidth={2} aria-hidden="true" />
              </BotaoDaCaixa>
            )}

            <CampoDeMensagem
              campo={campo}
              rotulo={rotulo}
              dica={rotulo}
              valor={valor}
              onMudar={onMudar}
              onCursor={onCursor}
              onSair={onSair}
              lista={lista}
              onConfirmar={enviar}
              onTecla={aoTeclar}
              realces={realces}
              desabilitado={desabilitado}
              invalido={passou}
              daCaixa
            />

            {/*
              Negrito, itálico e código ficam DEPOIS do texto, junto do emoji e do enviar: entre
              o clipe e o campo, quatro botões de 36px empurravam o cursor 170px para dentro.
            */}
            <ComposerFormatting
              desabilitado={desabilitado}
              onMarca={(marca) => campo.current && aplicarMarca(campo.current, marca)}
            />

            {/* Na coluna estreita o seletor se ancora na caixa inteira, para não cobrir o texto. */}
            <div className="relative shrink-0 @max-[560px]:static @max-[560px]:ml-auto">
              <BotaoDaCaixa
                rotulo="Emoji"
                aria-haspopup="dialog"
                aria-expanded={emojiAberto}
                onClick={() => setEmojiAberto((aberto) => !aberto)}
                disabled={desabilitado}
              >
                <Smile size={20} strokeWidth={2} aria-hidden="true" />
              </BotaoDaCaixa>

              {emojiAberto && (
                <EmojiPicker
                  side="top"
                  onPick={(emoji) => {
                    const el = campo.current;
                    if (el) trocarTrecho(el, el.selectionStart, el.selectionEnd, emoji);
                  }}
                  onClose={() => setEmojiAberto(false)}
                />
              )}
            </div>

            <BotaoDaCaixa
              rotulo="Enviar mensagem"
              dica={
                passou
                  ? "O texto passou do limite"
                  : esperandoAnexo
                    ? "O anexo ainda não está pronto"
                    : "Enviar mensagem"
              }
              onClick={enviar}
              disabled={!enviavel}
              className="send-message size-9"
            >
              <SendHorizontal size={20} strokeWidth={2} aria-hidden="true" />
            </BotaoDaCaixa>
          </div>
        </div>
      </div>
    </div>
  );
}

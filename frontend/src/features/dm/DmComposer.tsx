import { destinoDm, useCampoRascunho } from "../../store/rascunhos";
import { useEffect, useRef } from "react";
import { Paperclip, SendHorizontal, X } from "lucide-react";

import { Button } from "../../components/ui/Button";
import { Spinner } from "../../components/ui/Spinner";
import { cn } from "../../lib/cn";
import { useReservaInferior } from "../../lib/reservaInferior";
import { anexarArquivo, avisarDigitacao, enviarMensagem } from "../../live/dm";
import { formatFileSize } from "../../lib/format";
import type { DmMessageDto } from "../../ipc/dto";

/**
 * O composer da conversa direta — e a consequência de tela da **ausência de outbox**.
 *
 * `dm.send` é síncrono, com o registro já no log (§31.10). Os cinco estados de outbox
 * (`queued`, `sending`, `awaiting-confirmation`, `failed`, `dropped`) não são declarados
 * em §31.11 porque não podem ocorrer — e por isso este componente **não** os inventa:
 * não há linha "enviando", não há linha "falhou" na conversa e não há "tentar de novo".
 * Ou a promessa resolve e a mensagem é final, ou ela rejeita e nada foi escrito; o
 * segundo caso é um toast, e o texto continua no campo para a pessoa decidir.
 *
 * `desabilitado` é a única exceção de U-33 à regra de esconder-nunca-desabilitar (§15):
 * em `desynced`/`forked` o campo fica visível e morto, porque o estado é temporário e
 * espera o par (§31.13) — sumir com ele faria a conversa parecer somente-leitura.
 */
export interface DmComposerProps {
  conversationId: string;
  nomeDoPar: string;
  /** Como nomear o autor da mensagem respondida — o nome do contato vale só para o par. */
  nomeDe?: (autor: DmMessageDto["author"]) => string;
  desabilitado: boolean;
  motivo?: string;
  respondendoA?: DmMessageDto | null;
  onCancelarResposta?: () => void;
}

export function DmComposer({
  conversationId,
  nomeDoPar,
  nomeDe = (autor) => autor.displayName,
  desabilitado,
  motivo,
  respondendoA,
  onCancelarResposta,
}: DmComposerProps) {
  // A pilha de toasts sobe acima deste compositor (§6).
  const raiz = useRef<HTMLDivElement>(null);
  useReservaInferior(raiz);
  const destino = destinoDm(conversationId);
  const [texto, setTexto] = useCampoRascunho(destino, "texto");
  const [ocupado, setOcupado] = useCampoRascunho(destino, "enviando");
  /**
   * §13.7 — o blob **já está escrito** quando ele aparece aqui: `anexarArquivo` faz o
   * `blob.stage` na hora do clipe, não na hora do envio. O que este estado guarda é o
   * resultado do stage, e é ele que vai no `dm.send` — a tela nunca monta um `attachment`.
   */
  const [anexo, setAnexo] = useCampoRascunho(destino, "anexoDm");
  const [anexando, setAnexando] = useCampoRascunho(destino, "anexando");
  const digitando = useRef(false);
  const campo = useRef<HTMLTextAreaElement>(null);
  const respostaId = respondendoA?.id;
  useEffect(() => {
    if (respostaId) campo.current?.focus();
  }, [respostaId]);

  /**
   * §31.16.1 `dm.setTyping` — **o "digitando…" morre com o componente.**
   *
   * Sair da conversa com meia frase no campo deixava o pulso `on:true` de pé do outro lado
   * até o TTL de 5 s expirar (`live/dm.ts`), e o par via "está digitando…" de alguém que já
   * tinha ido embora. O TTL limitava o dano; ele não é o desligamento, é a rede de segurança
   * para quando o desligamento não chega.
   *
   * O componente é remontado por conversa (o `key` de `DmDestino`), então desmontar é
   * exatamente "saí desta conversa". `dm.setTyping` é efêmero e nunca enfileira (§31.16.1):
   * um aviso que não sai porque o par está offline não deixa resto nenhum.
   */
  useEffect(
    () => () => {
      if (!digitando.current) return;
      digitando.current = false;
      void avisarDigitacao(conversationId, false);
    },
    [conversationId],
  );

  async function escolherArquivo() {
    if (desabilitado || anexando) return;
    setAnexando(true);
    try {
      const r = await anexarArquivo(conversationId);
      if (r !== null) setAnexo(r);
    } finally {
      setAnexando(false);
    }
  }

  async function enviar() {
    const conteudo = texto.trim();
    // §31.5 — sem conteúdo e sem anexo não há mensagem; com anexo, o texto é opcional.
    // Não envia durante o staging do anexo (`anexando`) para não perder o anexo a caminho.
    if ((conteudo.length === 0 && anexo === null) || desabilitado || ocupado || anexando) return;
    setOcupado(true);
    const ok = await enviarMensagem(
      conversationId,
      conteudo,
      anexo ?? undefined,
      respondendoA?.id,
    );
    setOcupado(false);
    // O campo só esvazia quando a escrita aconteceu. Não há retentativa a oferecer, e
    // limpar antes perderia o texto de quem não tem para onde reenviá-lo.
    if (ok) {
      setTexto((atual) => atual === texto ? "" : atual);
      setAnexo(null);
      onCancelarResposta?.();
      if (digitando.current) {
        digitando.current = false;
        void avisarDigitacao(conversationId, false);
      }
    }
  }

  function aoDigitar(valor: string) {
    setTexto(valor);
    const agoraDigitando = valor.length > 0;
    if (agoraDigitando === digitando.current) return;
    digitando.current = agoraDigitando;
    void avisarDigitacao(conversationId, agoraDigitando);
  }

  return (
    <div ref={raiz} className="shrink-0 px-4 pb-4">
      {desabilitado && motivo && (
        <p className="mb-1.5 text-caption text-text-tertiary">{motivo}</p>
      )}
      {respondendoA && (
        <div className="mb-1.5 flex items-center justify-between gap-2 rounded-md border border-border-default bg-surface-elevated px-2.5 py-1.5 text-meta">
          <span className="min-w-0 flex-1 truncate text-text-secondary">
            Respondendo a <strong className="text-text-primary">{nomeDe(respondendoA.author)}</strong>:{" "}
            <span className="italic">
              {respondendoA.deleted ? "Mensagem apagada" : (respondendoA.content ?? "Anexo")}
            </span>
          </span>
          <Button
            variant="icon"
            size="sm"
            onClick={onCancelarResposta}
            aria-label="Cancelar resposta"
          >
            <X size={14} strokeWidth={2} aria-hidden="true" />
          </Button>
        </div>
      )}
      {/*
        O anexo já staged, antes do envio. Tirá-lo daqui **não** apaga os bytes do core —
        §13.5/§22.4 é quem os poda depois, como órfão de staging —, e prometer o contrário
        na tela seria a mesma mentira que A26 recusa nas mensagens.
      */}
      {anexo && (
        <div className="mb-1.5 flex items-center gap-2 rounded-md border border-border-default bg-surface-elevated px-2 py-1.5">
          <Paperclip size={14} strokeWidth={2} className="shrink-0 text-text-tertiary" aria-hidden="true" />
          <span className="min-w-0 flex-1 truncate text-meta text-text-primary">{anexo.name}</span>
          <span className="shrink-0 text-caption text-text-tertiary tabular-nums">
            {formatFileSize(anexo.sizeBytes)}
          </span>
          <Button variant="icon" size="sm" onClick={() => setAnexo(null)} aria-label="Remover anexo">
            <X size={14} strokeWidth={2} aria-hidden="true" />
          </Button>
        </div>
      )}

      <div
        className={cn(
          "composer-box flex items-end gap-1 rounded-lg border border-border-default bg-surface-elevated p-2",
          // O textarea leva `outline-none`, e a caixa não tinha estado de foco nenhum (§6):
          // a borda de destaque é a mesma do compositor do canal.
          "focus-within:border-accent-default focus-within:ring-2 focus-within:ring-accent-muted-bg",
          desabilitado && "opacity-60",
        )}
      >
        {/*
          §13.3/§13.7 — o clipe abre a caixa do main e o `blob.stage` escreve os bytes ANTES
          de existir mensagem nenhuma. Num disco lento isso demora, e o botão apagado sem
          mais nada é a definição de botão morto: o giro diz que a máquina está trabalhando,
          que é o mínimo que §20.3 pede de uma operação com duração.
        */}
        <Button
          variant="icon"
          size="md"
          onClick={() => void escolherArquivo()}
          disabled={desabilitado || ocupado || anexando}
          aria-label="Anexar arquivo"
          aria-busy={anexando}
        >
          {anexando ? (
            <Spinner />
          ) : (
            <Paperclip size={20} strokeWidth={2} aria-hidden="true" />
          )}
        </Button>
        <textarea
          ref={campo}
          value={texto}
          onChange={(e) => aoDigitar(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Escape" && respondendoA && onCancelarResposta) {
              e.preventDefault();
              onCancelarResposta();
              return;
            }
            if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              void enviar();
            }
          }}
          disabled={desabilitado}
          rows={1}
          placeholder={`Mensagem para ${nomeDoPar}`}
          aria-label={`Mensagem para ${nomeDoPar}`}
          className={cn(
            "composer-input min-w-0 flex-1 px-2 py-2 resize-none bg-transparent text-body text-text-primary",
            "placeholder:text-text-tertiary focus:outline-none disabled:cursor-not-allowed",
          )}
        />
        <Button
          variant="icon"
          size="md"
          onClick={() => void enviar()}
          // Enviar durante o staging mandaria a mensagem SEM o anexo que está a caminho:
          // `anexo` só existe depois que o `blob.stage` resolve.
          disabled={
            desabilitado || (texto.trim().length === 0 && anexo === null) || ocupado || anexando
          }
          aria-label="Enviar"
          className="send-message"
        >
          <SendHorizontal size={20} strokeWidth={2} aria-hidden="true" />
        </Button>
      </div>
    </div>
  );
}

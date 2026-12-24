import { destinoDm, useCampoRascunho } from "../../store/rascunhos";
import { useEffect, useRef } from "react";
import { avisarDigitacao, enviarMensagem } from "../../live/dm";
import { textoSemMarcacao } from "../../live/markdown";
import type { DmMessageDto } from "../../ipc/dto";
import { useDmStore } from "../../store/dmStore";
import { useIdentityStore } from "../../store/identityStore";
import { CaixaDeMensagem } from "../channel/CaixaDeMensagem";
import { useAttachmentStaging } from "../channel/composerAttachment";
import { conteudoDaMensagem } from "../channel/edicaoDoCampo";
import { TEXTO_MENSAGEM_APAGADA } from "../channel/citacao";

/** §31.8 — o aviso vale 5 s do outro lado, e o núcleo aceita um a cada 2 s. */
const RENOVAR_DIGITANDO_MS = 2_500;

/**
 * O composer da conversa direta: a `CaixaDeMensagem` do canal, com a consequência de tela da
 * **ausência de outbox**. Menção não existe aqui (U-33).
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
  const destino = destinoDm(conversationId);
  const [texto, setTexto] = useCampoRascunho(destino, "texto");
  const [ocupado, setOcupado] = useCampoRascunho(destino, "enviando");
  const [, setResposta] = useCampoRascunho(destino, "respostaDm");
  const { anexo, anexar, limpar: limparAnexo, limparEnviado } = useAttachmentStaging(conversationId, destino);
  // §13.7 — vai no `dm.send` o que o `blob.stage` devolveu; a tela nunca monta um `attachment`.
  const guardado = anexo?.fase === "pronto" ? anexo.guardado : undefined;
  /** Quando saiu o último "digitando…"; 0 quando o par não está vendo nenhum. */
  const avisadoEm = useRef(0);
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
      if (avisadoEm.current === 0) return;
      avisadoEm.current = 0;
      void avisarDigitacao(conversationId, false);
    },
    [conversationId],
  );

  const conteudo = conteudoDaMensagem(texto);

  async function enviar() {
    setOcupado(true);
    const ok = await enviarMensagem(conversationId, conteudo, guardado, respondendoA?.id);
    setOcupado(false);
    // O campo só esvazia quando a escrita aconteceu. Não há retentativa a oferecer, e
    // limpar antes perderia o texto de quem não tem para onde reenviá-lo.
    if (ok) {
      // Sai só o que foi: texto, arquivo ou resposta trocados enquanto ela ia são da próxima.
      setTexto((atual) => (atual === texto ? "" : atual));
      limparEnviado(anexo);
      setResposta((atual) => (atual === respostaId ? null : atual));
      avisarQueParou();
    }
  }

  function avisarQueParou() {
    if (avisadoEm.current === 0) return;
    avisadoEm.current = 0;
    void avisarDigitacao(conversationId, false);
  }

  function aoDigitar(valor: string) {
    setTexto(valor);
    if (valor === "") return avisarQueParou();
    const agora = Date.now();
    if (agora - avisadoEm.current < RENOVAR_DIGITANDO_MS) return;
    avisadoEm.current = agora;
    void avisarDigitacao(conversationId, true);
  }

  function minhaUltima() {
    const eu = useIdentityStore.getState().identity?.publicKey.toLowerCase();
    const ultima = useDmStore
      .getState()
      .porConversa[conversationId]?.mensagens.findLast(
        (m) => m.author.key.toLowerCase() === eu && !m.deleted && m.content !== null,
      );
    return ultima && `msg-${ultima.id}`;
  }

  return (
    <CaixaDeMensagem
      campo={campo}
      rotulo={`Mensagem para ${nomeDoPar}`}
      valor={texto}
      onMudar={aoDigitar}
      minhaUltima={minhaUltima}
      onEnviar={() => void enviar()}
      // §31.7.5 — o texto é obrigatório (1–4000), com ou sem anexo, como no canal. O `dm.send` não
      // confere: responde que escreveu, o `dmFold` recusa dos dois lados e o arquivo some calado.
      podeEnviar={conteudo !== "" && !ocupado}
      faltaNoAnexo={conteudo === "" ? "escreva algo para enviar" : undefined}
      desabilitado={desabilitado}
      resposta={
        respondendoA && {
          nome: nomeDe(respondendoA.author),
          trecho: respondendoA.deleted ? (
            <em>{TEXTO_MENSAGEM_APAGADA}</em>
          ) : (
            textoSemMarcacao(respondendoA.content ?? "").slice(0, 200)
          ),
        }
      }
      onCancelarResposta={onCancelarResposta}
      anexo={anexo}
      onAnexar={() => void anexar()}
      onRemoverAnexo={limparAnexo}
    >
      {desabilitado && motivo && (
        <p className="mb-1.5 text-caption text-text-tertiary">{motivo}</p>
      )}
    </CaixaDeMensagem>
  );
}

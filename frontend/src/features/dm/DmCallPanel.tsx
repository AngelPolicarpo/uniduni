import { Phone, PhoneOff } from "lucide-react";

import { Tooltip } from "../../components/ui/Tooltip";
import { cn } from "../../lib/cn";
import { DicaDoNome, DmPeerLabel } from "./DmPeerLabel";
import { rotuloDoPainelDeChamada } from "./dmRegras";
import { abrirConversa } from "../../live/dm";
import { desligar } from "../../live/dmVoz";
import { useDmCallStore } from "../../store/dmCallStore";
import { useDmStore } from "../../store/dmStore";
import { useUiStore } from "../../store/uiStore";

/**
 * §31.15 / U-33 (emenda de 2026-09-05) — **a chamada de DM que sobrevive à navegação.**
 *
 * É o análogo do `VoicePanel` de §9 2.3.1, no mesmo slot acima da barra de usuário, e ele
 * fecha o buraco que a conversa direta tinha: atender e desligar só existiam no cabeçalho da
 * conversa, sob a guarda `chamadaId === conversa.conversationId`. Consequência, medida no
 * código: uma chamada que chegasse com o app noutra conversa — ou numa comunidade — não
 * tinha superfície nenhuma. Ela nem podia ser recusada, e ainda impedia iniciar outra, com
 * "Você já está numa chamada" (§15.4) para uma chamada que ninguém via.
 *
 * **O que ele não traz**, e cada ausência é uma linha da tabela de remoções de §31.15: não
 * há roster (numa dupla ele é a conversa), não há ocupação, não há fila e não há revogação.
 * Câmera e tela também não estão aqui — elas produzem imagem, e a imagem mora no
 * `DmVideoPanel`, dentro da conversa. É por isso que atender **leva** para a conversa: uma
 * chamada atendida sem as suas imagens e sem o seu mudo seria a metade que a pessoa não
 * pediu. Atender em si mora no cartão de chamada recebida (emenda de 2026-09-13), e este
 * painel só existe de `chamando` em diante.
 *
 * Não coexiste com o `VoicePanel`: §15.4 diz "voz é uma só", e a store guarda uma conversa.
 */
export function DmCallPanel({ className }: { className?: string }) {
  const conversationId = useDmCallStore((s) => s.conversationId);
  const estado = useDmCallStore((s) => s.estado);
  const estadoDoPar = useDmCallStore((s) => s.estadoDoPar);
  const falha = useDmCallStore((s) => s.falha);
  const erroDeMicrofone = useDmCallStore((s) => s.erroDeMicrofone);
  const conversas = useDmStore((s) => s.conversas);
  const ativa = useDmStore((s) => s.ativa);
  const destino = useUiStore((s) => s.destino);
  const abrirDm = useUiStore((s) => s.abrirDm);

  if (conversationId === null) return null;

  // Emenda de 2026-09-13 — a chamada que CHEGA tem o cartão próprio (`DmChamadaRecebida`),
  // em qualquer tela e breakpoint. Repetir "Atender/Recusar" aqui, 300px abaixo dele, seria
  // o mesmo par de botões duas vezes; este painel volta quando a chamada existe de fato.
  if (estado === "recebendo") return null;

  const rotulo = rotuloDoPainelDeChamada(estado, estadoDoPar, falha);
  if (rotulo === null) return null;

  // A conversa aberta já tem a barra da chamada, com mais do que isto: repetir o desligar na
  // coluna do lado seria o mesmo botão duas vezes.
  const conversa = conversas.find((c) => c.conversationId === conversationId);
  const naTela = destino === "dm" && ativa === conversationId && conversa !== undefined;
  if (naTela) return null;

  function irParaAConversa(): void {
    if (conversationId === null) return;
    abrirDm();
    useUiStore.getState().setMobilePane("content");
    void abrirConversa(conversationId);
  }

  const situacao = (
    <span className="flex items-center gap-1 text-meta text-text-secondary">
      <Phone
        size={12}
        strokeWidth={2}
        aria-hidden="true"
        className={cn(
          "shrink-0",
          falha !== null
            ? "text-conn-failed"
            : rotulo === "Em chamada"
              ? "text-conn-ok"
              : "text-conn-reconnecting motion-safe:animate-conn-pulse",
        )}
      />
      {rotulo}
    </span>
  );

  return (
    <div
      role="group"
      aria-label="Chamada em curso"
      className={cn(
        "flex shrink-0 flex-col gap-2 border-t border-border-subtle bg-surface-sidebar p-2",
        className,
      )}
    >
      {/* O estado muda sozinho e precisa ser anunciado: dentro do botão, leitor de tela não o lê. */}
      <p role="status" className="sr-only">
        {rotulo}
      </p>
      <div className="flex items-center gap-1">
        {conversa ? (
          <DicaDoNome
            peer={conversa.peer}
            conversationId={conversa.conversationId}
            side="top"
            className="min-w-0 flex-1"
          >
            <button
              type="button"
              onClick={irParaAConversa}
              className="flex w-full min-w-0 rounded-md p-1 text-left hover:bg-surface-primary"
            >
              <span className="sr-only">Voltar para a conversa com</span>{" "}
              <DmPeerLabel
                peer={conversa.peer}
                conversationId={conversa.conversationId}
                layout="stacked"
                className="flex-1"
                subtitulo={situacao}
              />
            </button>
          </DicaDoNome>
        ) : (
          // A conversa saiu da lista (esquecida noutro caminho) e a chamada ficou: o painel
          // continua sendo a única saída dela, e some com um nome a menos, nunca com o botão.
          <div className="min-w-0 flex-1 p-1">
            <p className="truncate text-body-emphasis text-text-primary">Conversa direta</p>
            {situacao}
          </div>
        )}
        <Tooltip label="Desligar" side="top">
          <button
            type="button"
            onClick={() => void desligar()}
            aria-label="Desligar"
            className={cn(
              "grid size-11 shrink-0 place-items-center rounded-md tablet:size-8",
              "text-feedback-danger transition-colors duration-(--duration-fast) ease-out",
              "hover:bg-feedback-danger/15",
            )}
          >
            <PhoneOff size={18} strokeWidth={2} aria-hidden="true" />
          </button>
        </Tooltip>
      </div>
      {/* Como no painel da comunidade: sem isto a pessoa fala para ninguém sem saber (§17.2,
          emenda de 2026-12-11). */}
      {erroDeMicrofone !== null && (
        <p role="status" className="px-1 text-meta text-feedback-warning">
          {erroDeMicrofone}{" "}
          <button
            type="button"
            onClick={() => useUiStore.getState().openAccountSettings("devices")}
            className="underline underline-offset-2 hover:text-text-primary"
          >
            Escolher microfone
          </button>
        </p>
      )}
    </div>
  );
}

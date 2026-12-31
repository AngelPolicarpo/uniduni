import { useLayoutEffect, useRef, useState } from "react";
import { MessageCircle, SendHorizontal, Users } from "lucide-react";
import { Avatar } from "../../components/ui/Avatar";
import { Button } from "../../components/ui/Button";
import { SlidePanel } from "../../components/ui/SlidePanel";
import { Tooltip } from "../../components/ui/Tooltip";
import { cn } from "../../lib/cn";
import { rotuloOuChave, useFindMember, useHasChannelPermission } from "../../store/communityStore";
import { TAMANHO_CHAT, usePlateiaStore } from "../../store/plateiaStore";
import { useVoiceStore } from "../../store/voiceStore";
import { ComandosDaFila, ListaDaFila } from "./FilaKaraoke";
import type { AcoesPalco } from "./PalcoKaraoke";
import { NomeDeMembro } from "../members/NomeDeMembro";
import { useRolagemDaConversa } from "../mensagens/useRolagemDaConversa";
import { VoiceTile } from "./VoiceTile";

const abas = { fila: "Fila do karaokê", pessoas: "Participantes", chat: "Chat do karaokê" };
export type AbaPalco = keyof typeof abas;

export function CabecalhoKaraoke({ communityId, painel, alternar }: {
  communityId: string;
  painel: AbaPalco | null;
  alternar: (a: AbaPalco) => void;
}) {
  const pessoas = useVoiceStore(s => s.participants);
  const encontrar = useFindMember();
  const novas = usePlateiaStore(s => s.naoLidas);
  return (
    <div className="ml-auto flex shrink-0 items-center @min-[410px]:gap-1">
      <Tooltip label="Participantes" side="bottom">
        <button type="button" aria-label={`Participantes do karaokê (${pessoas.length})`} aria-expanded={painel === "pessoas"}
          onClick={() => alternar("pessoas")} className={cn("flex h-8 items-center gap-2 rounded-md px-2 text-meta font-semibold hover:bg-surface-elevated",
            painel === "pessoas" ? "bg-accent-muted-bg text-accent-readable" : "text-text-secondary")}>
          <span className="hidden -space-x-1.5 @min-[630px]:flex">
            {pessoas.slice(0, 3).map(({ identityId: id }) => {
              const m = encontrar(communityId, id);
              return <Avatar key={id} size="sm" name={rotuloOuChave(m, id)} color={m?.avatarColor ?? "role-neutral"}
                rgb={m?.avatarRgb} imageId={m?.avatarImageId} className="rounded-full ring-2 ring-surface-primary" />;
            })}
          </span>
          <Users size={16} aria-hidden="true" className="@min-[630px]:hidden" />
          <span className="hidden @min-[370px]:inline">{pessoas.length}</span>
        </button>
      </Tooltip>
      <Tooltip label={abas.chat} side="bottom">
        <Button variant="icon" size="sm" aria-label={abas.chat} aria-expanded={painel === "chat"}
          aria-description={novas ? `${novas} novas mensagens` : undefined}
          className={cn("relative", painel === "chat" && "bg-accent-muted-bg! text-accent-readable!")} onClick={() => alternar("chat")}>
          <MessageCircle size={18} aria-hidden="true" />
          {novas > 0 && <span className="absolute top-0 right-0 size-2 rounded-full bg-accent-readable ring-2 ring-surface-primary" />}
        </Button>
      </Tooltip>
    </div>
  );
}

function ChatDaPlateia({ comunidade, canal, localId }: { comunidade: string; canal: string; localId: string }) {
  const mensagens = usePlateiaStore(s => s.chat);
  const enviar = usePlateiaStore(s => s.enviar);
  const ler = usePlateiaStore(s => s.ler);
  const podeEnviar = useHasChannelPermission(comunidade, canal, "send_messages");
  const encontrar = useFindMember();
  const texto = usePlateiaStore(s => s.rascunho);
  const escrever = usePlateiaStore(s => s.escrever);
  const [erro, avisar] = useState<string | null>(null);
  const caixa = useRef<HTMLInputElement>(null);
  const ultima = mensagens.at(-1);
  const { lista, conteudo, noFim, aoRolar } = useRolagemDaConversa({
    conversa: canal,
    enviada: ultima?.autor === localId ? String(ultima.id) : undefined,
  });
  useLayoutEffect(() => { caixa.current?.focus({ preventScroll: true }); }, []);
  useLayoutEffect(() => { if (noFim.current) ler(); }, [mensagens, noFim, ler]);
  return (
    <>
      <div role="log" aria-label="Mensagens do karaokê" ref={lista} className="flex min-h-0 flex-1 flex-col overflow-y-auto"
        onScroll={() => {
          aoRolar();
          if (noFim.current) ler();
        }}>
        <div ref={conteudo} className={cn("mt-auto shrink-0 p-4", !mensagens.length && "mb-auto")}>
          {!mensagens.length ? (
            <div className="mx-auto flex max-w-56 flex-col items-center gap-2 text-center">
              <MessageCircle size={28} className="mb-1 text-text-tertiary" />
              <span className="text-body-emphasis">Converse com a plateia</span>
            </div>
          ) : <ol className="flex flex-col gap-4">
            {mensagens.map(item => {
              const m = encontrar(comunidade, item.autor);
              const nome = rotuloOuChave(m, item.autor);
              return (
                <li key={item.id} data-mensagem={item.id} className="flex gap-2.5">
                  <Avatar name={nome} size="md" color={m?.avatarColor ?? "role-neutral"} rgb={m?.avatarRgb} imageId={m?.avatarImageId} />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-baseline gap-2">
                      <NomeDeMembro communityId={comunidade} identityId={item.autor} className="text-body-emphasis" />
                      <time className="shrink-0 text-meta text-text-tertiary">{new Date(item.hora).toLocaleTimeString("pt-BR", { hour:"2-digit", minute:"2-digit" })}</time>
                    </div>
                    <p dir="auto" className="mt-0.5 select-text text-body wrap-anywhere text-text-primary">{item.texto}</p>
                  </div>
                </li>
              );
            })}
          </ol>}
        </div>
      </div>
      {erro && <p className="px-3 text-meta text-feedback-warning" role="alert">{erro}</p>}
      {podeEnviar && <div className="flex h-16 shrink-0 items-center border-t border-border-subtle px-3">
        <form className="flex h-10 w-full items-center rounded-md border border-border-default bg-surface-primary px-1 focus-within:border-accent-default"
        onSubmit={e => {
          e.preventDefault();
          if (!texto.trim()) return;
          const problema = enviar("chat", texto);
          avisar(problema);
          if (!problema) escrever("");
          caixa.current?.focus();
        }}>
        <input aria-label="Mensagem no karaokê" placeholder="Conversar no karaokê" ref={caixa} maxLength={TAMANHO_CHAT}
          className="min-w-0 flex-1 px-2 text-body outline-none! placeholder:text-text-tertiary"
          value={texto} onChange={e => { escrever(e.target.value); avisar(null); }} />
        <Button type="submit" variant="icon" size="sm" aria-label="Enviar no karaokê" disabled={!texto.trim()}>
          <SendHorizontal size={17} />
        </Button>
      </form></div>}
    </>
  );
}

export function PainelKaraoke({ aba, fechar, podeModerar, duracao, communityId, localId, canal, ...gestos }: AcoesPalco & {
  aba: AbaPalco; fechar: () => void; podeModerar: boolean; duracao: number; communityId: string; localId: string; canal: string;
}) {
  const pessoas = useVoiceStore(s => s.participants);
  const fila = useVoiceStore(s => s.fila);
  const atual = fila?.turn?.keyHex;
  const noPalco = pessoas.find(p => p.identityId === atual);
  const plateia = pessoas.filter(p => p !== noPalco);
  const tituloGrupo = "px-2 pb-2 text-caption tracking-[0.08em] text-text-tertiary uppercase";
  const linha = (p: typeof pessoas[number]) => <VoiceTile key={p.identityId} participant={p} emLista
    communityId={communityId} isLocal={localId === p.identityId} {...gestos} />;
  const acao = aba === "fila" && podeModerar && fila ? <ComandosDaFila fila={fila} /> : null;
  return (
    <SlidePanel title={abas[aba]} onClose={fechar} headerAction={acao} width={aba === "chat" ? 320 : 280}>
      {aba === "chat" ? <ChatDaPlateia comunidade={communityId} canal={canal} localId={localId} />
        : aba === "fila" ? <ListaDaFila {...{ communityId, localId, podeModerar, fila, duracao }} />
        : <div className="min-h-0 flex-1 space-y-5 overflow-auto px-2 py-4">
            {noPalco && <section>
              <h3 className={tituloGrupo}>No palco</h3>
              <ul>{linha(noPalco)}</ul>
            </section>}
            {!!plateia.length && <section>
              <h3 className={tituloGrupo}>Plateia — {plateia.length}</h3>
              <ul className="space-y-0.5">{plateia.map(linha)}</ul>
            </section>}
          </div>}
    </SlidePanel>
  );
}

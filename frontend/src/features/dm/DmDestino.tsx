import { useEffect } from "react";
import { MessageCircleMore, MessageSquareText, Sparkle, Star, ShieldBan, UserPlus } from "lucide-react";
import { DmPeerLabel } from "./DmPeerLabel";
import { nomeDoContato } from "./dmRegras";
import { abrirLista } from "./agenda";
import { useSettingsStore } from "../../store/settingsStore";
import { useJoinedCommunities } from "../../store/communityStore";

import { Button } from "../../components/ui/Button";
import { cn } from "../../lib/cn";
import { DmConversationView } from "./DmConversationView";
import { Notas } from "./Notas";
import { DmNovaConversaModal } from "./DmDialogs";
import {
  abrirConversa,
  abrirConversaCom,
  desbloquearConversa,
  reabrirUltimaConversa,
  sincronizarConversas,
  sincronizarPrefsDm,
} from "../../live/dm";
import { useDeeplinks } from "../../live/deeplink";
import { selecionarConversas, selecionarPedidos, useDmStore } from "../../store/dmStore";
import { useUiStore } from "../../store/uiStore";

function ListaEspecial({ bloqueios }: { bloqueios: boolean }) {
  const conversas = useDmStore(s => s.conversas);
  const comum = useDmStore(s => s.emComum);
  const nomes = useSettingsStore(s => s.dmNomeDoContato);
  const itens = useSettingsStore(s => s.dmAgenda.itens);
  const contatos = selecionarConversas(conversas).filter(c => bloqueios ? c.state === "blocked" :
    c.state !== "blocked" && itens[c.conversationId]?.favorito);
  const Icone = bloqueios ? ShieldBan : Star;
  return <div className="m-auto flex w-full max-w-md flex-col items-center py-10 text-center">
    <span className={cn("mb-5 grid size-16 place-items-center rounded-2xl border",
      bloqueios ? "border-border-default bg-surface-elevated text-text-secondary" : "border-role-gold/25 bg-role-gold/10 text-role-gold")}>
      <Icone size={30} strokeWidth={1.7}/>
    </span>
    <h2 className="text-heading-1 text-text-primary">{bloqueios ? "Contatos bloqueados" : "Seus favoritos"}</h2>
    <p className="mt-2 max-w-sm text-body text-balance text-text-secondary">
      {bloqueios ? contatos.length ? "Esquecer a conversa mantém o bloqueio. Desbloqueie para voltar a trocar mensagens e chamadas." :
        "Você não tem contatos bloqueados." : contatos.length ? "Escolha uma conversa na lista. Remover um favorito mantém a conversa e a categoria." :
        "Abra o menu de um contato e escolha “Favoritar contato” para encontrá-lo aqui."}
    </p>
    {bloqueios && contatos.length > 0 && <ul className="mt-6 w-full divide-y divide-border-subtle rounded-xl border border-border-default bg-surface-sidebar">
      {contatos.map(({conversationId: id, peer}) => <li key={id} className="flex items-center gap-3 p-3">
        <DmPeerLabel conversationId={id} peer={peer} layout="stacked" className="flex-1 text-left" />
        <Button variant="secondary" size="sm" aria-label={"Desbloquear " + nomeDoContato(peer, nomes[id], comum[peer.key])}
          onClick={() => void desbloquearConversa(id)}>Desbloquear</Button>
      </li>)}
    </ul>}
    <Button className="mt-5" variant="ghost" onClick={() => abrirLista("todas")}>Ver todas as conversas</Button>
  </div>;
}

/**
 * O destino da conversa direta — a proposta declarada de **B63(a)**, e nada além dela.
 *
 * B63(a) é decisão do operador e continua aberta: nem §31 nem `frontend.md` dizem se a
 * DM é entrada no rail, visão de topo separada ou parte do hub. A proposta escrita lá é
 * "entrada no topo do rail, que troca a sidebar pela lista de conversas e o painel
 * principal pela conversa — reusa o `AppShell` sem layout novo", e é o que está aqui.
 * Trocar de forma depois é trocar de lugar de montagem, não de componente: a lista e a
 * conversa não sabem onde estão.
 *
 * **A lista não é montada aqui.** Ela ocupa o slot de 240px da coluna da esquerda do
 * shell, ao lado do rail, porque divide a largura com a barra de usuário e a chamada em curso,
 * que ficam embaixo dela (§8, 1.1). Quem oferece o ato de abrir conversa são as
 * duas colunas, e por isso o modal é estado de sessão (`uiStore`) e não deste componente;
 * o deep link `u/` (B64) o abre pelo mesmo caminho.
 */
export function DmDestino({ className, inerte = false }: { className?: string; inerte?: boolean }) {
  const conversas = useDmStore((s) => s.conversas);
  const ativaId = useDmStore((s) => s.ativa);
  const notas = useDmStore((s) => s.notasAbertas);
  const mobilePane = useUiStore((s) => s.mobilePane);
  const setMobilePane = useUiStore((s) => s.setMobilePane);
  const nova = useUiStore((s) => s.dmNovaConversa);
  const abrirNova = useUiStore((s) => s.abrirNovaConversa);
  const fecharNovaModal = useUiStore((s) => s.fecharNovaConversa);

  // B64 — o link `u/` posiciona nesta tela com a chave preenchida (§3.5 regra 3: sem ação).
  const contato = useDeeplinks((s) => s.contato);
  const fecharContato = useDeeplinks((s) => s.fecharContato);
  useEffect(() => {
    if (contato !== null) abrirNova();
  }, [contato, abrirNova]);
  const fecharNova = () => {
    fecharNovaModal();
    fecharContato();
  };

  useEffect(() => {
    void sincronizarConversas();
    void sincronizarPrefsDm();
  }, []);

  // Fora daqui nenhuma conversa está na tela. Voltar reabre a que estava.
  useEffect(() => {
    void reabrirUltimaConversa();
    return () => useDmStore.getState().setAtiva(null);
  }, []);

  const ativa = conversas.find((c) => c.conversationId === ativaId);
  const conteudoEmFoco = mobilePane === "content";
  // "Não há o que escolher" e "há, e nenhuma está aberta" são estados diferentes, e o
  // painel dizia a frase do segundo nos dois. Pedir para escolher numa tela sem nenhuma
  // conversa é apontar para uma lista vazia; o que falta ali é o primeiro passo.
  const lista = useDmStore((s) => s.lista);
  const filtro = useDmStore(s => s.filtro);
  const temSalas = useJoinedCommunities().some(c => c.room);
  const semNenhuma =
    lista === "pronta" &&
    !temSalas && !selecionarConversas(conversas).some(c => c.state !== "blocked") &&
    selecionarPedidos(conversas).length === 0;

  return (
    <div inert={inerte} className={cn("flex min-h-0 min-w-0 flex-1", className)}>
      <DmNovaConversaModal
        key={contato?.peerKey ?? "manual"}
        open={nova}
        onClose={fecharNova}
        chaveInicial={contato?.peerKey ?? null}
        // Já na lista? Abre a que existe. `dm.open` é derivado (§31.2 regra 1) e seria
        // idempotente em `accepted`/`pending-out`, mas em `blocked` recusa e em
        // `pending-in` **aceita** — ver `DmNovaConversaModal`.
        onAbrir={(peerKey, jaExiste) => {
          useUiStore.getState().abrirDm("content");
          void (jaExiste !== null ? abrirConversa(jaExiste) : abrirConversaCom(peerKey));
        }}
      />

      {notas ? (
        <Notas onBack={() => setMobilePane("channels")} className={cn(!conteudoEmFoco && "hidden tablet:flex")} />
      ) : ativa ? (
        <DmConversationView
          // Trocar de conversa remonta a área: o rascunho do composer é daquela conversa
          // e não pode vazar para a próxima — o mesmo argumento do `key` do `ChannelView`.
          key={ativa.conversationId}
          conversa={ativa}
          inerte={inerte}
          onBack={() => setMobilePane("channels")}
          className={cn(!conteudoEmFoco && "hidden tablet:flex")}
        />
      ) : (
        <div
          className={cn(
            "flex min-w-0 flex-1 overflow-y-auto bg-surface-primary px-6",
            !conteudoEmFoco && "hidden tablet:flex",
          )}
        >
          {filtro !== "todas" ? <ListaEspecial bloqueios={filtro === "bloqueadas"}/> :
          <div className="empty-conversation m-auto flex w-full max-w-md flex-col items-center py-8 text-center">
            <div aria-hidden="true" className="relative mb-5 h-24 w-36">
              <span className="absolute top-2 left-5 grid size-16 -rotate-12 place-items-center rounded-2xl border border-accent-readable/25 bg-surface-elevated text-accent-readable shadow-sm">
                <MessageSquareText size={32} strokeWidth={1.75} />
              </span>
              <span className="absolute right-5 bottom-2 grid size-16 rotate-12 place-items-center rounded-2xl border border-border-strong bg-accent-default text-text-on-accent shadow-md">
                <MessageCircleMore size={34} strokeWidth={1.75} />
              </span>
              <Sparkle size={17} className="absolute top-0 right-4 text-accent-readable" />
              <Sparkle size={11} className="absolute bottom-2 left-4 text-accent-readable" />
            </div>
            <h2 className="text-heading-1 text-balance text-text-primary">
              {semNenhuma ? "Comece uma conversa direta" : "Escolha uma conversa"}
            </h2>
            <Button
              className="mt-5"
              variant={semNenhuma ? "primary" : "secondary"}
              leadingIcon={<UserPlus size={16} aria-hidden="true" />}
              onClick={abrirNova}
            >
              Nova conversa
            </Button>
          </div>}
        </div>
      )}
    </div>
  );
}

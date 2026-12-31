import { useEffect, useState } from "react";
import { ChevronLeft, Crown, Link, LockKeyhole, MessageSquare, MessageSquareOff, Mic, MicOff, Phone, UserMinus, UsersRound, type LucideIcon } from "lucide-react";
import { Avatar } from "../../components/ui/Avatar";
import { Button } from "../../components/ui/Button";
import { AcoesDoModal, Modal } from "../../components/ui/Modal";
import { Tooltip } from "../../components/ui/Tooltip";
import { cn } from "../../lib/cn";
import type { Channel, Community, Member } from "../../domain/types";
import { api } from "../../ipc/api";
import { sincronizarComunidade, sincronizarComunidades, sincronizarMembros } from "../../live/sincronizacao";
import { useCommunityStore } from "../../store/communityStore";
import { FerramentasDoCanal } from "../channel/ChannelHeader";
import { useVoiceStore } from "../../store/voiceStore";
import { abrirLista, idSala, removerDaAgenda } from "./agenda";
import { erroDaSala, ligarSala, useVozDaSala } from "./salaPrivada";
import { ConviteSala } from "./Salas";

function Acao({ nome, icone: Icone, fazer, perigo, ativa, pendente }: {
  nome: string; icone: LucideIcon; fazer: () => void; perigo?: boolean; ativa?: boolean; pendente?: boolean;
}) {
  return <Tooltip label={nome} side="bottom">
    <button type="button" aria-label={nome} disabled={pendente} onClick={fazer}
      className={cn("grid size-9 shrink-0 place-items-center rounded-lg text-text-secondary transition-colors hover:bg-surface-elevated hover:text-text-primary disabled:opacity-50",
        perigo && "hover:bg-feedback-danger/10 hover:text-feedback-danger",
        ativa && "bg-feedback-danger/10 text-feedback-danger hover:bg-feedback-danger/20")}>
      <Icone size={18} />
    </button>
  </Tooltip>;
}

type AcaoSala = NonNullable<Parameters<typeof api.communityUpdate>[0]["roomAction"]>;
type Confirmacao = { tipo: "transfer" | "kick"; pessoa: Member } | { tipo: "sair" | "encerrar"; pessoa?: never };
type Convite = { code: string; invitePublicKey: string };

function Participantes({ sala, fechar }: { sala: Community; fechar: () => void }) {
  const eu = useCommunityStore(s => s.remote.euId);
  const membros = useCommunityStore(s => s.remote.membersByCommunity[sala.id]);
  const [pendente, esperar] = useState(false);
  const [erro, falhou] = useState("");
  const [convite, exibir] = useState<Convite | null>(null);
  const [confirmacao, confirmar] = useState<Confirmacao | null>(null);
  const communityId = sala.id;
  const { leader, mutedText, mutedVoice } = sala.room!;
  const lider = eu === leader;
  useEffect(() => { void sincronizarMembros(communityId); }, [communityId]);
  async function executar(f: () => Promise<void>) {
    if (pendente) return;
    esperar(true); falhou("");
    try { await f(); }
    catch (e) { falhou(erroDaSala(e)); }
    finally { esperar(false); }
  }
  const atualizar = async () => {
    await sincronizarComunidades();
    await Promise.all([sincronizarComunidade(communityId), sincronizarMembros(communityId)]);
  };
  const moderar = async (pessoa: Member, roomAction: AcaoSala | "kick") => {
    const targetKey = pessoa.identityId;
    if (roomAction === "kick") await api.modKick({ communityId, targetKey });
    else await api.communityUpdate({ communityId, roomTarget: targetKey, roomAction });
    await atualizar();
    confirmar(null);
  };
  const convidar = () => executar(async () => {
    const { items } = await api.invites(communityId);
    const valido = items.find(i => i.code && i.createdBy.key === eu && !i.revokedAt &&
      (!i.expiresAt || i.expiresAt > Date.now()) && (!i.maxUses || i.uses < i.maxUses));
    exibir(valido?.code ? { code: valido.code, invitePublicKey: valido.invitePublicKey }
      : await api.inviteCreate({ communityId, maxUses: Math.max(1, 10 - sala.memberCount) }));
  });
  const aplicar = () => executar(async () => {
    if (!confirmacao) return;
    if (confirmacao.pessoa) return moderar(confirmacao.pessoa, confirmacao.tipo);
    if (confirmacao.tipo === "encerrar") await api.communityEnd({ communityId });
    else await api.communityLeave(communityId);
    removerDaAgenda(idSala(communityId));
    fechar();
    abrirLista("todas");
    await sincronizarComunidades();
  });
  function voltar() { exibir(null); confirmar(null); falhou(""); }
  const textos = {
    kick: ["Expulsar participante?", "Expulsar", "Essa pessoa perde o acesso a novas mensagens e chamadas da sala."],
    transfer: ["Transferir liderança?", "Transferir liderança", "Essa pessoa poderá moderar a sala e convidar participantes. Seus convites atuais perderão a validade e você passará a ser participante."],
    encerrar: ["Encerrar sala?", "Encerrar sala", "Todos perderão o acesso a novas mensagens e chamadas. Para manter a sala aberta ao sair, transfira a liderança primeiro."],
    sair: ["Sair da sala?", "Sair da sala", "Você precisará de outro convite para voltar."],
  } as const;
  return <Modal open title={confirmacao ? textos[confirmacao.tipo][0] : convite ? "Convidar para a sala" : "Participantes da sala"}
    guardClose={() => !pendente || (!convite && !confirmacao)} onClose={convite || confirmacao ? voltar : fechar}>
    <div className="mb-4 flex items-center gap-3 rounded-xl border border-border-subtle bg-surface-app p-3">
      <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-accent-muted-bg text-accent-readable"><UsersRound size={21}/></span>
      <div className="min-w-0 flex-1">
        <p className="truncate text-body-emphasis text-text-primary">{sala.name}</p>
        <p className="mt-0.5 flex items-center gap-1 text-caption text-text-secondary"><LockKeyhole size={12}/> Sala privada · {sala.memberCount} de 10</p>
      </div>
      {lider && !convite && !confirmacao && <Button size="sm" disabled={pendente || sala.memberCount >= 10} onClick={convidar}
        leadingIcon={<Link size={15} />}>{sala.memberCount >= 10 ? "Sala cheia" : "Convidar"}</Button>}
    </div>
    {confirmacao ? <>
      {confirmacao.pessoa && <p className="mb-2 break-words text-body-emphasis text-text-primary">{confirmacao.pessoa.displayName} · {confirmacao.pessoa.handle}</p>}
      <p className="text-body text-text-secondary">{textos[confirmacao.tipo][2]}</p>
      <AcoesDoModal className="mt-6">
        <Button variant="ghost" disabled={pendente} onClick={voltar}>Cancelar</Button>
        <Button variant={confirmacao.tipo === "transfer" ? "primary" : "danger"} disabled={pendente} onClick={aplicar}>{textos[confirmacao.tipo][1]}</Button>
      </AcoesDoModal>
    </> : convite ? <>
      <ConviteSala codigo={convite.code} />
      <AcoesDoModal className="mt-5">
        <Button disabled={pendente} variant="ghost" onClick={() => executar(async () => {
          await api.inviteRevoke({ communityId, invitePublicKey: convite.invitePublicKey }); voltar();
        })}>Revogar convite</Button>
        <Button disabled={pendente} onClick={voltar}>Voltar</Button>
      </AcoesDoModal>
    </> : <>
      {lider && <p className="mb-2 text-caption text-text-secondary">Você pode restringir o microfone e as mensagens separadamente. Só a pessoa pode abrir o próprio microfone.</p>}
      <ul className="divide-y divide-border-subtle">
        {membros?.filter(m => !m.banned).map(m => {
          const chave = m.identityId;
          const voz = mutedVoice.includes(chave);
          const texto = mutedText.includes(chave);
          const nome = m.displayName;
          return <li key={chave} className="flex flex-wrap items-center gap-2 py-3">
            <Avatar name={nome} color={m.avatarColor} {...(m.avatarRgb && {rgb: m.avatarRgb})} {...(m.avatarImageId && {imageId: m.avatarImageId})}/>
            <div className="min-w-24 flex-1">
              <div className="flex items-center gap-1 text-body-emphasis text-text-primary">
                <span className="truncate" title={nome}>{nome}</span>
                {chave === eu && <span className="text-caption text-text-tertiary">(você)</span>}
              </div>
              <p className="truncate text-caption text-text-secondary">{m.handle}</p>
            </div>
            {chave === leader ? <span className="flex items-center gap-1 rounded-full bg-role-gold/10 px-2 py-1 text-caption text-role-gold"><Crown size={13}/> Líder</span> :
              lider ? <div className="ml-auto flex gap-0.5">
                <Acao nome={(voz ? "Permitir microfone de " : "Silenciar microfone de ") + nome} icone={voz ? MicOff : Mic} ativa={voz}
                  pendente={pendente} fazer={() => executar(() => moderar(m, voz ? "unmuteVoice" : "muteVoice"))} />
                <Acao nome={(texto ? "Permitir mensagens de " : "Silenciar mensagens de ") + nome} icone={texto ? MessageSquareOff : MessageSquare} ativa={texto}
                  pendente={pendente} fazer={() => executar(() => moderar(m, texto ? "unmuteText" : "muteText"))} />
                <Acao nome={"Transferir liderança para " + nome} icone={Crown} pendente={pendente} fazer={() => confirmar({ tipo: "transfer", pessoa: m })} />
                <Acao nome={"Expulsar " + nome} icone={UserMinus} perigo pendente={pendente} fazer={() => confirmar({ tipo: "kick", pessoa: m })} />
              </div> : <div className="flex gap-2 text-feedback-danger">
                {voz && <MicOff size={16} aria-label="Microfone restrito"/>}{texto && <MessageSquareOff size={16} aria-label="Mensagens restritas"/>}
              </div>}
          </li>;
        })}
      </ul>
      <AcoesDoModal className="mt-4">
        <Button variant="ghost" disabled={pendente} onClick={() => confirmar({ tipo: lider ? "encerrar" : "sair" })}>{lider ? "Encerrar sala" : "Sair da sala"}</Button>
        <Button variant="secondary" onClick={fechar}>Fechar</Button>
      </AcoesDoModal>
    </>}
    {erro && <p className="mt-2 text-body text-feedback-danger" role="alert">{erro}</p>}
  </Modal>;
}

export function CabecalhoSala({ sala, channel, onBack }: { sala: Community; channel: Channel; onBack: () => void }) {
  const [painel, mostrar] = useState(false);
  const voz = useVozDaSala(sala.id);
  const ligada = useVoiceStore(s => s.communityId === sala.id && !!s.channelId && !s.semChamada);
  const aqui = !sala.endedAt && !sala.removedReason;
  const emChamada = ligada || !!voz?.voiceParticipantCount;
  const rotulo = ligada ? "Ver chamada" : emChamada ? "Entrar na chamada" : "Ligar para a sala";
  return <header className="shell-header @container gap-2 px-4">
    <Button variant="icon" size="sm" aria-label="Voltar para conversas" className="-ml-2 tablet:hidden" onClick={onBack}>
      <ChevronLeft size={20}/>
    </Button>
    <LockKeyhole size={18} aria-hidden="true" className="hidden shrink-0 text-accent-readable @min-[300px]:block"/>
    <h1 className="min-w-0 truncate text-heading-3 text-text-primary" title={sala.name}>{sala.name}</h1>
    <span className="ml-1 hidden shrink-0 border-l border-border-default pl-3 text-meta text-text-tertiary @min-[550px]:block">
      Sala privada
    </span>
    <div className="ml-auto flex shrink-0 items-center gap-0.5 tablet:gap-1">
      <FerramentasDoCanal channel={channel} sala />
      {aqui && <>
        <Tooltip label="Participantes da sala" side="bottom">
          <button type="button" aria-label="Participantes da sala" aria-haspopup="dialog" onClick={() => mostrar(true)}
            className="flex h-9 min-w-9 items-center justify-center gap-1.5 rounded-md px-2 text-text-secondary transition-colors hover:bg-surface-elevated hover:text-text-primary">
            <UsersRound size={20}/>
            <span className="hidden text-meta tabular-nums @min-[300px]:inline">{sala.memberCount}/10</span>
          </button>
        </Tooltip>
        <span aria-hidden="true" className="mx-1 hidden h-5 w-px bg-border-default @min-[420px]:block"/>
        <Tooltip label={rotulo} side="bottom">
          <button type="button" aria-label={rotulo} className={cn(
            "flex h-9 min-w-9 items-center justify-center gap-2 rounded-md px-2 text-body-emphasis transition-colors",
            emChamada ? "bg-presence-online/15 text-presence-online hover:bg-presence-online/25" :
              "text-text-secondary hover:bg-surface-elevated hover:text-text-primary")}
            onClick={() => void ligarSala(sala.id)}>
            <Phone size={19}/>
            <span className="hidden @min-[460px]:inline">{ligada ? "Em chamada" : emChamada ? "Entrar" : "Ligar"}</span>
          </button>
        </Tooltip>
        {painel && <Participantes sala={sala} fechar={() => mostrar(false)} />}
      </>}
    </div>
  </header>;
}

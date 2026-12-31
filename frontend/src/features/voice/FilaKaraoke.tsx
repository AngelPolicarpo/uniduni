import { ArrowDown, ArrowUp, GripVertical, ListMinus, ListMusic, ListPlus, Lock, MicVocal, MoreHorizontal, Pause, Play, SkipForward, Unlock, UserMinus } from "lucide-react";
import { useState } from "react";
import { Avatar } from "../../components/ui/Avatar";
import { Button } from "../../components/ui/Button";
import { Tooltip } from "../../components/ui/Tooltip";
import { Menu, type MenuItem } from "../../components/ui/Menu";
import { NomeDeMembro } from "../members/NomeDeMembro";
import { Toggle } from "../../components/ui/Toggle";
import { rotuloOuChave, useFindMember } from "../../store/communityStore";
import { cn } from "../../lib/cn";
import { useVoiceStore, type FilaDaSala } from "../../store/voiceStore";
import { minhaVez } from "./minhaVez";
import { formatarTempo, useTempoDoPalco } from "./tempoDoPalco";
import { Tempo } from "./PalcoKaraoke";

interface Dados {
  fila: FilaDaSala | null;
  communityId: string;
  localId: string;
  duracao: number;
}

interface Props extends Dados {
  semVoz: boolean;
  resumir: boolean;
}

function Pessoa({ communityId, id, eu }: { communityId: string; id: string; eu: string }) {
  const m = useFindMember()(communityId, id);
  const nome = rotuloOuChave(m, id);
  return <>
    <Avatar name={nome} size="md" color={m?.avatarColor ?? "role-neutral"} rgb={m?.avatarRgb} imageId={m?.avatarImageId} />
    {eu === id ? <span className="truncate text-accent-readable">Você</span>
      : <NomeDeMembro communityId={communityId} identityId={id} className="text-text-primary" />}
  </>;
}

type MinhaFila = Pick<Dados, "fila" | "localId">;

function AcaoDaFila({ fila, localId, cabecalho = false }: MinhaFila & { cabecalho?: boolean }) {
  const entrar = useVoiceStore(s => s.entrarNaFila);
  const sair = useVoiceStore(s => s.sairDaFila);
  const escolher = useVoiceStore(s => s.escolherNaFila);
  const minha = minhaVez(fila, localId, false);
  if (!minha && !fila?.open) return null;
  const rotulo = minha?.vez ? "Passar a vez" : minha ? "Sair da fila" : "Entrar na fila";
  const Icone = minha?.vez ? SkipForward : minha ? ListMinus : ListPlus;
  const clicar = () => {
    if (minha?.vez && fila?.turn?.repetir) void escolher("pass");
    else if (minha) void sair();
    else void entrar();
  };
  const botao = (
    <Button variant={minha ? "secondary" : "primary"} size="sm" onClick={clicar} aria-label={rotulo}
      className={cabecalho ? "w-8 @min-[460px]:w-auto @min-[460px]:px-3" : undefined}>
      {cabecalho && <Icone size={17} aria-hidden="true" className="@min-[460px]:hidden" />}
      <span className={cabecalho ? "hidden @min-[460px]:inline" : undefined}>{rotulo}</span>
    </Button>
  );
  return cabecalho ? <Tooltip side="bottom" label={rotulo}>{botao}</Tooltip> : botao;
}

/** As ações ficam no mesmo cabeçalho dos outros painéis da chamada. */
export function AtalhosDaFila({ fila, localId, aberta, alternar }: MinhaFila & { aberta: boolean; alternar: () => void }) {
  const quantidade = fila?.items.length ?? 0;
  return (
    <div className="flex shrink-0 items-center gap-1 @min-[460px]:gap-2">
      <Tooltip label="Fila do karaokê" side="bottom">
        <button type="button" aria-label="Fila do karaokê" aria-expanded={aberta} onClick={alternar}
          className={cn("flex h-8 min-w-8 items-center justify-center gap-1.5 rounded-md text-body-emphasis transition-colors hover:bg-surface-elevated @min-[460px]:px-2",
            aberta ? "bg-accent-muted-bg text-accent-readable" : "text-text-secondary hover:text-text-primary")}>
          <ListMusic aria-hidden="true" size={18} />
          <span className="hidden @min-[550px]:inline">Fila</span>
          {quantidade > 0 && <span className="hidden text-meta tabular-nums @min-[460px]:inline">{quantidade}</span>}
        </button>
      </Tooltip>
      <AcaoDaFila fila={fila} localId={localId} cabecalho />
    </div>
  );
}

/** A segunda linha do título resume a vez sem tirar altura do palco. */
export function ResumoDaFila({ fila, communityId, localId, semVoz, duracao, resumir }: Props) {
  const motivo = useVoiceStore(s => s.motivoDaFila);
  const aviso = useVoiceStore(s => s.avisoDaFila);
  const minha = minhaVez(fila, localId, semVoz);
  const itens = fila?.items ?? [];
  const lugar = itens.findIndex(i => i.keyHex === localId);
  const { segundos } = useTempoDoPalco(fila?.turn ?? null, duracao);
  const encontrar = useFindMember();
  const nome = (id: string) => rotuloOuChave(encontrar(communityId, id), id);
  if (motivo || aviso) return <p role={motivo ? "alert" : "status"} title={motivo ?? aviso ?? undefined}
    className={cn("truncate text-meta", motivo ? "text-feedback-danger" : "text-feedback-warning")}>{motivo ?? aviso}</p>;
  if (!fila) return null;
  if (semVoz && minha?.vez && !fila.paused) return (
    <p role="status" title={minha.texto} className="truncate text-meta text-feedback-warning">{minha.texto}</p>
  );
  if (resumir && fila.turn) return (
    <div className="flex items-center gap-2 text-meta text-text-secondary">
      <span className="truncate">{nome(fila.turn.keyHex)}</span>
      <Tempo segundos={segundos} pausado={fila.paused} />
    </div>
  );
  if (lugar >= 0) return (
    <div className="flex min-w-0 items-center gap-2 text-meta text-text-tertiary tabular-nums">
      <span className="sr-only">{minha?.texto}</span>
      <span className="truncate" aria-hidden="true">{lugar + 1}º na fila</span>
      {fila.paused ? <span className="truncate border-l border-border-default pl-2 text-feedback-warning">Em pausa</span>
        : <span className="hidden border-l border-border-default pl-2 @min-[440px]:inline" title="Espera estimada">≈ {formatarTempo(segundos + lugar * duracao)}</span>}
    </div>
  );
  if (fila.paused) return <p className="truncate text-meta text-feedback-warning">Fila pausada</p>;
  if (!fila.open) return <p className="truncate text-meta text-text-tertiary">Inscrições fechadas</p>;
  const proxima = itens[0]?.keyHex;
  return proxima ? <p className="truncate text-meta text-text-tertiary">A seguir · {nome(proxima)}</p> : null;
}

function IconeFila({ nome, clicar, children, ativo = false }: { nome: string; clicar: () => void; children: React.ReactNode; ativo?: boolean }) {
  return <Tooltip label={nome} side="bottom">
    <Button variant="icon" size="sm" aria-label={nome} onClick={clicar}
      className={ativo ? "bg-accent-muted-bg! text-accent-readable!" : undefined}>{children}</Button>
  </Tooltip>;
}

export function ComandosDaFila({ fila }: { fila: FilaDaSala }) {
  const moderar = useVoiceStore(s => s.moderarFila);
  return <div className="flex items-center">
    <IconeFila nome={fila.paused ? "Retomar fila" : "Pausar fila"} ativo={!!fila.paused}
      clicar={() => void moderar(fila.paused ? { action: "resume" } : { action: "pause", ...(fila.turn && { targetKey: fila.turn.keyHex }) })}>
      {fila.paused ? <Play size={17} /> : <Pause size={17} />}
    </IconeFila>
    <IconeFila nome={fila.open ? "Fechar inscrições" : "Abrir inscrições"} ativo={!fila.open}
      clicar={() => void moderar({ action: fila.open ? "close" : "open" })}>
      {fila.open ? <Unlock size={17} /> : <Lock size={17} />}
    </IconeFila>
  </div>;
}

function AcoesDoLugar({ id, nome, indice, total, pausada }: {
  id: string; nome: string; indice: number; total: number; pausada: boolean;
}) {
  const [aberto, abrir] = useState(false);
  const moderar = useVoiceStore(s => s.moderarFila);
  const itens: MenuItem[] = [];
  if (!pausada) itens.push({ id: "promote", label: "Dar a vez", icon: <MicVocal size={16} />,
    onSelect: () => void moderar({ action: "promote", targetKey: id }) });
  if (indice > 0) itens.push({ id: "up", label: "Subir na fila", icon: <ArrowUp size={16} />,
    onSelect: () => void moderar({ action: "move", targetKey: id, position: indice - 1 }) });
  if (indice + 1 < total) itens.push({ id: "down", label: "Descer na fila", icon: <ArrowDown size={16} />,
    onSelect: () => void moderar({ action: "move", targetKey: id, position: indice + 1 }) });
  itens.push({ id: "remove", label: "Tirar da fila", icon: <UserMinus size={16} />, danger: true,
    onSelect: () => void moderar({ action: "remove", targetKey: id }) });
  const rotulo = `Opções de ${nome} na fila`;
  return (
    <div className="relative shrink-0">
      <Button variant="icon" size="sm" aria-expanded={aberto} aria-label={rotulo} aria-haspopup="menu"
        onClick={() => abrir(!aberto)}><MoreHorizontal size={17} /></Button>
      <Menu open={aberto} onClose={() => abrir(false)} items={itens} side="bottom-end" label={rotulo} />
    </div>
  );
}

export function ListaDaFila({ fila, communityId, localId, duracao, podeModerar }: Dados & { podeModerar: boolean }) {
  const encontrar = useFindMember();
  const nome = (id: string) => rotuloOuChave(encontrar(communityId, id), id);
  const moderar = useVoiceStore(s => s.moderarFila);
  const escolher = useVoiceStore(s => s.escolherNaFila);
  const sair = useVoiceStore(s => s.sairDaFila);
  const [origem, arrastar] = useState("");
  const [alvo, apontar] = useState("");
  const { segundos } = useTempoDoPalco(fila?.turn ?? null, duracao);
  if (!fila) return <p role="status" className="p-4 text-body text-text-secondary">Carregando a fila…</p>;
  const { turn, items } = fila;
  const eu = turn?.keyHex === localId ? turn : items.find(i => i.keyHex === localId);
  const mover = (id: string, position: number) => void moderar({ action: "move", targetKey: id, position });
  const soltar = () => { arrastar(""); apontar(""); };
  const titulo = "flex min-h-6 items-center justify-between px-2 text-caption tracking-[0.08em] text-text-tertiary uppercase";
  return <>
    <div className="min-h-0 flex-1 overflow-y-auto px-2 py-4">
      {turn && (
        <section className="mb-4">
          <div className={titulo}>
            <h3>{fila.paused ? "Em pausa" : "No palco"}</h3>
            <span className="text-meta tracking-normal"><Tempo segundos={segundos} pausado={!!fila.paused} /></span>
          </div>
          <div className="mt-1 flex min-h-12 items-center gap-2.5 rounded-md px-2 text-body-emphasis">
            <Pessoa communityId={communityId} id={turn.keyHex} eu={localId} />
            {podeModerar && <span className="-mr-1 ml-auto flex shrink-0">
              <Tooltip label="Somar 1 minuto ao turno" side="bottom">
                <Button variant="ghost" size="sm" className="text-meta" aria-label="Somar 1 minuto ao turno"
                  onClick={() => void moderar({ action: "addTime", targetKey: turn.keyHex, seconds: 60 })}>+1 min</Button>
              </Tooltip>
              <IconeFila nome="Pular a vez" clicar={() => void moderar({ action: "skip", targetKey: turn.keyHex })}>
                <SkipForward size={17} />
              </IconeFila>
            </span>}
          </div>
        </section>
      )}
      {!turn && fila.paused && <p className="mb-3 flex items-center gap-2 px-2 text-body text-feedback-warning"><Pause size={15}/> Fila pausada</p>}
      {items.length > 0 && <h3 className={titulo}>A seguir — {items.length}</h3>}
      {!fila.open && <p className="flex items-center gap-1.5 px-2 py-1 text-meta text-text-tertiary"><Lock size={13} /> Inscrições fechadas</p>}
      {!items.length && <div className="mx-auto flex max-w-52 flex-col items-center gap-2 py-10 text-center">
        <ListMusic size={28} className="mb-1 text-text-tertiary" aria-hidden="true" />
        <p className="text-body-emphasis">{turn ? "Ninguém esperando" : "Fila vazia"}</p>
        {fila.open && <p className="text-body text-text-tertiary">Quem entrar na fila aparece aqui.</p>}
      </div>}
      <ol aria-label="Ordem da fila" className="mt-1 space-y-0.5">
        {items.map(({ keyHex: id }, i) => (
          <li key={id} draggable={podeModerar} data-lugar={i + 1}
            className={cn("group flex min-h-12 items-center gap-2 rounded-md px-2 text-body transition-colors hover:bg-surface-primary",
              podeModerar && "cursor-grab active:cursor-grabbing", origem === id && "opacity-50",
              alvo === id && "bg-accent-muted-bg ring-1 ring-accent-default")}
            onDragStart={e => {
              if (!podeModerar) return;
              e.dataTransfer.setData("application/x-uniduni-fila", id);
              e.dataTransfer.effectAllowed = "move";
              arrastar(id);
            }}
            onDragOver={e => {
              if (!origem || !podeModerar) return;
              e.preventDefault();
              e.dataTransfer.dropEffect = "move";
              apontar(id);
            }}
            onDrop={e => {
              e.preventDefault();
              if (podeModerar && origem && origem !== id && e.dataTransfer.getData("application/x-uniduni-fila") === origem) mover(origem, i);
              soltar();
            }}
            onDragEnd={soltar}>
            <span className="relative grid w-3 shrink-0 place-items-center text-meta text-text-tertiary tabular-nums">
              <span className={podeModerar ? "group-hover:opacity-0" : undefined}>{i + 1}</span>
              {podeModerar && <GripVertical size={15} className="absolute opacity-0 group-hover:opacity-100" aria-hidden="true" />}
            </span>
            <Pessoa communityId={communityId} id={id} eu={localId} />
            <span className="ml-auto shrink-0 text-meta text-text-tertiary tabular-nums">
              {!fila.paused && <span title="Espera estimada">≈ {formatarTempo(segundos + i * duracao)}</span>}
            </span>
            {podeModerar && <AcoesDoLugar id={id} nome={nome(id)} indice={i} total={items.length} pausada={!!fila.paused} />}
          </li>
        ))}
      </ol>
    </div>
    {!!(eu || fila.open) && <div className={cn("min-h-16 shrink-0 flex-col justify-center gap-3 border-t border-border-subtle px-4 py-3",
      eu ? "flex" : "flex desktop:hidden")}>
      {eu && <Toggle label="Voltar ao fim da fila" checked={!!eu.repetir}
        onChange={marcado => void escolher(marcado ? "repeat" : "once")} />}
      <div className="grid desktop:hidden"><AcaoDaFila fila={fila} localId={localId} /></div>
      {turn?.keyHex === localId && turn.repetir && <Button variant="ghost" size="sm" onClick={() => void sair()}>Sair da fila</Button>}
    </div>}
  </>;
}


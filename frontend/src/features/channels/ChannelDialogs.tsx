import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { FormEvent, ReactNode } from "react";
import { cn } from "../../lib/cn";
import { Button } from "../../components/ui/Button";
import { Modal } from "../../components/ui/Modal";
import { Select } from "../../components/ui/Select";
import { Tabs } from "../../components/ui/Tabs";
import { TextField } from "../../components/ui/TextField";
import { channelName } from "../../lib/channelName";
import { api } from "../../ipc/api";
import { codigoDoErro } from "../../ipc/frames";
import { sincronizarComunidade } from "../../live/sincronizacao";
import { dicaSemHost, motivoDaRecusa } from "../../live/recusas";
import {
  selectCategories,
  selectCategory,
  useCategories,
  useCategory,
  useChannel,
  useChannels,
  useCommunityStore,
  useHasPermission,
  useRoles,
  useTextChannelCount,
} from "../../store/communityStore";
import { useMessageStore } from "../../store/messageStore";
import { useToastStore } from "../../store/toastStore";
import { useUiStore } from "../../store/uiStore";
import { useHostStatus } from "../../store/connectionStore";
import { useVoiceChannelCount, useVoiceStore } from "../../store/voiceStore";
import { ChannelForm } from "./ChannelForm";
import { PermissoesDoEscopo } from "./PermissoesDoEscopo";
import type { EstadoDoRascunho } from "./sobrescritas";
import { AcoesComMotivo } from "./Recusa";
import { dicaParaOFim } from "./ordemDosCanais";
import { avisoDePermissoesAoMover, previaDePermissoesAoMover } from "./moverCanal";
import { useDescarte } from "./useDescarte";
import {
  NAME_MAX,
  NEW_CATEGORY,
  QUEUE_TURN_DEFAULT,
  limiteDoFormulario,
  quemPodePostar,
  roleIdsExcluding,
  rotuloDoCanal,
  sameRoleIds,
  somenteLeitura,
  speechModeNumber,
  temErro,
  validateChannelForm,
} from "./channelFormModel";
import type { ChannelFormErrors, ChannelFormValue } from "./channelFormModel";
import type { Category, Channel, Community } from "../../domain/types";

/*
 * Estrutura é **confirma-depois-desenha** (A25, U-02): a op é síncrona, exige host online e
 * não enfileira. Nada aparece na tela antes de o núcleo aceitar, e o que aparece depois vem
 * do log pela reconsulta — não de um espelho local.
 */

/**
 * §10 3.4 (emenda de 2026-12-11) — as abas de "Editar canal" e "Editar categoria". O painel
 * só monta na primeira visita e depois fica montado, escondido: trocar de aba não perde o que
 * foi mexido na outra. Com uma aba só, não há lista de abas nem `tabpanel`.
 */
function useAbas(ids: string[]) {
  const [ativa, setAtiva] = useState(ids[0] ?? "");
  const [visitadas, setVisitadas] = useState<ReadonlySet<string>>(() => new Set(ids.slice(0, 1)));
  return {
    ativa,
    visitada: (id: string) => visitadas.has(id),
    trocar: (id: string) => {
      setAtiva(id);
      setVisitadas((v) => new Set(v).add(id));
    },
  };
}

function Painel({
  idBase,
  id,
  abas,
  comLista,
  children,
}: {
  idBase: string;
  id: string;
  abas: ReturnType<typeof useAbas>;
  comLista: boolean;
  children: ReactNode;
}) {
  if (!abas.visitada(id)) return null;
  const visivel = abas.ativa === id;
  return (
    <div
      hidden={!visivel}
      {...(comLista && visivel ? { role: "tabpanel", id: `${idBase}-painel`, "aria-labelledby": `${idBase}-aba-${id}` } : {})}
      className="flex flex-1 flex-col gap-6"
    >
      {children}
    </div>
  );
}

/** §10 3.4 — sem host a estrutura não muda; o motivo fica escrito junto do botão que ele desliga. */
function useEstruturaParada(community: Community): string | null {
  const status = useHostStatus(community);
  return status === "online" ? null : `A estrutura de canais ${dicaSemHost(status)}.`;
}

/** Categoria nova entra no fim da lista (§14): sem a última como dica, o núcleo a põe no topo. */
async function criarCategoria(communityId: string, name: string): Promise<string> {
  const ultima = selectCategories(useCommunityStore.getState(), communityId).at(-1);
  const criada = await api.categoryCreate({
    communityId,
    name,
    ...(ultima !== undefined ? { afterCategoryId: ultima.id } : {}),
  });
  return criada.categoryId;
}

/** Leva o foco ao primeiro campo recusado: o erro pode estar acima do que a janela mostra. */
function focarNoErro(form: HTMLFormElement) {
  requestAnimationFrame(() => form.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus());
}

/** A categoria escolhida ou, se outra pessoa a excluiu, a primeira que resta: é a que o campo mostra. */
function oQueResta(categorias: readonly Category[], escolhida: string): string | undefined {
  return (categorias.find((item) => item.id === escolhida) ?? categorias[0])?.id;
}

/** O valor do último render, para quem só o lê quando uma escrita termina. */
function useUltimo<T>(valor: T) {
  const ref = useRef(valor);
  useLayoutEffect(() => {
    ref.current = valor;
  });
  return ref;
}

const SEM_CANAIS: string[] = [];

/** O que ESTA janela está excluindo: some da lista antes de a resposta chegar, e não é notícia. */
const excluindoAqui = new Set<string>();

/**
 * Nomes de canal já usados na comunidade — base da checagem de duplicidade
 * de §13, que aqui é bloqueante porque o nome é o endereço do canal.
 */
function useExistingNames(communityId: string, exceptId?: string): string[] {
  const categories = useCategories(communityId);
  const channelIds = useMemo(
    () => categories.flatMap((category) => category.channelIds),
    [categories],
  );
  const channels = useChannels(channelIds);
  return channels
    .filter((channel) => channel.id !== exceptId)
    .map((channel) => channel.name);
}

/** Zona de perigo dos dois editores, com a mesma forma da de 3.1b. */
function ZonaDePerigo({ texto, children }: { texto: string; children?: ReactNode }) {
  return (
    <section className="flex flex-wrap items-center justify-between gap-x-4 gap-y-3 rounded-md border border-feedback-danger/40 bg-feedback-danger/5 p-4">
      <div className="min-w-0 flex-1">
        <h3 className="text-body-emphasis text-feedback-danger">Zona de perigo</h3>
        <p className="mt-1 text-meta text-text-secondary">{texto}</p>
      </div>
      {children}
    </section>
  );
}

/* ─── Criar canal ─────────────────────────────────────────────────── */

interface CreateChannelModalProps {
  community: Community;
  categoryId?: string;
}

function CreateChannelModal({ community, categoryId }: CreateChannelModalProps) {
  const close = useUiStore((state) => state.closeChannelDialog);
  const categories = useCategories(community.id);
  const roles = useRoles(community.id);
  const setActiveChannel = useCommunityStore((state) => state.setActiveChannel);
  const existing = useExistingNames(community.id);
  const parada = useEstruturaParada(community);

  const [digitado, setValue] = useState<ChannelFormValue>(() => ({
    type: "text",
    name: "",
    topic: "",
    categoryId: categoryId ?? categories[0]?.id ?? NEW_CATEGORY,
    newCategoryName: "",
    readOnly: false,
    canPostRoleIds: quemPodePostar(roles),
    speechMode: "free",
    queueTurnSeconds: QUEUE_TURN_DEFAULT,
    maxParticipants: "",
  }));
  /** Entrou no log e a lista ainda não a trouxe: é a escolhida, e não uma que alguém excluiu. */
  const [criadaAqui, setCriadaAqui] = useState<string | null>(null);
  const value = {
    ...digitado,
    categoryId: [NEW_CATEGORY, criadaAqui].includes(digitado.categoryId)
      ? digitado.categoryId
      : (oQueResta(categories, digitado.categoryId) ?? NEW_CATEGORY),
  };
  const [errors, setErrors] = useState<ChannelFormErrors>({});
  const [creating, setCreating] = useState(false);
  const [recusa, setRecusa] = useState<string | null>(null);

  const takenNames = existing.map((name) => name.toLowerCase());
  const descarte = useDescarte({
    sujo: [value.name, value.topic, value.newCategoryName].some((texto) => texto.trim() !== ""),
    ocupado: creating,
    fechar: close,
    titulo: "Descartar este canal?",
    texto: "O canal ainda não foi criado. Fechar agora descarta o que você preencheu.",
  });

  function patch(next: Partial<ChannelFormValue>) {
    setValue((current) => ({ ...current, ...next }));
    // O erro deixa de valer assim que o campo dele muda, sem esperar o próximo blur (§12). O
    // tipo entra com o nome porque muda como ele é normalizado.
    setErrors((current) => ({
      ...current,
      ...(next.name !== undefined || next.type !== undefined ? { name: undefined } : {}),
      ...(next.categoryId !== undefined || next.newCategoryName !== undefined ? { category: undefined } : {}),
      ...(next.queueTurnSeconds !== undefined ? { queueTurnSeconds: undefined } : {}),
      ...(next.maxParticipants !== undefined ? { maxParticipants: undefined } : {}),
    }));
    if (recusa !== null) setRecusa(null);
  }

  // Só o nome, e só com alguma letra: sair do campo vazio para escolher "Voz" não é erro.
  function conferirNome() {
    if (value.name.trim() === "") return;
    const { name } = validateChannelForm(value, takenNames);
    setErrors((current) => ({ ...current, name }));
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (creating || parada !== null) return;

    const found = validateChannelForm(value, takenNames);
    setErrors(found);
    if (temErro(found)) {
      focarNoErro(event.currentTarget);
      return;
    }
    const limite = limiteDoFormulario(value.maxParticipants);

    setCreating(true);
    setRecusa(null);
    let categoriaNova: string | null = null;
    try {
      // "+ Nova categoria…" cria categoria e canal na mesma confirmação (D14).
      // São DUAS ops no log, não uma: se o canal for recusado, a categoria já
      // existe e aparece na tela — §15.4 não tem op de compensação, e inventar
      // um "desfazer" aqui seria escrever regra de domínio fora do fold.
      // §14 (emenda de 2026-12-11) — o canal e a categoria novos entram **no fim**. Sem
      // dica o núcleo os põe no topo (`backend-v2.md` §6.4.1), então a dica é o último.
      let targetCategoryId = value.categoryId;
      let dica = dicaParaOFim(selectCategory(useCommunityStore.getState(), targetCategoryId)?.channelIds ?? []);
      if (targetCategoryId === NEW_CATEGORY) {
        categoriaNova = await criarCategoria(community.id, value.newCategoryName.trim());
        targetCategoryId = categoriaNova;
        dica = {};
      }

      const topico = value.topic.trim();
      const criado = await api.channelCreate({
        communityId: community.id,
        categoryId: targetCategoryId,
        // §7.2: `text = 0 · voice = 1`, constante de protocolo.
        type: value.type === "voice" ? 1 : 0,
        name: channelName(value.type, value.name),
        ...dica,
        ...(value.type === "text" && topico !== "" ? { topic: topico } : {}),
        ...(somenteLeitura(value)
          ? { readOnlyForRoleIds: roleIdsExcluding(roles, value.canPostRoleIds) }
          : {}),
        // §6.6 (R-29) — modo de fala só existe em canal de voz; o turno só viaja
        // quando o canal FICA em modo fila.
        ...(value.type === "voice"
          ? {
              speechMode: speechModeNumber(value.speechMode),
              ...(value.speechMode === "queue"
                ? { queueTurnSeconds: value.queueTurnSeconds }
                : {}),
              // §6.6 (B38) — ausente é "sem limite"; o número só viaja quando há.
              ...(typeof limite === "number" ? { maxParticipants: limite } : {}),
            }
          : {}),
      });

      // O canal só existe na tela depois de vir do log (§15.4: `rank` pode nem
      // chegar na resposta se a projeção local estiver atrasada).
      await sincronizarComunidade(community.id);
      // Canal de texto novo vira o ativo; o de voz não troca o conteúdo (§4).
      if (value.type === "text") {
        setActiveChannel(community.id, criado.channelId);
        useUiStore.getState().abrirParaEscrever(criado.channelId);
      }
      close();
    } catch (e) {
      if (categoriaNova !== null) {
        // A categoria entrou e o canal não: tentar de novo ainda em "+ Nova categoria…"
        // criaria outra igual. O formulário passa a apontar para a que existe.
        const id = categoriaNova;
        await sincronizarComunidade(community.id).catch(() => undefined);
        setCriadaAqui(id);
        setValue((current) => ({ ...current, categoryId: id, newCategoryName: "" }));
      }
      setRecusa(motivoDaRecusa(codigoDoErro(e)));
    } finally {
      setCreating(false);
    }
  }

  return (
    <>
      <Modal
        open
        onClose={close}
        title="Criar canal"
        size="md"
        guardClose={descarte.guardClose}
      >
        <form className="flex flex-col gap-6" onSubmit={(event) => void handleSubmit(event)}>
          <ChannelForm
            value={value}
            onChange={patch}
            errors={errors}
            onBlurName={conferirNome}
            categories={categories}
            roles={roles}
            disabled={creating}
          />

          <AcoesComMotivo recusa={recusa} motivo={parada}>
            <Button variant="secondary" onClick={descarte.cancelar} disabled={creating}>
              Cancelar
            </Button>
            <Button
              type="submit"
              loading={creating}
              disabled={
                parada !== null ||
                value.name.trim().length === 0 ||
                (somenteLeitura(value) && value.canPostRoleIds.length === 0)
              }
            >
              Criar canal
            </Button>
          </AcoesComMotivo>
        </form>
      </Modal>

      {descarte.confirmacao}
    </>
  );
}

/* ─── Editar canal ────────────────────────────────────────────────── */

interface EditChannelModalProps {
  community: Community;
  channel: Channel;
}

function EditChannelModal({ community, channel }: EditChannelModalProps) {
  const close = useUiStore((state) => state.closeChannelDialog);
  const categories = useCategories(community.id);
  const roles = useRoles(community.id);
  const canaisDeTexto = useTextChannelCount(community.id);
  const parada = useEstruturaParada(community);
  const showToast = useToastStore((state) => state.showToast);
  const existing = useExistingNames(community.id, channel.id);
  // §10 3.4 (emenda de 2026-12-11) — Visão geral é de `gerenciar canais`; Permissões, de
  // `gerenciar cargos` (é o que o núcleo cobra em `overwrite.set`).
  const podeGerirCargos = useHasPermission(community.id, "manage_roles");
  const podeGerirCanais = useHasPermission(community.id, "manage_channels") || !podeGerirCargos;
  const idsDasAbas = [...(podeGerirCanais ? ["geral"] : []), ...(podeGerirCargos ? ["permissoes"] : [])];
  const abas = useAbas(idsDasAbas);

  const readOnlyIds = channel.readOnlyForRoleIds ?? [];
  // Só os campos tocados: o que outra pessoa muda no canal com o editor aberto aparece aqui, e
  // não vira alteração minha por salvar.
  const [mexido, setMexido] = useState<Partial<ChannelFormValue>>({});
  const [criadaAqui, setCriadaAqui] = useState<string | null>(null);
  const value: ChannelFormValue = {
    type: channel.type,
    name: channel.name,
    topic: channel.topic ?? "",
    newCategoryName: "",
    readOnly: readOnlyIds.length > 0,
    canPostRoleIds: quemPodePostar(roles, readOnlyIds),
    speechMode: channel.speechMode,
    queueTurnSeconds: channel.queueTurnSeconds,
    maxParticipants: channel.maxParticipants === undefined ? "" : String(channel.maxParticipants),
    ...mexido,
    categoryId:
      mexido.categoryId !== undefined &&
      [NEW_CATEGORY, criadaAqui, ...categories.map((item) => item.id)].includes(mexido.categoryId)
        ? mexido.categoryId
        : channel.categoryId,
  };
  const [errors, setErrors] = useState<ChannelFormErrors>({});
  const [salvando, setSalvando] = useState(false);
  const [recusa, setRecusa] = useState<string | null>(null);
  const [permissoes, setPermissoes] = useState<EstadoDoRascunho>("limpo");
  const [excluindo, setExcluindo] = useState(false);

  const takenNames = existing.map((name) => name.toLowerCase());
  const ultimoDeTexto = channel.type === "text" && canaisDeTexto <= 1;
  const rotulo = rotuloDoCanal(channel);

  /**
   * O que este formulário mudaria no log, se salvo agora. Serve para duas coisas: dizer se o
   * botão está sujo e montar as ops — a mesma conta, uma fonte só.
   *
   * `type` não entra: §7.2 o declara imutável, e o formulário já vem com `lockType`.
   */
  const alvoReadOnly = value.readOnly
    ? roleIdsExcluding(roles, value.canPostRoleIds)
    : [];
  const nomeResolvido = channelName(value.type, value.name);
  const topicoNovo = value.topic.trim() === "" ? undefined : value.topic.trim();
  // O que não foi tocado não mudou, ainda que o formulário o escreveria de outro jeito.
  const mudouNome = mexido.name !== undefined && nomeResolvido !== channel.name;
  const mudouTopico = mexido.topic !== undefined && (topicoNovo ?? "") !== (channel.topic ?? "");
  const mudouReadOnly =
    value.type === "text" &&
    (mexido.readOnly !== undefined || mexido.canPostRoleIds !== undefined) &&
    !sameRoleIds(alvoReadOnly, readOnlyIds);
  const mudouCategoria = value.categoryId !== channel.categoryId;
  // §6.6 (R-29) — modo de fala é só de voz; o turno compara só no modo fila.
  const mudouModo =
    value.type === "voice" && value.speechMode !== channel.speechMode;
  const mudouTurno =
    value.type === "voice" &&
    value.speechMode === "queue" &&
    value.queueTurnSeconds !== channel.queueTurnSeconds;
  // §6.6 (B38) — `null` é "sem limite", e é assim que o `update` o tira.
  const limiteNovo = limiteDoFormulario(value.maxParticipants);
  const mudouLimite =
    value.type === "voice" &&
    limiteNovo !== undefined &&
    limiteNovo !== (channel.maxParticipants ?? null);
  const sujo =
    mudouNome || mudouTopico || mudouReadOnly || mudouCategoria || mudouModo || mudouTurno || mudouLimite;

  // Lidos quando a escrita termina: a outra aba continua podendo ser mexida enquanto esta salva.
  const permissoesAgora = useUltimo(permissoes);
  const geralAgora = useUltimo(sujo || salvando);

  const descarte = useDescarte({
    sujo: sujo || permissoes === "sujo",
    ocupado: salvando || permissoes === "salvando",
    fechar: close,
    titulo: "Descartar as alterações?",
    texto: `O que você mudou em ${rotulo} ainda não foi salvo.`,
  });

  function patch(next: Partial<ChannelFormValue>) {
    const found = validateChannelForm({ ...value, ...next }, takenNames);
    // Escolher "+ Nova categoria…" abre o campo vazio; cobrar o nome antes da primeira letra não ajuda.
    if (next.categoryId !== undefined) delete found.category;
    setMexido((atual) => ({ ...atual, ...next }));
    setErrors(found);
    if (recusa !== null) setRecusa(null);
  }

  /**
   * U-23: salvamento explícito. O auto-save de 800 ms saiu porque `channel.update` é op
   * síncrona num log append-only com rate limit de §14.4 — digitar o nome produzia uma op
   * por tecla e queimava o limite (`F-12`). Não era debounce curto demais: era modelo errado.
   *
   * Mover é `channel.move`, não `channel.update` — kinds diferentes em §7.4. Por isso pode
   * sair mais de uma op de um clique só, e por isso a reconsulta vem no fim, uma vez.
   */
  async function salvar(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (salvando || !sujo || parada !== null) return;
    const found = validateChannelForm(value, takenNames);
    setErrors(found);
    if (temErro(found)) {
      focarNoErro(event.currentTarget);
      return;
    }

    setSalvando(true);
    setRecusa(null);
    let categoriaNova: string | null = null;
    try {
      if (mudouNome || mudouTopico || mudouReadOnly || mudouModo || mudouTurno || mudouLimite) {
        await api.channelUpdate({
          communityId: community.id,
          channelId: channel.id,
          ...(mudouNome ? { name: nomeResolvido } : {}),
          ...(mudouTopico ? { topic: topicoNovo ?? "" } : {}),
          ...(mudouReadOnly ? { readOnlyForRoleIds: alvoReadOnly } : {}),
          ...(mudouModo ? { speechMode: speechModeNumber(value.speechMode) } : {}),
          ...(mudouTurno ? { queueTurnSeconds: value.queueTurnSeconds } : {}),
          ...(mudouLimite ? { maxParticipants: limiteNovo } : {}),
        });
      }
      let aviso: string | null = null;
      if (mudouCategoria) {
        const nomeNovo = value.categoryId === NEW_CATEGORY ? value.newCategoryName.trim() : undefined;
        aviso = avisoDePermissoesAoMover(channel.id, value.categoryId, nomeNovo);
        if (nomeNovo !== undefined) categoriaNova = await criarCategoria(community.id, nomeNovo);
        // §14 — canal movido de categoria entra no fim da de destino.
        const destino = selectCategory(useCommunityStore.getState(), value.categoryId);
        await api.channelMove({
          communityId: community.id,
          channelId: channel.id,
          categoryId: categoriaNova ?? value.categoryId,
          ...dicaParaOFim(destino?.channelIds ?? [], channel.id),
        });
      }
      await sincronizarComunidade(community.id);
      setMexido({});
      showToast("Alterações salvas", "success");
      if (aviso !== null) showToast(aviso, "info");
      // Cada aba salva o que é dela. Fechar aqui levaria junto o que a outra ainda tem por salvar.
      if (permissoesAgora.current === "limpo") close();
      else abas.trocar("permissoes");
    } catch (e) {
      // Parte pode ter entrado: a reconsulta traz o que o log tem, e só o resto continua por salvar.
      await sincronizarComunidade(community.id).catch(() => undefined);
      setRecusa(motivoDaRecusa(codigoDoErro(e)));
      if (categoriaNova !== null) {
        const id = categoriaNova;
        setCriadaAqui(id);
        setMexido((atual) => ({ ...atual, categoryId: id, newCategoryName: "" }));
      }
    } finally {
      setSalvando(false);
    }
  }

  return (
    <>
      <Modal
        open
        onClose={close}
        title={`Editar canal ${rotulo}`}
        size={podeGerirCargos ? "xl" : "md"}
        guardClose={descarte.guardClose}
      >
        <div className="flex min-h-full flex-col gap-6">
          {idsDasAbas.length > 1 && (
            <Tabs
              items={[
                { id: "geral", label: "Visão geral" },
                { id: "permissoes", label: "Permissões" },
              ]}
              activeId={abas.ativa}
              onSelect={abas.trocar}
              orientation="horizontal"
              idBase="editar-canal"
            />
          )}
          <Painel idBase="editar-canal" id="geral" abas={abas} comLista={idsDasAbas.length > 1}>
            <form className="flex flex-1 flex-col gap-6" onSubmit={(event) => void salvar(event)}>
              <ChannelForm
                value={value}
                onChange={patch}
                errors={errors}
                onBlurName={() => setErrors(validateChannelForm(value, takenNames))}
                categories={categories}
                roles={roles}
                lockType
                disabled={salvando}
                efeitoDaCategoria={previaDePermissoesAoMover(channel.id, value.categoryId) ?? undefined}
              />

              <ZonaDePerigo
                texto={
                  ultimoDeTexto
                    ? "Toda comunidade precisa de pelo menos um canal de texto, e este é o único."
                    : channel.type === "text"
                      ? "Excluir leva junto as mensagens do canal, para todo mundo."
                      : "Excluir tira o canal da lista de todo mundo."
                }
              >
                {!ultimoDeTexto && (
                  <Button
                    variant="danger"
                    size="sm"
                    disabled={salvando || parada !== null}
                    onClick={() => setExcluindo(true)}
                  >
                    Excluir canal
                  </Button>
                )}
              </ZonaDePerigo>

              <AcoesComMotivo recusa={recusa} motivo={parada} className="mt-auto">
                <Button variant="secondary" onClick={descarte.cancelar} disabled={salvando}>
                  Cancelar
                </Button>
                <Button
                  type="submit"
                  loading={salvando}
                  disabled={
                    !sujo ||
                    parada !== null ||
                    (somenteLeitura(value) && value.canPostRoleIds.length === 0)
                  }
                >
                  Salvar alterações
                </Button>
              </AcoesComMotivo>
            </form>
          </Painel>
          <Painel idBase="editar-canal" id="permissoes" abas={abas} comLista={idsDasAbas.length > 1}>
            <PermissoesDoEscopo
              community={community}
              escopo={{ tipo: "canal", channel }}
              onRascunho={setPermissoes}
              onConcluido={() => (geralAgora.current ? abas.trocar("geral") : close())}
              onCancelar={descarte.cancelar}
            />
          </Painel>
        </div>
      </Modal>

      {descarte.confirmacao}
      {/* Por cima do editor, e não no lugar dele: desistir devolve o que estava sendo editado. */}
      {excluindo && (
        <DeleteChannelDialog community={community} channel={channel} onCancelar={() => setExcluindo(false)} />
      )}
    </>
  );
}

/* ─── Excluir canal ───────────────────────────────────────────────── */

function DeleteChannelDialog({
  community,
  channel,
  onCancelar,
}: {
  community: Community;
  channel: Channel;
  onCancelar?: () => void;
}) {
  const close = useUiStore((state) => state.closeChannelDialog);
  const cancelar = onCancelar ?? close;
  const showToast = useToastStore((state) => state.showToast);
  const naSala = useVoiceChannelCount(channel);
  const leaveVoice = useVoiceStore((state) => state.leave);
  const descartarCanal = useMessageStore((state) => state.descartarCanal);
  const euEstouNele = useVoiceStore((state) => state.channelId === channel.id);
  const parada = useEstruturaParada(community);
  const [deleting, setDeleting] = useState(false);
  const [recusa, setRecusa] = useState<string | null>(null);

  const label = rotuloDoCanal(channel);
  const emChamada = channel.type === "voice" ? naSala : 0;

  async function handleDelete() {
    if (deleting) return;
    setDeleting(true);
    setRecusa(null);
    excluindoAqui.add(channel.id);
    try {
      // §18: mensagem pendente num canal que deixou de existir é descartada com
      // aviso nomeado — nunca some calada nem fica pendente para sempre. Quem
      // CONTA agora é o núcleo (`droppedQueued`): a fila é dele. O descarte
      // local continua, mas só para limpar o espelho da tela.
      const r = await api.channelDelete({ communityId: community.id, channelId: channel.id });
      // Excluir o canal de voz derruba a chamada — inclusive a nossa (D15).
      if (euEstouNele) leaveVoice();
      descartarCanal([channel.id]);
      await sincronizarComunidade(community.id);
      const dropped = r.droppedQueued;
      showToast(
        dropped > 0
          ? `${label} foi excluído · ${dropped} ${dropped === 1 ? "mensagem não foi enviada" : "mensagens não foram enviadas"}`
          : `${label} foi excluído`,
        dropped > 0 ? "error" : "success",
      );
      close();
    } catch (e) {
      setRecusa(motivoDaRecusa(codigoDoErro(e)));
    } finally {
      excluindoAqui.delete(channel.id);
      setDeleting(false);
    }
  }

  return (
    <Modal open onClose={cancelar} title={`Excluir ${label}?`} size="sm" guardClose={() => !deleting}>
      <div className="flex flex-col gap-4">
        <p className="text-body text-text-secondary">
          {emChamada > 1
            ? `${emChamada} pessoas estão em ${label} agora. Excluir tira todas da chamada. Não pode ser desfeito.`
            : emChamada === 1
              ? `${euEstouNele ? "Você está" : "1 pessoa está"} em ${label} agora. Excluir encerra a chamada. Não pode ser desfeito.`
              : channel.type === "voice"
                ? "O canal some da lista para todo mundo. Não pode ser desfeito."
                : "As mensagens deste canal somem para todo mundo. Não pode ser desfeito."}
        </p>

        {/* Nota de honestidade P2P, no mesmo espírito da nota de banimento. */}
        {channel.type === "text" && (
          <p className="rounded-md border border-border-default bg-surface-sidebar p-3 text-meta text-text-secondary">
            Quem está offline só vê o canal sumir quando voltar. Até lá, a cópia no
            computador dessa pessoa ainda tem as mensagens.
          </p>
        )}

        <AcoesComMotivo recusa={recusa} motivo={parada} className="mt-2">
          <Button variant="secondary" onClick={cancelar} disabled={deleting} autoFocus>
            Cancelar
          </Button>
          <Button
            variant="danger"
            onClick={() => void handleDelete()}
            loading={deleting}
            disabled={parada !== null}
          >
            Excluir canal
          </Button>
        </AcoesComMotivo>
      </div>
    </Modal>
  );
}

/* ─── Categorias ──────────────────────────────────────────────────── */

/** O campo de nome de "Criar categoria" e da aba Nome de "Editar categoria". */
function CategoryNameForm({
  community,
  category,
  onRascunho,
  onExcluir,
  onConcluido,
  onCancelar,
}: {
  community: Community;
  category?: Category;
  onRascunho?: (estado: EstadoDoRascunho) => void;
  /** Só na edição: abre a exclusão por cima do editor. */
  onExcluir?: () => void;
  onConcluido: () => void;
  onCancelar: () => void;
}) {
  const categories = useCategories(community.id);
  const parada = useEstruturaParada(community);

  /** `null` é "não mexi": o nome que outra pessoa der aparece aqui. */
  const [digitado, setName] = useState<string | null>(null);
  const name = digitado ?? category?.name ?? "";
  const [salvando, setSalvando] = useState(false);
  const [recusa, setRecusa] = useState<string | null>(null);

  const limpo = name.trim();
  const mudou = limpo !== (category?.name ?? "");
  const repetido = categories.some(
    (item) => item.id !== category?.id && item.name.toLowerCase() === limpo.toLowerCase(),
  );
  const estado: EstadoDoRascunho = salvando ? "salvando" : mudou ? "sujo" : "limpo";
  useEffect(() => onRascunho?.(estado), [estado, onRascunho]);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (salvando || limpo === "" || !mudou || parada !== null) return;
    setSalvando(true);
    setRecusa(null);
    try {
      if (category) {
        await api.categoryRename({ communityId: community.id, categoryId: category.id, name: limpo });
      } else {
        await criarCategoria(community.id, limpo);
      }
      await sincronizarComunidade(community.id);
      setName(null);
      onConcluido();
    } catch (e) {
      setRecusa(motivoDaRecusa(codigoDoErro(e)));
    } finally {
      setSalvando(false);
    }
  }

  return (
    <form className="flex flex-1 flex-col gap-6" onSubmit={(event) => void handleSubmit(event)}>
      <TextField
        label="Nome da categoria"
        value={name}
        onChange={(value) => {
          setName(value);
          if (recusa !== null) setRecusa(null);
        }}
        error={category !== undefined && limpo === "" ? "A categoria precisa de um nome." : undefined}
        // Só avisa: o núcleo aceita duas iguais, e quem quer duas pode ter.
        hint={repetido ? "Já existe uma categoria com esse nome." : undefined}
        placeholder="Ex.: Projetos"
        limiteCp={NAME_MAX}
        counterWarningAt={NAME_MAX - 4}
        showCounter
        autoFocus
        autoComplete="off"
        disabled={salvando}
      />

      {onExcluir !== undefined && (
        <ZonaDePerigo texto="Excluir pergunta antes o que fazer com os canais dela.">
          <Button variant="danger" size="sm" disabled={salvando || parada !== null} onClick={onExcluir}>
            Excluir categoria
          </Button>
        </ZonaDePerigo>
      )}

      <AcoesComMotivo recusa={recusa} motivo={parada} className="mt-auto">
        <Button variant="secondary" onClick={onCancelar} disabled={salvando}>
          Cancelar
        </Button>
        <Button
          type="submit"
          loading={salvando}
          disabled={limpo === "" || !mudou || parada !== null}
        >
          {category ? "Salvar alterações" : "Criar categoria"}
        </Button>
      </AcoesComMotivo>
    </form>
  );
}

function CreateCategoryModal({ community }: { community: Community }) {
  const close = useUiStore((state) => state.closeChannelDialog);
  return (
    <Modal open onClose={close} title="Criar categoria" size="sm">
      <CategoryNameForm community={community} onConcluido={close} onCancelar={close} />
    </Modal>
  );
}

/**
 * §10 3.4 (emenda de 2026-12-11) — "Editar categoria": a aba Nome com `gerenciar canais`, a
 * aba Permissões com `gerenciar cargos`. Antes era "Renomear categoria", só o nome.
 */
function EditCategoryModal({ community, category }: { community: Community; category: Category }) {
  const close = useUiStore((state) => state.closeChannelDialog);
  const showToast = useToastStore((state) => state.showToast);
  const podeGerirCargos = useHasPermission(community.id, "manage_roles");
  const podeGerirCanais = useHasPermission(community.id, "manage_channels") || !podeGerirCargos;
  const idsDasAbas = [...(podeGerirCanais ? ["nome"] : []), ...(podeGerirCargos ? ["permissoes"] : [])];
  const abas = useAbas(idsDasAbas);
  const comLista = idsDasAbas.length > 1;
  const [nome, setNome] = useState<EstadoDoRascunho>("limpo");
  const [permissoes, setPermissoes] = useState<EstadoDoRascunho>("limpo");
  const [excluindo, setExcluindo] = useState(false);
  const nomeAgora = useUltimo(nome);
  const permissoesAgora = useUltimo(permissoes);

  const descarte = useDescarte({
    sujo: nome === "sujo" || permissoes === "sujo",
    ocupado: nome === "salvando" || permissoes === "salvando",
    fechar: close,
    titulo: "Descartar as alterações?",
    texto: `O que você mudou em ${category.name} ainda não foi salvo.`,
  });

  return (
    <>
      <Modal
        open
        onClose={close}
        title={`Editar categoria ${category.name}`}
        size={podeGerirCargos ? "xl" : "sm"}
        guardClose={descarte.guardClose}
      >
        <div className="flex min-h-full flex-col gap-6">
          {comLista && (
            <Tabs
              items={[
                { id: "nome", label: "Nome" },
                { id: "permissoes", label: "Permissões" },
              ]}
              activeId={abas.ativa}
              onSelect={abas.trocar}
              orientation="horizontal"
              idBase="editar-categoria"
            />
          )}
          <Painel idBase="editar-categoria" id="nome" abas={abas} comLista={comLista}>
            <CategoryNameForm
              community={community}
              category={category}
              onRascunho={setNome}
              onExcluir={() => setExcluindo(true)}
              onConcluido={() => {
                showToast("Alterações salvas", "success");
                if (permissoesAgora.current === "limpo") close();
                else abas.trocar("permissoes");
              }}
              onCancelar={descarte.cancelar}
            />
          </Painel>
          <Painel idBase="editar-categoria" id="permissoes" abas={abas} comLista={comLista}>
            <PermissoesDoEscopo
              community={community}
              escopo={{ tipo: "categoria", category }}
              onRascunho={setPermissoes}
              onConcluido={() => (nomeAgora.current === "limpo" ? close() : abas.trocar("nome"))}
              onCancelar={descarte.cancelar}
            />
          </Painel>
        </div>
      </Modal>

      {descarte.confirmacao}
      {excluindo && (
        <DeleteCategoryDialog
          community={community}
          categoryId={category.id}
          onCancelar={() => setExcluindo(false)}
        />
      )}
    </>
  );
}

/**
 * Uma das duas saídas de "Excluir categoria". O cartão inteiro escolhe, inclusive o efeito, como a
 * descrição do `Checkbox`; o que a opção pede a mais (`children`) fica fora do rótulo.
 */
function Destino({
  name,
  marcado,
  onEscolher,
  disabled,
  titulo,
  efeito,
  children,
}: {
  name: string;
  marcado: boolean;
  onEscolher: () => void;
  disabled?: boolean;
  titulo: string;
  efeito?: string;
  children?: ReactNode;
}) {
  const id = useId();
  return (
    <div
      className={cn(
        "rounded-md border transition-colors duration-(--duration-fast) ease-out",
        marcado ? "border-accent-readable bg-accent-muted-bg" : "border-border-default bg-surface-sidebar",
      )}
    >
      <label
        className={cn(
          "flex items-start gap-3 p-3 text-body",
          disabled ? "cursor-not-allowed text-text-secondary" : "cursor-pointer text-text-primary",
        )}
      >
        <input
          type="radio"
          name={name}
          checked={marcado}
          disabled={disabled}
          onChange={onEscolher}
          aria-labelledby={`${id}-titulo`}
          aria-describedby={efeito !== undefined ? `${id}-efeito` : undefined}
          className={cn(
            "mt-0.5 size-4 shrink-0 appearance-none rounded-full border border-border-strong bg-surface-primary",
            "checked:border-[5px] checked:border-accent-default disabled:opacity-50",
          )}
        />
        <span className="min-w-0 flex-1">
          <span id={`${id}-titulo`} className="block">
            {titulo}
          </span>
          {efeito !== undefined && (
            <span id={`${id}-efeito`} className="mt-2 block text-meta text-text-secondary">
              {efeito}
            </span>
          )}
        </span>
      </label>
      {children !== undefined && <div className="pr-3 pb-3 pl-10">{children}</div>}
    </div>
  );
}

/** "#a", "#a e #b", "#a, #b e mais 4" — o que se perde, pelo nome. */
function nomesDosCanais(canais: Channel[]): string {
  const nomes = canais.map(rotuloDoCanal);
  if (nomes.length <= 3) return new Intl.ListFormat("pt-BR").format(nomes);
  return `${nomes.slice(0, 3).join(", ")} e mais ${nomes.length - 3}`;
}

function DeleteCategoryDialog({
  community,
  categoryId,
  onCancelar,
}: {
  community: Community;
  categoryId: string;
  onCancelar?: () => void;
}) {
  const close = useUiStore((state) => state.closeChannelDialog);
  const cancelar = onCancelar ?? close;
  const showToast = useToastStore((state) => state.showToast);
  const descartarCanal = useMessageStore((state) => state.descartarCanal);
  const category = useCategory(categoryId);
  const categories = useCategories(community.id);
  const canais = useChannels(category?.channelIds ?? SEM_CANAIS);
  const canaisDeTexto = useTextChannelCount(community.id);
  const parada = useEstruturaParada(community);
  const grupo = useId();

  const others = categories.filter((item) => item.id !== categoryId);
  const [escolhida, setMoveTo] = useState(others[0]?.id ?? "");
  const moveTo = oQueResta(others, escolhida) ?? "";
  const [excluirCanais, setExcluirCanais] = useState(false);
  const [excluindo, setExcluindo] = useState(false);
  const [recusa, setRecusa] = useState<string | null>(null);

  if (!category) return null;

  const quantos = canais.length;
  // Excluir tudo não pode levar junto o último canal de texto da comunidade (§18, R-7).
  const levaOUltimo =
    canaisDeTexto - canais.filter((canal) => canal.type === "text").length <= 0;
  const emChamada = canais.reduce(
    (total, canal) => total + (canal.type === "voice" ? (canal.voiceParticipantCount ?? 0) : 0),
    0,
  );
  const semSaida = others.length === 0 && levaOUltimo;

  /**
   * §15.4: `category.delete` tem exatamente DUAS formas — mover os canais
   * (`moveChannelsTo`) **ou** apagá-los (`deleteChannels: true`). Pedir as duas na mesma
   * chamada é `E_VALIDATION`, não uma terceira forma.
   */
  async function excluir() {
    if (excluindo || category === undefined) return;
    setExcluindo(true);
    setRecusa(null);
    excluindoAqui.add(categoryId);
    try {
      await api.categoryDelete(
        excluirCanais
          ? { communityId: community.id, categoryId, deleteChannels: true }
          : { communityId: community.id, categoryId, moveChannelsTo: moveTo },
      );
      if (excluirCanais) descartarCanal(category.channelIds);
      await sincronizarComunidade(community.id);
      const nomeDoDestino = others.find((item) => item.id === moveTo)?.name;
      showToast(
        excluirCanais || quantos === 0
          ? `A categoria ${category.name} foi excluída`
          : `A categoria ${category.name} foi excluída. ${quantos === 1 ? "O canal dela foi" : "Os canais dela foram"} para ${nomeDoDestino}`,
        "success",
      );
      close();
    } catch (e) {
      setRecusa(motivoDaRecusa(codigoDoErro(e)));
    } finally {
      excluindoAqui.delete(categoryId);
      setExcluindo(false);
    }
  }

  return (
    <Modal
      open
      onClose={cancelar}
      title={`Excluir a categoria ${category.name}?`}
      size="md"
      guardClose={() => !excluindo}
    >
      <div className="flex flex-col gap-4">
        {semSaida ? (
          <p className="text-body text-text-secondary">
            Esta é a única categoria, e toda comunidade precisa de pelo menos um canal de
            texto. Crie outra categoria com um canal antes de excluir esta.
          </p>
        ) : quantos === 0 ? (
          <p className="text-body text-text-secondary">Ela está vazia, e nenhum canal muda.</p>
        ) : (
          <div role="radiogroup" aria-label="O que fazer com os canais" className="flex flex-col gap-2">
            <Destino
              name={grupo}
              marcado={!excluirCanais}
              onEscolher={() => setExcluirCanais(false)}
              disabled={excluindo || others.length === 0}
              titulo={quantos === 1 ? "Mover o canal para outra categoria" : `Mover os ${quantos} canais para outra categoria`}
            >
              {!excluirCanais && others.length > 0 ? (
                <Select
                  label="Para a categoria"
                  value={moveTo}
                  onChange={setMoveTo}
                  disabled={excluindo}
                  options={others.map((item) => ({ value: item.id, label: item.name }))}
                />
              ) : undefined}
            </Destino>
            <Destino
              name={grupo}
              marcado={excluirCanais}
              onEscolher={() => setExcluirCanais(true)}
              disabled={excluindo || levaOUltimo}
              titulo={quantos === 1 ? "Excluir o canal junto" : `Excluir os ${quantos} canais junto`}
              efeito={
                levaOUltimo
                  ? "O último canal de texto da comunidade está aqui, e ela precisa de pelo menos um."
                  : `${nomesDosCanais(canais)} ${quantos === 1 ? "some" : "somem"} para todo mundo, com as mensagens. Não pode ser desfeito.${
                      emChamada > 0
                        ? ` ${emChamada === 1 ? "1 pessoa está em chamada ali agora e sai dela" : `${emChamada} pessoas estão em chamada ali agora e saem dela`}.`
                        : ""
                    }`
              }
            />
          </div>
        )}

        <AcoesComMotivo recusa={recusa} motivo={parada} className="mt-2">
          <Button variant="secondary" onClick={cancelar} disabled={excluindo} autoFocus>
            {semSaida ? "Fechar" : "Cancelar"}
          </Button>
          {!semSaida && (
            <Button
              variant="danger"
              loading={excluindo}
              disabled={parada !== null}
              onClick={() => void excluir()}
            >
              {excluirCanais
                ? quantos === 1
                  ? "Excluir categoria e canal"
                  : `Excluir categoria e ${quantos} canais`
                : "Excluir categoria"}
            </Button>
          )}
        </AcoesComMotivo>
      </div>
    </Modal>
  );
}

/* ─── Mover para outra categoria ──────────────────────────────────── */

/**
 * §10 3.4 (emenda de 2026-12-11) — o caminho sem arrasto para levar um canal a outra
 * categoria. Ele cai no fim dela (§14), e só troca de lugar na tela quando volta do log.
 */
function MoveChannelModal({ community, channel }: { community: Community; channel: Channel }) {
  const close = useUiStore((state) => state.closeChannelDialog);
  const categories = useCategories(community.id);
  const parada = useEstruturaParada(community);
  const outras = categories.filter((item) => item.id !== channel.categoryId);
  const [escolhida, setDestino] = useState(outras[0]?.id ?? "");
  const destino = oQueResta(outras, escolhida) ?? "";
  const [movendo, setMovendo] = useState(false);
  const [recusa, setRecusa] = useState<string | null>(null);
  const previa = previaDePermissoesAoMover(channel.id, destino);

  async function mover(event: FormEvent) {
    event.preventDefault();
    const alvo = categories.find((item) => item.id === destino);
    if (movendo || alvo === undefined || parada !== null) return;
    setMovendo(true);
    setRecusa(null);
    try {
      const aviso = avisoDePermissoesAoMover(channel.id, alvo.id);
      await api.channelMove({
        communityId: community.id,
        channelId: channel.id,
        categoryId: alvo.id,
        ...dicaParaOFim(alvo.channelIds, channel.id),
      });
      await sincronizarComunidade(community.id);
      if (aviso !== null) useToastStore.getState().showToast(aviso, "info");
      close();
    } catch (e) {
      setRecusa(motivoDaRecusa(codigoDoErro(e)));
    } finally {
      setMovendo(false);
    }
  }

  return (
    <Modal open onClose={close} title={`Mover ${rotuloDoCanal(channel)}`} size="sm" guardClose={() => !movendo}>
      <form onSubmit={(event) => void mover(event)} className="flex flex-col gap-4">
        <Select
          label="Para a categoria"
          value={destino}
          onChange={setDestino}
          disabled={movendo}
          options={outras.map((item) => ({ value: item.id, label: item.name }))}
          hint="O canal entra no fim da categoria."
        />
        {previa !== null && <p className="text-meta text-text-secondary">{previa}</p>}

        <AcoesComMotivo recusa={recusa} motivo={parada} className="mt-2">
          <Button variant="secondary" onClick={close} disabled={movendo}>
            Cancelar
          </Button>
          <Button type="submit" loading={movendo} disabled={parada !== null || destino === ""}>
            Mover
          </Button>
        </AcoesComMotivo>
      </form>
    </Modal>
  );
}

/* ─── Router ──────────────────────────────────────────────────────── */

function EditCategoryRoute({ community, categoryId }: { community: Community; categoryId: string }) {
  const category = useCategory(categoryId);
  return category ? <EditCategoryModal community={community} category={category} /> : null;
}

/**
 * O diálogo aberto perde o chão quando outra pessoa exclui o alvo ou tira de mim a permissão
 * (§18). Ele fecha e diz por quê: sumir calado parecia erro do aplicativo.
 */
function useFecharSemChao(community: Community, canal: Channel | undefined, categoria: Category | undefined) {
  const dialog = useUiStore((state) => state.channelDialog);
  const close = useUiStore((state) => state.closeChannelDialog);
  const showToast = useToastStore((state) => state.showToast);
  const gereCanais = useHasPermission(community.id, "manage_channels");
  const gereCargos = useHasPermission(community.id, "manage_roles");

  const pode = gereCanais || (gereCargos && (dialog?.kind === "edit-channel" || dialog?.kind === "edit-category"));
  const alvoId =
    dialog === null
      ? null
      : "channelId" in dialog
        ? dialog.channelId
        : dialog.kind === "edit-category" || dialog.kind === "delete-category"
          ? dialog.categoryId
          : null;
  const nome = canal !== undefined ? rotuloDoCanal(canal) : categoria !== undefined ? `A categoria ${categoria.name}` : null;
  const temAlvo = alvoId === null || nome !== null;
  /** O que valia na última vez que o diálogo tinha tudo de pé; só a mudança é notícia. */
  const antes = useRef<{ alvoId: string | null; pode: boolean; nome: string | null } | null>(null);

  useEffect(() => {
    if (dialog === null) {
      antes.current = null;
      return;
    }
    const anterior = antes.current;
    if (temAlvo && (pode || anterior?.pode !== true)) {
      antes.current = { alvoId, pode, nome };
      return;
    }
    antes.current = null;
    close();
    if (!temAlvo) {
      const novidade = anterior?.nome != null && alvoId !== null && !excluindoAqui.has(alvoId);
      if (novidade && dialog.kind !== "delete-channel" && dialog.kind !== "delete-category")
        showToast(`${anterior.nome} ${"channelId" in dialog ? "foi excluído" : "foi excluída"} enquanto você editava`, "info");
      return;
    }
    showToast("Você não gerencia mais os canais desta comunidade", "info");
  }, [dialog, temAlvo, pode, alvoId, nome, close, showToast]);
}

/**
 * §10, 3.4 — os sete diálogos de gestão de canal e categoria. Ficam num
 * componente só porque compartilham o mesmo slot de estado (`channelDialog`)
 * e nunca aparecem dois ao mesmo tempo.
 */
export function ChannelDialogs({ community }: { community: Community }) {
  const dialog = useUiStore((state) => state.channelDialog);
  const channelId =
    dialog && "channelId" in dialog ? dialog.channelId : null;
  const channel = useChannel(channelId);
  const categoria = useCategory(
    dialog?.kind === "edit-category" || dialog?.kind === "delete-category" ? dialog.categoryId : null,
  );
  useFecharSemChao(community, channel, categoria);

  if (!dialog) return null;

  switch (dialog.kind) {
    case "create-channel":
      return (
        <CreateChannelModal
          community={community}
          categoryId={dialog.categoryId}
        />
      );
    case "edit-channel":
      return channel ? (
        <EditChannelModal key={channel.id} community={community} channel={channel} />
      ) : null;
    case "delete-channel":
      return channel ? (
        <DeleteChannelDialog community={community} channel={channel} />
      ) : null;
    case "move-channel":
      return channel ? <MoveChannelModal community={community} channel={channel} /> : null;
    case "create-category":
      return <CreateCategoryModal community={community} />;
    case "edit-category":
      return <EditCategoryRoute community={community} categoryId={dialog.categoryId} />;
    case "delete-category":
      return (
        <DeleteCategoryDialog
          community={community}
          categoryId={dialog.categoryId}
        />
      );
  }
}

import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { Dispatch, SetStateAction } from "react";
import { Plus } from "lucide-react";
import { cn } from "../../lib/cn";
import { Button } from "../../components/ui/Button";
import { Recusa } from "../channels/Recusa";
import { RoleEditor } from "./RoleEditor";
import { RoleList } from "./RoleList";
import { porQueNaoMove } from "./ordemDosCargos";
import {
  camposDoCargo,
  CARGO_EM_BRANCO,
  cargoSujo,
  ID_DO_CARGO_NOVO,
  semOEnviado,
  type AcompanharEscrita,
  type RascunhoDeCargo,
  type RascunhosDeCargo,
} from "./rascunhosDaComunidade";
import { api } from "../../ipc/api";
import { codigoDoErro } from "../../ipc/frames";
import { sincronizarComunidade } from "../../live/sincronizacao";
import { CARGO_SUMIU, dicaSemHost, motivoDaRecusa } from "../../live/recusas";
import { useHostStatus } from "../../store/connectionStore";
import { useToastStore } from "../../store/toastStore";
import {
  selectLocalTopPosition,
  useCommunityStore,
  useFindMembers,
  useRoles,
} from "../../store/communityStore";
import type { Community } from "../../domain/types";

export interface RolesTabProps {
  community: Community;
  /** O que está por salvar, por cargo. Mora em `CommunitySettings`, que pergunta antes de fechar. */
  rascunhos: RascunhosDeCargo;
  setRascunhos: Dispatch<SetStateAction<RascunhosDeCargo>>;
  acompanhar: AcompanharEscrita;
}

/**
 * 3.2 Gestão de cargos e permissões — lista à esquerda, editor à direita.
 *
 * Esta aba decide QUAL cargo está selecionado e é dona das escritas e da ordem; o que cada cargo
 * é fica no `RoleEditor`, e a ordem na `RoleList`.
 */
export function RolesTab({ community, rascunhos, setRascunhos, acompanhar }: RolesTabProps) {
  const findMembers = useFindMembers();
  const roles = useRoles(community.id);
  // `topRank(autor)` de §9.3 — a lista precisa dele para não oferecer movimento que R-4 recusa.
  const minhaPosicao = useCommunityStore((state) =>
    selectLocalTopPosition(state, community.id),
  );
  const hostStatus = useHostStatus(community);
  const semHost = hostStatus !== "online";

  // Abre no primeiro cargo que dá para mexer: o Fundador, no topo, não se edita.
  const inicial = roles.find((r) => porQueNaoMove(r, minhaPosicao) === null) ?? roles.at(-1);
  const [selectedId, setSelectedId] = useState(
    rascunhos[ID_DO_CARGO_NOVO] !== undefined ? ID_DO_CARGO_NOVO : inicial?.id,
  );
  /** O mesmo, para a escrita que termina depois de a pessoa já ter ido a outro cargo. */
  const selecionadoAgora = useRef(selectedId);
  useLayoutEffect(() => {
    selecionadoAgora.current = selectedId;
  }, [selectedId]);
  /** A escrita no ar, pelo nome e pelo cargo: só o botão dela gira. */
  const [emCurso, setEmCurso] = useState<string | null>(null);
  /** A mesma verdade que `emCurso`, legível no mesmo quadro em que é escrita. */
  const ocupadoRef = useRef(false);
  const [recusa, setRecusa] = useState<{ de: string; texto: string } | null>(null);
  const [mobileEditing, setMobileEditing] = useState(false);
  const [section, setSection] = useState("permissions");
  const showToast = useToastStore((state) => state.showToast);

  // Ir ao editor, voltar dele e o cargo que sai tiram da tela o que tinha o foco. Ele vai para a
  // linha do cargo aberto e, com a lista escondida (janela estreita), para “Todos os cargos”.
  const raiz = useRef<HTMLDivElement>(null);
  const [focar, setFocar] = useState(0);
  useLayoutEffect(() => {
    if (focar === 0) return;
    const linha = raiz.current?.querySelector<HTMLElement>("[data-cargo][aria-current='true']");
    // Perguntar à tela, e não a `activeElement`: a linha que acabou de se esconder com o foco ainda
    // responde por ele, e só o perde no quadro seguinte.
    const aVista = linha != null && linha.checkVisibility?.() !== false;
    (aVista ? linha : raiz.current?.querySelector<HTMLElement>("[data-voltar-aos-cargos]"))?.focus();
  }, [focar]);

  const rascunhoNovo = rascunhos[ID_DO_CARGO_NOVO];
  const novo =
    rascunhoNovo === undefined
      ? null
      : { ...CARGO_EM_BRANCO, ...camposDoCargo(CARGO_EM_BRANCO, rascunhoNovo) };
  const criando = selectedId === ID_DO_CARGO_NOVO && novo !== null;
  const selected = criando
    ? CARGO_EM_BRANCO
    : (roles.find((role) => role.id === selectedId) ?? inicial);
  const naoSalvos = new Set(
    roles.filter((role) => cargoSujo(role, rascunhos[role.id])).map((role) => role.id),
  );

  // §18 — outra pessoa excluiu o cargo aberto. Mostrar outro no lugar, calado, fazia a edição
  // seguinte cair no cargo errado.
  const aberto = useRef<{ id: string; nome: string } | null>(null);
  useEffect(() => {
    const role = roles.find((r) => r.id === selectedId);
    if (role !== undefined || selectedId === ID_DO_CARGO_NOVO) {
      aberto.current = role === undefined ? null : { id: role.id, nome: role.name };
      return;
    }
    const saiu = aberto.current;
    if (saiu === null || emCurso === `excluir:${saiu.id}`) return;
    aberto.current = null;
    setRascunhos(({ [saiu.id]: _dele, ...outros }) => outros);
    setSelectedId(inicial?.id);
    setMobileEditing(false);
    setFocar((n) => n + 1);
    showToast(`O cargo ${saiu.nome} foi excluído por outra pessoa`, "info");
  }, [roles, selectedId, emCurso, inicial?.id, setRascunhos, showToast]);

  // Quem tem o cargo vem do roster do núcleo: `member.setRoles` é op de §15.4 e a lista
  // reage porque `sincronizarMembros` reconsulta depois de cada escrita.
  const membersWithRole = useMemo(() => {
    if (!selected) return [];
    return findMembers(community.id).filter((member) =>
      member.roleIds.includes(selected.id),
    );
  }, [community.id, selected, findMembers]);

  function escrever(de: string, acao: () => Promise<void>, aoSucesso?: () => void) {
    // A guarda mora num ref, e não no estado: `emCurso` só vale no render seguinte, então dois
    // cliques no MESMO quadro passavam os dois pela porta e criavam dois cargos de uma vez.
    if (ocupadoRef.current) return;
    ocupadoRef.current = true;
    setEmCurso(de);
    setRecusa(null);
    void (async () => {
      try {
        await acompanhar(async () => {
          await acao();
          await sincronizarComunidade(community.id);
        });
        aoSucesso?.();
      } catch (e) {
        const code = codigoDoErro(e);
        setRecusa({ de, texto: code === "E_NOT_FOUND" ? CARGO_SUMIU : motivoDaRecusa(code) });
      } finally {
        ocupadoRef.current = false;
        setEmCurso(null);
      }
    })();
  }

  function guardar(roleId: string, rascunho: RascunhoDeCargo | null) {
    setRascunhos(({ [roleId]: _anterior, ...outros }) =>
      rascunho === null ? outros : { ...outros, [roleId]: rascunho },
    );
  }

  function selecionar(roleId: string) {
    // O cargo novo em que nada foi preenchido não vira pendência ao sair dele.
    if (criando && roleId !== ID_DO_CARGO_NOVO && !cargoSujo(CARGO_EM_BRANCO, rascunhoNovo)) {
      guardar(ID_DO_CARGO_NOVO, null);
    }
    // A recusa de um cargo fica com ele: é lá que está o que não foi salvo.
    setRecusa((atual) => (atual?.de.startsWith("mover:") ? null : atual));
    setSelectedId(roleId);
  }

  /**
   * §6.4.1 — `role.move` manda os VIZINHOS observados, não uma posição. O `fold` ordena por
   * `rank` ascendente e usa o seguinte como teto, então `afterRoleId` é o cargo logo ABAIXO
   * do destino na lista exibida (que é `rank DESC`). Sem ninguém abaixo, o destino é o fundo
   * e o que se manda é `beforeRoleId`: o cargo que vai ficar acima.
   */
  function moverCargo(roleId: string, paraIndice: number) {
    const nova = roles.filter((r) => r.id !== roleId);
    nova.splice(paraIndice, 0, roles.find((r) => r.id === roleId)!);
    const abaixo = nova[paraIndice + 1];
    const acima = nova[paraIndice - 1];
    escrever(`mover:${roleId}`, async () => {
      await api.roleMove({
        communityId: community.id,
        roleId,
        ...(abaixo !== undefined
          ? { afterRoleId: abaixo.id }
          : acima !== undefined
            ? { beforeRoleId: acima.id }
            : {}),
      });
    });
  }

  if (!selected) return null;

  const recusaDaOrdem = recusa?.de.startsWith("mover:") ? recusa.texto : null;

  return (
    <div ref={raiz} className="flex h-full min-h-0 flex-1 gap-5">
      {/* Lista de cargos — em janela estreita, a primeira das duas telas (§10, 3.2). */}
      <div
        className={cn(
          "flex w-full flex-col gap-3 min-[900px]:w-56 min-[900px]:shrink-0 min-[900px]:border-r min-[900px]:border-border-subtle min-[900px]:pr-4",
          mobileEditing && "hidden min-[900px]:flex",
        )}
      >
        <Button
          variant="secondary"
          size="sm"
          className="shrink-0"
          leadingIcon={<Plus size={16} strokeWidth={2} aria-hidden="true" />}
          onClick={() => {
            // Nada é criado aqui: o cargo existe no "Criar cargo", já com nome e permissões.
            if (rascunhoNovo === undefined) guardar(ID_DO_CARGO_NOVO, {});
            setRecusa(null);
            setSelectedId(ID_DO_CARGO_NOVO);
            setMobileEditing(true);
            // O formulário que acaba de abrir leva o foco ao nome sozinho.
            if (criando) setFocar((n) => n + 1);
          }}
        >
          Novo cargo
        </Button>

        <RoleList
          roles={roles}
          selectedId={selected.id}
          onSelect={(roleId, origem) => {
            selecionar(roleId);
            if (origem !== "clique") return;
            setMobileEditing(true);
            setFocar((n) => n + 1);
          }}
          mover={moverCargo}
          movendoId={emCurso?.startsWith("mover:") ? emCurso.slice("mover:".length) : null}
          motivoParado={semHost ? `A ordem dos cargos ${dicaSemHost(hostStatus)}` : null}
          minhaPosicao={minhaPosicao}
          novo={novo}
          naoSalvos={naoSalvos}
        />

        {recusaDaOrdem !== null ? (
          <Recusa texto={recusaDaOrdem} />
        ) : (
          <p className="shrink-0 text-meta text-text-secondary">
            {semHost
              ? `A ordem dos cargos ${dicaSemHost(hostStatus)}.`
              : "Um cargo só modera e edita os que estão abaixo dele. Arraste para mudar a ordem."}
          </p>
        )}
      </div>

      <RoleEditor
        key={selected.id}
        community={community}
        selected={selected}
        novo={criando}
        rascunho={rascunhos[selected.id] ?? {}}
        onRascunho={(rascunho) => guardar(selected.id, rascunho)}
        onSalvo={(enviado) =>
          setRascunhos(({ [selected.id]: atual = {}, ...outros }) => ({ ...outros, [selected.id]: semOEnviado(atual, enviado) }))
        }
        membersWithRole={membersWithRole}
        semHost={semHost}
        emCurso={emCurso}
        recusa={recusa}
        escrever={escrever}
        mobileEditing={mobileEditing}
        section={section}
        onSelectSection={setSection}
        onBack={() => {
          setMobileEditing(false);
          setFocar((n) => n + 1);
        }}
        onCriado={(roleId, enviado) => {
          // O que se mexeu enquanto ele era criado fica por salvar no cargo que nasceu.
          setRascunhos(({ [ID_DO_CARGO_NOVO]: atual = {}, ...outros }) => ({ ...outros, [roleId]: semOEnviado(atual, enviado) }));
          if (selecionadoAgora.current !== ID_DO_CARGO_NOVO) return;
          setSelectedId(roleId);
          setFocar((n) => n + 1);
        }}
        onDescartarNovo={() => {
          guardar(ID_DO_CARGO_NOVO, null);
          setRecusa(null);
          setSelectedId(inicial?.id);
          setMobileEditing(false);
          setFocar((n) => n + 1);
        }}
        onExcluido={() => {
          // O vizinho de baixo toma o lugar: o cargo base nunca é excluído, então há sempre um.
          const i = roles.findIndex((role) => role.id === selected.id);
          guardar(selected.id, null);
          setSelectedId(roles[i + 1]?.id);
          setMobileEditing(false);
          setFocar((n) => n + 1);
        }}
      />
    </div>
  );
}

import { useEffect, useRef, useState } from "react";
import { FilterField } from "../../components/ui/FilterField";
import { normalize } from "../../lib/normalize";
import { cn } from "../../lib/cn";
import { Avatar } from "../../components/ui/Avatar";
import { Button } from "../../components/ui/Button";
import { Checkbox } from "../../components/ui/Checkbox";
import { Modal } from "../../components/ui/Modal";
import { Tabs } from "../../components/ui/Tabs";
import { TextField } from "../../components/ui/TextField";
import { Toggle } from "../../components/ui/Toggle";
import { SettingsRow } from "./SettingsLayout";
import { api } from "../../ipc/api";
import { numeroDaCor, numeroMaisProximo } from "../../ipc/cores";
import { ColorPicker } from "../../components/ui/ColorPicker";
import { AMOSTRAS_DE_CARGO } from "../../lib/amostrasDeCor";
import { numeroDaCorLivre, TINTA_ESCURA } from "../../lib/cor";
import { CONTRASTE_DO_NOME } from "../../lib/role";
import { dicaSemHost } from "../../live/recusas";
import { useHostStatus } from "../../store/connectionStore";
import { useToastStore } from "../../store/toastStore";
import { PERMISSION_GROUPS } from "../../mocks/dataset";
import { selectCanActOnRole, selectCanModerate, selectLocalPermissions, selectMemberRoleIds, useCommunityStore, rotuloDoMembro } from "../../store/communityStore";
import { NomeDeMembro } from "../members/NomeDeMembro";
import type { Community, Member, Permission, Role, RoleColor } from "../../domain/types";
import { PROIBIDAS_NO_BASE } from "../../domain/permissoes";

export interface RoleEditorProps {
  novo?: boolean;
  community: Community;
  /** Cargo em edição — o rascunho é dele, e trocar de cargo o descarta. */
  selected: Role;
  membersWithRole: Member[];
  semHost: boolean;
  ocupado: boolean;
  /** Mensagem de recusa da última op, mostrada acima dos botões. */
  recusa: string | null;
  /** Envia a op, reconsulta e trata a recusa — vem da aba. */
  comRecusa: (acao: () => Promise<void>, aoSucesso?: () => void) => void;
  /** §16 Mobile: volta para a lista, que é a primeira das duas telas. */
  mobileEditing: boolean;
  /** Aba interna do editor — vive na aba de cargos porque criar um cargo
   *  novo volta para "Permissões". */
  section: string;
  onSelectSection: (id: string) => void;
  onBack: () => void;
  onDeleted: () => void;
}

/**
 * Editor do cargo selecionado (§10, 3.2).
 *
 * U-23: tem rascunho e botão. O auto-save saiu porque `role.update` é op síncrona
 * de §15.4 num log append-only com o rate limit de §14.4 — marcar permissões uma a uma
 * mandava uma op por clique (`F-12`). O rascunho pertence a UM cargo: trocar de cargo na
 * lista descarta o que não foi salvo, e é por isso que ele carrega o próprio `roleId`.
 */
export function RoleEditor({
  novo = false,
  community,
  selected,
  membersWithRole,
  semHost,
  ocupado,
  recusa,
  comRecusa,
  mobileEditing,
  section,
  onSelectSection,
  onBack,
  onDeleted,
}: RoleEditorProps) {
  const nome = useRef<HTMLInputElement>(null);
  const aguardandoNome = useRef(novo);
  useEffect(() => {
    if (aguardandoNome.current && !ocupado && nome.current && !nome.current.disabled) {
      aguardandoNome.current = false;
      nome.current.focus();
      nome.current.select();
    }
  }, [ocupado]);
  const dicaHost = dicaSemHost(useHostStatus(community));
  const showToast = useToastStore((state) => state.showToast);
  /**
   * §20.3 (regra 8): a tela não oferece o que o `fold` já recusa. Três eixos independentes
   * decidem o que fica inerte aqui — hierarquia (R-4), imutabilidade do Fundador
   * (`E_FOUNDER_IMMUTABLE`) e as duas anti-escaladas de permissão (R-5 e R-11). Nenhum deles
   * é autorização: quem decide continua sendo o núcleo, e a recusa nomeada segue sendo
   * traduzida em `recusa`.
   */
  const podeMexer = useCommunityStore((state) =>
    selectCanActOnRole(state, community.id, selected),
  );
  // Chave estável: o seletor devolveria um `Set` novo a cada render e a store re-renderizaria
  // para sempre. Mesmo padrão que o popover de perfil já usa para os cargos do alvo.
  const minhasPermissoesChave = useCommunityStore((state) =>
    [...selectLocalPermissions(state, community.id)].sort().join("|"),
  );
  const minhasPermissoes = new Set<Permission>(
    minhasPermissoesChave === "" ? [] : (minhasPermissoesChave.split("|") as Permission[]),
  );
  const motivoBloqueio = selected.isFounder
    ? "O cargo Fundador não é editável"
    : podeMexer
      ? null
      : "Este cargo está acima do seu na hierarquia";
  const [filtro, setFiltro] = useState("");
  const termo = normalize(filtro.trim());
  const grupos = PERMISSION_GROUPS.map((group) => ({
    ...group,
    permissions: group.permissions.filter((permission) =>
      normalize(`${group.label} ${permission.label}`).includes(termo),
    ),
  })).filter((group) => group.permissions.length > 0);

  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const [rascunho, setRascunho] = useState<{
    roleId: string;
    name: string;
    color: RoleColor;
    /** §6.4.2 (emenda de 2026-12-08) — cor livre `#rrggbb`; ausente, vale `color`. */
    colorRgb?: string;
    mentionable: boolean;
    permissions: Permission[];
  } | null>(null);

  const draft =
    rascunho?.roleId === selected.id
      ? rascunho
      : {
          roleId: selected.id,
          name: selected.name,
          color: selected.color,
          colorRgb: selected.colorRgb,
          mentionable: selected.mentionable,
          permissions: selected.permissions,
        };

  // R-12 recusa deletar o cargo base (`E_BASE_ROLE_REQUIRED`); R-4 recusa o que está acima.
  const canDelete = podeMexer && !selected.isDefault;

  /**
   * Conjuntos das permissões: um deles responde a comparação de "sujo", o
   * outro as caixas de PERMISSION_GROUPS. Montados uma vez, em vez de a lista
   * ser varrida por permissão perguntada.
   */
  const salvas = new Set(selected.permissions);
  const marcadas = new Set(draft.permissions);

  /** Motivo pelo qual uma permissão específica não é marcável, ou `null` se for. */
  function bloqueioDaPermissao(permission: Permission): string | null {
    if (motivoBloqueio !== null) return motivoBloqueio;
    if (selected.isDefault && PROIBIDAS_NO_BASE.has(permission))
      return "O cargo base é de todo mundo — permissão de gestão ou moderação nele valeria para a comunidade inteira";
    // R-5: ninguém concede o que não tem. Permissão JÁ salva no cargo continua marcável para
    // ser RETIRADA — tirar não é escalada, e travá-la deixaria o cargo sem quem o desfizesse.
    if (!minhasPermissoes.has(permission) && !salvas.has(permission))
      return "Você não tem esta permissão";
    return null;
  }
  const sujo =
    draft.name !== selected.name ||
    draft.color !== selected.color ||
    (draft.colorRgb ?? null) !== (selected.colorRgb ?? null) ||
    draft.mentionable !== selected.mentionable ||
    draft.permissions.length !== selected.permissions.length ||
    draft.permissions.some((perm) => !salvas.has(perm));

  function togglePermission(permission: Permission) {
    setRascunho({
      ...draft,
      permissions: marcadas.has(permission)
        ? draft.permissions.filter((item) => item !== permission)
        : [...draft.permissions, permission],
    });
  }

  function salvar() {
    // A cor livre leva a curada mais próxima no `u8` (§6.4.2 regra 1); a curada sozinha a
    // limpa (regra 2). Qualquer mudança de cor manda `color`, por isso.
    const corMudou = draft.color !== selected.color || (draft.colorRgb ?? null) !== (selected.colorRgb ?? null);
    const cor = draft.colorRgb !== undefined ? numeroMaisProximo(draft.colorRgb, "cargo") : numeroDaCor(draft.color);
    const permissionsMudaram =
      draft.permissions.length !== selected.permissions.length ||
      draft.permissions.some((perm) => !salvas.has(perm));
    comRecusa(
      async () => {
        await api.roleUpdate({
          communityId: community.id,
          roleId: draft.roleId,
          ...(draft.name !== selected.name ? { name: draft.name } : {}),
          ...(corMudou && cor !== null ? { color: cor } : {}),
          ...(corMudou && draft.colorRgb !== undefined ? { colorRgb: numeroDaCorLivre(draft.colorRgb) } : {}),
          ...(draft.mentionable !== selected.mentionable ? { mentionable: draft.mentionable } : {}),
          ...(permissionsMudaram ? { permissions: draft.permissions } : {}),
        });
      },
      () => {
        setRascunho(null);
        showToast("Alterações salvas", "success");
      },
    );
  }

  return (
    <>
  <div
    className={cn(
      "@container flex min-w-0 flex-1 flex-col gap-3 overflow-y-auto scroll-pb-16 pr-2",
      !mobileEditing && "hidden min-[900px]:flex",
    )}
  >
    <button
      type="button"
      onClick={onBack}
      className="self-start text-meta text-text-secondary min-[900px]:hidden"
    >
      ← Todos os cargos
    </button>

    <div className="grid shrink-0 items-start gap-4 @min-[472px]:grid-cols-[minmax(0,1fr)_280px]">
      <TextField
        ref={nome}
        label="Nome do cargo"
        value={draft.name}
        onChange={(value) => setRascunho({ ...draft, name: value })}
        limiteCp={32}
        showCounter
        error={
          draft.name.trim() === "" ? "O cargo precisa de um nome" : undefined
        }
        disabled={motivoBloqueio !== null}
      />

      {/*
        §6.4.2 (emenda de 2026-12-08) — as sete cores de cargo, mais a personalizada. O
        rascunho muda ao arrastar; só "Salvar" escreve. A personalizada avisa quando fica
        escura demais como texto, e nas conversas o nome é clareado até ler.
      */}
      <ColorPicker
        label="Cor"
        amostras={AMOSTRAS_DE_CARGO}
        value={
          draft.colorRgb !== undefined
            ? { tipo: "livre", hex: draft.colorRgb }
            : { tipo: "curada", id: draft.color }
        }
        onChange={(escolha) =>
          setRascunho(
            escolha.tipo === "livre"
              ? { ...draft, colorRgb: escolha.hex }
              : { ...draft, color: escolha.id as RoleColor, colorRgb: undefined },
          )
        }
        aviso={{
          fundo: TINTA_ESCURA,
          minimo: CONTRASTE_DO_NOME,
          texto: "Pouco contraste com o fundo escuro: nas conversas, o nome de quem tem este cargo aparece clareado para continuar legível.",
        }}
        disabled={motivoBloqueio !== null}
      />
    </div>

    {motivoBloqueio !== null && (
      <p className="rounded-md border border-border-default bg-surface-primary p-3 text-meta text-text-secondary">
        {motivoBloqueio}. Você continua vendo o que ele concede.
      </p>
    )}

    <Toggle
      checked={draft.mentionable ?? false}
      onChange={(mentionable) => setRascunho({ ...draft, mentionable })}
      label="Mencionável"
      description="Permite mencionar o cargo com @ nas mensagens."
      disabled={motivoBloqueio !== null}
    />

    <Tabs
      orientation="horizontal"
      activeId={section}
      onSelect={onSelectSection}
      items={[
        { id: "permissions", label: "Permissões" },
        { id: "members", label: `Membros (${membersWithRole.length})` },
      ]}
    />

    <div className="flex flex-col">
      {section === "permissions" && (
        <div className="mb-4">
          <FilterField label="Buscar permissão" value={filtro} onChange={setFiltro} />
          {grupos.length === 0 && (
            <p role="status" className="mt-3 text-body text-text-secondary">Nenhuma permissão encontrada.</p>
          )}
        </div>
      )}
      {section === "permissions" &&
        grupos.map((group) => (
          <fieldset key={group.id} className="mb-5 min-w-0 last:mb-0">
            <legend className="mb-2 text-body-emphasis text-text-primary">{group.label}</legend>
            <div className="grid gap-x-4 gap-y-1 @min-[440px]:grid-cols-2">
              {group.permissions.map((permission) => {
                const bloqueio = bloqueioDaPermissao(permission.id);
                return (
                  <Checkbox
                    key={permission.id}
                    className="min-h-8 rounded-md px-1 hover:bg-surface-elevated"
                    checked={marcadas.has(permission.id)}
                    onChange={() => togglePermission(permission.id)}
                    label={permission.label}
                    disabled={bloqueio !== null}
                    {...(bloqueio !== null ? { title: bloqueio } : {})}
                  />
                );
              })}
            </div>
          </fieldset>
        ))}

      {section === "members" && (
        <div className="flex flex-col gap-2">
          {membersWithRole.length === 0 && (
            <p className="text-body text-text-tertiary">
              Nenhum membro tem o cargo {selected.name || "sem nome"} ainda.
            </p>
          )}
          {membersWithRole.map((member) => (
            <MembroDoCargo
              key={member.identityId}
              communityId={community.id}
              member={member}
              /* O cargo base é de todo mundo por R-3: retirá-lo de alguém é
                 `E_BASE_ROLE_REQUIRED`, então nem se oferece. */
              removivel={!selected.isDefault}
              semHost={semHost}
              dicaHost={dicaHost}
              ocupado={ocupado}
              onRemove={() =>
                comRecusa(async () => {
                  const atuais = selectMemberRoleIds(
                    useCommunityStore.getState(),
                    community.id,
                    member.identityId,
                  );
                  await api.memberSetRoles({
                    communityId: community.id,
                    targetKey: member.identityId,
                    roleIds: atuais.filter((id) => id !== selected.id),
                  });
                })
              }
            />
          ))}
        </div>
      )}
    </div>

    {recusa !== null && (
      <p role="alert" className="rounded-md border border-feedback-danger/40 bg-surface-primary p-3 text-meta text-feedback-danger">
        {recusa}
      </p>
    )}

    {/* U-23 — salvamento explícito: sujo, carregando, e fora do ar com tooltip. */}
    <div className="sticky bottom-0 z-10 mt-auto flex flex-wrap items-center gap-2 border-t border-border-subtle bg-surface-primary py-2">
      <Button
        size="sm"
        onClick={salvar}
        loading={ocupado}
        disabled={!sujo || semHost || motivoBloqueio !== null || draft.name.trim() === ""}
        title={motivoBloqueio ?? (semHost ? dicaHost : undefined)}
      >
        Salvar alterações
      </Button>
      {sujo && (
        <Button variant="ghost" size="sm" onClick={() => setRascunho(null)} disabled={ocupado}>
          Descartar
        </Button>
      )}
      {canDelete && (
        <Button
          variant="ghost"
          size="sm"
          className="ml-auto hover:bg-feedback-danger/10!"
          onClick={() => setConfirmingDelete(true)}
        >
          <span className="text-feedback-danger">Deletar cargo</span>
        </Button>
      )}
    </div>
  </div>

  {confirmingDelete && (
    <Modal
      open
      onClose={() => setConfirmingDelete(false)}
      title="Deletar cargo?"
      size="sm"
    >
      <div className="flex flex-col gap-4">
        <p className="text-body text-text-secondary">
          {membersWithRole.length > 0
            ? `Este cargo tem ${membersWithRole.length} ${
                membersWithRole.length === 1 ? "membro" : "membros"
              }. Remover o cargo, não os membros?`
            : `O cargo ${selected.name || "sem nome"} será removido desta comunidade.`}
        </p>
        <div className="mt-2 flex justify-end gap-2">
          <Button
            variant="secondary"
            onClick={() => setConfirmingDelete(false)}
          >
            Cancelar
          </Button>
          <Button
            variant="danger"
            loading={ocupado}
            disabled={semHost}
            title={semHost ? dicaHost : undefined}
            onClick={() =>
              comRecusa(async () => {
                await api.roleDelete({ communityId: community.id, roleId: selected.id });
                setConfirmingDelete(false);
                onDeleted();
              })
            }
          >
            Deletar cargo
          </Button>
        </div>
      </div>
    </Modal>
  )}
    </>
  );
}

/**
 * Linha da aba "Membros com este cargo".
 *
 * O "Remover" é `member.setRoles` sobre outra pessoa, e por isso passa pelo estágio 12 de
 * §9.3: Fundador original e host corrente são imunes, e alvo com hierarquia igual ou
 * superior é `E_HIERARCHY`. Aqui é ação de moderação, então a regra de §15 é **esconder** —
 * o botão some, não fica desabilitado. Precisa ser um componente próprio porque
 * `selectCanModerate` é um hook e a lista é um `map`.
 */
function MembroDoCargo({
  communityId,
  member,
  removivel,
  semHost,
  dicaHost,
  ocupado,
  onRemove,
}: {
  communityId: string;
  member: Member;
  removivel: boolean;
  semHost: boolean;
  dicaHost: string;
  ocupado: boolean;
  onRemove: () => void;
}) {
  const podeModerar = useCommunityStore((state) =>
    selectCanModerate(state, communityId, member.identityId),
  );
  return (
    <SettingsRow
      action={
        removivel && podeModerar ? (
          <Button
            variant="ghost"
            size="sm"
            disabled={semHost || ocupado}
            title={semHost ? dicaHost : undefined}
            onClick={onRemove}
          >
            Remover
          </Button>
        ) : undefined
      }
    >
      <span className="flex items-center gap-2">
        <Avatar name={rotuloDoMembro(member)} color={member.avatarColor} rgb={member.avatarRgb} imageId={member.avatarImageId} size="sm" />
        <NomeDeMembro
          communityId={member.communityId}
          identityId={member.identityId}
          mostrarHandle
          nomeClassName="text-body text-text-primary"
        />
      </span>
    </SettingsRow>
  );
}

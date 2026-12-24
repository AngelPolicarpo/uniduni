import { useRef, useState } from "react";
import { ChevronLeft, Lock } from "lucide-react";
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
import { AcoesComMotivo, Recusa } from "../channels/Recusa";
import { SettingsRow } from "./SettingsLayout";
import {
  camposDoCargo,
  cargoParaCriar,
  cargoSujo,
  mudancasDoCargo,
  type RascunhoDeCargo,
} from "./rascunhosDaComunidade";
import { O_QUE_PERMITE } from "./oQuePermite";
import { api } from "../../ipc/api";
import { ColorPicker } from "../../components/ui/ColorPicker";
import { AMOSTRAS_DE_CARGO } from "../../lib/amostrasDeCor";
import { CONTRASTE_DO_NOME, FUNDO_DO_NOME } from "../../lib/role";
import { dicaSemHost } from "../../live/recusas";
import { useHostStatus } from "../../store/connectionStore";
import { useToastStore } from "../../store/toastStore";
import { PERMISSION_GROUPS } from "../../mocks/dataset";
import { selectCanActOnRole, selectCanModerate, selectLocalPermissions, selectMemberRoleIds, useCommunityStore, rotuloDoMembro } from "../../store/communityStore";
import { NomeDeMembro } from "../members/NomeDeMembro";
import type { Community, Member, Permission, Role, RoleColor } from "../../domain/types";
import { PROIBIDAS_NO_BASE } from "../../domain/permissoes";

export interface RoleEditorProps {
  community: Community;
  /** O cargo como o núcleo o tem; no cargo novo, o ponto de partida em branco. */
  selected: Role;
  /** Ainda não existe: "Criar cargo" no lugar de "Salvar alterações", sem membros nem exclusão. */
  novo?: boolean;
  /** Só os campos mexidos; trocar de cargo ou de aba não o descarta. */
  rascunho: RascunhoDeCargo;
  onRascunho: (rascunho: RascunhoDeCargo | null) => void;
  /** Os campos que entraram; o que foi mexido durante a escrita continua por salvar. */
  onSalvo: (enviado: RascunhoDeCargo) => void;
  membersWithRole: Member[];
  semHost: boolean;
  /** A escrita no ar (`criar`, `salvar:<cargo>`, `excluir:<cargo>`, `remover:<cargo>:<pessoa>`…), ou `null`. */
  emCurso: string | null;
  recusa: { de: string; texto: string } | null;
  /** Envia a op, reconsulta e trata a recusa — vem da aba. */
  escrever: (de: string, acao: () => Promise<void>, aoSucesso?: () => void) => void;
  /** Janela estreita: volta para a lista, que é a primeira das duas telas. */
  mobileEditing: boolean;
  section: string;
  onSelectSection: (id: string) => void;
  onBack: () => void;
  onCriado: (roleId: string, enviado: RascunhoDeCargo) => void;
  onDescartarNovo: () => void;
  onExcluido: () => void;
}

/**
 * Editor do cargo selecionado (§10, 3.2), e também o formulário do cargo novo (§11, D13).
 *
 * U-23: tem rascunho e botão. O auto-save saiu porque `role.update` é op síncrona
 * de §15.4 num log append-only com o rate limit de §14.4 — marcar permissões uma a uma
 * mandava uma op por clique (`F-12`).
 */
export function RoleEditor({
  community,
  selected,
  novo = false,
  rascunho,
  onRascunho,
  onSalvo,
  membersWithRole,
  semHost,
  emCurso,
  recusa,
  escrever,
  mobileEditing,
  section,
  onSelectSection,
  onBack,
  onCriado,
  onDescartarNovo,
  onExcluido,
}: RoleEditorProps) {
  const campoDoNome = useRef<HTMLInputElement>(null);
  const [tentouCriar, setTentouCriar] = useState(false);
  const dicaHost = dicaSemHost(useHostStatus(community));
  const showToast = useToastStore((state) => state.showToast);
  /**
   * §20.3 (regra 8): a tela não oferece o que o `fold` já recusa. Três eixos independentes
   * decidem o que fica inerte aqui — hierarquia (R-4), imutabilidade do Fundador
   * (`E_FOUNDER_IMMUTABLE`) e as duas anti-escaladas de permissão (R-5 e R-11). Nenhum deles
   * é autorização: quem decide continua sendo o núcleo, e a recusa nomeada segue sendo
   * traduzida em `recusa`.
   */
  const podeMexer = useCommunityStore(
    (state) => novo || selectCanActOnRole(state, community.id, selected),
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
  const bloqueado = motivoBloqueio !== null;

  const [filtro, setFiltro] = useState("");
  const termo = normalize(filtro.trim());
  const grupos = PERMISSION_GROUPS.map((group) => ({
    ...group,
    permissions: group.permissions.filter((permission) =>
      normalize(`${group.label} ${permission.label} ${O_QUE_PERMITE[permission.id]}`).includes(termo),
    ),
  })).filter((group) => group.permissions.length > 0);

  const [excluindo, setExcluindo] = useState(false);

  // Com o cargo no nome, a recusa e o “girando” de um não aparecem no editor de outro.
  const SALVAR = `salvar:${selected.id}`;
  const EXCLUIR = `excluir:${selected.id}`;
  const REMOVER = `remover:${selected.id}:`;

  const campos = camposDoCargo(selected, rascunho);
  const sujo = cargoSujo(selected, rascunho);
  const semNome = campos.name.trim() === "";
  const marcadas = new Set(campos.permissions);
  const salvas = new Set(selected.permissions);

  function mudar(campo: RascunhoDeCargo) {
    onRascunho({ ...rascunho, ...campo });
  }

  /**
   * R-5: ninguém concede o que não tem. Permissão JÁ salva no cargo continua marcável para ser
   * RETIRADA — tirar não é escalada, e travá-la deixaria o cargo sem quem o desfizesse.
   */
  const naoTenho = (permission: Permission) =>
    !minhasPermissoes.has(permission) && !salvas.has(permission);
  const proibidaNoBase = (permission: Permission) =>
    selected.isDefault === true && PROIBIDAS_NO_BASE.has(permission);

  function togglePermission(permission: Permission) {
    mudar({
      permissions: marcadas.has(permission)
        ? campos.permissions.filter((item) => item !== permission)
        : [...campos.permissions, permission],
    });
  }

  function salvar() {
    escrever(
      SALVAR,
      async () => {
        await api.roleUpdate({
          communityId: community.id,
          roleId: selected.id,
          ...mudancasDoCargo(selected, rascunho),
        });
      },
      () => {
        onSalvo(rascunho);
        showToast("Alterações salvas", "success");
      },
    );
  }

  function criar() {
    if (semNome) {
      setTentouCriar(true);
      campoDoNome.current?.focus();
      return;
    }
    const cargo = cargoParaCriar(rascunho);
    let roleId = "";
    escrever(
      "criar",
      async () => {
        ({ roleId } = await api.roleCreate({ communityId: community.id, ...cargo }));
      },
      () => {
        onCriado(roleId, rascunho);
        showToast(`Cargo “${cargo.name}” criado`, "success");
      },
    );
  }

  return (
    <>
      <div
        className={cn(
          "flex min-w-0 flex-1 flex-col gap-4 overflow-y-auto scroll-pb-16 pr-2",
          !mobileEditing && "hidden min-[900px]:flex",
        )}
      >
        <Button
          data-voltar-aos-cargos=""
          variant="ghost"
          size="sm"
          className="-ml-2 shrink-0 self-start min-[900px]:hidden"
          leadingIcon={<ChevronLeft size={16} strokeWidth={2} aria-hidden="true" />}
          onClick={onBack}
        >
          Todos os cargos
        </Button>

        {bloqueado && (
          <p className="flex items-start gap-2 rounded-md border border-border-default bg-surface-sidebar p-3 text-meta text-text-secondary">
            <Lock size={16} strokeWidth={2} aria-hidden="true" className="mt-px shrink-0 text-text-tertiary" />
            {motivoBloqueio}. Você continua vendo o que ele concede.
          </p>
        )}

        <TextField
          ref={campoDoNome}
          label="Nome do cargo"
          value={campos.name}
          onChange={(name) => mudar({ name })}
          limiteCp={32}
          showCounter
          autoFocus={novo}
          error={
            semNome && (!novo || tentouCriar) ? "O cargo precisa de um nome" : undefined
          }
          disabled={bloqueado}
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
            campos.colorRgb !== undefined
              ? { tipo: "livre", hex: campos.colorRgb }
              : { tipo: "curada", id: campos.color }
          }
          onChange={(escolha) =>
            mudar(
              escolha.tipo === "livre"
                ? { colorRgb: escolha.hex }
                : { color: escolha.id as RoleColor, colorRgb: undefined },
            )
          }
          aviso={{
            fundo: FUNDO_DO_NOME,
            minimo: CONTRASTE_DO_NOME,
            texto: "Pouco contraste com o fundo escuro: nas conversas, o nome de quem tem este cargo aparece clareado para continuar legível.",
          }}
          disabled={bloqueado}
        />

        <Toggle
          checked={campos.mentionable}
          onChange={(mentionable) => mudar({ mentionable })}
          label="Mencionável"
          description="Permite mencionar o cargo com @ nas mensagens."
          disabled={bloqueado}
        />

        {/* Cargo que ainda não existe não tem membros. */}
        {!novo && (
          <Tabs
            orientation="horizontal"
            activeId={section}
            onSelect={onSelectSection}
            items={[
              { id: "permissions", label: "Permissões" },
              { id: "members", label: `Membros (${membersWithRole.length})` },
            ]}
          />
        )}

        {novo || section === "permissions" ? (
          <div className="flex flex-col gap-4 pb-2">
            {selected.isDefault && !bloqueado && (
              <p className="text-meta text-text-secondary">
                Todo mundo tem este cargo. Por isso, permissão de gestão ou moderação nele fica
                desligada: ela valeria para a comunidade inteira.
              </p>
            )}
            <FilterField label="Buscar permissão" value={filtro} onChange={setFiltro} />
            {grupos.length === 0 && (
              <p role="status" className="text-body text-text-secondary">Nenhuma permissão encontrada.</p>
            )}
            {grupos.map((group) => (
              <fieldset key={group.id} className="min-w-0">
                <legend className="mb-1 text-body-emphasis text-text-primary">{group.label}</legend>
                <div className="-mx-2 flex flex-col">
                  {group.permissions.map(({ id, label }) => {
                    const semTer = !bloqueado && !proibidaNoBase(id) && naoTenho(id);
                    const inerte = bloqueado || proibidaNoBase(id) || semTer;
                    return (
                      <Checkbox
                        key={id}
                        className={cn("rounded-md px-2 py-1.5", !inerte && "hover:bg-surface-elevated")}
                        checked={marcadas.has(id)}
                        onChange={() => togglePermission(id)}
                        label={label}
                        description={semTer ? "Você não tem esta permissão" : O_QUE_PERMITE[id]}
                        disabled={inerte}
                      />
                    );
                  })}
                </div>
              </fieldset>
            ))}
          </div>
        ) : (
          <div className="flex flex-col gap-2 pb-2">
            <p className="text-meta text-text-secondary">
              {selected.isDefault
                ? "Todo membro tem este cargo."
                : "Para dar este cargo a alguém, abra o perfil da pessoa e escolha “Atribuir cargo”."}
            </p>
            {membersWithRole.map((member) => (
              <MembroDoCargo
                key={member.identityId}
                communityId={community.id}
                member={member}
                /* O cargo base é de todo mundo por R-3: retirá-lo de alguém é
                   `E_BASE_ROLE_REQUIRED`, então nem se oferece. */
                removivel={!selected.isDefault}
                parado={semHost || (emCurso !== null && emCurso !== `${REMOVER}${member.identityId}`)}
                removendo={emCurso === `${REMOVER}${member.identityId}`}
                onRemove={() =>
                  escrever(`${REMOVER}${member.identityId}`, async () => {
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

        {/* U-23 — salvamento explícito, sempre à vista, com o motivo do que não deu ou não dá. */}
        {!bloqueado && (
          <div className="sticky bottom-0 z-10 mt-auto flex flex-wrap items-center gap-2 border-t border-border-subtle bg-surface-primary py-2">
            {recusa !== null && (recusa.de === (novo ? "criar" : SALVAR) || recusa.de.startsWith(REMOVER)) ? (
              <div className="w-full">
                <Recusa texto={recusa.texto} />
              </div>
            ) : semHost ? (
              <p className="w-full text-meta text-text-secondary">Este cargo {dicaHost}.</p>
            ) : null}
            <Button
              size="sm"
              onClick={novo ? criar : salvar}
              loading={emCurso === (novo ? "criar" : SALVAR)}
              disabled={semHost || emCurso !== null || (!novo && (!sujo || semNome))}
            >
              {novo ? "Criar cargo" : "Salvar alterações"}
            </Button>
            {(novo || sujo) && (
              <Button
                variant="ghost"
                size="sm"
                onClick={novo ? onDescartarNovo : () => onRascunho(null)}
                disabled={emCurso !== null}
              >
                Descartar
              </Button>
            )}
            {/* R-12 recusa excluir o cargo base (`E_BASE_ROLE_REQUIRED`). */}
            {!novo && !selected.isDefault && (
              <Button
                variant="ghost"
                size="sm"
                className="ml-auto hover:bg-feedback-danger/10!"
                disabled={semHost || emCurso !== null}
                onClick={() => setExcluindo(true)}
              >
                <span className={semHost ? undefined : "text-feedback-danger"}>Excluir cargo</span>
              </Button>
            )}
          </div>
        )}
      </div>

      {excluindo && (
        <Modal
          open
          onClose={() => setExcluindo(false)}
          title={`Excluir o cargo ${selected.name}?`}
          size="sm"
          guardClose={() => emCurso === null}
        >
          <p className="text-body text-text-secondary">
            {membersWithRole.length === 0
              ? "Ninguém tem este cargo."
              : membersWithRole.length === 1
                ? "1 pessoa perde este cargo e o que ele permite. Ela continua na comunidade."
                : `${membersWithRole.length} pessoas perdem este cargo e o que ele permite. Elas continuam na comunidade.`}{" "}
            As permissões dele nos canais também são excluídas. Não pode ser desfeito.
          </p>
          <AcoesComMotivo
            className="mt-6"
            recusa={recusa?.de === EXCLUIR ? recusa.texto : null}
            motivo={semHost ? `Este cargo ${dicaHost}.` : null}
          >
            <Button
              variant="secondary"
              onClick={() => setExcluindo(false)}
              disabled={emCurso !== null}
              autoFocus
            >
              Cancelar
            </Button>
            <Button
              variant="danger"
              loading={emCurso === EXCLUIR}
              disabled={semHost}
              onClick={() =>
                escrever(
                  EXCLUIR,
                  async () => {
                    await api.roleDelete({ communityId: community.id, roleId: selected.id });
                  },
                  () => {
                    onExcluido();
                    showToast(`Cargo “${selected.name}” excluído`, "success");
                  },
                )
              }
            >
              Excluir cargo
            </Button>
          </AcoesComMotivo>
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
  parado,
  removendo,
  onRemove,
}: {
  communityId: string;
  member: Member;
  removivel: boolean;
  parado: boolean;
  removendo: boolean;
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
            loading={removendo}
            disabled={parado}
            onClick={onRemove}
            aria-label={`Remover o cargo de ${rotuloDoMembro(member)}`}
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

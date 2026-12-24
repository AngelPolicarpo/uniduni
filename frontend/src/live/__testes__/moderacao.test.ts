/**
 * Leituras de moderação de §15.6 no lado do renderer.
 *
 * O que se afirma: as três consultas (`query.auditLog`/`query.bans`/`query.timeouts`)
 * enchem o espelho da store com rótulos e chaves do fio; `E_PERMISSION_DENIED` nas
 * três vira ESTADO (`semPermissao`) — a tela diz o que falta em vez de fingir que
 * nada aconteceu —; timeout expirado fica fora da lista de vigentes (é história, não
 * estado); e um tipo de auditoria desconhecido (host mais novo) não derruba a tela.
 *
 * Emenda de 2026-09-06: a permissão NÃO é a mesma nas três (§15.6). `query.bans` aceita
 * `ban_members` e `query.timeouts` aceita `timeout_members`, então a recusa é registrada
 * POR consulta: quem só tem `ban_members` recebe recusa em duas das três, e a lista que
 * respondeu tem de sobreviver. Recusa de permissão numa consulta ZERA a lista dela — é
 * resposta definitiva, e manter linha velha ali mostraria log a quem acabou de perder a
 * permissão. Falha de outra natureza (rede, host fora) preserva o espelho: ali não se sabe
 * nada de novo.
 *
 * Verificado por mutação: voltar a exigir que TODAS neguem para zerar derruba o caso do
 * moderador com `ban_members`; tratar erro de rede como recusa derruba o caso de falha
 * parcial; remover o filtro de expirados derruba o caso correspondente.
 */

import { beforeEach, describe, expect, it, vi } from "vitest";
import { IpcCommandError } from "../../ipc/frames";
import type { AuditItem, BanItem, TimeoutItem, UserRef } from "../../ipc/dto";

const api = vi.hoisted(() => ({
  auditLog: vi.fn<() => Promise<unknown>>(),
  bans: vi.fn<() => Promise<unknown>>(),
  timeouts: vi.fn<() => Promise<unknown>>(),
}));

vi.mock("../../ipc/api", () => ({
  api,
  cliente: { subscribe: vi.fn(), onResync: vi.fn(), handleCoreEpoch: vi.fn() },
}));

vi.mock("../sessao", () => ({ registrarResync: vi.fn(), useSessao: { getState: () => ({ estado: "inicial", iniciar: vi.fn() }) } }));
vi.mock("../../store/downloadStore", () => ({ useDownloadStore: { getState: () => ({}) } }));

import { carregarMaisAuditoria, sincronizarModeracao } from "../sincronizacao";
import { useModerationStore } from "../../store/moderationStore";

const COM = "c1";

function ref(key: string, displayName: string): UserRef {
  return { key, displayName, handle: displayName.toLowerCase(), avatarColor: "blue", collision: false };
}
const AGORA = 1_700_000_000_000;

function audit(parcial: Partial<AuditItem>): AuditItem {
  return {
    id: "a1",
    seq: 9,
    type: "ban",
    targetKey: "aa".repeat(32),
    targetLabel: "Márcia",
    by: ref("bb".repeat(32), "Host"),
    byLabel: "Host",
    at: AGORA,
    ...parcial,
  };
}

function ban(parcial: Partial<BanItem>): BanItem {
  return {
    target: ref("aa".repeat(32), "Márcia"),
    by: ref("bb".repeat(32), "Host"),
    at: AGORA,
    ...parcial,
  };
}

function timeoutDto(parcial: Partial<TimeoutItem>): TimeoutItem {
  return {
    target: ref("cc".repeat(32), "Jorge"),
    by: ref("bb".repeat(32), "Host"),
    at: AGORA,
    until: AGORA + 60_000,
    expired: false,
    ...parcial,
  };
}

function negado(): Error {
  return new IpcCommandError({ code: "E_PERMISSION_DENIED", message: "sem permissão" });
}

const NADA_NEGADO = { auditLog: false, bans: false, timeouts: false };

beforeEach(() => {
  vi.clearAllMocks();
  useModerationStore.setState({
    auditLog: [],
    bans: [],
    timeouts: [],
    auditCursor: null,
    negadas: NADA_NEGADO,
    semPermissao: false,
  });
});

describe("sincronizarModeracao — as três leituras de §15.6", () => {
  it("enche o espelho com auditoria, banidos vivos e timeouts vigentes", async () => {
    api.auditLog.mockResolvedValue({ items: [audit({ id: "a1" }), audit({ id: "a2", type: "createRole", targetId: "role-1", targetKey: undefined, targetLabel: "Moderador" })] });
    api.bans.mockResolvedValue({ items: [ban({})] });
    api.timeouts.mockResolvedValue({ items: [timeoutDto({}), timeoutDto({ expired: true, until: AGORA - 1, target: ref("dd".repeat(32), "Velho") })] });

    await sincronizarModeracao(COM);

    const s = useModerationStore.getState();
    expect(s.semPermissao).toBe(false);
    expect(s.auditLog).toHaveLength(2);
    expect(s.auditLog[0]).toMatchObject({ communityId: COM, type: "ban", authorLabel: "Host", authorId: "bb".repeat(32) });
    // Alvo não-pessoa (cargo): `targetId` no fio, rótulo congelado no domínio.
    expect(s.auditLog[1]).toMatchObject({ type: "createRole", targetId: "role-1", targetLabel: "Moderador" });
    expect(s.bans).toHaveLength(1);
    expect(s.bans[0]).toMatchObject({ identityId: "aa".repeat(32), label: "Márcia" });
    // O expirado NÃO entra: vigente é um só.
    expect(s.timeouts).toHaveLength(1);
    expect(s.timeouts[0]).toMatchObject({ label: "Jorge" });
  });

  it("recusa E_PERMISSION_DENIED nas três é estado nomeado, não silêncio", async () => {
    api.auditLog.mockRejectedValue(negado());
    api.bans.mockRejectedValue(negado());
    api.timeouts.mockRejectedValue(negado());

    await sincronizarModeracao(COM);

    const s = useModerationStore.getState();
    expect(s.semPermissao).toBe(true);
    expect(s.auditLog).toEqual([]);
    expect(s.bans).toEqual([]);
  });

  it("falha de rede numa das três preserva o espelho e não marca sem permissão", async () => {
    useModerationStore.getState().aplicarRemoto({
      auditLog: [{ id: "antiga", communityId: COM, type: "ban", targetId: "x", targetLabel: "X", authorId: "y", timestamp: "" }],
      bans: [],
      timeouts: [],
      semPermissao: false,
    });
    api.auditLog.mockRejectedValue(new Error("E_HOST_UNAVAILABLE"));
    api.bans.mockResolvedValue({ items: [] });
    api.timeouts.mockResolvedValue({ items: [] });

    await sincronizarModeracao(COM);

    const s = useModerationStore.getState();
    expect(s.semPermissao).toBe(false);
    expect(s.negadas.auditLog).toBe(false);
    // Erro que não é de permissão não sabe nada de novo: o que já estava fica.
    expect(s.auditLog).toHaveLength(1);
  });

  it("moderador com ban_members lê os banidos mesmo sem view_audit_log", async () => {
    // A recusa vem nas DUAS consultas de `view_audit_log`; `query.bans` responde porque
    // §15.6 dá a ela o carve-out de `ban_members`.
    api.auditLog.mockRejectedValue(negado());
    api.bans.mockResolvedValue({ items: [ban({})] });
    api.timeouts.mockRejectedValue(negado());

    await sincronizarModeracao(COM);

    const s = useModerationStore.getState();
    // Nem tudo negou: a tela inteira NÃO é "sem permissão".
    expect(s.semPermissao).toBe(false);
    expect(s.negadas).toEqual({ auditLog: true, bans: false, timeouts: true });
    // A lista que respondeu sobrevive — era ela que o flag único apagava.
    expect(s.bans).toHaveLength(1);
    expect(s.bans[0]).toMatchObject({ identityId: "aa".repeat(32) });
    // As que negaram ficam vazias: recusa de permissão é resposta, não ausência de dado.
    expect(s.auditLog).toEqual([]);
    expect(s.timeouts).toEqual([]);
  });

  it("recusa de permissão zera a lista dela, mesmo com espelho anterior cheio", async () => {
    useModerationStore.getState().aplicarRemoto({
      auditLog: [{ id: "antiga", communityId: COM, type: "ban", targetId: "x", targetLabel: "X", authorId: "y", timestamp: "" }],
      bans: [],
      timeouts: [],
      semPermissao: false,
    });
    api.auditLog.mockRejectedValue(negado());
    api.bans.mockResolvedValue({ items: [] });
    api.timeouts.mockResolvedValue({ items: [] });

    await sincronizarModeracao(COM);

    const s = useModerationStore.getState();
    expect(s.negadas.auditLog).toBe(true);
    // Perder `view_audit_log` não deixa o log velho na tela.
    expect(s.auditLog).toEqual([]);
  });

  it("carregar mais busca a página seguinte na fonte e para quando o cursor acaba", async () => {
    api.auditLog.mockResolvedValueOnce({ items: [audit({ id: "a1" })], nextCursor: "c1" });
    api.bans.mockResolvedValue({ items: [] });
    api.timeouts.mockResolvedValue({ items: [] });

    await sincronizarModeracao(COM);
    expect(useModerationStore.getState().auditCursor).toBe("c1");

    // A página seguinte pede o cursor que a primeira devolveu — sem isso, a ação além do
    // primeiro lote era inalcançável na tela (§14).
    api.auditLog.mockResolvedValueOnce({ items: [audit({ id: "a2" })] });
    expect(await carregarMaisAuditoria(COM)).toBe(true);
    expect(api.auditLog).toHaveBeenLastCalledWith(expect.objectContaining({ cursor: "c1" }));

    const s = useModerationStore.getState();
    expect(s.auditLog.map((e) => e.id)).toEqual(["a1", "a2"]);
    // Sem `nextCursor`, acabou: o botão some e nada mais é buscado.
    expect(s.auditCursor).toBeNull();
    expect(await carregarMaisAuditoria(COM)).toBe(false);
  });

  it("registro novo entra no topo sem jogar fora o que \"Carregar mais\" trouxe", async () => {
    const ids = () => useModerationStore.getState().auditLog.map((e) => e.id);
    api.bans.mockResolvedValue({ items: [] });
    api.timeouts.mockResolvedValue({ items: [] });
    api.auditLog.mockResolvedValueOnce({ items: [audit({ id: "a4" }), audit({ id: "a3" })], nextCursor: "apos-a3" });
    await sincronizarModeracao(COM);
    api.auditLog.mockResolvedValueOnce({ items: [audit({ id: "a2" })], nextCursor: "apos-a2" });
    await carregarMaisAuditoria(COM);

    api.auditLog.mockResolvedValueOnce({ items: [audit({ id: "a5" }), audit({ id: "a4" })], nextCursor: "apos-a4" });
    await sincronizarModeracao(COM);
    expect(ids()).toEqual(["a5", "a4", "a3", "a2"]);
    // A página seguinte continua de onde a leitura parou, e não do meio dela.
    expect(useModerationStore.getState().auditCursor).toBe("apos-a2");

    // Rede fora: nem a lista nem o caminho para o resto dela se perdem.
    api.auditLog.mockRejectedValueOnce(new Error("E_HOST_UNAVAILABLE"));
    await sincronizarModeracao(COM);
    expect(ids()).toHaveLength(4);
    expect(useModerationStore.getState().auditCursor).toBe("apos-a2");

    // Mais registros novos do que cabem numa página: juntar esconderia os do meio.
    api.auditLog.mockResolvedValueOnce({ items: [audit({ id: "a9" }), audit({ id: "a8" })], nextCursor: "apos-a8" });
    await sincronizarModeracao(COM);
    expect(ids()).toEqual(["a9", "a8"]);
    expect(useModerationStore.getState().auditCursor).toBe("apos-a8");
  });

  it("o log de uma comunidade não se junta ao da outra, nem a página pedida para a primeira", async () => {
    api.bans.mockResolvedValue({ items: [] });
    api.timeouts.mockResolvedValue({ items: [] });
    api.auditLog.mockResolvedValueOnce({ items: [audit({ id: "x" })], nextCursor: "da-primeira" });
    await sincronizarModeracao(COM);

    let responder!: (pagina: unknown) => void;
    api.auditLog.mockReturnValueOnce(new Promise((r) => (responder = r)));
    const maisDaPrimeira = carregarMaisAuditoria(COM);
    api.auditLog.mockResolvedValueOnce({ items: [audit({ id: "x" })], nextCursor: "da-segunda" });
    await sincronizarModeracao("c2");
    responder({ items: [audit({ id: "w" })], nextCursor: "outro-da-primeira" });
    await maisDaPrimeira;

    const s = useModerationStore.getState();
    expect(s.auditLog.map((e) => [e.communityId, e.id])).toEqual([["c2", "x"]]);
    expect(s.auditCursor).toBe("da-segunda");
  });

  it("banidos e timeouts são lidos até o fim: o 26º também aparece e pode ser revogado", async () => {
    api.auditLog.mockResolvedValue({ items: [] });
    api.bans
      .mockResolvedValueOnce({ items: [ban({})], nextCursor: "p2" })
      .mockResolvedValueOnce({ items: [ban({ target: ref("ee".repeat(32), "Antiga") })] });
    // O vigente pode estar atrás de uma página inteira de vencidos: o núcleo ordena por data.
    api.timeouts
      .mockResolvedValueOnce({ items: [timeoutDto({ expired: true })], nextCursor: "p2" })
      .mockResolvedValueOnce({ items: [timeoutDto({ target: ref("dd".repeat(32), "Longo") })] });

    await sincronizarModeracao(COM);
    const s = useModerationStore.getState();
    expect(api.bans).toHaveBeenLastCalledWith({ communityId: COM, cursor: "p2" });
    expect(s.bans.map((b) => b.label)).toEqual(["Márcia", "Antiga"]);
    expect(s.timeouts.map((t) => t.label)).toEqual(["Longo"]);
    // Quem aplicou vem do fio, e não do roster: a pessoa pode ter saído.
    expect(s.bans[0]?.byLabel).toBe("Host");
  });

  it("tipo de auditoria desconhecido (host mais novo) passa pelo espelho sem derrubar", async () => {
    api.auditLog.mockResolvedValue({ items: [audit({ type: "algoNovoDoFuturo" as never })] });
    api.bans.mockResolvedValue({ items: [] });
    api.timeouts.mockResolvedValue({ items: [] });

    await sincronizarModeracao(COM);
    expect(useModerationStore.getState().auditLog).toHaveLength(1);
  });
});

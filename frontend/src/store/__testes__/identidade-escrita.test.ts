/**
 * §15.4 "Identidade e app" — editar a identidade É escrever no núcleo.
 *
 * O que se afirma: nome, cor e presença saem pela porta injetada; recusa reverte o
 * otimismo e diz o motivo; sem núcleo a edição não é aceita em silêncio.
 *
 * O defeito que isto fecha: `updateIdentity`/`setPresence` eram escritas puramente locais.
 * `identity.update` e `identity.setPresence` existiam e não tinham chamador nenhum em
 * produto — a mudança vivia só na memória do renderer e o primeiro `sincronizarIdentidade`
 * (resync de epoch, `community.changed`, recarga) a apagava sem avisar. Ninguém do outro
 * lado via nome, cor ou presença mudarem.
 *
 * Verificado por mutação: trocar o `void porta.atualizar(...)` por nada faz o primeiro
 * caso passar a não registrar chamada.
 */

import { beforeEach, describe, expect, it, vi } from "vitest";
import { useIdentityStore } from "../identityStore";
import { useToastStore } from "../toastStore";
import type { Identity } from "../../domain/types";
import { IpcCommandError } from "../../ipc/frames";

const EU: Identity = {
  id: "eu",
  displayName: "Ana",
  handle: "ana",
  avatarColor: "role-blue",
  publicKey: "ab".repeat(32),
  presence: "online",
  createdAt: new Date(0).toISOString(),
};

function porta(sobre?: { atualizar?: () => Promise<unknown>; definirPresenca?: () => Promise<unknown> }) {
  const canal = {
    atualizar: vi.fn(sobre?.atualizar ?? (async () => ({}))),
    definirPresenca: vi.fn(sobre?.definirPresenca ?? (async () => ({}))),
  };
  useIdentityStore.getState().configurarEscrita(canal);
  return canal;
}

beforeEach(() => {
  useIdentityStore.setState({ identity: EU });
  useIdentityStore.getState().configurarEscrita(null);
  useToastStore.setState({ toasts: [] });
});

describe("identidade — a edição sai pela IPC-R", () => {
  it("trocar o nome chama `identity.update` e NÃO mexe no handle, que vem da chave (§6.1)", () => {
    const canal = porta();
    useIdentityStore.getState().updateIdentity({ displayName: "  Ana Paula  " });
    expect(canal.atualizar).toHaveBeenCalledWith({ displayName: "Ana Paula" });
    expect(useIdentityStore.getState().identity?.displayName).toBe("Ana Paula");
    // O otimismo recalculava "@ana" do primeiro nome, e Minha conta mostrava um handle que
    // não é o da chave até a próxima leitura do núcleo.
    expect(useIdentityStore.getState().identity?.handle).toBe("ana");
  });

  it("trocar a cor manda o TOKEN — quem traduz para o `u8` de §6.4.2 é o sincronizador", () => {
    const canal = porta();
    useIdentityStore.getState().updateIdentity({ avatarColor: "role-green" });
    expect(canal.atualizar).toHaveBeenCalledWith({ avatarColor: "role-green" });
  });

  it("§6.4.2 (emenda de 2026-12-08) — cor livre vai como hex e aparece já; a curada a limpa", () => {
    const canal = porta();
    useIdentityStore.getState().updateIdentity({ avatarRgb: "#336699" });
    expect(canal.atualizar).toHaveBeenLastCalledWith({ avatarRgb: "#336699" });
    expect(useIdentityStore.getState().identity?.avatarRgb).toBe("#336699");
    useIdentityStore.getState().updateIdentity({ avatarColor: "role-gold" });
    expect(canal.atualizar).toHaveBeenLastCalledWith({ avatarColor: "role-gold" });
    expect(useIdentityStore.getState().identity?.avatarRgb).toBeUndefined();
    expect(useIdentityStore.getState().identity?.avatarColor).toBe("role-gold");
  });

  it("a foto vai em base64; remover tira o id da tela na hora", () => {
    const canal = porta();
    useIdentityStore.setState({ identity: { ...EU, avatarImageId: "a".repeat(64) } });
    useIdentityStore.getState().updateIdentity({ avatarImage: "UklGRg==" });
    expect(canal.atualizar).toHaveBeenLastCalledWith({ avatarImage: "UklGRg==" });
    // O id novo é o hash que o núcleo calcula: até ele voltar, fica o de antes.
    expect(useIdentityStore.getState().identity?.avatarImageId).toBe("a".repeat(64));
    useIdentityStore.getState().updateIdentity({ avatarImage: null });
    expect(canal.atualizar).toHaveBeenLastCalledWith({ avatarImage: null });
    expect(useIdentityStore.getState().identity?.avatarImageId).toBeUndefined();
  });

  it("trocar a presença chama `identity.setPresence`", () => {
    const canal = porta();
    useIdentityStore.getState().setPresence("dnd");
    expect(canal.definirPresenca).toHaveBeenCalledWith("dnd");
    expect(useIdentityStore.getState().identity?.presence).toBe("dnd");
  });

  it("a MESMA presença não vira request — nada mudou para publicar", () => {
    const canal = porta();
    useIdentityStore.getState().setPresence("online");
    expect(canal.definirPresenca).not.toHaveBeenCalled();
  });

  it("recusa do núcleo reverte o otimismo e nomeia o motivo", async () => {
    const recusa = new IpcCommandError({ code: "E_RATE_LIMITED", message: "rate limited" });
    porta({ atualizar: async () => Promise.reject(recusa) });
    useIdentityStore.getState().updateIdentity({ displayName: "Beatriz" });
    await new Promise((r) => setTimeout(r, 0));
    expect(useIdentityStore.getState().identity?.displayName).toBe("Ana");
    expect(useToastStore.getState().toasts[0]?.message).toBe(
      "A alteração não foi salva. Ações demais em pouco tempo. Espere um instante.",
    );
  });

  it("sem núcleo a edição NÃO é aceita em silêncio", () => {
    useIdentityStore.getState().updateIdentity({ displayName: "Beatriz" });
    expect(useIdentityStore.getState().identity?.displayName).toBe("Ana");
    expect(useToastStore.getState().toasts).toHaveLength(1);
  });
});

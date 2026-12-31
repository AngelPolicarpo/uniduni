import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { VoiceRosterEntry } from "../../ipc/api";
import { useDmStore } from "../dmStore";
import { atualizarPlateia, limparPlateia, receberPlateia, usePlateiaStore } from "../plateiaStore";

const pessoa = (keyHex: string, chat = true, reacoes = true): VoiceRosterEntry =>
  ({ keyHex, muted: false, deafened: false, sharing: false, plateia: { chat, reacoes } });
const estado = usePlateiaStore.getState;
const envio = vi.fn((_id: string, _dado: string) => true);
const lista = [pessoa("eu"), pessoa("bia")];

beforeEach(() => {
  vi.useFakeTimers();
  atualizarPlateia("eu", lista, envio);
});

afterEach(() => {
  limparPlateia();
  estado().esconder(false);
  useDmStore.setState({ conversas: [] });
  envio.mockClear();
  vi.useRealTimers();
});

it("só a conexão identifica quem enviou e cada permissão é independente", () => {
  atualizarPlateia("eu", [pessoa("eu", false), pessoa("bia", true, false)], envio);
  receberPlateia("ausente", "m:Oi");
  receberPlateia("eu", "m:Oi");
  receberPlateia("bia", "r:👏");
  receberPlateia("bia", "m:Bravo");
  expect(estado().chat).toMatchObject([{ autor: "bia", texto: "Bravo" }]);
  expect(estado().reacoes).toEqual([]);
  expect(estado().naoLidas).toBe(1);
  estado().ler();
  expect(estado().naoLidas).toBe(0);
  expect(estado().enviar("chat", "Oi")).toBeTruthy();
  expect(estado().enviar("reacoes", "❤️")).toBeNull();
  expect(envio.mock.calls).toEqual([["bia", "r:❤️"]]);
});

it("ignora dados inválidos e limita repetições separadamente para conversa e reações", () => {
  for (const dado of ["m:    ", "m:a\nb", "m:\u202eabc", "m:" + "z".repeat(241), "r:abc", "r:constructor", "x:👍"]) {
    receberPlateia("bia", dado);
  }
  for (const dado of ["m:Oi", "m:Outra", "r:🔥", "r:🎉"]) receberPlateia("bia", dado);
  expect(estado().chat).toMatchObject([{ texto: "Oi" }]);
  expect(estado().reacoes).toMatchObject([{ texto: "🔥" }]);
  vi.advanceTimersByTime(700);
  receberPlateia("bia", "r:👏");
  vi.advanceTimersByTime(2900);
  expect(estado().reacoes).toMatchObject([{ texto: "👏" }]);
  vi.advanceTimersByTime(700);
  expect(estado().reacoes).toEqual([]);
  estado().esconder(true);
  receberPlateia("bia", "r:👏");
  expect(estado().reacoes).toEqual([]);
});

it("não envia a contatos bloqueados ou desconectados e rejeita suas mensagens", () => {
  useDmStore.setState({ conversas: [{
    conversationId: "b", state: "blocked", sync: "peer-offline", unread: { count: 0 },
    peer: { key: "bia", displayName: "Bia", handle: "bia", avatarColor: 1 },
  }] });
  atualizarPlateia("eu", [...lista, { ...pessoa("caio"), semSinal: true }], envio);
  receberPlateia("bia", "m:Oi");
  receberPlateia("caio", "m:Oi");
  expect(estado().enviar("chat", "Oi")).toMatch(/Ninguém/);
  expect(envio).not.toHaveBeenCalled();
  expect(estado().chat).toEqual([]);
});

it("guarda até 80 mensagens na chamada e descarta tudo ao sair do karaokê", () => {
  for (let i = 0; i <= 80; i++) {
    receberPlateia("bia", "m:" + i);
    vi.advanceTimersByTime(701);
  }
  estado().escrever("a enviar");
  receberPlateia("bia", "r:⭐");
  atualizarPlateia("eu", lista, envio);
  expect(estado().chat).toHaveLength(80);
  expect(estado().chat[0]?.texto).toBe("1");
  expect(estado().rascunho).toBe("a enviar");
  atualizarPlateia("eu", [], envio);
  receberPlateia("bia", "m:atrasada");
  expect(estado()).toMatchObject({ chat: [], rascunho: "", reacoes: [], naoLidas: 0 });
  expect(vi.getTimerCount()).toBe(0);
});

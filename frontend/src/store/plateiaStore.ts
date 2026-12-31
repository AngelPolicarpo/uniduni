import { create } from "zustand";
import type { VoiceRosterEntry } from "../ipc/api";
import { useDmStore } from "./dmStore";

export const REACOES = { "👏": "Aplausos", "❤️": "Coração", "🔥": "Fogo", "⭐": "Estrela", "😂": "Risada", "🎉": "Comemorar" };
export const TAMANHO_CHAT = 240;
const VIDA_REACAO = 3600;
type Tipo = "chat" | "reacoes";
type Recado = { id: number; autor: string; texto: string; hora: number };
type Envio = (id: string, texto: string) => boolean;

interface Plateia {
  chat: Recado[];
  rascunho: string;
  escrever: (texto: string) => void;
  reacoes: Recado[];
  naoLidas: number;
  ocultas: boolean;
  esconder: (ocultar: boolean) => void;
  ler: () => void;
  enviar: (tipo: Tipo, texto: string) => string | null;
}

const vazio = { chat: [], reacoes: [], naoLidas: 0, rascunho: "" };
let proximo = 0;
let eu = "";
let mandar: Envio | undefined;
let relogio: ReturnType<typeof setTimeout> | undefined;
const permissao = new Map<string, NonNullable<VoiceRosterEntry["plateia"]>>();
const ultimos = new Map<string, number>();

function bloqueado(id: string) {
  return useDmStore.getState().conversas.some(c => c.state === "blocked" && c.peer.key === id);
}

/** A sessão vive fora da tela para sobreviver ao recolhimento. Nada vai para o histórico. */
export function limparPlateia() {
  eu = "";
  mandar = undefined;
  permissao.clear();
  ultimos.clear();
  clearTimeout(relogio);
  usePlateiaStore.setState(vazio);
}

export function atualizarPlateia(local: string, lista: readonly VoiceRosterEntry[], envio: Envio) {
  if (!lista.some(p => p.keyHex === local && p.plateia)) {
    if (eu) limparPlateia();
    return;
  }
  if (eu && eu !== local) limparPlateia();
  eu = local;
  mandar = envio;
  permissao.clear();
  for (const p of lista) if (p.plateia && !p.semSinal) permissao.set(p.keyHex, p.plateia);
  for (const chave of ultimos.keys()) if (!permissao.has(chave.split("/")[0]!)) ultimos.delete(chave);
}

function valido(tipo: Tipo, texto: string): boolean {
  return tipo === "reacoes" ? Object.hasOwn(REACOES, texto)
    : texto.length <= TAMANHO_CHAT && !!texto.trim() && !/[\p{Cc}\u202a-\u202e\u2066-\u2069]/u.test(texto);
}

function frequente(id: string, tipo: Tipo): boolean {
  const chave = id + "/" + tipo;
  const agora = performance.now();
  if (agora - (ultimos.get(chave) ?? -Infinity) < (tipo === "chat" ? 700 : 450)) return true;
  ultimos.set(chave, agora);
  return false;
}

function expirar() {
  const reacoes = usePlateiaStore.getState().reacoes.filter(r => Date.now() - r.hora < VIDA_REACAO);
  usePlateiaStore.setState({ reacoes });
  if (reacoes[0]) relogio = setTimeout(expirar, Math.max(16, reacoes[0].hora + VIDA_REACAO - Date.now()));
}

function exibir(autor: string, tipo: Tipo, texto: string) {
  const s = usePlateiaStore.getState();
  const item = { id: ++proximo, autor, texto, hora: Date.now() };
  if (tipo === "chat") {
    usePlateiaStore.setState({
      chat: [...s.chat.slice(-79), item],
      naoLidas: autor === eu ? 0 : Math.min(80, s.naoLidas + 1),
    });
  } else if (!s.ocultas) {
    usePlateiaStore.setState({ reacoes: [...s.reacoes.slice(-11), item] });
    if (!s.reacoes.length) {
      clearTimeout(relogio);
      relogio = setTimeout(expirar, VIDA_REACAO);
    }
  }
}

/** A identidade vem da conexão. Na mensagem viajam só o tipo e o conteúdo. */
export function receberPlateia(id: string, dado: string) {
  const tipo = dado.startsWith("r:") ? "reacoes" : dado.startsWith("m:") ? "chat" : null;
  if (!tipo || id === eu || !permissao.get(id)?.[tipo] || bloqueado(id)) return;
  const texto = dado.slice(2);
  if (valido(tipo, texto) && !frequente(id, tipo)) exibir(id, tipo, texto);
}

export const usePlateiaStore = create<Plateia>()((set) => ({
  ...vazio,
  ocultas: false,
  escrever: rascunho => set({ rascunho }),
  esconder: ocultas => set({ ocultas, reacoes: [] }),
  ler: () => set({ naoLidas: 0 }),
  enviar: (tipo, entrada) => {
    const texto = entrada.trim();
    if (!permissao.get(eu)?.[tipo]) return "O canal não permite esta ação agora.";
    if (!valido(tipo, texto)) return "Confira o texto da mensagem.";
    if (frequente(eu, tipo)) return "Aguarde um instante.";
    const dado = (tipo === "chat" ? "m:" : "r:") + texto;
    let enviados = 0;
    for (const id of permissao.keys()) {
      if (id !== eu && !bloqueado(id) && mandar?.(id, dado)) enviados++;
    }
    if (tipo === "chat" && !enviados) return "Ninguém está conectado ao chat ainda.";
    exibir(eu, tipo, texto);
    return null;
  },
}));

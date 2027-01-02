// @vitest-environment jsdom
/**
 * B20 — render das telas de conversa direta que §129.6 declarou "cálculo coberto,
 * renderização não": o divisor de "Novas mensagens", o painel de chamada, o anexo da mensagem e
 * o trecho da lista. O que se prende aqui é a LIGAÇÃO entre a regra pura (`dmRegras.ts`, já
 * testada) e o controle — um `disabled` ou um `&&` esquecido passa por toda a suíte de regra.
 */
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import "../../../testes/dialogoJsdom";

import type { DmConversationItem, DmMessageDto, DmPeerRef } from "../../../ipc/dto";
import { useDmCallStore } from "../../../store/dmCallStore";
import { useDmStore } from "../../../store/dmStore";
import { useDownloadStore } from "../../../store/downloadStore";
import { useIdentityStore } from "../../../store/identityStore";
import { useSettingsStore } from "../../../store/settingsStore";
import { destinoDm, useCampoRascunho } from "../../../store/rascunhos";
import { useUiStore } from "../../../store/uiStore";

// Nada aqui pode falar com o núcleo: as ações de `live/` viram espiões.
vi.mock("../../../live/dm", async (original) => ({
  ...(await original<typeof import("../../../live/dm")>()),
  avisarDigitacao: vi.fn(async () => undefined),
  enviarMensagem: vi.fn(async () => true),
  abrirConversa: vi.fn(async () => undefined),
  aceitarConversa: vi.fn(async () => undefined),
  esquecerConversa: vi.fn(async () => undefined),
  apagarMensagem: vi.fn(async () => undefined),
}));
vi.mock("../../../live/dmVoz", async (original) => ({
  ...(await original<typeof import("../../../live/dmVoz")>()),
  desligar: vi.fn(async () => undefined),
  iniciarTela: vi.fn(async () => undefined),
  pararTela: vi.fn(async () => undefined),
}));

import { RascunhosDaConta } from "../../../components/shell/RascunhosDaConta";
import { DmComposer } from "../DmComposer";
import { enviarMensagem, abrirConversa, aceitarConversa, apagarMensagem, esquecerConversa } from "../../../live/dm";
import { desligar, iniciarTela, pararTela } from "../../../live/dmVoz";
import { DmCallPanel } from "../DmCallPanel";
import { DmConversationView } from "../DmConversationView";
import { DmList } from "../DmList";
import { DmMessageRow } from "../DmMessageRow";

const EU = "aa".repeat(32);
const PAR = "bb".repeat(32);
const CONVERSA = "cc".repeat(32);
const par: DmPeerRef = { key: PAR, displayName: "Bia", handle: "@bia", avatarColor: 3 };
const eu: DmPeerRef = { key: EU, displayName: "Ana", handle: "@ana", avatarColor: 1 };

function conversa(extra: Partial<DmConversationItem> = {}): DmConversationItem {
  return {
    conversationId: CONVERSA,
    peer: par,
    state: "accepted",
    sync: "synced",
    unread: { count: 0 },
    ...extra,
  };
}

function mensagem(id: string, ordSum: number, autor: DmPeerRef, content: string): DmMessageDto {
  return {
    id,
    ordSum,
    authorSeq: ordSum,
    conversationId: CONVERSA,
    author: autor,
    content,
    ts: 1_700_000_000_000 + ordSum * 60_000,
    clockSkewed: false,
    ackAhead: false,
    reactions: [],
    deleted: false,
  };
}

const estadoInicial = {
  dm: useDmStore.getState(),
  chamada: useDmCallStore.getState(),
  download: useDownloadStore.getState(),
  identidade: useIdentityStore.getState(),
  ui: useUiStore.getState(),
  ajustes: useSettingsStore.getState(),
};

beforeEach(() => {
  useDmStore.setState(estadoInicial.dm, true);
  useDmCallStore.setState(estadoInicial.chamada, true);
  useDownloadStore.setState(estadoInicial.download, true);
  useUiStore.setState(estadoInicial.ui, true);
  useSettingsStore.setState(estadoInicial.ajustes, true);
  useIdentityStore.setState({
    ...estadoInicial.identidade,
    identity: {
      id: EU,
      handle: "@ana",
      displayName: "Ana",
      avatarColor: 1,
      publicKey: EU,
      presence: "online",
    } as never,
  });
  vi.mocked(abrirConversa).mockClear();
  vi.mocked(aceitarConversa).mockClear();
  vi.mocked(esquecerConversa).mockClear();
  vi.mocked(desligar).mockClear();
});
afterEach(cleanup);

describe("divisor de \"Novas mensagens\" (U-33)", () => {
  function abrirCom(leuAte: number | undefined) {
    const mensagens = [
      mensagem("m1", 1, par, "primeira, já lida"),
      mensagem("m2", 2, eu, "minha resposta"),
      mensagem("m3", 3, par, "esta é nova"),
      mensagem("m4", 4, par, "esta também"),
    ];
    useDmStore.setState({
      conversas: [conversa()],
      ativa: CONVERSA,
      porConversa: { [CONVERSA]: { mensagens, temMais: false } },
      leuAte: leuAte === undefined ? {} : { [CONVERSA]: leuAte },
    });
    return render(<DmConversationView conversa={conversa()} onBack={() => {}} />);
  }

  it("aparece uma vez, logo antes da primeira mensagem da outra pessoa que não se leu", () => {
    const { container } = abrirCom(1);
    const divisores = screen.getAllByRole("separator").filter((s) => s.textContent?.includes("Novas mensagens"));
    expect(divisores).toHaveLength(1);
    const texto = container.textContent ?? "";
    const posDivisor = texto.indexOf("Novas mensagens");
    expect(posDivisor).toBeGreaterThan(texto.indexOf("minha resposta"));
    expect(posDivisor).toBeLessThan(texto.indexOf("esta é nova"));
  });

  it("com tudo lido, ou sem marca de leitura ainda, não aparece", () => {
    abrirCom(4).unmount();
    expect(screen.queryByText("Novas mensagens")).toBeNull();
    abrirCom(undefined);
    expect(screen.queryByText("Novas mensagens")).toBeNull();
  });
});

describe("chamada que falhou não oferece câmera nem tela (§129.1, `acoesDeVideo`)", () => {
  function naChamada(falha: string | null) {
    useDmStore.setState({ conversas: [conversa()], ativa: CONVERSA });
    useDmCallStore.setState({ conversationId: CONVERSA, estado: "na-chamada", falha });
    render(<DmConversationView conversa={conversa()} onBack={() => {}} />);
  }

  it("chamada de pé: câmera e tela estão na barra da chamada", () => {
    naChamada(null);
    expect(screen.getByRole("button", { name: "Ligar câmera" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Compartilhar tela" })).toBeTruthy();
  });

  it("chamada que não fechou: nem câmera nem tela, e desligar continua", () => {
    naChamada("Não foi possível conectar com a outra pessoa.");
    expect(screen.queryByRole("button", { name: "Ligar câmera" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Compartilhar tela" })).toBeNull();
    expect(screen.getAllByRole("button", { name: "Desligar" }).length).toBeGreaterThan(0);
  });
});

/**
 * §31.15 (emenda de 2026-12-22) — a fonte é escolhida aqui. O menu de antes contava com "o
 * seletor do sistema", que no Windows e no X11 não existe: ia a primeira tela da lista.
 */
describe("compartilhar a tela numa conversa direta escolhe a fonte", () => {
  const fontes = [
    { id: "screen:0:0", kind: "screen", name: "Monitor 1", thumbnail: null, appIcon: null, displayId: null },
    { id: "screen:1:0", kind: "screen", name: "Monitor 2", thumbnail: null, appIcon: null, displayId: null },
  ];
  beforeEach(() => {
    vi.mocked(iniciarTela).mockClear();
    vi.mocked(pararTela).mockClear();
    vi.stubGlobal("electron", {
      captureSupport: async () => ({ systemPicker: false, platform: "win32", screen: true, window: false, excludesOwnAudio: true }),
      listCaptureSources: async ({ kind }: { kind: string }) => fontes.filter((f) => f.kind === kind),
    });
    useDmStore.setState({ conversas: [conversa()], ativa: CONVERSA });
    useDmCallStore.setState({ conversationId: CONVERSA, estado: "na-chamada" });
    render(<DmConversationView conversa={conversa()} onBack={() => {}} />);
  });
  afterEach(() => vi.unstubAllGlobals());

  it("o segundo monitor é escolhível, o som nasce desligado e não há perfil de qualidade", async () => {
    fireEvent.click(screen.getByRole("button", { name: "Compartilhar tela" }));
    fireEvent.click(await screen.findByRole("radio", { name: "Monitor 2" }));
    expect(screen.queryByText("Qualidade")).toBeNull();
    expect(iniciarTela).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Compartilhar" }));
    expect(iniciarTela).toHaveBeenCalledWith({ kind: "screen", sourceId: "screen:1:0", audio: false });
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("no ar, o mesmo botão para — sem perguntar nada", () => {
    act(() => useDmCallStore.setState({ telaLigada: true }));
    fireEvent.click(screen.getByRole("button", { name: "Parar compartilhamento" }));
    expect(pararTela).toHaveBeenCalledOnce();
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("a chamada que cai leva a escolha aberta, e ela não volta na chamada seguinte", async () => {
    fireEvent.click(screen.getByRole("button", { name: "Compartilhar tela" }));
    await screen.findByRole("radio", { name: "Monitor 1" });
    act(() => useDmCallStore.setState({ conversationId: null, estado: "fora" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    act(() => useDmCallStore.setState({ conversationId: CONVERSA, estado: "na-chamada" }));
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});

describe("painel de chamada fora da conversa (§31.15, U-33)", () => {
  it("em chamada com o app noutra tela: mostra o estado e o botão de desligar, que desliga", () => {
    useDmStore.setState({ conversas: [conversa()], ativa: null });
    useDmCallStore.setState({ conversationId: CONVERSA, estado: "na-chamada" });
    useUiStore.setState({ destino: "comunidade" });
    render(<DmCallPanel />);
    const painel = screen.getByRole("group", { name: "Chamada em curso" });
    expect(within(painel).getByRole("status").textContent).toBe("Em chamada");
    fireEvent.click(within(painel).getByRole("button", { name: /Desligar/ }));
    expect(desligar).toHaveBeenCalledTimes(1);
  });

  it("a conversa esquecida não leva o botão de desligar junto", () => {
    useDmStore.setState({ conversas: [], ativa: null });
    useDmCallStore.setState({ conversationId: CONVERSA, estado: "chamando" });
    render(<DmCallPanel />);
    expect(screen.getByText("Conversa direta")).toBeTruthy();
    expect(screen.getByRole("button", { name: /Desligar/ })).toBeTruthy();
  });

  it("chamada chegando é do cartão próprio, e a conversa aberta já tem o cabeçalho: o painel some", () => {
    useDmStore.setState({ conversas: [conversa()], ativa: CONVERSA });
    useDmCallStore.setState({ conversationId: CONVERSA, estado: "recebendo" });
    const { container, rerender } = render(<DmCallPanel />);
    expect(container.textContent).toBe("");
    useDmCallStore.setState({ estado: "na-chamada" });
    useUiStore.setState({ destino: "dm" });
    rerender(<DmCallPanel />);
    expect(container.textContent).toBe("");
  });
});

describe("o arquivo da conversa direta vem na mensagem, no cartão de §13", () => {
  const HASH = "ab".repeat(32);
  const BLOB = HASH.slice(0, 32);
  const comArquivo = (extra: Partial<NonNullable<DmMessageDto["attachment"]>> = {}): DmMessageDto => ({
    ...mensagem("m1", 1, par, "olha"),
    attachment: {
      blobsCoreKey: "dd".repeat(32),
      blobId: { byteOffset: 0, blockOffset: 0, blockLength: 1, byteLength: 2048 },
      name: "foto.png",
      sizeBytes: 2048,
      kind: 0,
      hash: HASH,
      state: "remote",
      progress: 0,
      revealMode: "open",
      ownerKey: PAR,
      ...extra,
    },
  });
  const linha = (m: DmMessageDto) => <DmMessageRow agora={m.ts} mensagem={m} agrupada={false} />;

  it("omite o rótulo de mídia e conserva a legenda da pessoa", () => {
    const foto = comArquivo();
    const { rerender } = render(linha({ ...foto, content: "Imagem" }));
    expect(screen.queryByText("Imagem")).toBeNull();
    rerender(linha({ ...foto, content: "Imagem do encontro" }));
    expect(screen.getByText("Imagem do encontro")).toBeTruthy();
    rerender(linha({ ...comArquivo({ kind: 1, name: "a.mp4" }), content: "Vídeo" }));
    expect(screen.queryByText("Vídeo")).toBeNull();
    rerender(linha({ ...foto, content: "Imagem", editedAt: 2 }));
    expect(screen.getByText("Imagem")).toBeTruthy();
  });

  it("o progresso chega ao cartão, e concluir oferece abrir e mostrar na pasta", () => {
    const { rerender } = render(linha(comArquivo()));
    expect(screen.getByRole("button", { name: "Ver imagem" })).toBeTruthy();

    useDownloadStore.setState({ emCursoById: { [BLOB]: true }, progressById: { [BLOB]: 40 } });
    rerender(linha(comArquivo()));
    expect(screen.getByRole("progressbar", { name: "Baixando foto.png" }).getAttribute("aria-valuenow")).toBe("40");

    useDownloadStore.getState().aplicarConcluido(BLOB);
    rerender(linha(comArquivo()));
    expect(screen.queryByRole("progressbar")).toBeNull();
    expect(screen.getByRole("button", { name: "Abrir" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Mostrar na pasta" })).toBeTruthy();
  });

  it("o arquivo já baixado numa sessão anterior não reaparece como \"Baixar\"", () => {
    render(linha(comArquivo({ state: "completed", progress: 1, localPath: "/tmp/foto.png" })));
    expect(screen.queryByRole("button", { name: "Baixar" })).toBeNull();
    expect(screen.getByRole("button", { name: "Mostrar na pasta" })).toBeTruthy();
  });

  it("a apagada não leva arquivo nenhum", () => {
    render(linha({ ...mensagem("m1", 1, par, ""), content: null, deleted: true }));
    expect(screen.getByText("Mensagem apagada")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Baixar" })).toBeNull();
  });
});

describe("trecho da última mensagem na lista (U-33)", () => {
  it("a linha traz o trecho, e a mensagem apagada tem frase própria", () => {
    const outra = "ee".repeat(32);
    useDmStore.setState({
      conversas: [
        conversa({ lastMessage: { ordSum: 4, ts: 1_700_000_000_000, excerpt: "vamos amanhã?", author: par } }),
        conversa({
          conversationId: outra,
          peer: { ...par, key: "ff".repeat(32), displayName: "Caio", handle: "@caio" },
          lastMessage: { ordSum: 2, ts: 1_700_000_000_000, excerpt: null, author: par },
        }),
      ],
    });
    render(<DmList />);
    const linhaBia = screen.getByText("vamos amanhã?").closest("button");
    expect(linhaBia?.textContent).toContain("Bia");
    const linhaCaio = screen.getByText("Mensagem apagada").closest("button");
    expect(linhaCaio?.textContent).toContain("Caio");
  });
});

describe("o pedido enviado aparece aguardando (U-33, emenda de 2026-12-10)", () => {
  it("a linha pending-out diz que aguarda, com ícone, no lugar do trecho — e nunca \"recusado\"", () => {
    useDmStore.setState({
      conversas: [
        conversa({
          state: "pending-out",
          lastMessage: { ordSum: 1, ts: 1_700_000_000_000, excerpt: "oi, tudo bem?", author: eu },
        }),
      ],
    });
    render(<DmList />);
    const marca = screen.getByText("Pedido pendente");
    expect(marca.parentElement?.querySelector("svg")).not.toBeNull();
    expect(screen.queryByText("oi, tudo bem?")).toBeNull();
    expect(document.body.textContent?.toLowerCase()).not.toContain("recusad");
  });

  it("conversa aceita não leva a marca", () => {
    useDmStore.setState({ conversas: [conversa()] });
    render(<DmList />);
    expect(screen.queryByText(/pedido pendente|aguardando resposta/i)).toBeNull();
  });
});

describe("quem é a pessoa (emenda de 2026-12-10)", () => {
  const clã = { communityId: "k1", name: "Clã Teste", displayName: "Bia Lima", nickname: "Bia" };
  const vale = { communityId: "k2", name: "Vale do Código", displayName: "Beatriz" };
  const rio = { communityId: "k3", name: "Rio", displayName: "B." };

  it("o pedido diz as comunidades em comum e quantas mensagens esperam, e abrir não aceita", () => {
    useDmStore.setState({
      conversas: [conversa({ state: "pending-in", pendingRecords: 2 })],
      emComum: { [PAR]: [clã] },
    });
    render(<DmList />);
    const pedidos = screen.getByRole("region", { name: /Pedidos/ });
    expect(within(pedidos).getByText("Em comum: Clã Teste")).toBeTruthy();
    expect(within(pedidos).getByText("2 mensagens esperando")).toBeTruthy();
    fireEvent.click(within(pedidos).getByRole("button", { name: /Bia/ }));
    expect(abrirConversa).toHaveBeenCalledWith(CONVERSA);
    expect(aceitarConversa).not.toHaveBeenCalled();
  });

  it("sem comunidade em comum, o pedido diz isso — e recusar tem a frase de recusar", () => {
    useDmStore.setState({
      conversas: [conversa({ state: "pending-in", pendingRecords: 0 })],
      emComum: { [PAR]: [] },
    });
    render(<DmList />);
    expect(screen.getByText("Nenhuma comunidade em comum")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Recusar" }));
    const modal = screen.getByRole("dialog", { name: "Recusar o pedido de Bia?" });
    expect(modal.textContent).toMatch(/marca mínima/);
    fireEvent.click(within(modal).getByRole("button", { name: "Recusar pedido" }));
    expect(esquecerConversa).toHaveBeenCalledWith(CONVERSA);
  });

  it("o pedido que eu mandei sem resposta é nomeado pela comunidade, não pela chave", () => {
    const semPerfil = { ...par, displayName: PAR.slice(0, 8) };
    useDmStore.setState({
      conversas: [conversa({ state: "pending-out", peer: semPerfil })],
      emComum: { [PAR]: [clã] },
    });
    render(<DmList />);
    const linha = screen.getByRole("button", { name: /^Bia Lima/ });
    expect(linha.textContent).not.toContain(PAR.slice(0, 8));
    // L-5 — o `handle` continua ao lado.
    expect(linha.textContent).toContain("@bia");
  });

  it("o modal de renomear não chama a chave de \"nome que a pessoa usa\"", () => {
    const semPerfil = { ...par, displayName: PAR.slice(0, 8) };
    useDmStore.setState({ conversas: [conversa({ state: "pending-out", peer: semPerfil })], emComum: { [PAR]: [clã] } });
    render(<DmList />);
    fireEvent.contextMenu(screen.getByRole("button", { name: /^Bia Lima/ }), { clientX: 30, clientY: 40 });
    fireEvent.click(screen.getByRole("menuitem", { name: "Renomear contato" }));
    const modal = screen.getByRole("dialog", { name: "Renomear contato" });
    expect(modal.textContent).toContain("Nome que a pessoa usa em Clã Teste");
    expect(modal.textContent).not.toContain(PAR.slice(0, 8));
  });

  it("o botão direito na linha abre o menu da conversa, e renomear abre o modal do contato", () => {
    useDmStore.setState({ conversas: [conversa()] });
    render(<DmList />);
    fireEvent.contextMenu(screen.getByRole("button", { name: /^Bia/ }), { clientX: 30, clientY: 40 });
    const menu = screen.getByRole("menu", { name: "Ações da conversa com Bia" });
    fireEvent.click(within(menu).getByRole("menuitem", { name: "Renomear contato" }));
    expect(screen.getByRole("dialog", { name: /nome/i })).toBeTruthy();
    expect(screen.getByLabelText("Nome")).toBeTruthy();
  });

  it("o cabeçalho diz onde vocês se cruzam, e o nome abre o cartão com as comunidades e a chave", () => {
    useDmStore.setState({ conversas: [conversa()], ativa: CONVERSA, emComum: { [PAR]: [clã, vale, rio] } });
    render(<DmConversationView conversa={conversa()} onBack={() => {}} />);
    expect(screen.getByText("Em comum: Clã Teste · Vale do Código (+1)")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: /^Sobre Bia @bia/ }));
    const cartao = screen.getByRole("dialog", { name: "Sobre Bia" });
    expect(cartao.textContent).toContain("Clã Teste · como Bia Lima (apelido: Bia)");
    expect(cartao.textContent).toContain("Vale do Código · como Beatriz");
    expect(cartao.textContent).toContain(PAR);
    expect(cartao.textContent).toContain("@bia");

    fireEvent.click(within(cartao).getByRole("button", { name: "Renomear contato" }));
    expect(screen.queryByRole("dialog", { name: "Sobre Bia" })).toBeNull();
    expect(screen.getByLabelText("Nome")).toBeTruthy();
  });

  it("o nome abre e fecha o cartão quantas vezes for, sem ler o evento depois que ele acabou", () => {
    // O updater do setState roda na renderização quando o componente já tem atualização
    // pendente, e aí o `currentTarget` do evento do React já voltou a null.
    useDmStore.setState({ conversas: [conversa()], ativa: CONVERSA, emComum: { [PAR]: [clã] } });
    render(<DmConversationView conversa={conversa()} onBack={() => {}} />);
    const nome = screen.getByRole("button", { name: /^Sobre Bia @bia/ });
    // O clique de verdade vem depois de um pointerdown, que o cartão aberto trata como
    // "clique fora" a menos que venha do próprio gatilho.
    const clicar = () => {
      fireEvent.pointerDown(nome);
      fireEvent.click(nome);
    };
    for (let i = 0; i < 3; i++) {
      clicar();
      expect(screen.getByRole("dialog", { name: "Sobre Bia" })).toBeTruthy();
      expect(nome.getAttribute("aria-expanded")).toBe("true");
      clicar();
      expect(screen.queryByRole("dialog", { name: "Sobre Bia" })).toBeNull();
      expect(nome.getAttribute("aria-expanded")).toBe("false");
    }
  });

  it("com nome de contato, o cartão diz qual é o meu e qual é o da pessoa", () => {
    useSettingsStore.getState().setDmNomeDoContato(CONVERSA, "Prima");
    useDmStore.setState({ conversas: [conversa()], ativa: CONVERSA, emComum: { [PAR]: [] } });
    render(<DmConversationView conversa={conversa()} onBack={() => {}} />);
    fireEvent.click(screen.getByRole("button", { name: /^Sobre Prima @bia/ }));
    const cartao = screen.getByRole("dialog", { name: "Sobre Prima" });
    expect(cartao.textContent).toContain("Nome do contato · só você vê");
    expect(cartao.textContent).toContain("Nome que a pessoa usa: Bia");
    expect(cartao.textContent).toContain("Comunidades em comumNenhuma");
    expect(within(cartao).getByRole("button", { name: "Renomear contato" })).toBeTruthy();
  });
});

describe("a mensagem da conversa direta tem a anatomia do canal (emenda de 2026-12-10 a U-33)", () => {
  it("apagar pede confirmação; só o botão do modal apaga", () => {
    vi.mocked(apagarMensagem).mockClear();
    render(<DmMessageRow agora={1_700_000_000_000} mensagem={mensagem("m1", 1, eu, "minha")} agrupada={false} propria />);
    // No menu "⋯", como no canal: a barra tem só reagir, responder e o menu.
    const pedir = () => {
      fireEvent.click(screen.getByRole("button", { name: "Mais opções" }));
      fireEvent.click(screen.getByRole("menuitem", { name: "Apagar mensagem" }));
    };
    pedir();
    expect(apagarMensagem).not.toHaveBeenCalled();
    const modal = screen.getByRole("dialog", { name: "Apagar mensagem?" });
    fireEvent.click(within(modal).getByRole("button", { name: "Cancelar" }));
    expect(apagarMensagem).not.toHaveBeenCalled();

    pedir();
    fireEvent.click(within(screen.getByRole("dialog", { name: "Apagar mensagem?" })).getByRole("button", { name: "Apagar mensagem" }));
    expect(apagarMensagem).toHaveBeenCalledWith(CONVERSA, "m1");
  });

  it("a barra existe para o teclado — não é `hidden` fora do hover", () => {
    render(<DmMessageRow agora={1_700_000_000_000} mensagem={mensagem("m1", 1, par, "dela")} agrupada={false} onResponder={() => {}} />);
    const reagir = screen.getByRole("button", { name: "Reagir" });
    expect(reagir.closest(".hidden")).toBeNull();
    const barra = reagir.closest(".message-actions");
    expect(barra?.className).toContain("group-has-focus-visible:opacity-100");
  });

  it("clique direito abre o menu da mensagem; na do par, sem editar nem apagar", () => {
    render(<DmMessageRow agora={1_700_000_000_000} mensagem={mensagem("m1", 1, par, "dela")} agrupada={false} onResponder={() => {}} />);
    fireEvent.contextMenu(screen.getByRole("article"), { clientX: 40, clientY: 20 });
    const itens = screen.getAllByRole("menuitem").map((i) => i.textContent ?? "");
    expect(itens.some((t) => t.includes("Responder"))).toBe(true);
    expect(itens.some((t) => t.includes("Copiar texto"))).toBe(true);
    expect(itens.some((t) => t.includes("Apagar"))).toBe(false);
  });

  it("\"(editado)\", o rótulo do canal", () => {
    render(<DmMessageRow agora={1_700_000_000_000} mensagem={{ ...mensagem("m1", 1, par, "x"), editedAt: 1 } as DmMessageDto} agrupada={false} />);
    expect(document.body.textContent).toContain("(editado)");
  });

  it("o nome do par abre o cartão da pessoa", () => {
    const abrir = vi.fn();
    render(<DmMessageRow agora={1_700_000_000_000} mensagem={mensagem("m1", 1, par, "dela")} agrupada={false} onAbrirAutor={abrir} />);
    fireEvent.click(screen.getByRole("button", { name: "Sobre Bia" }));
    expect(abrir).toHaveBeenCalledTimes(1);
  });
});

it("um envio pendente não apaga a próxima mensagem ao reabrir a conversa", async () => {
  let confirmar!: (ok: boolean) => void;
  vi.mocked(enviarMensagem).mockReturnValueOnce(new Promise((resolve) => { confirmar = resolve; }));
  const tela = (id: string) => (
    <RascunhosDaConta>
      <DmComposer key={id} conversationId={id} nomeDoPar="Bia" desabilitado={false} />
    </RascunhosDaConta>
  );
  const { rerender } = render(tela(CONVERSA));
  const campo = () => screen.getByRole("textbox") as HTMLTextAreaElement;
  fireEvent.change(campo(), { target: { value: "primeira" } });
  fireEvent.keyDown(campo(), { key: "Enter" });
  fireEvent.change(campo(), { target: { value: "segunda" } });
  rerender(tela("outra"));
  expect(campo().value).toBe("");
  rerender(tela(CONVERSA));
  expect(campo().value).toBe("segunda");
  await act(async () => confirmar(true));
  expect(campo().value).toBe("segunda");
});

it("a resposta e o texto trocados durante o envio são da próxima mensagem", async () => {
  let confirmar!: (ok: boolean) => void;
  vi.mocked(enviarMensagem).mockReturnValueOnce(new Promise((resolve) => { confirmar = resolve; }));
  const conversas = { [CONVERSA]: { mensagens: [mensagem("m1", 1, par, "a primeira"), mensagem("m2", 2, par, "a segunda")], temMais: false } };
  function Tela() {
    const [id, setId] = useCampoRascunho(destinoDm(CONVERSA), "respostaDm");
    const respondida = conversas[CONVERSA]!.mensagens.find((m) => m.id === id) ?? null;
    return (
      <>
        <button type="button" onClick={() => setId("m1")}>responder m1</button>
        <button type="button" onClick={() => setId("m2")}>responder m2</button>
        <DmComposer conversationId={CONVERSA} nomeDoPar="Bia" desabilitado={false} respondendoA={respondida} onCancelarResposta={() => setId(null)} />
      </>
    );
  }
  render(<RascunhosDaConta><Tela /></RascunhosDaConta>);
  const campo = screen.getByRole("textbox");
  fireEvent.click(screen.getByText("responder m1"));
  fireEvent.change(campo, { target: { value: "sim" } });
  fireEvent.keyDown(campo, { key: "Enter" });
  expect(vi.mocked(enviarMensagem).mock.lastCall?.[3]).toBe("m1");
  fireEvent.click(screen.getByText("responder m2"));
  await act(async () => confirmar(true));
  expect(screen.getByText("a segunda")).toBeTruthy();

  fireEvent.change(campo, { target: { value: "não" } });
  await act(async () => void fireEvent.keyDown(campo, { key: "Enter" }));
  expect(screen.queryByText("a segunda")).toBeNull();
});

describe("o rascunho da conversa esquecida (L-25)", () => {
  /** O que ficou no campo da conversa: texto e arquivo. */
  function Campo() {
    const [texto, setTexto] = useCampoRascunho(destinoDm(CONVERSA), "texto");
    const [anexo, setAnexo] = useCampoRascunho(destinoDm(CONVERSA), "anexo");
    return (
      <button
        type="button"
        onClick={() => {
          setTexto("meu endereço é");
          setAnexo({ fase: "preparando", ticketId: "t1", nome: "contrato.pdf", tamanho: 9 });
        }}
      >
        campo: {texto} {anexo?.fase === "preparando" && anexo.nome}
      </button>
    );
  }

  function comRascunho(state: DmConversationItem["state"]) {
    useDmStore.setState({ conversas: [conversa({ state })], emComum: { [PAR]: [] } });
    render(
      <RascunhosDaConta>
        <DmList />
        <Campo />
      </RascunhosDaConta>,
    );
    fireEvent.click(screen.getByRole("button", { name: /^campo:/ }));
    expect(screen.getByRole("button", { name: "campo: meu endereço é contrato.pdf" })).toBeTruthy();
  }

  function esquecer() {
    fireEvent.click(screen.getByRole("button", { name: "Opções da conversa com Bia" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Esquecer conversa" }));
    const modal = screen.getByRole("dialog", { name: "Esquecer a conversa com Bia?" });
    return act(async () => {
      fireEvent.click(within(modal).getByRole("button", { name: "Esquecer conversa" }));
    });
  }

  it("some com ela, o texto e o arquivo", async () => {
    vi.mocked(esquecerConversa).mockResolvedValueOnce(true);
    comRascunho("accepted");
    await esquecer();
    expect(screen.getByRole("button", { name: "campo:" })).toBeTruthy();
    expect(screen.queryByText("Rascunho")).toBeNull();
  });

  it("some também ao recusar o pedido", async () => {
    vi.mocked(esquecerConversa).mockResolvedValueOnce(true);
    comRascunho("pending-in");
    fireEvent.click(screen.getByRole("button", { name: "Recusar" }));
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Recusar pedido" })));
    expect(screen.getByRole("button", { name: "campo:" })).toBeTruthy();
  });

  it("fica quando a conversa fica: a pessoa desistiu na caixa do sistema", async () => {
    vi.mocked(esquecerConversa).mockResolvedValueOnce(false);
    comRascunho("accepted");
    await esquecer();
    expect(screen.getByText("Rascunho")).toBeTruthy();
  });
});

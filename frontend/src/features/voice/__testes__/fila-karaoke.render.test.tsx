// @vitest-environment jsdom
/** `backend-v2.md` §16.4 — o painel da fila do karaokê diz o que é verdade para quem olha. */
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import "../../../testes/dialogoJsdom";

import { useVoiceStore } from "../../../store/voiceStore";
import { AtalhosDaFila, ListaDaFila, ResumoDaFila } from "../FilaKaraoke";
import { tempoDoPalco } from "../tempoDoPalco";

const EU = "aa".repeat(32);
const BIA = "bb".repeat(32);
type Fila = Parameters<typeof ResumoDaFila>[0]["fila"];

function painel(fila: Fila, semVoz = false) {
  render(
    <>
      <ResumoDaFila fila={fila} communityId="c1" localId={EU} semVoz={semVoz} duracao={30} resumir={false} />
      <AtalhosDaFila fila={fila} localId={EU} aberta={false} alternar={vi.fn()} />
    </>,
  );
}
const fila = (turn: string | null, espera: string[] = [], open = true): Fila => ({
  channelId: "palco",
  open,
  items: espera.map((keyHex) => ({ keyHex, queuedAt: 1 })),
  turn: turn === null ? null : { keyHex: turn, endsAt: Date.now() + 30_000 },
});

afterEach(cleanup);

it("sem fila conhecida, não a dá por fechada", () => {
  painel(null);
  expect(screen.queryByText("Inscrições fechadas")).toBeNull();
});

it("fechada, diz e não oferece a entrada", () => {
  painel(fila(null, [], false));
  expect(screen.getByText("Inscrições fechadas")).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Entrar na fila" })).toBeNull();
});

it("na espera, diz o lugar", () => {
  painel(fila(BIA, ["cc".repeat(32), EU]));
  expect(screen.getByText("Você é o nº 2 da fila")).toBeTruthy();
});

it("com a vez e o microfone fechado, pede o microfone", () => {
  painel(fila(EU), true);
  expect(screen.getByText("É a sua vez. Ative o microfone para cantar.")).toBeTruthy();
});

it("a estimativa vem do tempo restante e da posição, desaparecendo durante a pausa", () => {
  const agora = 1_000;
  const turno = { keyHex: BIA, endsAt: 46_000, durationMs: 90_000 };
  expect(tempoDoPalco(turno, agora, 30)).toEqual({ segundos: 45, fracao: 0.5 });
  expect(tempoDoPalco(turno, 47_000, 30)).toEqual({ segundos: 0, fracao: 0 });
  const parada = { ...turno, pausedRemainingMs: 22_500 };
  for (const instante of [24_500, 46_000, 2_000_000]) {
    expect(tempoDoPalco(parada, instante, 30)).toEqual({ segundos: 23, fracao: 0.25 });
  }
  painel({ ...fila(BIA, ["cc".repeat(32), EU])!, turn: { ...turno, endsAt: Date.now() + 45_000 } });
  expect(screen.getByText("≈ 1:15")).toBeTruthy();
  cleanup();
  painel({ ...fila(BIA, ["cc".repeat(32), EU])!, paused: true });
  expect(screen.queryByText(/^≈/)).toBeNull();
  expect(screen.getByText("Em pausa")).toBeTruthy();
  expect(screen.getByText("Você é o nº 2 da fila")).toBeTruthy();
});

it("só a moderação pode arrastar e o botão para subir faz o mesmo movimento", () => {
  const original = useVoiceStore.getState().moderarFila;
  const mover = vi.fn().mockResolvedValue(undefined);
  useVoiceStore.setState({ moderarFila: mover });
  try {
    const lista = (podeModerar: boolean) => <ListaDaFila communityId="c1" localId={EU}
      fila={fila(EU, [BIA, "cc".repeat(32)])} duracao={30} podeModerar={podeModerar} />;
    const { rerender } = render(lista(false));
    expect(screen.queryByRole("button", { name: /Opções de/ })).toBeNull();
    expect(screen.getAllByRole("listitem").every(item => !item.draggable)).toBe(true);
    rerender(lista(true));
    const [primeiro, segundo] = screen.getAllByRole("listitem");
    const dados = new Map<string, string>();
    const opcoes = { dataTransfer: { setData: dados.set.bind(dados), getData: dados.get.bind(dados) } };
    fireEvent.dragStart(segundo!, opcoes);
    fireEvent.dragOver(primeiro!, opcoes);
    fireEvent.drop(primeiro!, opcoes);
    fireEvent.click(screen.getAllByRole("button", { name: /Opções de/ })[1]!);
    fireEvent.click(screen.getByRole("menuitem", { name: /Subir/ }));
    const esperado = { action: "move", targetKey: "cc".repeat(32), position: 0 };
    expect(mover.mock.calls).toEqual([[esperado], [esperado]]);
  } finally {
    useVoiceStore.setState({ moderarFila: original });
  }
});

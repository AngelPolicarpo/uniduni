/**
 * O que a pessoa manda gravar com o núcleo fora do ar (§15.2). Ele volta sozinho em um ou dois segundos, e quem escreve não
 * precisa saber que ele caiu: o pedido espera, e vai de novo com o mesmo `clientRef`. O núcleo reconhece o que já tinha
 * recebido com esse nome, e nada é gravado duas vezes.
 */
import { codigoDoErro } from "../ipc/frames";
import { useSessao } from "./sessao";

/** Não havia a quem pedir. */
const NAO_FOI = "E_NO_PORT";
/** Foi, e não se sabe se valeu: o núcleo caiu com o pedido no ar, ou demorou demais para responder. */
const SEM_RESPOSTA: ReadonlySet<string> = new Set(["E_CORE_RESTARTED", "E_TIMEOUT"]);
/** O núcleo está de pé, e mesmo assim não respondeu. */
const DE_NOVO_MS = 500;

function nucleoDeVolta(): Promise<void> {
  if (useSessao.getState().estado === "pronto") return new Promise((ok) => setTimeout(ok, DE_NOVO_MS));
  return new Promise((ok) => {
    const para = useSessao.subscribe((s) => {
      if (s.estado !== "pronto") return;
      para();
      ok();
    });
  });
}

/** `repetivel: false` é o que não pode ser feito duas vezes: só espera quando não havia a quem pedir. */
export async function ateResponder<T>(pede: () => Promise<T>, repetivel = true): Promise<T> {
  for (;;) {
    try {
      return await pede();
    } catch (e) {
      const codigo = codigoDoErro(e);
      if (codigo !== NAO_FOI && !(repetivel && SEM_RESPOSTA.has(codigo))) throw e;
      await nucleoDeVolta();
    }
  }
}

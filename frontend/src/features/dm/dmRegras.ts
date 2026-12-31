import { tokenDaCor } from "../../ipc/cores";
import { aparencia } from "../../live/adaptadores";
import type { MotivoDaFalha } from "../../live/caminho";
import type { AvatarColor } from "../../domain/types";
import type {
  DmConvState,
  DmConversationItem,
  DmMessageDto,
  DmSync,
  SharedCommunity,
} from "../../ipc/dto";

/**
 * As decisões de U-33 que **não** são render.
 *
 * Elas moram aqui, e não dentro dos componentes, pela mesma razão de
 * `moderation/historico.ts`: são o que o teste afirma, e a maior parte de U-33 é
 * proibição de texto — coisa que só é verificável se existir uma função a chamar. Um
 * componente que monta a frase inline transforma requisito normativo em detalhe de JSX,
 * e a próxima pessoa a mexer não tem como saber que "não entregue" não pode virar
 * "ele está offline".
 *
 * O nome não colide com componente nenhum: `dmRegras.ts` não tem irmão `DmRegras.tsx`
 * (`TS1261` num filesystem que não distingue caixa — a lição de `historico.ts`).
 */

/* ─── Os dois textos obrigatórios de §31.24 ───────────────────────────────── */

/**
 * **L-25**, superfície obrigatória. `dm.forget` está na classe `main-confirmed` de §15.3,
 * então o modal existe de qualquer forma; o que este texto acrescenta é a consequência
 * exata, que é a regra de §15 (nunca um "Tem certeza?" genérico).
 *
 * A segunda frase é a que não pode sumir numa revisão de copy: a linha de
 * `dm_conversations` sobrevive **para sempre** (§31.19 regra 2), porque sem o
 * `self_high_water` escrever de novo para a mesma pessoa produziria fork contra a cópia
 * que ela tem. Prometer "apaga tudo" seria mentira verificável no disco.
 */
const APAGAR_LOCAL = "As mensagens e os arquivos desta conversa são apagados deste computador. Não pode ser desfeito.";
const MARCA_LOCAL = "Uma marca mínima da conversa permanece no disco para preservar a cópia da outra pessoa. Só apagar a identidade apaga tudo.";
export const TEXTO_ESQUECER_CONVERSA = [
  APAGAR_LOCAL, "Se esta pessoa escrever de novo, a conversa volta como pedido, sem as mensagens apagadas.", MARCA_LOCAL,
].join("\n\n");
export const TEXTO_ESQUECER_BLOQUEADA = [
  APAGAR_LOCAL, "O contato continuará em Bloqueados. Você poderá desbloqueá-lo por lá quando quiser.", MARCA_LOCAL,
].join("\n\n");

/**
 * Recusar um pedido é `dm.forget` sobre `pending-in` (U-33: as três ações do pedido são
 * aceitar, bloquear e esquecer). A consequência é a mesma de esquecer, e por isso **L-25**
 * continua nomeada — a marca mínima fica. O que muda é a frase: quem recusa um pedido não
 * pensa em "apagar uma conversa" que nunca começou (emenda de 2026-12-10).
 */
export const TEXTO_RECUSAR_PEDIDO =
  "O pedido e as mensagens dele são apagados deste computador. A pessoa não é avisada.\n\n" +
  "Recusar não é bloquear: se ela escrever de novo, o pedido volta.\n\n" +
  "Uma marca mínima do pedido permanece no disco: sem ela, uma conversa futura com esta " +
  "pessoa corromperia a cópia que ela tem.";

/**
 * **L-28**, superfície obrigatória. O bloqueio é silencioso por decisão de segurança
 * (§31.9 regra 2): avisar transformaria o bloqueio num sinal para escalar. Quem bloqueia
 * precisa saber que o silêncio **é** o mecanismo — senão espera um efeito que não vem.
 */
export const TEXTO_BLOQUEAR_CONVERSA =
  "A outra pessoa não é avisada. Para ela, você fica igual a alguém desligado.";


/* ─── Entrega (§31.11) — o que a tela pode e não pode dizer ───────────────── */

export type RotuloDeEntrega = {
  /** O que aparece ao lado da mensagem. */
  readonly texto: string;
  /** `title`/`aria-label` — mais longo, e igualmente proibido de afirmar a causa. */
  readonly detalhe: string;
};

const MINUTO = 60_000;
const HORA = 60 * MINUTO;
const DIA = 24 * HORA;

/** O tempo desde a escrita, que é a **única** informação que §31.24 manda acrescentar. */
export function tempoDesdeEscrita(ts: number, agora: number): string {
  const ms = Math.max(0, agora - ts);
  if (ms < MINUTO) return "agora mesmo";
  if (ms < HORA) return `há ${Math.floor(ms / MINUTO)} min`;
  if (ms < DIA) return `há ${Math.floor(ms / HORA)} h`;
  const dias = Math.floor(ms / DIA);
  return `há ${dias} ${dias === 1 ? "dia" : "dias"}`;
}

/**
 * O rótulo de uma mensagem **própria**. As do par não têm um: §31.11 observa a entrega só das minhas, e inventar um
 * estado para a mensagem do outro seria afirmar o que eu não observo.
 *
 * As duas proibições de **L-26** e **L-28**, que são o motivo desta função existir:
 *
 * 1. "Não entregue" não diz **por quê**. Ele é, por construção, indistinguível entre o par
 *    offline e o par que bloqueou (§31.9 regra 2) — as duas situações produzem
 *    exatamente o mesmo `ack` parado. Escrever "ele está offline" inventaria o fato que
 *    o protocolo recusa dar.
 * 2. "Entregue" não é **"lido"**: atesta que os registros chegaram, não que alguém os leu.
 *    Confirmação de leitura não existe em §31.5, e o rótulo seria inventá-la na camada errada.
 */
export function rotuloDeEntrega(entregue: boolean, ts: number, agora: number): RotuloDeEntrega {
  return entregue
    ? { texto: "Entregue", detalhe: "O outro lado recebeu esta mensagem. Não é confirmação de leitura." }
    : { texto: "Não entregue", detalhe: `Escrita ${tempoDesdeEscrita(ts, agora)} e ainda não recebida pelo outro lado.` };
}

/* ─── Sincronização (§31.13) — sete estados, seis frases ──────────────────── */

export type FaixaDeSincronizacao = {
  readonly tone: "offline" | "reconnecting" | "degraded" | "failed";
  readonly texto: string;
  /** Escrever é possível? §31.13: `desynced` e `forked` recusam o append. */
  readonly podeEscrever: boolean;
};

/**
 * A frase de cada estado de §31.13 — e a igualdade que é requisito, não descuido:
 * **`unauthorized` devolve exatamente o mesmo texto que `peer-offline`**.
 *
 * Os dois são distintos no núcleo (um é "o par recusou o canal", o outro é "não há
 * conexão"), e precisam ser **indistinguíveis na tela**. Separá-los diria ao bloqueado
 * que ele foi bloqueado, que é precisamente o que **L-28** recusa — e vazaria por um
 * caminho lateral o sinal que §31.9 regra 2 se dá ao trabalho de não emitir.
 *
 * `synced` não tem faixa: o estado normal não se anuncia.
 */
export function faixaDeSincronizacao(sync: DmSync): FaixaDeSincronizacao | null {
  switch (sync) {
    case "synced":
      return null;
    case "catching-up":
      return { tone: "reconnecting", texto: "Recebendo mensagens…", podeEscrever: true };
    case "stalled":
      return {
        tone: "degraded",
        texto: "A sincronização parou. Falta receber parte da conversa.",
        podeEscrever: true,
      };
    case "peer-offline":
    case "unauthorized":
      // MESMA frase, de propósito. Ver o comentário acima antes de "melhorar" isto.
      return {
        tone: "offline",
        texto: "Sem conexão com esta pessoa agora.",
        podeEscrever: true,
      };
    case "desynced":
      // §31.13 (B57, §103.1) — a saída é automática, no contato: o par devolve o que tinha, ou
      // confirma que o que falta nunca chegou a existir (o append interrompido de
      // `ACHADO-G14-05`). Antes do contato não se sabe qual dos dois, e "se perdeu" afirmaria
      // uma perda que pode não ter havido.
      return {
        tone: "failed",
        texto:
          "Este computador pode ter perdido parte do que você escreveu aqui. A escrita volta no " +
          "próximo contato com a outra pessoa, que devolve o que faltar.",
        podeEscrever: false,
      };
    case "forked":
      // §31.13 — a cópia que vale é a que a outra pessoa tem, e o núcleo só vê o conflito no computador
      // cuja cópia NÃO bate com a dela. Não há ramo a escolher, e o texto não promete escolha.
      return {
        tone: "failed",
        texto:
          "Esta conversa foi escrita em dois computadores com a mesma identidade, e a cópia " +
          "daqui não bate com a da outra pessoa. Aqui ela fica só para leitura e continua no " +
          "outro computador.",
        podeEscrever: false,
      };
  }
}

/**
 * Há core meu a escrever neste estado? Antes do aceite ele não existe (§31.9 regra 1), e
 * bloqueada a conversa é só leitura: `dm.send` e `dm.setProfile` são recusados nos dois.
 */
export function podeEscreverNaConversa(state: DmConvState): boolean {
  return state === "accepted" || state === "pending-out";
}

/**
 * O composer existe? **Some** em `blocked` e `left` — ali a conversa é histórico, e o
 * campo seria decorativo (§15). **Fica visível e desabilitado** em `desynced` e `forked`,
 * que é a única exceção declarada em U-33 à regra de esconder-nunca-desabilitar: `desynced`
 * é temporário e espera o par (§31.13), e `forked` diz onde a conversa continua — sumir com
 * o campo faria a conversa parecer somente-leitura por natureza. O mesmo vale para os dois
 * fatos do detalhe que param a escrita: registro de uma versão mais nova, que o núcleo responde
 * com recusa (§31.4), e o meu lado `invalid`, em que ele escreve e ninguém nunca lê (§31.7.4).
 */
export function composerDaConversa(
  state: DmConvState,
  sync: DmSync,
  detalhe?: { readonly partialInterpretation?: boolean; readonly selfInvalid?: boolean } | null,
): { readonly visivel: boolean; readonly habilitado: boolean; readonly motivo?: string } {
  if (!podeEscreverNaConversa(state)) return { visivel: false, habilitado: false };
  // O motivo é curto: a explicação inteira está na faixa do topo, e repeti-la aqui punha o
  // mesmo parágrafo duas vezes na tela.
  const parado = (motivo: string) => ({ visivel: true, habilitado: false, motivo });
  // Antes dos outros: os motivos deles dizem quando a escrita volta, e aqui ela não volta.
  if (detalhe?.selfInvalid === true) return parado("Não dá mais para escrever nesta conversa");
  if (sync === "desynced") return parado("A escrita volta no próximo contato com a outra pessoa");
  if (sync === "forked") return parado("Neste computador, a conversa é só para leitura");
  if (detalhe?.partialInterpretation === true)
    return parado("Atualize o Uniduni para voltar a escrever");
  return { visivel: true, habilitado: true };
}

/** A faixa de quando a conversa tem registro que esta versão não sabe ler (§31.4). */
export const TEXTO_CONVERSA_DESATUALIZADA =
  "Parte desta conversa foi escrita numa versão mais nova do Uniduni e não aparece aqui.";

/**
 * §31.7.4 — "um lado `invalid`: o outro segue. A conversa é legível pela metade e a UI diz qual
 * metade quebrou". A marca não sai mais (é absorvente): nada do que aquele lado escrever daqui em
 * diante aparece, em computador nenhum, e o outro não é afetado (RD-1). A causa não é dita porque
 * o núcleo não a informa: gênese fora de forma e log reescrito deixam a mesma marca.
 */
export function textoDoLadoInvalido(
  detalhe: { readonly selfInvalid?: boolean; readonly peerInvalid?: boolean } | null,
  nome: string,
): string | null {
  const meu = detalhe?.selfInvalid === true;
  const doPar = detalhe?.peerInvalid === true;
  if (meu && doPar) return "Mensagens novas não aparecem mais nesta conversa: os dois lados estão com defeito.";
  if (meu)
    return `Esta conversa não aceita mais mensagens suas: o seu lado está com defeito. As de ${nome} não são afetadas.`;
  if (doPar)
    return (
      `As mensagens novas de ${nome} não aparecem mais aqui: o lado dessa pessoa nesta conversa está com defeito. ` +
      "As suas não são afetadas."
    );
  return null;
}

/* ─── Marcas na mensagem (L-27 e o relógio) ───────────────────────────────── */

export type MarcaDeMensagem = {
  readonly id: "ordem-provisoria" | "relogio";
  readonly rotulo: string;
  readonly detalhe: string;
};

/**
 * **L-27** — a ordem de uma conversa direta é acordo entre as duas partes, e uma delas
 * pode declarar um `ack` maior do que o que viu. A outra vê isso **marcado**, nunca
 * corrigido e nunca escondido: não há terceiro a enganar numa dupla, e recusar o registro
 * daria a um contador quebrado o poder de parar a conversa (§31.6).
 *
 * A marca acende também, legitimamente, enquanto as mensagens que o autor diz ter visto ainda
 * não chegaram aqui — e some quando elas chegam (§31.13). As duas causas são indistinguíveis
 * naquele instante, e a frase não acusa o autor (emenda de 2026-11-30, B79).
 */
export function marcasDaMensagem(
  mensagem: Pick<DmMessageDto, "ackAhead" | "clockSkewed">,
): MarcaDeMensagem[] {
  const marcas: MarcaDeMensagem[] = [];
  if (mensagem.ackAhead) {
    marcas.push({
      id: "ordem-provisoria",
      rotulo: "ordem provisória",
      detalhe:
        "Quem escreveu diz ter visto mensagens que ainda não chegaram aqui. A posição é " +
        "provisória até elas chegarem. Se elas não existirem, fica assim.",
    });
  }
  if (mensagem.clockSkewed) {
    marcas.push({
      id: "relogio",
      rotulo: "relógio fora de hora",
      detalhe: "O horário declarado não é coerente com a ordem em que a conversa aconteceu.",
    });
  }
  return marcas;
}

/* ─── Ações por estado (§15: esconder, nunca desabilitar) ─────────────────── */

export type AcaoDeConversa =
  | "aceitar"
  | "bloquear"
  | "desbloquear"
  | "esquecer";

/**
 * Quais ações **renderizam** para cada estado de §31.9. Aceitar e bloquear existem só
 * em `pending-in`; desbloquear só em `blocked`. Nada de botão visível e morto — a regra
 * de §15, e o precedente é U-32.
 *
 * `esquecer` existe em todos, inclusive em `pending-in`: recusar um pedido sem bloquear
 * quem o mandou é um desfecho legítimo, e o teto de §31.9 regra 4 depende de haver como
 * esvaziar a fila.
 */
export function acoesDaConversa(state: DmConvState): AcaoDeConversa[] {
  switch (state) {
    case "pending-in":
      return ["aceitar", "bloquear", "esquecer"];
    case "blocked":
      return ["desbloquear", "esquecer"];
    case "left":
      return [];
    case "pending-out":
    case "accepted":
      return ["bloquear", "esquecer"];
  }
}

/**
 * `backend-v2.md` §31.18 `P2P_DM_STORAGE_WARN_BYTES` (emenda de 2026-12-01, B82) — o aviso
 * de quando a conversa passa do limiar. Diz quanto ela ocupa, que o app não apaga nada
 * sozinho ("não trunca") e o que cada saída faz: esquecer libera o espaço, bloquear para de
 * receber. As duas são as que a seção oferece; o botão de cada uma só aparece se o estado
 * da conversa a permite.
 */
export function textoDoArmazenamentoDaConversa(nomeDoPar: string, tamanho: string): string {
  return (
    `Esta conversa com ${nomeDoPar} já ocupa ${tamanho} neste computador, e o Uniduni não apaga nada sozinho. ` +
    "Esquecer a conversa libera o espaço, e bloquear impede que mais mensagens cheguem."
  );
}

/* ─── A ordem da conversa ─────────────────────────────────────────────────── */

/**
 * A ordem de §31.6, e a mesma do cursor de §31.16.3: `(ordSum, authorKey, id)`. O
 * desempate por chave e depois por id é o que a torna total — dois registros podem
 * empatar em `ordSum`, e sem desempate determinístico as duas réplicas mostrariam ordens
 * diferentes da mesma conversa.
 */
export function compararMensagens(a: DmMessageDto, b: DmMessageDto): number {
  if (a.ordSum !== b.ordSum) return a.ordSum - b.ordSum;
  if (a.author.key !== b.author.key) return a.author.key < b.author.key ? -1 : 1;
  return a.id === b.id ? 0 : a.id < b.id ? -1 : 1;
}

/* ─── A lista (§31.16.3) ──────────────────────────────────────────────────── */

/**
 * O nome exibido de um par, **sempre com o `handle` junto** (§6.1).
 *
 * §31.16.3 não tem `collision`: numa conversa de dois não há conjunto em que colidir. O
 * `handle` continua ao lado mesmo assim, porque a mitigação (a) de **L-5** vale aqui mais
 * forte — para falar com alguém é preciso já ter a chave dele, e é o `handle` que liga o
 * nome escolhido àquela chave.
 */
export function nomeComHandle(peer: { displayName: string; handle: string }): string {
  return `${peer.displayName} ${peer.handle}`;
}

/* ─── O nome do contato — deste aparelho (U-33, emenda de 2026-09-13) ────── */

/** O teto do nome do contato, em code points — o mesmo do apelido de 1.4 (§13). */
export const LIMITE_NOME_DO_CONTATO = 32;

/**
 * O nome que **esta máquina** mostra para o par: o que eu dei a ele, ou, sem isso, o que
 * ele escolheu no próprio `dm.profile`.
 *
 * O nome do contato não é o apelido de 1.4 nem o `dm.setProfile` de U-33: os dois são
 * escritos por quem é nomeado e viajam no log. Este é escrito por quem **lê**, não sai do
 * aparelho e não avisa ninguém — a mesma natureza do mudo por conversa (B63(b)). Por isso
 * ele não abre exceção à mitigação (a) de **L-5**: o `handle` continua ao lado, e o nome
 * que eu mesmo dei é o único que o par não consegue forjar.
 */
export function nomeDoContato(
  peer: { key?: string; displayName: string; handle?: string },
  nomeLocal: string | null | undefined,
  emComum?: readonly SharedCommunity[],
): string {
  if (nomeLocal !== null && nomeLocal !== undefined) return nomeLocal;
  const primeira = emComum?.[0];
  if (!temNomeProprio(peer) && primeira !== undefined) return primeira.displayName;
  return peer.displayName;
}

/**
 * O nome que veio do par **é** um nome? (Emenda de 2026-12-10.) Dois casos não são:
 *
 *   - sem `dm.profile` daquele lado — o pedido que eu mandei e ainda não foi aceito —, o
 *     núcleo devolve os 8 primeiros caracteres da chave (§31.16.3, `DmPeerRef`);
 *   - a gênese de antes da emenda de §31.5 levava o `handle` no lugar do nome.
 *
 * Nos dois, o nome que a pessoa usa numa comunidade em comum diz mais. Ele nunca substitui
 * um nome escolhido: na conversa vale o que a pessoa disse ali.
 */
export function temNomeProprio(peer: { key?: string; displayName: string; handle?: string }): boolean {
  if (peer.key !== undefined && peer.displayName === peer.key.slice(0, 8)) return false;
  if (peer.handle !== undefined && peer.displayName === peer.handle) return false;
  return true;
}

/**
 * De onde veio o nome mostrado, quando não é o que a pessoa escolheu nesta conversa (U-33, L-5):
 * renomear é dar nome, não esconder quem a pessoa diz ser.
 */
export function origemDoNome(
  peer: { key?: string; displayName: string; handle?: string },
  nomeLocal: string | null | undefined,
  emComum?: readonly SharedCommunity[],
): string | null {
  if (nomeDoContato(peer, nomeLocal, emComum) === peer.displayName) return null;
  if (temNomeProprio(peer)) return `Nome que a pessoa usa: ${peer.displayName}`;
  const primeira = emComum?.[0];
  return nomeLocal == null && primeira !== undefined ? `Nome que a pessoa usa em ${primeira.name}` : null;
}

/**
 * A linha "Em comum" (emenda de 2026-12-10) — no cabeçalho, no cartão do pedido. `null`
 * quando ainda não se perguntou: "nenhuma" é fato, e não se afirma antes da resposta.
 */
export function textoEmComum(
  emComum: readonly SharedCommunity[] | undefined,
  maximo = 2,
): string | null {
  if (emComum === undefined) return null;
  if (emComum.length === 0) return "Nenhuma comunidade em comum";
  const nomes = emComum.slice(0, maximo).map((c) => c.name).join(" · ");
  const resto = emComum.length - maximo;
  return `Em comum: ${nomes}${resto > 0 ? ` (+${resto})` : ""}`;
}

/** `pendingRecords` conta `dm_messages` do par (§31.16.3), não registros crus. */
export function mensagensEsperando(n: number): string {
  if (n === 0) return "Nenhuma mensagem ainda";
  return n === 1 ? "1 mensagem esperando" : `${n} mensagens esperando`;
}

/** O selo da linha dito em voz. */
export function naoLidasPorExtenso(n: number): string {
  return n === 1 ? "1 mensagem não lida" : `${n} mensagens não lidas`;
}

/**
 * O autor de uma mensagem. O nome local vale **só para o par**: numa conversa de dois as
 * minhas mensagens também passam por aqui, e renomear o contato não pode me renomear.
 */
export function nomeDoAutor(
  autor: { key: string; displayName: string; handle?: string },
  peerKey: string,
  nomeLocal: string | null | undefined,
  emComum?: readonly SharedCommunity[],
): string {
  return autor.key.toLowerCase() === peerKey.toLowerCase()
    ? nomeDoContato(autor, nomeLocal, emComum)
    : autor.displayName;
}

export type LeituraDoNomeDoContato =
  | { readonly ok: true; readonly nome: string | null }
  | { readonly ok: false; readonly erro: string };

/**
 * O campo "Nome do contato", na regra de §13 para o apelido de 1.4: opcional, até 32
 * caracteres, e **vazio ou só espaços remove** — é o jeito natural de desfazer, não um
 * erro. Não há mínimo de 2 como em §31.7.5 porque nada aqui vai para o `dmFold`: um nome
 * de uma letra não invalida conversa nenhuma.
 */
export function lerNomeDoContato(texto: string): LeituraDoNomeDoContato {
  const limpo = texto.trim().replace(/\s+/g, " ");
  if (limpo === "") return { ok: true, nome: null };
  if (Array.from(limpo).length > LIMITE_NOME_DO_CONTATO) {
    return { ok: false, erro: `O nome pode ter até ${LIMITE_NOME_DO_CONTATO} caracteres.` };
  }
  return { ok: true, nome: limpo };
}

/**
 * Onde renomear existe. `pending-in` fica de fora pela razão de §31.9 regra 1: pedido
 * ainda não é conversa, e dar nome a quem eu nem aceitei é tratar o pedido como contato.
 * `left` não está na tela.
 */
export function podeRenomearContato(state: DmConvState): boolean {
  return state === "accepted" || state === "pending-out" || state === "blocked";
}

/** O número segue o catálogo do protocolo, a mesma ordem usada nas comunidades. */
export function corDoPar(avatarColor: number): AvatarColor {
  return tokenDaCor(avatarColor) ?? "role-neutral";
}

/**
 * §31.16.3 (emenda de 2026-12-08) — a cor livre e a foto do par, na forma que `<Avatar>`
 * recebe (`rgb`, `imageId`). Fora da faixa, a cor livre some e vale `corDoPar`.
 */
export function aparenciaDoPar(peer: { avatarRgb?: number; avatarImageId?: string }): { rgb?: string; imageId?: string } {
  const a = aparencia(peer);
  return {
    ...(a.avatarRgb !== undefined ? { rgb: a.avatarRgb } : {}),
    ...(a.avatarImageId !== undefined ? { imageId: a.avatarImageId } : {}),
  };
}

/* ─── §31.15 / U-33 — a chamada de dois ───────────────────────────────────── */

/**
 * `chamando`: eu liguei, e a outra pessoa ainda não está do outro lado. `na-chamada`: ela está, mesmo que o
 * som ainda não passe. São só estes, porque numa chamada de dois não há lista, vez nem moderação.
 */
export type DmCallState = "fora" | "chamando" | "recebendo" | "na-chamada";

export type AcaoDeChamada = "chamar" | "atender" | "desligar";

/**
 * O que a conversa oferece, por estado. Só se liga para quem já se aceitou: num pedido pendente, o botão
 * prometeria uma chamada que o núcleo recusa.
 */
export function acoesDeChamada(state: DmConvState, chamada: DmCallState): AcaoDeChamada[] {
  if (state !== "accepted") return [];
  switch (chamada) {
    case "fora":
      return ["chamar"];
    case "recebendo":
      return ["atender", "desligar"];
    case "chamando":
    case "na-chamada":
      return ["desligar"];
  }
}

/** Por que o som não passa, contado para dois. O que é deste computador se diz como numa sala. */
export function textoDaFalhaNaDireta({ codigo, texto }: MotivoDaFalha): string {
  switch (codigo) {
    case "sem-rede":
      return texto;
    case "sem-resposta":
      return "A outra pessoa ainda não respondeu. O Uniduni continua tentando.";
    case "sem-caminho":
      return (
        "Não achamos um caminho entre a sua rede e a da outra pessoa, o que é comum em rede de celular, de " +
        "empresa e de escola. O Uniduni continua tentando; em outra rede pode funcionar."
      );
  }
}

/**
 * Em que pé está a chamada. As frases só contam o que se sabe daqui: "Chamando…", e nunca "está tocando
 * lá".
 */
export function rotuloDoPainelDeChamada(
  chamada: DmCallState,
  par: "connecting" | "connected" | "failed" | null = null,
  falha: string | null = null,
): string | null {
  switch (chamada) {
    case "fora":
      return null;
    case "recebendo":
      return "Chamada recebida";
    case "chamando":
      return "Chamando…";
    case "na-chamada":
      if (falha !== null) return "Sem conexão";
      // `failed` sem falha é uma tentativa que caiu, e a próxima já está em curso (§17.4).
      return par === "connecting" || par === "failed" ? "Conectando…" : "Em chamada";
  }
}

/* ─── §31.16.1 `dm.open` — a chave de identidade colada ───────────────────── */

/**
 * **L-24** — a chave pública de identidade **é** o endereço: não há diretório, não há
 * busca e não há tópico de descoberta. Para falar com alguém pela primeira vez é preciso
 * já ter a chave dela, obtida por fora do produto.
 *
 * `frontend.md` não descreve uma tela de busca de pessoas porque ela não pode existir —
 * §31.8 recusou o rendezvous por segredo compartilhado e nada substitui o "quem é
 * fulano?". Colar a chave é o caminho, e o link `uniduni://u/<KEY64>` (B64, §3.5)
 * é o atalho clicável para a mesma chave — o campo segue como reserva onde o handler
 * não alcança.
 */
export const TEXTO_NOVA_CONVERSA =
  "Não há busca de pessoas: peça a chave pública a quem você quer chamar. Ela fica em " +
  "Configurações, na aba Minha conta.";

/** A opção `shared-community` de §31.9 regra 5, como aparece em Configurações → Minha conta. */
export const OPCAO_COMUNIDADE_EM_COMUM = "Só quem tem comunidade em comum";

/**
 * **§31.9 regra 5**, e o custo que a UI é obrigada a mostrar. Com a política em
 * `shared-community`, o `dmHello` de quem não tem comunidade em comum é recusado com
 * `E_DM_NOT_AUTHORIZED` **do outro lado** — o pedido sai daqui e morre lá, em silêncio,
 * porque o bloqueio silencioso de L-28 usa o mesmo caminho.
 *
 * Isto é sobre a política **do destinatário**, que este nó não conhece; o aviso fala da
 * própria, que é a única verdade disponível, e não afirma nada sobre a dele.
 * Cita a opção pelo nome que ela tem em Configurações, para dar para achá-la.
 */
export const TEXTO_POLITICA_RESTRITA =
  `Sua política de contato é “${OPCAO_COMUNIDADE_EM_COMUM}”. ` +
  "Você pode abrir a conversa, mas pessoas de fora não podem abrir uma com você.";

/**
 * O que a conversa direta **é**, dito onde decide alguma coisa: no momento de abrir.
 *
 * A frase morava no vazio do painel, em três lugares ao mesmo tempo (o parágrafo, o
 * rodapé da lista e o ícone), numa tela em que ainda não havia ato nenhum a informar.
 * Aqui ela é a consequência de §31.5: só as duas pontas guardam a conversa, então a entrega
 * depende de elas se encontrarem online — e é isso que explica a mensagem que fica "não entregue"
 * (§31.11, **L-26**) sem que ninguém tenha bloqueado ninguém.
 */
export const TEXTO_ENTREGA_QUANDO_ONLINE =
  "As mensagens só chegam quando vocês dois estão online ao mesmo tempo.";

export type ChaveColada =
  | { readonly ok: true; readonly peerKey: string; readonly jaExiste: string | null }
  | { readonly ok: false; readonly erro: string };

/**
 * Normaliza e valida a chave colada.
 *
 * **A tolerância é deliberada e limitada.** Espaço, quebra de linha e caixa somem — 64
 * caracteres copiados de um chat ou de um e-mail chegam quebrados o tempo todo, e recusar
 * por isso seria transformar formatação em erro do usuário. O que **não** é tolerado é
 * qualquer coisa que mude o valor: nada de prefixo `0x`, nada de Base32. O link
 * `uniduni://u/<KEY64>` (B64, §3.5) é aceito colado aqui e a chave é extraída —
 * é a mesma chave, noutra embalagem.
 */
export function lerChaveDeIdentidade(
  bruto: string,
  contexto: {
    /** A minha chave — §31.2 regra 5: `lo = hi` não é conversa. */
    readonly euHex: string | null;
    /** As conversas que já existem, para não criar pedido onde já há histórico. */
    readonly conversas: readonly {
      readonly conversationId: string;
      readonly state: DmConvState;
      readonly peer: { readonly key: string };
    }[];
  },
): ChaveColada {
  const recortado = bruto.trim();
  // B64 — o link colado no campo: só a forma exata `u/<64 hex>`, sem conteúdo extra.
  // Qualquer coisa fora disso cai na validação de 64 hex abaixo, com o mesmo erro.
  const deLink = /^(?:uniduni|comunidadep2p):\/\/u\/([0-9a-fA-F]{64})$/.exec(recortado)?.[1];
  const chave = (deLink ?? bruto).replace(/\s+/g, "").toLowerCase();
  if (chave.length === 0) return { ok: false, erro: "Cole a chave pública da pessoa." };
  if (!/^[0-9a-f]{64}$/.test(chave)) {
    return {
      ok: false,
      erro: "A chave tem 64 caracteres, só com números e letras de “a” a “f”. Confira o que foi colado.",
    };
  }
  // §31.2 regra 5. O núcleo recusa com `E_VALIDATION.peerKey` (§31.17 não deu código
  // próprio: um existente já descreve a condição), mas dizer isto aqui é mais honesto do
  // que traduzir um erro genérico depois.
  if (euHexIgual(chave, contexto.euHex)) {
    return { ok: false, erro: "Esta é a sua própria chave." };
  }
  // `dm.open` é **derivado, nunca atribuído** (§31.2 regra 1): a mesma chave dá sempre o
  // mesmo `conversationId`. Colar a chave de quem já está na lista tem de abrir a conversa
  // que existe, não parecer que criou um pedido novo.
  //
  // `left` fica **de fora**: ela não está na lista (§31.19 tira a conversa de vista), então
  // "abrir a que existe" não abriria nada. Quem sabe o que fazer com uma conversa esquecida
  // é `dm.open`, que a remonta.
  const existente =
    contexto.conversas.find((c) => c.peer.key.toLowerCase() === chave && c.state !== "left")
      ?.conversationId ?? null;
  return { ok: true, peerKey: chave, jaExiste: existente };
}

function euHexIgual(chave: string, euHex: string | null): boolean {
  return euHex !== null && euHex.toLowerCase() === chave;
}

/* ─── B63(b) — o botão do rail mostra só o que pode interromper ───────────── */

/**
 * O que o botão de conversas do rail mostra e diz: as não lidas das conversas com som e os pedidos.
 *
 * - Conversa muda não soma, como canal mudo não soma no traço do rail (§8, 1.1).
 * - Pedido (`pending-in`) conta como um, tenha quantas mensagens tiver, e não há mudo que o cale:
 *   ainda não é conversa.
 * - O interruptor geral governa selo e som (§15.4, emenda de 2026-09-09). Com ele desligado, só o
 *   pedido deixa o traço, sem número: ele não pode ficar invisível (§31.9 regra 4).
 */
export function avisoNoRail(
  conversas: readonly DmConversationItem[],
  mudasPorConversa: Readonly<Record<string, boolean | undefined>>,
  notificacoesLigadas: boolean,
): { readonly numero: number; readonly traco: boolean; readonly partes: readonly string[] } {
  let naoLidas = 0;
  let pedidos = 0;
  for (const c of conversas) {
    if (c.state === "pending-in") pedidos += 1;
    else if (notificacoesLigadas && mudasPorConversa[c.conversationId] !== true) naoLidas += c.unread.count;
  }
  const partes = ["Conversas diretas"];
  if (naoLidas > 0) partes.push(naoLidasPorExtenso(naoLidas));
  if (pedidos > 0) partes.push(pedidos === 1 ? "1 pedido" : `${pedidos} pedidos`);
  return { numero: notificacoesLigadas ? naoLidas + pedidos : 0, traco: naoLidas + pedidos > 0, partes };
}

/* ─── U-33 — o divisor de "Novas mensagens" ───────────────────────────────── */

/**
 * A primeira mensagem da outra pessoa depois da última dela que se leu (`leuAte`), como o núcleo conta: na ordem em que
 * **ela** escreveu. O que ela escreveu enquanto eu também escrevia entra antes do fim, e pelo lugar pareceria lido. A
 * minha nunca é nova, nem a que já se apagou.
 */
export function primeiraNaoLida(
  mensagens: readonly DmMessageDto[],
  leuAte: number | undefined,
  euHex: string | null,
): DmMessageDto | undefined {
  if (leuAte === undefined) return undefined;
  const eu = euHex?.toLowerCase();
  return mensagens.find((m) => m.authorSeq > leuAte && !m.deleted && m.author.key.toLowerCase() !== eu);
}

/* ─── §17.2 / §31.15 — câmera e tela numa conversa ────────────────────────── */

export type AcaoDeVideo = "camera" | "tela";

/**
 * Câmera e tela só com a outra pessoa na chamada e com o som passando, ou em vias de passar. Antes disso,
 * e quando a ligação não fecha, o botão acenderia o dispositivo para mandar a imagem a lugar nenhum.
 */
export function acoesDeVideo(state: DmConvState, chamada: DmCallState, falha: string | null = null): AcaoDeVideo[] {
  return state === "accepted" && chamada === "na-chamada" && falha === null ? ["camera", "tela"] : [];
}

/**
 * A tela que ocupa o painel de imagens. A da outra pessoa ganha da minha: a minha eu já vejo. E a minha
 * nunca toca o som que leva, porque ele voltaria pelo microfone.
 */
export function palcoDeVideo(a: { readonly telaLigada: boolean; readonly parComTela: boolean }): {
  readonly tela: "eu" | "par" | null;
  readonly comSom: boolean;
} {
  if (a.parComTela) return { tela: "par", comSom: true };
  return { tela: a.telaLigada ? "eu" : null, comSom: false };
}

/* ─── Conversa a partir da comunidade (U-33, emenda de 2026-12-10) ─────────── */

/**
 * O que a superfície de uma pessoa (menu de membro, popover de perfil) oferece para falar com
 * ela, pelo estado da conversa que já existe. A chave do membro **é** a chave da conversa
 * (`Member.identityId` é a identidade, e `dm.open` deriva a conversa dela, §31.2 regra 1).
 *
 * - `pedir` e `retomar` passam por confirmação e chamam `dm.open`.
 * - `abrir` só leva à conversa. Em `pending-in` isso é obrigatório, e não comodidade:
 *   `dm.open` sobre um pedido recebido **aceita** (§31.9 regra 1), e aceitar é o ato que a
 *   seção de pedidos existe para não deixar acontecer por engano. Em `blocked`, `dm.open`
 *   recusa (`E_DM_BLOCKED`), e o histórico legível com "desbloquear" está na conversa.
 * - Eu mesmo: nada (§31.2 regra 5, `lo = hi` não é conversa).
 *
 * O texto nunca diz "recusado": recusa, bloqueio e ausência são indistinguíveis (L-28).
 */
export type AcaoComPessoa =
  | { readonly tipo: "pedir"; readonly rotulo: string }
  | { readonly tipo: "retomar"; readonly rotulo: string }
  | {
      readonly tipo: "abrir";
      readonly rotulo: string;
      readonly conversationId: string;
      readonly descricao?: string;
    };

export function acaoDeConversaCom(
  peerKey: string,
  contexto: {
    readonly euHex: string | null;
    readonly conversas: readonly {
      readonly conversationId: string;
      readonly state: DmConvState;
      readonly peer: { readonly key: string };
    }[];
  },
): AcaoComPessoa | null {
  const chave = peerKey.toLowerCase();
  if (contexto.euHex === null || euHexIgual(chave, contexto.euHex)) return null;
  const conversa = contexto.conversas.find((c) => c.peer.key.toLowerCase() === chave);
  if (conversa === undefined) return { tipo: "pedir", rotulo: "Enviar pedido de conversa" };
  const id = conversa.conversationId;
  switch (conversa.state) {
    case "left":
      return { tipo: "retomar", rotulo: "Voltar a conversar" };
    case "pending-out":
      return {
        tipo: "abrir",
        rotulo: "Ver pedido enviado",
        conversationId: id,
        descricao: "Aguardando resposta",
      };
    case "pending-in":
      return { tipo: "abrir", rotulo: "Ver pedido recebido", conversationId: id };
    case "blocked":
      return { tipo: "abrir", rotulo: "Ver conversa bloqueada", conversationId: id };
    case "accepted":
      return { tipo: "abrir", rotulo: "Enviar mensagem", conversationId: id };
  }
}

/** O texto da confirmação de pedir: o que acontece do outro lado, e até quando. */
export function textoDoPedidoDeConversa(nome: string): string {
  return (
    `${nome} decide se aceita. Até lá, o que você escrever aparece como não entregue.`
  );
}

/**
 * `dm.open` sobre uma conversa esquecida a **retoma** (§31.2 regra 4, emenda B78), e o estado
 * de volta é derivado no núcleo: aceita, se já tinha sido aceita ou se o pedido esquecido era
 * dela (abrir é o consentimento); pedido meu, no resto. A tela não sabe qual dos dois, e o
 * texto diz os dois em vez de prometer um.
 */
export function textoDeRetomarConversa(nome: string): string {
  return (
    "A conversa volta sem as mensagens apagadas: aceita, se vocês já conversavam ou se o " +
    `pedido era de ${nome}; senão, como um pedido seu.`
  );
}

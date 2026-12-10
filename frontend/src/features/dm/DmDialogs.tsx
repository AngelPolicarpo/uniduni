import { useState } from "react";

import { Avatar } from "../../components/ui/Avatar";
import { Button } from "../../components/ui/Button";
import { Modal } from "../../components/ui/Modal";
import { TextField } from "../../components/ui/TextField";
import { useDmStore } from "../../store/dmStore";
import { useIdentityStore } from "../../store/identityStore";
import { useSettingsStore } from "../../store/settingsStore";
import {
  LIMITE_NOME_DO_CONTATO,
  TEXTO_BLOQUEAR_CONVERSA,
  TEXTO_ENTREGA_QUANDO_ONLINE,
  TEXTO_ESQUECER_CONVERSA,
  TEXTO_NOVA_CONVERSA,
  TEXTO_POLITICA_RESTRITA,
  TEXTO_RECUSAR_PEDIDO,
  aparenciaDoPar,
  corDoPar,
  lerChaveDeIdentidade,
  lerNomeDoContato,
  nomeDoContato,
  temNomeProprio,
  textoDeRetomarConversa,
  textoDoPedidoDeConversa,
} from "./dmRegras";
import { useEmComum } from "./useNomeDoContato";
import type { DmPeerRef } from "../../ipc/dto";
import type { AvatarColor } from "../../domain/types";

/**
 * As duas confirmações que §31.24 torna **obrigatórias**, e cujos textos são normativos
 * (`dmRegras.ts`): esquecer (**L-25**) e bloquear (**L-28**).
 *
 * Nenhuma das duas é "Tem certeza?" — a regra de §15 é nomear a consequência exata, e
 * nos dois casos a consequência é justamente o que não se adivinha: a conversa **não**
 * some por inteiro do disco, e o outro lado **não** é avisado.
 */

export interface DmConfirmProps {
  open: boolean;
  nomeDoPar: string;
  onClose: () => void;
  onConfirm: () => void;
}

export function DmEsquecerModal({ open, nomeDoPar, onClose, onConfirm }: DmConfirmProps) {
  return (
    <Modal open={open} onClose={onClose} title={`Esquecer a conversa com ${nomeDoPar}?`} size="sm">
      <p className="text-body text-text-secondary">{TEXTO_ESQUECER_CONVERSA}</p>
      <div className="mt-6 flex justify-end gap-2">
        <Button variant="ghost" onClick={onClose}>
          Cancelar
        </Button>
        <Button
          variant="danger"
          onClick={() => {
            onConfirm();
            onClose();
          }}
        >
          Esquecer conversa
        </Button>
      </div>
    </Modal>
  );
}

/**
 * Recusar um pedido (emenda de 2026-12-10). É o mesmo `dm.forget` de esquecer, com a mesma
 * consequência nomeada (**L-25**) — mas na língua de quem recusa um pedido, e não na de quem
 * apaga uma conversa que nunca começou.
 */
export function DmRecusarModal({ open, nomeDoPar, onClose, onConfirm }: DmConfirmProps) {
  return (
    <Modal open={open} onClose={onClose} title={`Recusar o pedido de ${nomeDoPar}?`} size="sm">
      <p className="text-body text-text-secondary">{TEXTO_RECUSAR_PEDIDO}</p>
      <div className="mt-6 flex justify-end gap-2">
        <Button variant="ghost" onClick={onClose}>
          Cancelar
        </Button>
        <Button
          variant="danger"
          onClick={() => {
            onConfirm();
            onClose();
          }}
        >
          Recusar pedido
        </Button>
      </div>
    </Modal>
  );
}

export function DmBloquearModal({ open, nomeDoPar, onClose, onConfirm }: DmConfirmProps) {
  return (
    <Modal open={open} onClose={onClose} title={`Bloquear ${nomeDoPar}?`} size="sm">
      <p className="text-body text-text-secondary">{TEXTO_BLOQUEAR_CONVERSA}</p>
      <div className="mt-6 flex justify-end gap-2">
        <Button variant="ghost" onClick={onClose}>
          Cancelar
        </Button>
        <Button
          variant="danger"
          onClick={() => {
            onConfirm();
            onClose();
          }}
        >
          Bloquear
        </Button>
      </div>
    </Modal>
  );
}

/**
 * **A porta de entrada da conversa direta** — §31.16.1 `dm.open`.
 *
 * Ela faltava: até aqui a DM só sabia **receber** pedido, e `abrirConversaCom` era
 * superfície morta. Não é B63 (onde a DM mora na navegação, já resolvida pela proposta
 * B63(a) em §107.4) nem B64 (a rota de deep link, que troca a forma de obter a chave, não
 * a existência do campo).
 *
 * Nada aqui é irreversível, e é por isso que a confirmação **não** é modal de perigo: o
 * estado nasce `pending-out`, que é local (§31.9), e `dm.forget` o desfaz. O que ela custa
 * está escrito no texto — o nó passa a anunciar-se na DHT e a procurar aquele par (§31.8).
 */
export function DmNovaConversaModal({
  open,
  onClose,
  onAbrir,
  chaveInicial,
}: {
  open: boolean;
  onClose: () => void;
  /**
   * Recebe a chave já normalizada e validada, e o `conversationId` quando ela **já está na
   * lista** — que é o `jaExiste` de `lerChaveDeIdentidade`, e não uma conveniência.
   */
  onAbrir: (peerKey: string, jaExiste: string | null) => void;
  /** B64 — a chave vinda do link, pré-preenchida e ainda confirmável. */
  chaveInicial?: string | null;
}) {
  const [texto, setTexto] = useState(chaveInicial ?? "");
  const [erro, setErro] = useState<string | null>(null);
  const euHex = useIdentityStore((s) => s.identity?.publicKey ?? null);
  const conversas = useDmStore((s) => s.conversas);
  const contactPolicy = useDmStore((s) => s.contactPolicy);

  const fechar = () => {
    setTexto("");
    setErro(null);
    onClose();
  };

  const enviar = () => {
    const r = lerChaveDeIdentidade(texto, { euHex, conversas });
    if (!r.ok) {
      setErro(r.erro);
      return;
    }
    // Chave de quem já está na lista abre a conversa existente: `dm.open` é derivado
    // (§31.2 regra 1), e um "pedido enviado" aqui seria mentira sobre o que aconteceu.
    //
    // O `jaExiste` era calculado e **descartado**, e mandar a chave pelo `dm.open` de
    // qualquer forma custava dois desfechos errados, um deles grave:
    //
    //   - conversa `blocked` → `E_DM_BLOCKED` (§31.16.1), e um toast de "não foi possível
    //     abrir" no lugar do histórico legível que `blocked` promete ser;
    //   - conversa `pending-in` → **aceite silencioso**. `dm.open` sobre um pedido recebido
    //     é `aceitar` (§31.9 regra 1: "os dois abriram ao mesmo tempo"), e aceitar é o ato
    //     que escreve o `dm.hello` e não se desfaz. É exatamente o que a seção de pedidos
    //     da lista existe para impedir que aconteça por engano.
    onAbrir(r.peerKey, r.jaExiste);
    fechar();
  };

  return (
    <Modal open={open} onClose={fechar} title="Nova conversa" size="sm">
      <p className="text-body text-text-secondary">{TEXTO_NOVA_CONVERSA}</p>
      <p className="mt-2 text-meta text-text-tertiary">{TEXTO_ENTREGA_QUANDO_ONLINE}</p>

      <form
        className="mt-4"
        onSubmit={(e) => {
          e.preventDefault();
          enviar();
        }}
      >
        <TextField
          label="Chave de identidade"
          value={texto}
          onChange={(v) => {
            setTexto(v);
            setErro(null);
          }}
          {...(erro !== null ? { error: erro } : {})}
          hint="64 caracteres. Espaços e quebras de linha são ignorados."
          placeholder="a1b2c3…"
          autoFocus
          spellCheck={false}
          autoComplete="off"
          className="font-mono"
        />

        {/*
          §31.9 regra 5 — "o custo, e ele precisa aparecer na UI". Aqui ele aparece no
          momento em que é relevante, e falando só da política DESTA máquina: a do outro
          lado este nó não conhece, e afirmá-la seria inventar o fato que L-28 recusa dar.
        */}
        {contactPolicy === "shared-community" && (
          <p className="mt-3 text-meta text-text-tertiary">{TEXTO_POLITICA_RESTRITA}</p>
        )}

        <div className="mt-6 flex justify-end gap-2">
          <Button type="button" variant="ghost" onClick={fechar}>
            Cancelar
          </Button>
          <Button type="submit">Abrir conversa</Button>
        </div>
      </form>
    </Modal>
  );
}

/**
 * U-33 (emenda de 2026-12-10) — a confirmação de pedir conversa a um membro da comunidade.
 *
 * Confirmar é obrigatório aqui e não no modal de colar a chave: lá, colar 64 caracteres já é
 * a intenção; aqui é um item de menu ao lado de "Ver perfil", e um clique errado mandaria o
 * `dm.hello` a alguém que só se queria ver. Não é modal de perigo pelo mesmo motivo do de
 * colar: `pending-out` é local, e esquecer o desfaz (§31.9).
 */
export function DmPedirConversaModal({
  open,
  retomar,
  pessoa,
  contactPolicy,
  onClose,
  onConfirm,
}: {
  open: boolean;
  /** Conversa esquecida (`left`): `dm.open` a retoma em vez de criar um pedido novo. */
  retomar: boolean;
  pessoa: {
    readonly nome: string;
    readonly handle: string;
    readonly avatar: {
      readonly color: AvatarColor;
      readonly rgb?: string;
      readonly imageId?: string;
    };
  };
  contactPolicy: "anyone" | "shared-community";
  onClose: () => void;
  onConfirm: () => Promise<unknown>;
}) {
  const [enviando, setEnviando] = useState(false);
  return (
    <Modal
      open={open}
      onClose={onClose}
      title={retomar ? `Voltar a conversar com ${pessoa.nome}?` : `Enviar pedido de conversa a ${pessoa.nome}?`}
      size="sm"
    >
      <div className="flex items-center gap-3">
        <Avatar
          name={pessoa.nome}
          color={pessoa.avatar.color}
          rgb={pessoa.avatar.rgb}
          imageId={pessoa.avatar.imageId}
          size="md"
        />
        <div className="min-w-0">
          <p className="truncate text-body-emphasis text-text-primary">{pessoa.nome}</p>
          <p className="truncate text-meta text-text-tertiary">{pessoa.handle}</p>
        </div>
      </div>
      <p className="mt-4 text-body text-text-secondary">
        {retomar ? textoDeRetomarConversa(pessoa.nome) : textoDoPedidoDeConversa(pessoa.nome)}
      </p>
      <p className="mt-2 text-meta text-text-tertiary">{TEXTO_ENTREGA_QUANDO_ONLINE}</p>
      {/* §31.9 regra 5 — só a política DESTA conta: a do outro lado este nó não conhece. */}
      {contactPolicy === "shared-community" && (
        <p className="mt-2 text-meta text-text-tertiary">{TEXTO_POLITICA_RESTRITA}</p>
      )}
      <div className="mt-6 flex justify-end gap-2">
        <Button variant="ghost" onClick={onClose}>
          Cancelar
        </Button>
        <Button
          disabled={enviando}
          onClick={() => {
            setEnviando(true);
            void onConfirm().finally(() => {
              setEnviando(false);
              onClose();
            });
          }}
        >
          {retomar ? "Voltar a conversar" : "Mandar pedido"}
        </Button>
      </div>
    </Modal>
  );
}

export interface DmPerfilConversaModalProps {
  open: boolean;
  nomeAtual: string;
  onClose: () => void;
  onConfirm: (displayName: string) => void;
}

/**
 * §31.16.1 / U-33 — `dm.setProfile` altera o nome exibido nesta conversa direta.
 * Validação de 2–32 code points inline na regra de §13 e §31.7.5.
 */
export function DmPerfilConversaModal({
  open,
  nomeAtual,
  onClose,
  onConfirm,
}: DmPerfilConversaModalProps) {
  const [nome, setNome] = useState(nomeAtual);
  const [erro, setErro] = useState<string | null>(null);

  function submeter(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const limpo = nome.trim();
    const len = Array.from(limpo).length;
    if (len < 2 || len > 32) {
      setErro("O nome precisa ter entre 2 e 32 caracteres.");
      return;
    }
    onConfirm(limpo);
    onClose();
  }

  function fechar() {
    setNome(nomeAtual);
    setErro(null);
    onClose();
  }

  return (
    <Modal open={open} onClose={fechar} title="Editar meu perfil nesta conversa" size="sm">
      <form onSubmit={submeter}>
        <TextField
          label="Nome de exibição"
          value={nome}
          onChange={(v) => {
            setNome(v);
            setErro(null);
          }}
          {...(erro !== null ? { error: erro } : {})}
          hint="Como você aparecerá apenas nesta conversa direta (2 a 32 caracteres)."
          placeholder="Seu nome"
          autoFocus
          autoComplete="off"
        />
        <div className="mt-6 flex justify-end gap-2">
          <Button type="button" variant="ghost" onClick={fechar}>
            Cancelar
          </Button>
          <Button type="submit">Salvar</Button>
        </div>
      </form>
    </Modal>
  );
}


export interface DmNomeDoContatoModalProps {
  open: boolean;
  conversationId: string;
  peer: DmPeerRef;
  onClose: () => void;
}

/**
 * U-33 (emenda de 2026-09-13) — **renomear o contato**, deste aparelho.
 *
 * É o contrário do modal acima: aquele escreve o MEU nome no log da conversa, e o par o vê;
 * este guarda o nome que eu dou ao par e não sai daqui (`settingsStore`, ao lado do mudo por
 * conversa). Por isso ele mostra, antes do campo, **quem** está sendo renomeado — o nome que
 * a pessoa escolheu e o `handle` (L-5) —, e diz no hint que ninguém é avisado.
 *
 * As regras do campo são as do apelido de 1.4 (§13): opcional, até 32 caracteres, e vazio
 * remove. "Usar o nome da pessoa" é o mesmo desfazer do "Usar meu nome" de lá, com a
 * palavra certa para quem está do lado de cá.
 */
export function DmNomeDoContatoModal({
  open,
  conversationId,
  peer,
  onClose,
}: DmNomeDoContatoModalProps) {
  const nomeLocal = useSettingsStore((s) => s.dmNomeDoContato[conversationId]);
  const definirNome = useSettingsStore((s) => s.setDmNomeDoContato);
  const [texto, setTexto] = useState(nomeLocal ?? "");
  const [erro, setErro] = useState<string | null>(null);
  // Emenda de 2026-12-10 — sem nome escolhido na conversa, quem é renomeado é apresentado
  // pelo nome que usa na primeira comunidade em comum; os 8 caracteres da chave não são
  // "o nome que a pessoa usa".
  const emComum = useEmComum(peer.key);
  const nomeDaPessoa = nomeDoContato(peer, undefined, emComum);
  const origem = temNomeProprio(peer)
    ? "Nome que a pessoa usa"
    : emComum?.[0] !== undefined
      ? `Nome que a pessoa usa em ${emComum[0].name}`
      : "Ainda sem nome nesta conversa";

  function fechar() {
    setTexto(nomeLocal ?? "");
    setErro(null);
    onClose();
  }

  function submeter(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const r = lerNomeDoContato(texto);
    if (!r.ok) {
      setErro(r.erro);
      return;
    }
    definirNome(conversationId, r.nome);
    setTexto(r.nome ?? "");
    setErro(null);
    onClose();
  }

  function usarNomeDaPessoa() {
    definirNome(conversationId, null);
    setTexto("");
    setErro(null);
    onClose();
  }

  return (
    <Modal open={open} onClose={fechar} title="Renomear contato" size="md">
      <form onSubmit={submeter}>
        <div className="flex items-center gap-3 rounded-md border border-border-default bg-surface-primary p-3">
          <Avatar name={nomeDaPessoa} color={corDoPar(peer.avatarColor)} {...aparenciaDoPar(peer)} size="md" />
          <div className="min-w-0">
            <p className="truncate text-body-emphasis text-text-primary">{nomeDaPessoa}</p>
            <p className="truncate text-meta text-text-tertiary">
              {origem} · {peer.handle}
            </p>
          </div>
        </div>

        <TextField
          className="mt-5"
          label="Nome do contato"
          value={texto}
          onChange={(v) => {
            setTexto(v);
            setErro(null);
          }}
          {...(erro !== null ? { error: erro } : {})}
          hint="Só você vê este nome, e só neste aparelho. A pessoa não é avisada."
          placeholder={nomeDaPessoa}
          limiteCp={LIMITE_NOME_DO_CONTATO}
          showCounter
          counterWarningAt={LIMITE_NOME_DO_CONTATO - 4}
          autoFocus
          autoComplete="off"
          spellCheck={false}
        />

        <div className="mt-6 flex items-center gap-2">
          {/* Esconder, nunca desabilitar (§15): sem nome dado, não há o que desfazer. */}
          {nomeLocal !== undefined && (
            <Button type="button" variant="ghost" onClick={usarNomeDaPessoa}>
              Usar o nome da pessoa
            </Button>
          )}
          <div className="ml-auto flex gap-2">
            <Button type="button" variant="ghost" onClick={fechar}>
              Cancelar
            </Button>
            <Button type="submit">Salvar</Button>
          </div>
        </div>
      </form>
    </Modal>
  );
}

import { useEffect, useRef, useState } from "react";
import { Check, Copy } from "lucide-react";
import { Button } from "../../components/ui/Button";
import { Modal } from "../../components/ui/Modal";
import { Select } from "../../components/ui/Select";
import { TextField } from "../../components/ui/TextField";
import { api } from "../../ipc/api";
import { codigoDoErro } from "../../ipc/frames";
import { copiarTexto } from "../../lib/copiar";
import { motivoDaRecusa, motivoParada } from "../../live/recusas";
import { sincronizarConvites } from "../../live/sincronizacao";
import { linkDeConvite } from "../../mocks/dataset";
import type { Community } from "../../domain/types";
import { AcoesComMotivo } from "../channels/Recusa";
import { TEXTO_U05, validadeDoConvite } from "./textosDoConvite";

const EXPIRY_OPTIONS = [
  { value: "0", label: "Nunca" },
  { value: "1", label: "1 dia" },
  { value: "7", label: "7 dias" },
  { value: "30", label: "30 dias" },
];

const USES_OPTIONS = [
  { value: "0", label: "Ilimitado" },
  { value: "1", label: "1 uso" },
  { value: "10", label: "10 usos" },
  { value: "100", label: "100 usos" },
];

interface ConvitePronto {
  link: string;
  validade: string;
}

/**
 * "Criar convite" (§10, 3.1b), em duas etapas no mesmo diálogo: as escolhas e o link pronto. O
 * convite é a única porta de entrada da comunidade, e o link aparecia só num aviso de 4 s.
 */
export function CriarConviteModal({ community, onClose }: { community: Community; onClose: () => void }) {
  const parada = motivoParada(community);
  const [expiry, setExpiry] = useState("0");
  const [uses, setUses] = useState("0");
  const [criando, setCriando] = useState(false);
  const [recusa, setRecusa] = useState<string | null>(null);
  const [pronto, setPronto] = useState<ConvitePronto | null>(null);
  // Fora das etapas: a região que já existia é a que o leitor de tela acompanha.
  const [anuncio, setAnuncio] = useState("");
  // O estado só vale no render seguinte: dois cliques no mesmo quadro criavam dois convites.
  const ocupado = useRef(false);

  /** §15.4 `invite.create` — confirma-depois-desenha (U-02): nada de convite otimista. */
  async function criar() {
    if (parada !== null || ocupado.current) return;
    ocupado.current = true;
    setCriando(true);
    setRecusa(null);
    try {
      const dias = Number(expiry);
      const limite = Number(uses);
      const r = await api.inviteCreate({
        communityId: community.id,
        ...(dias > 0 ? { expiresInDays: dias } : {}),
        ...(limite > 0 ? { maxUses: limite } : {}),
      });
      setPronto({ link: linkDeConvite(r.code), validade: validadeDoConvite(r) });
      setAnuncio("Convite criado");
      void sincronizarConvites(community.id);
    } catch (e) {
      const code = codigoDoErro(e);
      setRecusa(
        // §26.2 — aqui o limite é o de convites ativos, e há o que fazer com ele.
        code === "E_LIMIT_EXCEEDED"
          ? "Esta comunidade já tem o máximo de convites ativos. Revogue um para criar outro."
          : motivoDaRecusa(code),
      );
    } finally {
      ocupado.current = false;
      setCriando(false);
    }
  }

  return (
    <Modal
      open
      onClose={onClose}
      title={pronto ? "Convite criado" : "Criar convite"}
      size="md"
      guardClose={() => !criando}
    >
      <p role="status" className="sr-only">
        {anuncio}
      </p>
      <p className="mb-4 text-meta text-text-secondary">{TEXTO_U05}</p>
      {pronto ? (
        <LinkPronto {...pronto} onCopiado={() => setAnuncio("Link copiado")} onConcluir={onClose} />
      ) : (
        <>
          <div className="flex flex-col gap-4">
            <Select label="Expiração" value={expiry} options={EXPIRY_OPTIONS} onChange={setExpiry} disabled={criando} />
            <Select
              label="Limite de usos"
              value={uses}
              options={USES_OPTIONS}
              onChange={setUses}
              disabled={criando}
              hint={
                uses === "1"
                  ? "Envie o link em particular. A primeira pessoa a entrar usa o convite."
                  : "Contas falsas podem atrasar a confirmação das mensagens em grupos pequenos. Para convidar uma pessoa, escolha “1 uso” e envie o link em particular."
              }
            />
          </div>
          <AcoesComMotivo
            className="mt-6"
            recusa={recusa}
            motivo={parada === null ? null : `${parada}.`}
          >
            <Button variant="secondary" onClick={onClose} disabled={criando}>
              Cancelar
            </Button>
            <Button loading={criando} disabled={parada !== null} onClick={() => void criar()}>
              Criar convite
            </Button>
          </AcoesComMotivo>
        </>
      )}
    </Modal>
  );
}

function LinkPronto({
  link,
  validade,
  onCopiado,
  onConcluir,
}: ConvitePronto & { onCopiado: () => void; onConcluir: () => void }) {
  const campo = useRef<HTMLInputElement>(null);
  const [copiado, setCopiado] = useState(false);
  const [falhou, setFalhou] = useState(false);

  // §17 — o retorno fica no botão por 1,5 s.
  useEffect(() => {
    if (!copiado) return;
    const volta = window.setTimeout(() => setCopiado(false), 1500);
    return () => window.clearTimeout(volta);
  }, [copiado]);

  async function copiar() {
    const ok = await copiarTexto(link);
    setCopiado(ok);
    setFalhou(!ok);
    if (ok) onCopiado();
    // Sem a área de transferência, o caminho que resta é o teclado: já com o link marcado.
    else campo.current?.focus();
  }

  return (
    <>
      <TextField
        ref={campo}
        label="Link do convite"
        value={link}
        onChange={() => {}}
        readOnly
        spellCheck={false}
        hint={validade}
        onFocus={(event) => event.currentTarget.select()}
        onClick={(event) => event.currentTarget.select()}
        className="[&_input]:font-mono [&_input]:text-ellipsis"
      />
      <AcoesComMotivo
        className="mt-6"
        recusa={falhou ? "Não foi possível copiar o link. Ele está selecionado: copie com Ctrl+C." : null}
      >
        <Button variant="secondary" onClick={onConcluir}>
          Concluir
        </Button>
        <Button
          autoFocus
          className="min-w-36"
          leadingIcon={
            copiado ? (
              <Check size={16} strokeWidth={2} aria-hidden="true" />
            ) : (
              <Copy size={16} strokeWidth={2} aria-hidden="true" />
            )
          }
          onClick={() => void copiar()}
        >
          {copiado ? "Link copiado" : "Copiar link"}
        </Button>
      </AcoesComMotivo>
    </>
  );
}

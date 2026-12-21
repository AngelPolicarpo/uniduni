import { useEffect, useRef, useState } from "react";
import type { FormEvent, KeyboardEvent } from "react";
import { ArchiveRestore, ArrowRight, KeyRound, ShieldAlert } from "lucide-react";
import { UniduniMark } from "../../components/brand/UniduniMark";
import { AvatarPicker } from "../../components/ui/AvatarPicker";
import { Button } from "../../components/ui/Button";
import { Checkbox } from "../../components/ui/Checkbox";
import { TextField } from "../../components/ui/TextField";
import { cn } from "../../lib/cn";
import { avatarColorFromSeed } from "../../lib/avatar";
import { mensagemDeErro, useSessao } from "../../live/sessao";
import { numeroDaCor } from "../../ipc/cores";
import { NOME_AVISO_EM, NOME_MAX, validarNomeDeExibicao } from "../../lib/nomeDeExibicao";
import type { AvatarColor } from "../../domain/types";
import { codigoDoErro } from "../../ipc/frames";
import { motivoDaRecusa } from "../../live/recusas";
import { useToastStore } from "../../store/toastStore";
import { avisoDeRestauracao } from "./avisoDeRestauracao";
import { VoltarParaOutraConta } from "../contas/VoltarParaOutraConta";
import {
  TEXTO_BACKUP_DOIS_COMPUTADORES,
  TEXTO_BACKUP_SEM_RECUPERACAO,
} from "../settings/fraseDoBackup";

/** Casado com `--duration-slow` (§5.9) — transição de tela cheia. */
const SUCCESS_TRANSITION_MS = 320;

type Phase = "editing" | "submitting" | "gate" | "success";

const validate = validarNomeDeExibicao;

/**
 * 0.1 Onboarding / criar identidade — fluxo A1 sobre a IPC-R.
 *
 * A criação é a primeira **escrita** do produto (`identity.create`, §15.4):
 * o par de chaves nasce no núcleo e é o cofre quem o wrapa — esta tela não
 * gera nada sozinha. Sem cofre de sistema, o núcleo recusa com
 * `E_KEYSTORE_INSECURE` (§3.2 L-2) e o aceite explícito entra aqui, na
 * decisão que a limitação declarada exige ser consciente.
 *
 * **U-01 (emenda de 2026-12-08) — a terceira porta.** "Restaurar a partir de um backup" troca
 * o formulário pelo da frase secreta; o arquivo é escolhido pelo diálogo nativo do main e
 * nunca passa por aqui (§5.5). O portão de L-2 vale para restaurar como vale para criar
 * (§5.5 item 2), e o aceite retoma a ação que o pediu.
 */
export function OnboardingScreen() {
  const [name, setName] = useState("");
  const [avatarColor, setAvatarColor] = useState<AvatarColor>(() =>
    avatarColorFromSeed(crypto.randomUUID()),
  );
  const [error, setError] = useState<string | undefined>();
  /**
   * O que deu errado ao criar — a recusa do núcleo, não a validação do nome. Antes as duas
   * dividiam um estado só, e o erro de nome aparecia duas vezes: no campo e embaixo do avatar.
   */
  const [erroDoEnvio, setErroDoEnvio] = useState<string | undefined>();
  const [phase, setPhase] = useState<Phase>("editing");
  /** L-2 — o aceite do modo inseguro; o botão só abre com a caixa marcada. */
  const [aceite, setAceite] = useState(false);
  const [aceitando, setAceitando] = useState(false);
  /** U-01 — criar uma identidade nova ou restaurar uma de backup. */
  const [modo, setModo] = useState<"criar" | "restaurar">("criar");
  /** Qual ação o aceite de L-2 retoma: o portão vale para as duas (§5.5 item 2). */
  const [aposAceite, setAposAceite] = useState<"criar" | "restaurar">("criar");
  const [frase, setFrase] = useState("");
  const [erroRestaurar, setErroRestaurar] = useState<string | undefined>();
  const [restaurando, setRestaurando] = useState(false);
  const showToast = useToastStore((s) => s.showToast);

  const inputRef = useRef<HTMLInputElement>(null);
  const timers = useRef<number[]>([]);

  useEffect(() => {
    const pending = timers.current;
    return () => pending.forEach(window.clearTimeout);
  }, []);

  const isValid = validate(name) === undefined;

  function handleNameChange(value: string) {
    setName(value);
    // Erro some assim que o campo volta a ser válido; o contador é a
    // validação em tempo real, o erro é do submit/blur (§7, 0.1).
    if (error && validate(value) === undefined) setError(undefined);
  }

  async function criar() {
    // Cor é u8 na escrita (§6.4.2): o token de tema vira constante de
    // protocolo só no limite da fronteira.
    const cor = numeroDaCor(avatarColor);
    if (cor === null) {
      setErroDoEnvio("Cor fora do catálogo do protocolo.");
      setPhase("editing");
      return;
    }
    setErroDoEnvio(undefined);
    setPhase("submitting");
    try {
      await useSessao.getState().criarIdentidade({
        displayName: name.trim(),
        avatarColor: cor,
      });
      setPhase("success");
      // A rota troca quando `query.identity` encher a store; a transição
      // de saída só precisa durar o suficiente para ser vista (§7, 0.1).
      timers.current.push(
        window.setTimeout(() => {}, SUCCESS_TRANSITION_MS),
      );
    } catch (e) {
      if ((e as { code?: string }).code === "E_KEYSTORE_INSECURE") {
        setAceite(false);
        setAposAceite("criar");
        setPhase("gate");
        return;
      }
      setErroDoEnvio(mensagemDeErro(e));
      setPhase("editing");
    }
  }

  /**
   * U-01 — `identity.import`. A frase fica no estado enquanto a tela vive: se o portão de
   * L-2 aparecer no meio, o aceite refaz o import sem pedir a frase de novo.
   */
  async function restaurar() {
    if (restaurando) return;
    if (frase.length === 0) {
      setErroRestaurar("Digite a frase secreta do backup.");
      return;
    }
    setErroRestaurar(undefined);
    setRestaurando(true);
    try {
      const r = await useSessao.getState().importarIdentidade(frase);
      showToast(avisoDeRestauracao(r.communities), "success");
      setPhase("success");
    } catch (e) {
      const code = codigoDoErro(e);
      if (code === "E_KEYSTORE_INSECURE") {
        setAceite(false);
        setAposAceite("restaurar");
        setPhase("gate");
        return;
      }
      // Desistir de uma das caixas do sistema não é erro: a pessoa sabe que desistiu.
      if (code !== "E_CANCELLED") setErroRestaurar(motivoDaRecusa(code));
      setPhase("editing");
    } finally {
      setRestaurando(false);
    }
  }

  /** L-2 — aceite registrado no núcleo; a ação que o pediu é reencaixada em seguida. */
  async function aceitarEContinuar() {
    setAceitando(true);
    try {
      await useSessao.getState().aceitarCofreInseguro();
      setPhase("editing");
      if (aposAceite === "restaurar") await restaurar();
      else await criar();
    } catch (e) {
      setErroDoEnvio(mensagemDeErro(e));
      setPhase("editing");
    } finally {
      setAceitando(false);
    }
  }

  /**
   * Enter com campo inválido mostra o mesmo erro inline, sem navegar
   * (§11, A1 exceções) — o submit implícito não dispara com o botão
   * primário desabilitado, então tratamos aqui.
   */
  function handleKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key !== "Enter" || isValid) return;
    event.preventDefault();
    setError(validate(name));
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (phase !== "editing") return;

    const validationError = validate(name);
    if (validationError) {
      setError(validationError);
      inputRef.current?.focus();
      return;
    }

    void criar();
  }

  return (
    <main className="welcome flex h-full overflow-y-auto p-4 tablet:p-5">
      <div
        className={cn(
          "m-auto grid w-full max-w-[470px] rounded-2xl border border-border-default bg-surface-primary shadow-elevated",
          "min-[780px]:max-w-[924px] min-[780px]:grid-cols-[0.9fr_1fr]",
          "transition-[opacity,transform] ease-in duration-(--duration-slow)",
          phase === "success" && "-translate-y-2 opacity-0",
        )}
      >
        <div className="welcome-art hidden flex-col items-start rounded-l-2xl p-8 min-[780px]:flex min-[960px]:p-10">
          <div className="flex items-center gap-2.5 text-[26px] font-bold tracking-tight">
            <UniduniMark size={38} />
            Uniduni
          </div>
          <p className="mt-4 max-w-[290px] text-[16px] leading-6 font-medium">
            Voz, vídeo e mensagens em comunidades sem servidor central.
          </p>
        </div>

        <div className="flex min-w-0 flex-col justify-center p-6 min-[960px]:p-10">
          <h1 className="text-[26px] leading-8 font-bold tracking-tight text-text-primary">
            {modo === "restaurar" ? "Restaure sua identidade" : "Crie sua identidade"}
          </h1>
          <p className="mt-2 text-body text-text-secondary">
            {modo === "restaurar"
              ? "Digite a frase secreta e escolha o arquivo de backup para restaurar sua identidade e suas comunidades."
              : "Escolha como você vai aparecer nas conversas. Suas chaves são criadas e guardadas neste dispositivo."}
          </p>

          {phase === "gate" ? (
            <div className="mt-6 flex flex-col gap-4 rounded-lg border border-border-subtle bg-surface-sidebar p-3">
              <div className="flex items-center gap-2">
                <ShieldAlert
                  size={20}
                  strokeWidth={2}
                  className="shrink-0 text-conn-degraded"
                  aria-hidden="true"
                />
                <p className="text-body-emphasis text-text-primary">
                  Sem cofre de chaves neste sistema
                </p>
              </div>
              <p className="text-meta text-text-secondary">
                Não há um cofre de chaves do sistema disponível. A identidade
                seria guardada com proteção local fraca: quem tiver acesso aos
                arquivos deste dispositivo pode ler as chaves.
              </p>
              {/* O `Checkbox` de §6, e não um `<input type="checkbox">` cru: o
                  nativo chega com a pintura do sistema — quadro claro, marca azul —
                  e era a única caixa do produto com essa cara, justamente na tela
                  em que a pessoa aceita um risco de segurança. */}
              <Checkbox
                checked={aceite}
                onChange={setAceite}
                label={
                  aposAceite === "restaurar"
                    ? "Entendo os riscos e quero restaurar a identidade assim mesmo."
                    : "Entendo os riscos e quero criar a identidade assim mesmo."
                }
              />
              {error !== undefined && (
                <p className="text-meta text-feedback-danger">{error}</p>
              )}
              <div className="mt-2 flex justify-end gap-2">
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => {
                    setAceite(false);
                    setErroDoEnvio(undefined);
                    setPhase("editing");
                  }}
                >
                  Voltar
                </Button>
                <Button
                  variant="danger"
                  size="sm"
                  disabled={!aceite}
                  loading={aceitando}
                  onClick={() => void aceitarEContinuar()}
                >
                  Aceitar e continuar
                </Button>
              </div>
            </div>
          ) : modo === "restaurar" ? (
            <form
              className="mt-6 flex flex-col gap-4"
              onSubmit={(e) => {
                e.preventDefault();
                void restaurar();
              }}
            >
              <TextField
                label="Frase secreta do backup"
                type="password"
                value={frase}
                onChange={(v) => {
                  setFrase(v);
                  if (erroRestaurar !== undefined) setErroRestaurar(undefined);
                }}
                error={erroRestaurar}
                autoComplete="current-password"
                autoFocus
                disabled={restaurando}
              />
              <p className="text-meta text-text-secondary">{TEXTO_BACKUP_DOIS_COMPUTADORES}</p>
              <p className="text-meta text-text-tertiary">{TEXTO_BACKUP_SEM_RECUPERACAO}</p>
              <Button
                type="submit"
                size="lg"
                fullWidth
                loading={restaurando}
                leadingIcon={<ArchiveRestore size={18} strokeWidth={2} />}
              >
                Escolher o arquivo e restaurar
              </Button>
              <Button
                variant="ghost"
                size="sm"
                className="self-center"
                disabled={restaurando}
                onClick={() => {
                  setModo("criar");
                  setErroRestaurar(undefined);
                }}
              >
                Criar uma identidade nova
              </Button>
            </form>
          ) : (
            <>
              <form className="mt-5 flex flex-col gap-4" onSubmit={handleSubmit}>
                <TextField
                  ref={inputRef}
                  label="Nome de exibição"
                  value={name}
                  onChange={handleNameChange}
                  onKeyDown={handleKeyDown}
                  onBlur={() => setError(validate(name))}
                  error={error}
                  placeholder="Seu nome ou apelido"
                  limiteCp={NOME_MAX}
                  counterWarningAt={NOME_AVISO_EM}
                  showCounter
                  autoFocus
                  autoComplete="off"
                  spellCheck={false}
                  disabled={phase !== "editing"}
                />

                <AvatarPicker
                  name={name}
                  color={avatarColor}
                  onChange={setAvatarColor}
                  disabled={phase !== "editing"}
                />

                {erroDoEnvio !== undefined && (
                  <p className="text-meta text-feedback-danger" role="alert">
                    {erroDoEnvio}
                  </p>
                )}

                <Button
                  type="submit"
                  size="lg"
                  fullWidth
                  disabled={!isValid}
                  loading={phase === "submitting"}
                  trailingIcon={<ArrowRight size={18} />}
                >
                  Criar identidade
                </Button>
              </form>

              <Button
                variant="ghost"
                size="sm"
                className="mt-2 w-full"
                leadingIcon={<ArchiveRestore size={16} />}
                disabled={phase !== "editing"}
                onClick={() => {
                  setModo("restaurar");
                  setError(undefined);
                  setErroDoEnvio(undefined);
                }}
              >
                Restaurar a partir de um backup
              </Button>

              <div className="mt-4 flex gap-2.5 border-t border-border-default pt-4 text-meta text-text-tertiary">
                <KeyRound size={16} className="shrink-0" aria-hidden="true" />
                <p>Para recuperar sua identidade em outro dispositivo, faça um backup em Configurações → Minha conta.</p>
              </div>
            </>
          )}

          {/* U-35 — numa conta adicionada, a porta de volta para a conta anterior. */}
          <VoltarParaOutraConta desabilitado={phase !== "editing" || restaurando} />
        </div>
      </div>
    </main>
  );
}

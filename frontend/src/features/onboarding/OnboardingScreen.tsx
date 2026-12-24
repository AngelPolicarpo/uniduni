import { Fragment, useEffect, useRef, useState } from "react";
import type { FormEvent, KeyboardEvent } from "react";
import { ArchiveRestore, ArrowRight, KeyRound } from "lucide-react";
import { UniduniMark } from "../../components/brand/UniduniMark";
import { AvatarPicker } from "../../components/ui/AvatarPicker";
import { Button } from "../../components/ui/Button";
import { Checkbox } from "../../components/ui/Checkbox";
import { Detalhes } from "../../components/ui/Detalhes";
import { TextField } from "../../components/ui/TextField";
import { cn } from "../../lib/cn";
import { avatarColorFromSeed } from "../../lib/avatar";
import { useSessao } from "../../live/sessao";
import { numeroDaCor } from "../../ipc/cores";
import { NOME_AVISO_EM, NOME_MAX, validarNomeDeExibicao } from "../../lib/nomeDeExibicao";
import type { AvatarColor } from "../../domain/types";
import { codigoDoErro } from "../../ipc/frames";
import { motivoDaRecusa } from "../../live/recusas";
import { useToastStore } from "../../store/toastStore";
import { avisoDeRestauracao } from "./avisoDeRestauracao";
import { PortaoDoCofre } from "./PortaoDoCofre";
import { VoltarParaOutraConta } from "../contas/VoltarParaOutraConta";
import {
  TEXTO_BACKUP_DOIS_COMPUTADORES,
  TEXTO_BACKUP_SEM_RECUPERACAO,
} from "../settings/fraseDoBackup";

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
  const [phase, setPhase] = useState<Phase>("editing");
  const [aceitandoOCofre, setAceitandoOCofre] = useState(false);
  /** U-01 — criar uma identidade nova ou restaurar uma de backup. */
  const [modo, setModo] = useState<"criar" | "restaurar">("criar");
  /** O nome não passou na validação: a frase vai no campo. */
  const [error, setError] = useState<string | undefined>();
  const [frase, setFrase] = useState("");
  const [mostrarFrase, setMostrarFrase] = useState(false);
  const [erroDaFrase, setErroDaFrase] = useState<string | undefined>();
  /** A ação não saiu, e o motivo não é de campo nenhum: cofre, arquivo, disco. */
  const [erroDoEnvio, setErroDoEnvio] = useState<string | undefined>();
  const showToast = useToastStore((s) => s.showToast);

  const inputRef = useRef<HTMLInputElement>(null);
  const fraseRef = useRef<HTMLInputElement>(null);

  const isValid = validate(name) === undefined;
  const ocupado = phase === "submitting";

  // A frase não abriu o backup: o cursor volta para ela, já selecionada para digitar por cima.
  useEffect(() => {
    if (erroDaFrase === undefined || phase !== "editing") return;
    fraseRef.current?.focus();
    fraseRef.current?.select();
  }, [erroDaFrase, phase]);

  function handleNameChange(value: string) {
    setName(value);
    // Erro some assim que o campo volta a ser válido; o contador é a
    // validação em tempo real, o erro é do submit/blur (§7, 0.1).
    if (error && validate(value) === undefined) setError(undefined);
  }

  function trocarDeModo(novo: "criar" | "restaurar") {
    setModo(novo);
    setError(undefined);
    setErroDaFrase(undefined);
    setErroDoEnvio(undefined);
  }

  function recusado(e: unknown) {
    const code = codigoDoErro(e);
    if (code === "E_KEYSTORE_INSECURE") {
      setPhase("gate");
      return;
    }
    setPhase("editing");
    // Desistir de uma das caixas do sistema não é erro: a pessoa sabe que desistiu.
    if (code === "E_CANCELLED") return;
    if (code === "E_BAD_PASSPHRASE") setErroDaFrase(motivoDaRecusa(code));
    else setErroDoEnvio(motivoDaRecusa(code));
  }

  async function criar() {
    // Cor é u8 na escrita (§6.4.2): o token de tema vira constante de
    // protocolo só no limite da fronteira.
    const cor = numeroDaCor(avatarColor);
    if (cor === null) {
      setErroDoEnvio("Escolha outra cor para o avatar.");
      return;
    }
    setErroDoEnvio(undefined);
    setPhase("submitting");
    try {
      await useSessao.getState().criarIdentidade({
        displayName: name.trim(),
        avatarColor: cor,
      });
      // A rota troca quando `query.identity` encher a store.
      setPhase("success");
    } catch (e) {
      recusado(e);
    }
  }

  /**
   * U-01 — `identity.import`. A frase fica no estado enquanto a tela vive: se o portão de
   * L-2 aparecer no meio, o aceite refaz o import sem pedir a frase de novo.
   */
  async function restaurar() {
    if (frase.length === 0) {
      setErroDaFrase("Digite a frase secreta do backup.");
      return;
    }
    setErroDaFrase(undefined);
    setErroDoEnvio(undefined);
    setPhase("submitting");
    try {
      const r = await useSessao.getState().importarIdentidade(frase);
      showToast(avisoDeRestauracao(r.communities), "success");
      setPhase("success");
    } catch (e) {
      recusado(e);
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

  const falha = erroDoEnvio !== undefined && (
    <p className="text-meta text-feedback-danger" role="alert">
      {erroDoEnvio}
    </p>
  );

  return (
    <main className="welcome flex h-full overflow-y-auto p-4 tablet:p-5">
      <div
        className={cn(
          "m-auto grid w-full max-w-[470px] rounded-2xl border border-border-default bg-surface-primary shadow-elevated",
          "min-[780px]:min-h-[500px] min-[780px]:max-w-[924px] min-[780px]:grid-cols-[0.9fr_1fr]",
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
          {phase !== "gate" && (
            <p className="mt-2 text-body text-text-secondary">
              {modo === "restaurar"
                ? "Digite a frase secreta e escolha o arquivo do backup. Sua identidade e suas comunidades voltam para este computador."
                : "É como as pessoas vão ver você. Não há cadastro nem senha: ela nasce e fica neste computador."}
            </p>
          )}

          {phase === "gate" ? (
            <PortaoDoCofre
              acao={modo}
              aceitando={aceitandoOCofre}
              onAceitando={setAceitandoOCofre}
              onVoltar={() => setPhase("editing")}
              onAceito={() => void (modo === "restaurar" ? restaurar() : criar())}
            />
          ) : modo === "restaurar" ? (
            // Com `key`: os dois formulários têm a mesma forma, e o React reaproveitava o campo
            // de um no outro sem passar o cursor para ele.
            <Fragment key="restaurar">
              <form
                className="mt-6 flex flex-col gap-4"
                onSubmit={(e) => {
                  e.preventDefault();
                  if (!ocupado) void restaurar();
                }}
              >
                <TextField
                  ref={fraseRef}
                  label="Frase secreta do backup"
                  type={mostrarFrase ? "text" : "password"}
                  value={frase}
                  onChange={(v) => {
                    setFrase(v);
                    if (erroDaFrase !== undefined) setErroDaFrase(undefined);
                  }}
                  error={erroDaFrase}
                  autoComplete="current-password"
                  autoFocus
                  spellCheck={false}
                  disabled={ocupado}
                />
                <Checkbox checked={mostrarFrase} onChange={setMostrarFrase} label="Mostrar a frase" className="self-start" />
                <p className="text-meta text-text-secondary">{TEXTO_BACKUP_DOIS_COMPUTADORES}</p>
                {falha}
                <Button
                  type="submit"
                  size="lg"
                  fullWidth
                  loading={ocupado}
                  leadingIcon={<ArchiveRestore size={20} strokeWidth={2} />}
                >
                  Escolher o arquivo e restaurar
                </Button>
              </form>
              <Button
                variant="ghost"
                size="sm"
                className="mt-2 w-full"
                disabled={ocupado}
                onClick={() => trocarDeModo("criar")}
              >
                Criar uma identidade nova
              </Button>
            </Fragment>
          ) : (
            <Fragment key="criar">
              <form className="mt-5 flex flex-col gap-4" onSubmit={handleSubmit}>
                <TextField
                  ref={inputRef}
                  label="Nome de exibição"
                  value={name}
                  onChange={handleNameChange}
                  onKeyDown={handleKeyDown}
                  // Vazio não acusa: o erro empurrava o formulário entre apertar e soltar o
                  // mouse, e o primeiro clique em "Restaurar" se perdia. A dica guarda a linha
                  // em que o erro entra.
                  onBlur={() => setError(name === "" ? undefined : validate(name))}
                  error={error}
                  hint="Você pode mudar quando quiser."
                  placeholder="Seu nome ou apelido"
                  limiteCp={NOME_MAX}
                  counterWarningAt={NOME_AVISO_EM}
                  showCounter
                  autoFocus
                  autoComplete="off"
                  spellCheck={false}
                  disabled={ocupado}
                />

                <AvatarPicker
                  name={name}
                  color={avatarColor}
                  onChange={setAvatarColor}
                  disabled={ocupado}
                />

                {falha}

                <Button
                  type="submit"
                  size="lg"
                  fullWidth
                  disabled={!isValid}
                  loading={ocupado}
                  trailingIcon={<ArrowRight size={20} strokeWidth={2} />}
                >
                  Criar identidade
                </Button>
              </form>

              <Button
                variant="ghost"
                size="sm"
                className="mt-2 w-full"
                leadingIcon={<ArchiveRestore size={16} strokeWidth={2} />}
                disabled={ocupado}
                onClick={() => trocarDeModo("restaurar")}
              >
                Restaurar a partir de um backup
              </Button>
            </Fragment>
          )}

          {/* U-35 — numa conta adicionada, a porta de volta para a conta anterior. */}
          <VoltarParaOutraConta desabilitado={ocupado || aceitandoOCofre || phase === "success"} />

          {phase !== "gate" && (
            <div className="mt-4 border-t border-border-default pt-4">
              {modo === "restaurar" ? (
                <Detalhes resumo="Perdi o arquivo ou a frase secreta">
                  <p>{TEXTO_BACKUP_SEM_RECUPERACAO}</p>
                  <p>Você pode criar uma identidade nova e pedir outro convite para cada comunidade.</p>
                </Detalhes>
              ) : (
                <div className="flex gap-2 text-meta text-text-secondary">
                  <KeyRound size={16} strokeWidth={2} className="shrink-0" aria-hidden="true" />
                  <p>
                    Não existe “esqueci minha senha”. Se este computador falhar, só um backup traz sua
                    identidade de volta. Faça o seu em Configurações, na aba Minha conta.
                  </p>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </main>
  );
}

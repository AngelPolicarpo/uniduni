import { useId, useLayoutEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import { ChevronLeft, X } from "lucide-react";
import { useIsMobile } from "../../lib/useMediaQuery";
import { cn } from "../../lib/cn";
import { useUiStore } from "../../store/uiStore";
import { Modal } from "../../components/ui/Modal";
import { Tabs, type TabItem } from "../../components/ui/Tabs";

export interface SettingsLayoutProps {
  title: string;
  items: TabItem[];
  activeId: string;
  onSelect: (id: string) => void;
  onClose: () => void;
  /** Como a do `Modal`: `false` segura o fechamento, para perguntar pelo que não foi salvo. */
  guardClose?: (() => boolean) | undefined;
  children: ReactNode;
}

/**
 * Chassi das telas de configuração (§10, 3.1 e 3.1b) — modal de 960×680 com
 * tabs verticais de 200px à esquerda e conteúdo à direita. O tamanho é o mesmo em toda
 * aba: só "Cargos" precisava de mais largura, e a janela pulava ao entrar e sair dela.
 *
 * Em Mobile as tabs viram uma lista própria em tela cheia; escolher uma
 * navega para o conteúdo, também em tela cheia, com "voltar" para a lista
 * (§10, 3.1, responsividade).
 */
export function SettingsLayout({
  title,
  items,
  activeId,
  onSelect,
  onClose,
  guardClose,
  children,
}: SettingsLayoutProps) {
  const mobile = useIsMobile();
  // Um atalho como “Escolher microfone” já informa a seção de destino, e “Convidar pessoas” abre
  // um formulário dentro da primeira: com o conteúdo escondido, ele travava a tela sem aparecer.
  const [mobileShowContent, setMobileShowContent] = useState(
    () => activeId !== items[0]?.id || useUiStore.getState().conviteAoAbrir,
  );
  const voltar = useRef<HTMLButtonElement>(null);
  const navegou = useRef(false);
  const idBase = useId();
  const active = items.find((item) => item.id === activeId);

  useLayoutEffect(() => {
    if (!mobile || !navegou.current) return;
    navegou.current = false;
    if (mobileShowContent) voltar.current?.focus();
    else document.getElementById(`${idBase}-aba-${activeId}`)?.focus();
  }, [activeId, idBase, mobile, mobileShowContent]);

  return (
    <Modal
      open
      onClose={onClose}
      {...(guardClose ? { guardClose } : {})}
      title={title}
      size="wide"
      hideHeader
      bodyClassName="flex min-h-0 flex-1 overflow-hidden"
    >
      {/* Coluna de tabs — em Mobile, a primeira das duas telas. */}
      <div
        className={cn(
          "flex w-full shrink-0 flex-col bg-surface-sidebar",
          // 200px e não 180: com 180 o `Tabs` sobrava 120px de texto, e
          // "Sobre e atualizações" — o item mais longo de 3.1 — truncava sempre.
          "tablet:w-[200px] tablet:border-r tablet:border-border-subtle",
          mobileShowContent && "hidden tablet:flex",
        )}
      >
        {/* `px-4` casa com os 16px em que o `Tabs` abaixo assenta o texto
            (`p-2` do container + `px-2` do item); com `px-3` o título ficava
            4px à esquerda de toda a lista que ele encabeça. */}
        <header className="flex h-14 shrink-0 items-center justify-between gap-2 px-4">
          <h2 className="min-w-0 truncate text-heading-3 text-text-primary">
            {title}
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar"
            className={cn(
              "grid size-8 shrink-0 place-items-center rounded-md tablet:hidden",
              "text-text-secondary hover:bg-surface-primary hover:text-text-primary",
            )}
          >
            <X size={20} strokeWidth={2} />
          </button>
        </header>

        <div className="min-h-0 flex-1 overflow-y-auto p-2">
          <Tabs
            items={items}
            activeId={activeId}
            idBase={idBase}
            onSelect={(id, origem) => {
              onSelect(id);
              // A seta só troca a aba; trocar de tela no Mobile tiraria o foco da lista.
              if (origem === "clique") {
                navegou.current = mobile;
                setMobileShowContent(true);
              }
            }}
          />
        </div>
      </div>

      {/* Conteúdo — em Mobile, a segunda tela, com "voltar". */}
      <div
        className={cn(
          "flex min-w-0 flex-1 flex-col",
          !mobileShowContent && "hidden tablet:flex",
        )}
      >
        {/* `px-6` é o mesmo do corpo abaixo: o título da aba e o conteúdo que
            ele nomeia caem na mesma vertical, em vez de 12px contra 24px. */}
        <header className="flex h-14 shrink-0 items-center gap-2 border-b border-border-subtle px-6">
          <button
            type="button"
            ref={voltar}
            onClick={() => {
              navegou.current = true;
              setMobileShowContent(false);
            }}
            aria-label="Voltar para as seções"
            className={cn(
              "-ml-2 grid size-8 shrink-0 place-items-center rounded-md tablet:hidden",
              "text-text-secondary hover:bg-surface-primary hover:text-text-primary",
            )}
          >
            <ChevronLeft size={20} strokeWidth={2} />
          </button>

          <h3 className="min-w-0 flex-1 truncate text-heading-3 text-text-primary">
            {active?.label ?? title}
          </h3>

          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar configurações"
            className={cn(
              "-mr-2 hidden size-8 shrink-0 place-items-center rounded-md tablet:grid",
              "text-text-secondary hover:bg-surface-primary hover:text-text-primary",
            )}
          >
            <X size={20} strokeWidth={2} />
          </button>
        </header>

        {/* `relative`: sem ele, o aviso `sr-only` de uma aba estica a janela, e ela rola inteira. */}
        <div
          key={activeId}
          role="tabpanel"
          id={`${idBase}-painel`}
          aria-labelledby={`${idBase}-aba-${activeId}`}
          className="settings-panel relative min-h-0 flex-1 scroll-pt-6 overflow-y-auto p-6"
        >
          {/* Ao voltar à lista, parar a câmera e o microfone. As outras seções preservam rascunhos. */}
          {mobile && !mobileShowContent && activeId === "devices" ? null : children}
        </div>
      </div>
    </Modal>
  );
}

/** Seção de conteúdo com o espaçamento de 24px entre blocos (§5.6). */
export function SettingsSection({
  title,
  description,
  children,
}: {
  title: string;
  description?: string;
  children: ReactNode;
}) {
  return (
    <section className="border-b border-border-subtle pb-6 mb-6 last:mb-0 last:border-none last:pb-0">
      {/*
        §5.5 dá `text-heading-3` para "títulos de seção em painel", e é isto. Enquanto a
        seção usava `text-caption` maiúsculo ela ficava com a MESMA forma dos rótulos de
        campo de §6 (`TextField`, `TextArea`, `Select`) e ainda um degrau mais apagada —
        "NOME DA COMUNIDADE" saía mais claro que "IDENTIDADE DA COMUNIDADE", que é o
        título acima dele. A hierarquia estava invertida, não só rasa.
      */}
      <h4 className="text-heading-3 text-text-primary">{title}</h4>
      {description && (
        <p className="mt-1 text-meta text-text-tertiary">{description}</p>
      )}
      <div className="mt-4 flex flex-col gap-4">{children}</div>
    </section>
  );
}

/** Zona de perigo (§10, 3.1/3.1b) — sempre no fim, sempre nomeando o efeito. */
export function DangerZone({
  children,
}: {
  children: ReactNode;
}) {
  return (
    <section className="mt-8 rounded-md border border-feedback-danger/40 bg-feedback-danger/5 p-4">
      <h4 className="text-heading-3 text-feedback-danger">Zona de perigo</h4>
      <div className="mt-4 flex flex-col gap-4">{children}</div>
    </section>
  );
}

/** O estado de uma coisa e a ação sobre ele, na mesma linha: backup, conexão, atualização. */
export function SettingsStatus({
  icon,
  title,
  children,
  action,
}: {
  /** 24 px, com a cor do estado; o título diz o mesmo em texto. */
  icon: ReactNode;
  title: ReactNode;
  children?: ReactNode;
  action?: ReactNode;
}) {
  return (
    <div className="flex items-center gap-3 rounded-md border border-border-default bg-surface-sidebar p-3">
      <span className="grid size-6 shrink-0 place-items-center" aria-hidden="true">
        {icon}
      </span>
      <div className="min-w-0 flex-1" role="status">
        <p className="text-body-emphasis text-text-primary">{title}</p>
        {children && <div className="mt-0.5 text-meta text-text-secondary">{children}</div>}
      </div>
      {action && <div className="shrink-0">{action}</div>}
    </div>
  );
}

/** Linha clicável de lista (convite, membro do cargo, banido). */
export function SettingsRow({
  children,
  action,
}: {
  children: ReactNode;
  action?: ReactNode;
}) {
  return (
    <div className="flex items-center gap-3 rounded-md border border-border-default bg-surface-sidebar px-3 py-2.5">
      <div className="min-w-0 flex-1">{children}</div>
      {action}
    </div>
  );
}

export interface SettingsChoiceProps<T extends string> {
  /** O nome do grupo, para quem não vê a tela. */
  label: string;
  options: ReadonlyArray<{ id: T; titulo: string; detalhe: string }>;
  value: T | null;
  onChange: (id: T) => void;
}

/**
 * Uma escolha entre poucas, com o efeito de cada uma ao lado do nome dela. Rádio nativo: já traz as
 * setas e uma parada só de Tab, com o desenho do "Destino" de `ChannelDialogs`.
 */
export function SettingsChoice<T extends string>({ label, options, value, onChange }: SettingsChoiceProps<T>) {
  const id = useId();
  return (
    <div role="radiogroup" aria-label={label} className="flex flex-col gap-2">
      {options.map((opcao) => {
        const marcada = value === opcao.id;
        return (
          <label
            key={opcao.id}
            className={cn(
              "flex cursor-pointer items-start gap-3 rounded-md border p-3",
              "transition-colors duration-(--duration-fast) ease-out",
              marcada
                ? "border-accent-readable bg-accent-muted-bg"
                : "border-border-default hover:border-border-strong",
            )}
          >
            <input
              type="radio"
              name={id}
              checked={marcada}
              onChange={() => onChange(opcao.id)}
              aria-labelledby={`${id}-${opcao.id}`}
              aria-describedby={`${id}-${opcao.id}-efeito`}
              className={cn(
                "mt-0.5 size-4 shrink-0 cursor-pointer appearance-none rounded-full border border-border-strong bg-surface-primary",
                "checked:border-[5px] checked:border-accent-default",
              )}
            />
            <span className="min-w-0">
              <span id={`${id}-${opcao.id}`} className="block text-body-emphasis text-text-primary">
                {opcao.titulo}
              </span>
              <span id={`${id}-${opcao.id}-efeito`} className="mt-0.5 block text-meta text-text-secondary">
                {opcao.detalhe}
              </span>
            </span>
          </label>
        );
      })}
    </div>
  );
}

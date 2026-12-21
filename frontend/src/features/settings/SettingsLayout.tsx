import { useId, useLayoutEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import { ChevronLeft, X, type LucideIcon } from "lucide-react";
import { useIsMobile } from "../../lib/useMediaQuery";
import { cn } from "../../lib/cn";
import { Modal } from "../../components/ui/Modal";
import { Tabs, type TabItem } from "../../components/ui/Tabs";

export interface SettingsLayoutProps {
  title: string;
  items: TabItem[];
  activeId: string;
  onSelect: (id: string) => void;
  onClose: () => void;
  children: ReactNode;
}

/**
 * Chassi das telas de configuração (§10, 3.1 e 3.1b) — modal de ~720px com
 * tabs verticais de ~180px à esquerda e conteúdo à direita.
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
  children,
}: SettingsLayoutProps) {
  const mobile = useIsMobile();
  // Um atalho como “Escolher microfone” já informa a seção de destino.
  const [mobileShowContent, setMobileShowContent] = useState(activeId !== items[0]?.id);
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
      title={title}
      size={activeId === "roles" ? "wide" : "xl"}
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

        <div
          key={activeId}
          role="tabpanel"
          id={`${idBase}-painel`}
          aria-labelledby={`${idBase}-aba-${activeId}`}
          className="settings-panel min-h-0 flex-1 overflow-y-auto p-6"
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
  icon: Icon,
  description,
  children,
}: {
  title: string;
  icon?: LucideIcon;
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
      <h4 className="flex items-center gap-2 text-heading-3 text-text-primary">
        {Icon && <Icon size={18} className="text-accent-readable" aria-hidden="true" />}
        {title}
      </h4>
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

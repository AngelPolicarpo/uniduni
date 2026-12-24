import { Plus, Ticket } from "lucide-react";
import { Button } from "../../components/ui/Button";
import { useUiStore } from "../../store/uiStore";

/** 0.2 — primeira comunidade, dentro do shell. */
export function EmptyHub() {
  const openCreateCommunity = useUiStore((state) => state.openCreateCommunity);
  const openJoinCommunity = useUiStore((state) => state.openJoinCommunity);

  return (
    <main className="welcome flex h-full min-w-0 flex-1 overflow-y-auto p-4">
      {/* Entra com um atraso curto: numa conta recém-restaurada a lista de comunidades chega
          um instante depois do shell, e "Sua primeira comunidade" piscava para quem já tem várias. */}
      <div className="m-auto w-full max-w-[544px] overflow-hidden rounded-2xl border border-border-default bg-surface-primary text-center shadow-elevated animate-se-demorar">
        <div className="welcome-panorama" aria-hidden="true" />
        <div className="p-5 tablet:p-8">
          <h1 className="text-[26px] leading-8 font-bold tracking-tight">
            Sua primeira comunidade
          </h1>
          <p className="mx-auto mt-2 max-w-[380px] text-body text-text-secondary">
            Crie um espaço hospedado neste computador ou use um convite para entrar em uma comunidade.
          </p>
          <div className="mt-6 flex flex-col justify-center gap-3 tablet:flex-row">
            <Button size="lg" onClick={openCreateCommunity} leadingIcon={<Plus size={18} />}>
              Criar uma comunidade
            </Button>
            <Button
              variant="secondary"
              size="lg"
              leadingIcon={<Ticket size={18} />}
              onClick={() => openJoinCommunity("manual")}
            >
              Entrar com convite
            </Button>
          </div>
        </div>
      </div>
    </main>
  );
}

import { RascunhosDaConta } from "../components/shell/RascunhosDaConta";
import { lazy, Suspense } from "react";
import { LoaderCircle } from "lucide-react";
import { OnboardingScreen } from "../features/onboarding/OnboardingScreen";
import { useIdentityStore } from "../store/identityStore";

// A criação e a restauração de conta não precisam do código de canais e chamadas.
const AppShell = lazy(async () => {
  const modulo = await import("../components/shell/AppShell");
  return { default: modulo.AppShell };
});

/**
 * Rota `/` (§4) — resolve por estado, não por URL:
 * sem identidade → Onboarding (0.1);
 * com identidade e 0 comunidades → Hub vazio (0.2), dentro do shell;
 * com comunidade ativa salva → Shell (1.1) nela.
 */
export function RootRoute() {
  const identity = useIdentityStore((state) => state.identity);

  if (!identity) return <OnboardingScreen />;

  return (
    <Suspense fallback={
      // Só surge se demorar: o código do shell vem do disco, e o giro piscava em toda abertura.
      <div className="grid h-full place-items-center animate-se-demorar">
        {/* Com movimento reduzido o anel fica parado, e sozinho na janela parecia travado (§5.9). */}
        <p role="status" className="flex items-center gap-3 text-body text-text-secondary">
          <LoaderCircle className="shrink-0 text-accent-readable motion-safe:animate-spin" size={16} strokeWidth={2} aria-hidden="true" />
          Abrindo a conta…
        </p>
      </div>
    }>
      <RascunhosDaConta key={identity.id}>
        <AppShell />
      </RascunhosDaConta>
    </Suspense>
  );
}

import { RascunhosDaConta } from "../components/shell/RascunhosDaConta";
import { lazy, Suspense } from "react";
import { Spinner } from "../components/ui/Spinner";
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
      <div className="grid h-full place-items-center">
        <Spinner label="Abrindo a conta" className="text-accent-readable" />
      </div>
    }>
      <RascunhosDaConta key={identity.id}>
        <AppShell />
      </RascunhosDaConta>
    </Suspense>
  );
}

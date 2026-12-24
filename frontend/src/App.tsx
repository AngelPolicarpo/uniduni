import { useEffect } from "react";
import { MemoryRouter, Navigate, Route, Routes } from "react-router-dom";
import { ToastViewport } from "./components/ui/Toast";
import { RootRoute } from "./routes/RootRoute";
import { Sincronizador } from "./live/Sincronizador";
import { assinarDeepLinks } from "./live/deeplink";
import { DeepLinkMensagem } from "./features/channel/DeepLinkMensagem";
import { HostExitListener } from "./features/host/HostExitGuard";
import { UpdateNotificationBanner } from "./components/shell/UpdateNotificationBanner";
import { DiscoCheioBanner } from "./components/shell/DiscoCheioBanner";
import { TitleBar } from "./components/shell/TitleBar";
import { LimiteDeErro } from "./components/shell/LimiteDeErro";
import { WindowResizeHandles } from "./components/shell/WindowResizeHandles";
import { useSettingsStore } from "./store/settingsStore";
import { aplicarCorDeDestaque } from "./lib/tema";

/**
 * Três rotas reais, resto é estado (§4).
 *
 * Comunidade/canal selecionado, painéis, modais e sessão de voz ficam fora
 * do router, em Zustand — nada disso é recurso endereçável por servidor.
 *
 * `MemoryRouter` porque o produto é Electron carregado por `file://` (§3.1):
 * não há barra de endereço, e `BrowserRouter` sobre `file://` não resolve as
 * rotas. A tabela é a mesma — era exatamente a troca que o mock previa.
 * Deep links chegam como evento do main (§3.5), nunca como URL.
 */
function App() {
  /*
   * §3.5(2) — a escuta dos deep links, e **a chamada que faltava**.
   *
   * `assinarDeepLinks` existia desde a emenda e nenhum arquivo em produção a chamava:
   * o main entregava `{route,…}` ao `webContents`, o preload virava evento de janela e
   * ninguém estava ouvindo. Todo `uniduni://…` com o app aberto era descartado em
   * silêncio, e o teste de unidade não pegava porque chamava `receber()` direto.
   *
   * Fica aqui, e não dentro do `Sincronizador`: um link pode chegar enquanto o núcleo
   * ainda conecta, e é o mesmo motivo pelo qual o `HostExitListener` mora na raiz (§92).
   */
  useEffect(() => assinarDeepLinks(), []);

  // A cor de destaque da conta (aba Aparência). A store hidrata antes do primeiro render, e
  // a conta do documento é fixa enquanto ele viver (§3.6): basta seguir o valor.
  const corDeDestaque = useSettingsStore((s) => s.corDeDestaque);
  useEffect(() => aplicarCorDeDestaque(corDeDestaque), [corDeDestaque]);

  return (
    <MemoryRouter>
      <div className="flex h-full w-full flex-col overflow-hidden bg-surface-app text-text-primary">
        <TitleBar />
        {/* Depois da barra: o `no-drag` das alças só recorta o arrasto que veio antes dele. */}
        <WindowResizeHandles />
        <UpdateNotificationBanner />
        <DiscoCheioBanner />

        <div className="relative flex-1 min-h-0 min-w-0 overflow-hidden">
          {/*
            Fora do `Sincronizador`, de propósito: ele não renderiza os filhos nos estados
            `inicial`/`conectando`/`falhou`/`sem-shell`, e o que precisa sobreviver a esses
            estados não pode depender deles.

            - U-06: o main segura o fechamento e espera resposta. Sem ouvinte montado, fechar
              a janela durante a conexão inicial custava os 10 s de prazo do main (§92) —
              exatamente o defeito que mover o listener para a raiz devia ter fechado, e não
              fechou enquanto ele continuou **dentro** do guarda de conexão.
            - §3.5: um deep link que chega durante a conexão precisa de tela para esperar.
          */}
          <HostExitListener />
          <DeepLinkMensagem />

          {/*
            O limite de erro fica AQUI, e não em volta de `App`: a janela é `frameless` e
            quem fecha e arrasta é a `TitleBar` acima. Envolvê-la trocaria a tela preta por
            uma janela que também não fecha. `HostExitListener` e `DeepLinkMensagem` ficam
            de fora pela mesma razão — precisam sobreviver à falha da tela.
          */}
          <LimiteDeErro>
            <Sincronizador>
              <Routes>
                {/* Uma rota só. `/invite/:code` e `/m/:code` vieram do mock web e nada
                    navegava até elas: o `MemoryRouter` começa em `/`, e quem chega de fora
                    chega pelo deep link de §3.5 (`assinarDeepLinks`), não por URL. */}
                <Route path="/" element={<RootRoute />} />
                <Route path="*" element={<Navigate to="/" replace />} />
              </Routes>
            </Sincronizador>
          </LimiteDeErro>
        </div>
      </div>

      {/* Fora das rotas e do guarda: os toasts sobrevivem à navegação e à reconexão. */}
      <ToastViewport />
    </MemoryRouter>
  );
}

export default App;

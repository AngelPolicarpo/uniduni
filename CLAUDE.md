# Project instructions

## Purpose

Uniduni é uma comunidade P2P de voz, vídeo e tela, sem servidor central. Cada comunidade é hospedada pela máquina de quem a criou.

Todas as fases do v1 estão implementadas (`docs/backend-v2.md` §29, emenda de 2026-09-04). `core/` é o núcleo e a rede; `frontend/` é o renderer de produto, não um mock; `app/` é o shell Electron que junta os dois. O que continua aberto está em `docs/backlog.md`.

## Repository map

- `core/`: código de produto do núcleo (`fold`, `projector`, `view`, `opCodec`, `idgen`, `permissions`, `manifest`, `outbox`, `communityHost`) **e da rede** (`swarm` com `HyperswarmBackend` real, `corestore`, transporte de §16.1, admissão, DM).
- `app/`: shell Electron (main + `utilityProcess` + preload). É quem instancia o núcleo e liga o swarm à DHT.
- `frontend/`: Vite + React + TypeScript + Tailwind + Zustand. **Renderer de produto, não mock**: todo o dado de domínio vem do núcleo pela IPC-R (`src/live/sincronizacao.ts`, `src/live/adaptadores.ts`), e a **mídia P2P mora aqui** — malha de voz (`src/live/voz.ts`), estrela de tela (`src/live/tela.ts`), câmera e DM em WebRTC. O retorno sonoro é `src/live/sons.ts` sobre `src/assets/sons/`, normativo em `frontend.md` §10 3.1a. `src/mocks/dataset.ts` sobreviveu ao nome: não tem fixture, só o catálogo de permissões de §10, o host do link de convite e a normalização do código colado.
- `poc/`: harnesses descartáveis usados para produzir evidência dos gates. Reaproveite decisões e evidências, não o código.
- `docs/`: arquitetura v2, ADRs e plano de validação. `docs/historico/` guarda a v1 (`backend.md`) e as auditorias.
- `docs/backlog.md`: o que está aberto hoje. `docs/sequenciamento-pos-fase-0.md` é o histórico das fatias — o backlog diz o estado, o sequenciamento diz como se chegou nele.
- `graphify-out/`: grafo derivado do repositório; não é versionado.

## Source of truth

Quando houver conflito, a precedência normativa é:

1. `docs/backend-v2.md`
2. `docs/adr-v2.md`
3. `docs/plano-de-validacao-experimental-v2.md`
4. `docs/deltas-ux-v2.md`
5. `docs/frontend.md`
6. `docs/resolucao-arquitetural-v2.md`

Os documentos históricos (`docs/historico/`: `backend.md`, auditorias e pareceres) não têm precedência.

Os `poc/**/REPORT.md` não são normativos, mas devem ser consultados antes de reabrir decisões já validadas experimentalmente.

Se a especificação normativa não responder algo, não invente comportamento. Registre o problema como lacuna de especificação e siga a investigação apropriada.

## Architecture constraints

- O produto é Electron, não um web app: main + `utilityProcess` + renderer, com IPC-R e IPC-M como fronteiras distintas.
- O estado da comunidade é `fold(log)`: função pura, total e determinística sobre o log append-only.
- O v1 suporta somente Windows x64 e Linux x64 com glibc >= 2.31. macOS, Alpine/musl e ARM estão fora de escopo.
- Addons nativos exigem rebuild por versão de Electron. No Linux, o build deve respeitar o piso de glibc declarado.
- Dados permanecem na máquina do host e são descobertos via DHT.
- Voz é mesh P2P direto. Tela usa WebRTC em estrela; multicast em árvore está fora do v1. Não há teto de ocupação no protocolo — nem de participantes de voz, nem de câmeras, nem de espectadores de tela (§90). O que existe é o limite por canal de voz que **quem administra** escolhe (`backend-v2.md` §6.6, B38), sem número sugerido pela UI. O que limita é máquina: a malha custa uma conexão por par, e a estrela custa o upload de quem apresenta, tratado pela degradação medida de §17.5.
- TURN só entra quando NAT impedir conexão direta.
- Marcações `REQUIRES POC` e `BENCHMARK REQUIRED` bloqueiam a implementação da parte dependente até existir evidência correspondente. A UI não anuncia números que ainda não foram medidos.

## Workflow

1. Antes de alterar código, consulte o Graphify para localizar conceitos, relações e arquivos relevantes.
2. Leia diretamente os arquivos identificados pelo grafo para confirmar código, decisões e texto normativo.
3. Antes de implementar uma decisão arquitetural, consulte os documentos normativos e o evidence/report do gate relacionado.
4. Faça a menor alteração coerente com a arquitetura existente. Não introduza abstrações novas sem necessidade.
5. Depois da alteração, execute primeiro a validação mais específica; em seguida, execute a validação completa aplicável.
6. Não altere artefatos de gate versionados, migrações/evidências históricas ou outros artefatos de validação apenas para "fazer passar" um teste.
7. Não publique, faça operações destrutivas ou altere decisões arquiteturais sem confirmação explícita.

## Commands

### Frontend

```bash
cd frontend
npm run dev
npm run build
npm run lint
npm test
npm run test:contrato
```

`npm test` roda o Vitest (adicionado em 2026-08-23, §58). A cobertura existente é a de
`src/live/`, `src/store/` e `src/ipc/`, mais lógica de `src/features/` e `src/components/`.
Os testes de render (`*.render.test.tsx`, B20) ligam o jsdom arquivo a arquivo com
`// @vitest-environment jsdom` — o resto da suíte continua em Node — e chamam
`afterEach(cleanup)`, porque o Vitest roda sem globais. Quem abre um `Modal` importa
`src/testes/dialogoJsdom.ts`: o jsdom não tem `showModal()`. Eles prendem a ligação entre a
regra pura e o controle; escreva um ao encostar numa tela cuja regra já tem teste.
`src/live/__testes__/contrato.test.ts` testa o cliente
contra o roteador real do núcleo e importa `core/dist`, então `npm test` exige o núcleo
compilado; `npm run test:contrato` compila o `core/` e roda só esse teste. `npm run build` e
`npm run lint` continuam obrigatórios — o build é quem typecheca a árvore inteira.

### Core

```bash
cd core
npm run build
npm test
npm run typecheck
```

`npm run build` inclui a barreira de camadas definida pela arquitetura.

Não há script de build dos addons nativos: o empacotamento usa os `prebuilds/` que vêm nos pacotes (`npm ci --ignore-scripts`, `.github/workflows/build.yml`), e o repositório não tem `build/Dockerfile` nem `build/build-addons.sh` — a garantia reproduzível do piso de glibc 2.31 não existe aqui (`docs/sequenciamento-pos-fase-0.md` §123.2 item 3). Não compile esses nativos no host atual e assuma compatibilidade com o piso do v1.

### App (shell Electron)

```bash
cd app
npm run build
npm run typecheck
xvfb-run -a npm run smoke:fechamento
xvfb-run -a npm run smoke:captura
xvfb-run -a npm run smoke:clipboard
xvfb-run -a npm run smoke:deeplink
xvfb-run -a npm run smoke:atualizacao
xvfb-run -a npm run smoke:rede
xvfb-run -a npm run smoke:token
xvfb-run -a npm run smoke:voz
xvfb-run -a npm run smoke:relay
xvfb-run -a npm run smoke:tela
xvfb-run -a npm run smoke:cofre
xvfb-run -a npm run smoke:contas
npm run smoke:portal
```

`smoke:fechamento` exercita o ciclo de fechamento de U-06/§18.7 contra o preload real
(§92). Precisa de um display — sob Xvfb basta. Foi a ausência dessa verificação que deixou
o mesmo defeito voltar duas vezes; rode-a ao encostar em `app/src/main`, `app/src/preload`
ou no guarda de saída do renderer.

`smoke:captura` exercita a escolha de fonte de §17.5 contra a `resolverFonte` do produto
dentro de um `setDisplayMediaRequestHandler` real: a fonte concedida é a declarada, e uma
fonte que sumiu da lista viva é negada em vez de trocada pela primeira. O cenário de
**janelas** exige um gerenciador de janelas — sem ele o Chromium não enumera janela nenhuma
e o smoke o declara **não medido**, nunca aprovado. Rode-a ao encostar no caminho de
captura.

`smoke:portal` (§17.5, emenda de 2026-12-07, B32) é a mesma escolha de fonte no Wayland,
diante do `xdg-desktop-portal` **real**: o script sobe sozinho, numa sessão isolada que não
toca na sua, um D-Bus próprio, o PipeWire, o sway sem tela com duas telas e o portal com o
backend `wlr`, e aponta a segunda tela na caixa do sistema. Mede o pedido de um tipo só, a
fonte concedida ser a tela apontada, o som concedido, a imagem e a trilha de áudio chegando a
outra `RTCPeerConnection`, a leitura de `AvailableSourceTypes` e a desistência na caixa. O
pedido antigo (tela e janela juntas) vai embutido como mutação. Foi ele que achou a tela
inteira subindo **muda** no Wayland. Não usa Xvfb. Exige `npm run build` em `app/` e, no
Ubuntu, `sudo apt install --no-install-recommends sway xdg-desktop-portal-wlr pipewire
wireplumber`; sem os binários sai com 2 e diz **não medido**. O sway 1.11 só oferece telas,
então a captura de **janela** pelo portal fica declarada não medida. Rode-o ao encostar em
`app/src/main/captura.ts`, no handler de captura do main ou no seletor de fonte
(`frontend/src/features/voice/ShareSourceModal.tsx`, `suporteDeCaptura.ts`).

`smoke:clipboard` (§133) mede a lista de permissões de janela de `app/src/main/permissoes.ts`
contra uma janela real: com os handlers do produto a escrita na área de transferência resolve
e o texto chega lá; com a lista anterior (`media` sozinha) ela rejeita — o segundo cenário é a
mutação, embutida. Foi a falta de `clipboard-sanitized-write` que deixou **todo** botão de
copiar do produto quebrado enquanto três deles diziam "copiado". Rode-a ao encostar no handler
de permissão ou em `frontend/src/lib/copiar.ts`.

`smoke:deeplink` (§132) exercita a gramática fechada de §3.5 contra `main/deeplink.ts` **e**
entrega um link a um renderer real, conferindo que ele produziu efeito. Só a primeira metade
existia, e ela passava com o produto inteiro surdo — `assinarDeepLinks` nunca era chamada.
Rode-o ao encostar no parse do main, no preload ou em `frontend/src/live/deeplink.ts`.

`smoke:atualizacao` (§25.7, T-42) exercita a ponte de IPC e o ciclo de vida do `autoUpdater`
contra o preload real: versão, status, verificação e a integração do `aplicarAtualizacao` com o
draining gracioso de §3.3. Rode-o ao encostar em `app/src/main/atualizacao.ts` ou nos canais de update.

`smoke:rede` (§17.2 guarda 2, §25.5) sobe o `utilityProcess` real com o ambiente e os
argumentos compostos pelas mesmas funções do main (`app/src/main/ambienteDoNucleo.ts`) e lê
`query.preferences` → `network`. Mede o que só o Electron revela: variável de ambiente **vazia**
não atravessa o `fork`, e foi assim que `P2P_STUN_SERVERS=""` — o desligamento explícito do STUN
de terceiro — chegou ao núcleo como "não definida" e ligou o default desde a emenda de
2026-08-25. O ambiente cru vai embutido como mutação. Desde o B82 ele também mede o
`config.json` de `userData` lido pelo utility real (§27.2): valor clampado, chave só de ambiente
ignorada e `config.invalid` na aba e no log. Exige `npm run build` em `app/` e o build
do `core/`. Rode-o ao encostar no ambiente do núcleo no main, em `bootstrapDoAmbiente` do
utility, na resolução da configuração (`core/src/l0/config`) ou em
`core/src/composition/stunDeTerceiros.ts`.

`smoke:token` (§15.3) fala com o `utilityProcess` real como o main fala e mede a emissão do
`authToken` da confirmação nativa pela IPC-M. Se o pedido sai pelo canal errado, o token morre
em timeout e todo comando `main-confirmed` vira morto-vivo, com a UI dizendo só "a resposta
demorou". Exige `npm run build` em `app/` e o build do `core/`. Rode-o ao encostar no diálogo
de confirmação do main ou no caminho IPC-M.

`smoke:contas` (§3.6, emenda de 2026-12-08, B83) mede as contas de uma instalação em três
níveis: em Node puro, o caminho de uma conta (o único que vira `rm -r`), o registro
`contas.json` (gravação atômica, reconstrução), as decisões puras do main e a paridade das
caixas de §15.3 entre o main e o núcleo; com o `utilityProcess` real e um main de mentira,
duas contas em diretórios distintos, a recusa de `E_IDENTITY_IN_OTHER_ACCOUNT` com a mutação
que prova quem recusa, o wipe que remove só a conta e `--conta` inválido; e com o **main
real**, o preload real e uma página de roteiro no lugar do renderer, adicionar, descartar a
conta vazia, trocar e voltar, conferindo que a porta IPC-R só chega ao documento da conta do
núcleo vivo. Exige `npm run build` em `app/` e o build do `core/`. Rode-o ao encostar em
`app/src/main/contas.ts`, em `app/src/main/caixas.ts`, nas mensagens `account.identity` e
`accounts.otherIdentities`, na entrega da porta IPC-R ou na troca de conta do main.

`smoke:tela` (§17.2) sobe UMA janela com duas `RTCPeerConnection` reais e os quatro
m-lines de §17.2, e mede o ciclo **parar → recomeçar** de uma apresentação. Não há produto
nesta página: o que ela fixa é o comportamento do Chromium de que `live/voz.ts` depende —
`inbound-rtp` traz `mid`, a primeira apresentação produz `unmute`, **parar não produz
`mute`** e a segunda apresentação volta a fluir **sem borda nenhuma**. Foi por acreditar no
contrário que o produto ficou surdo à segunda transmissão, com os pixels chegando o tempo
todo. Rode-o ao encostar em `aoChegarVideo`, no vigia de vídeo ou no ciclo de apresentação
de `frontend/src/live/tela.ts`.

`smoke:voz` (§98) sobe uma DHT local, DOIS núcleos reais (`utilityProcess` do produto) e
duas janelas com a `MalhaDeVoz` real, e mede bytes de `inbound-rtp` nos dois sentidos — a
suíte de unidade finge o WebRTC por necessidade, e todo defeito de voz de §77–§89 e §97 foi
do tipo que só duas pontas revelam. Desde 2026-12-07 (B37) ele também mede a tela pela
estrela real: a imagem chega ao espectador, vai a zero byte quando ele oculta (`share.leave`)
e volta quando ele mostra. Desde o B42 ele mede também a câmera, na comunidade e na conversa
direta: a imagem chega, some quando quem envia desliga — na conversa direta pela malha, sem
roster —, volta, e as duas pontas ligando e desligando juntas, que é a oferta cruzada. Na
conversa direta mede ainda a tela chegando e parando. Foi ele que achou a imagem congelada da
conversa direta e o renderer do Chromium caindo na oferta cruzada com a câmera ligada. Ele
reconstrói o bundle do driver a cada rodada e leva alguns minutos. Rode-o ao encostar em
`frontend/src/live/voz.ts`, em `frontend/src/live/sincronizacao.ts`, em
`frontend/src/live/tela.ts`, em `frontend/src/live/camera.ts`, em `frontend/src/live/dmVoz.ts`,
em `frontend/src/live/dmTela.ts`, em `core/src/l2/shareStar` ou no caminho de mídia do núcleo
(§17.4).

`smoke:relay` (§17.3, emenda de 2026-12-06, B52) é o `smoke:voz` com o Chromium proibido de
tentar o caminho direto (`iceTransportPolicy: 'relay'`), na comunidade **e** na conversa
direta. Exige o par selecionado `relay↔relay` nas duas pontas e áudio nos dois sentidos: é a
única medida de que o TURN alcançado pela conexão do swarm fecha com o agente ICE real. Foi
ele que achou a `Send indication` descartada desde a fase 7, a porta relayada que o Chromium
ignorava e o teto de 4 KiB que sumia com a oferta SDP da conversa direta. Rode-o ao encostar
em `core/src/composition/media.ts`, `tunelDeMidia.ts`, `turnLocal.ts`, `dmCall.ts`, em
`core/src/l2/communityHost/stunTurn.ts` ou no teto do canal `p2p-dm/1`.

`smoke:cofre` (§3.2 L-2, ADR A13(5)(6), B22) roda o código de cofre do main
(`app/src/main/cofre.ts`: o probe de backend e as respostas da IPC-M) e o `utilityProcess`
real contra um gnome-keyring de verdade, num D-Bus próprio **sem ativação de serviço**, que o
smoke sobe e derruba entre boots — nada toca no chaveiro de quem roda. Duas instalações: com
sessão GNOME, o inseguro aceito que migra para seguro com a mesma identidade, a recusa nomeada
quando o chaveiro some, a volta e o main mudo; sem ambiente de desktop (WSL2, SSH), o probe
por `--password-store` com a cadeia de candidatos e o backend aprovado reaplicado. A mutação
embutida decide pelo nome do backend em vez de `isEncryptionAvailable()`. Exige `npm run build`
em `app/`, o build do `core/` e, no Ubuntu, `sudo apt install gnome-keyring dbus-bin`; sem eles
sai com 2 e diz **não medido**. Leva cerca de um minuto e meio. Rode-o ao encostar em
`app/src/main/cofre.ts`, no canal IPC-M do cofre ou em `conciliarModoKeystore` no núcleo.

## Conventions

- Documentação, comentários e mensagens de commit são em português.
- Títulos de commit descrevem o efeito da mudança em prosa; não use `feat:`/`fix:`.
- Não existe branch `main`. `master` pertence ao scaffold inicial. O trabalho está em `feat/arquitetura-v2`.
- `.claude/` está no `.gitignore`; portanto, regras colocadas ali são locais e não devem ser tratadas como contrato compartilhado.

## Graphify

Antes de ler arquivos para compreender o repositório, consulte `graphify-out/graph.json`.

Use:

```bash
graphify query "<termos>"
graphify path "<A>" "<B>"
graphify explain "<conceito>"
```

A busca é literal em relação ao vocabulário do grafo. Quando necessário, use `graphify explain "<termo>"` e os hubs de `graphify-out/GRAPH_REPORT.md` para achar os termos existentes. Prefira consultas curtas e específicas; use `--budget N` para ampliar o contexto.

Use o resultado para decidir quais arquivos realmente precisam ser lidos. Em seguida, abra esses arquivos diretamente para confirmar detalhes.

`EXTRACTED` é evidência forte. `INFERRED` e `AMBIGUOUS` são hipóteses e devem ser confirmadas na fonte.

## Boundaries

- `poc/` é descartável por definição; não transforme harness em código de produto.
- `frontend/` não é mock. Comentários e docs antigos que dizem "fixture"/"mock" descrevem a origem histórica do código, não a fonte do dado de hoje — confirme na fonte antes de repetir.
- Não trate resultados de um gate como prova de propriedades que o gate não mediu.
- Não reabra decisões já fechadas sem evidência nova ou conflito real com a especificação normativa.

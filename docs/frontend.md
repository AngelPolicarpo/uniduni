# Especificação de UX/UI — Uniduni

> ## ⚠️ CORRIGIDA POR `docs/deltas-ux-v2.md`
>
> Este documento **continua válido** em tudo que os deltas não tocam — arquitetura de
> informação, design system, componentes, e a maior parte das telas e fluxos.
>
> **Onde ele e `docs/deltas-ux-v2.md` discordarem, os deltas vencem.** São 28 mudanças de
> produto exigidas pela arquitetura v2 (`docs/backend-v2.md`), incluindo alterações na
> **premissa 3** (passa a existir backup de identidade), no **eixo otimista** da Camada 2,
> no **preview de convite**, no **compartilhamento de tela** e no **dataset de referência**
> de §2. Ler os deltas antes de implementar qualquer coisa deste documento.

---

> Fonte de verdade para a implementação do frontend. Cobre arquitetura de informação, navegação, design system, especificação tela-a-tela, fluxos, estados, formulários, responsividade e edge cases. Não contém código — apenas decisões prescritivas de produto e interface.

## 0. Contexto

> **Nota de leitura — 2026-09-05, revista em 2026-12-21.** Esta spec foi escrita em
> 2026-08-11, antes da implementação, e o texto dela ainda fala em mock, fixture e browser.
> O produto de hoje é o descrito logo abaixo desta nota. Ao ler o resto do documento, vale:
>
> - **O frontend não é mock.** Todo o dado de domínio — comunidades, canais,
>   membros, mensagens, cargos, convites, log de moderação — vem do núcleo pela IPC-R
>   (`frontend/src/live/sincronizacao.ts` e `adaptadores.ts`). `src/mocks/dataset.ts` guarda
>   três constantes de produto e nenhuma fixture. Onde este documento diz "conteúdo
>   mockado", leia **dado de referência de §2**: descreve a aparência esperada da tela, não
>   a origem do dado.
> - **A camada P2P existe, e parte dela é do renderer.** Voz em malha e tela em estrela são
>   WebRTC dentro do frontend (`frontend/src/live/voz.ts`, `tela.ts`, `camera.ts`); a
>   descoberta e a replicação são do núcleo (`core/src/l0/swarm/`, com `Hyperswarm` real).
>   `backend/` não existe mais: foi removido em 2026-09-07 (`a7638cc`).
> - **A plataforma-alvo é Electron, não browser** — isto corrige a premissa 1 abaixo. Ver
>   `CLAUDE.md` e `docs/backend-v2.md` §3.1. As limitações que esta spec declara por causa do
>   browser foram resolvidas no shell: o diálogo de saída de §18.7 (`app/src/main`, com o
>   smoke `smoke:fechamento`), a captura de tela real (`app/src/main/captura.ts` sob
>   `setDisplayMediaRequestHandler`) e o seletor de arquivo do SO (`dialog.showOpenDialog`,
>   por trás de `api.filePickForAttachment`).
>
> Tudo que é decisão de UX/UI — arquitetura de informação, design system, telas, fluxos,
> estados — continua valendo, corrigido por `deltas-ux-v2.md` como o aviso acima diz.

O Uniduni reúne texto, voz, vídeo e compartilhamento de tela em comunidades P2P. A partir da versão 1.9.0, os participantes sincronizam os registros entre si e podem conversar com o criador offline. O aplicativo se divide em três partes.

- **`core/`** — o núcleo e a rede: o estado da comunidade como `fold` de um log, a réplica em Hypercore/Corestore e a descoberta de pares por Hyperswarm (`core/src/l0/swarm/hyperswarm.ts`).
- **`app/`** — o shell Electron: roda o núcleo num `utilityProcess`, liga o `HyperswarmBackend` à DHT e cuida do que é do sistema operacional, como captura de tela, seletor de arquivo e deep links.
- **`frontend/`** — o renderer de produto: lê todo o dado de domínio do núcleo pela IPC-R e faz a mídia P2P em WebRTC, tanto nas comunidades quanto nas conversas diretas.

O que continua aberto está em `docs/backlog.md`.

Este documento define como esse frontend deve ser, tela por tela e fluxo por fluxo, com dados de referência concretos (§2), para que quem implementar não precise tomar decisões de UX/UI por conta própria.

### Decisões confirmadas com o usuário

| Decisão | Escolha |
|---|---|
| Cor de destaque (accent) | Violeta/índigo |
| Escopo de recursos de mensagem | Completo, estilo Discord — inclui threads completas, reações, menções, markdown, responder, fixar, editar/deletar |
| Suporte a tema | Somente escuro na v1 (sem tema claro) |

### Premissas assumidas (não bloqueantes)

Onde o `CLAUDE.md` não define algo e a decisão não justificava outra rodada de perguntas, assumi a opção mais conservadora e documento aqui — quem revisar pode contestar qualquer uma destas antes da implementação:

1. **Plataforma-alvo do mock**: aplicação web (browser), no stack atual (Vite+React). Interações de shell desktop (bandeja do sistema, notificação nativa do SO, protocolo customizado `comunidadep2p://`) **não** fazem parte desta spec — aparecem só como nota de compatibilidade futura na seção de Navegação, já que Hyperswarm/Hypercore/Hyperdht provavelmente vão exigir runtime nativo (Electron/Tauri/Bare) quando o backend real chegar.
2. **Sem descoberta pública de comunidades.** A única porta de entrada é convite (link ou código). Um diretório público exigiria índice central curado, o que contradiz "sem servidor central" (`CLAUDE.md:3-4`).
3. **Identidade é local a um dispositivo.** Sem backup/export/import de chave, sem múltiplos dispositivos simultâneos, sem migração de host no v1 — `CLAUDE.md:5` fala em "a máquina de quem a criou" no singular. **Emenda de 2026-12-08 (U-35, U-01):** export/import existem (U-01), e o mesmo computador pode guardar **várias contas**, uma aberta por vez (`backend-v2.md` §3.6). Múltiplos dispositivos simultâneos continuam fora.
4. **Convites** sem expiração por padrão, mas configuráveis (expiração e limite de usos) na criação, e revogáveis a qualquer momento.
5. **Mensagem enviada com o host offline** entra numa fila local ("pendente de envio") em vez de bloquear o composer — consistente com o modelo de réplica local do Hypercore e com apps offline-first. **A fila é durável:** sobrevive a fechar e reabrir o app, senão "será enviada quando o host voltar" é uma promessa que o produto não cumpre (§18 e §12 detalham o que a interface mostra ao reabrir com fila pendente).
6. **Réplica local de quem não é host é parcial**: só o que sincronizou enquanto esteve online. Busca em modo cache/offline pode retornar resultado incompleto, e a interface comunica isso explicitamente.
7. **Notificações**: badge de não-lido e mute por canal/comunidade fazem parte do v1; notificação nativa do SO fica fora (depende da premissa 1). **Emenda de 2026-09-09 (§136):** o **retorno sonoro** entra no v1 e está especificado em §10, 3.1a — ele não depende da premissa 1 (é `<audio>` do renderer, não superfície do SO), e a notificação nativa do SO continua fora, agora por decisão de §25.4 regra 7, que recusa a permissão.
8. Bloco de código monoespaçado faz parte do "markdown básico" do composer (coerente com o escopo "completo, estilo Discord").
9. **Câmera é escopo, e é mesh como a voz.** `CLAUDE.md:1` chama o produto de "voz/vídeo/tela" e §2 dá `câmeraOn` ao participante, então vídeo de câmera fica dentro (§9, 2.3.2). Mas a árvore de multicast de `CLAUDE.md:12-19` é sobre **transmissão para audiência**; câmera numa chamada é poucos-para-poucos, então segue o mesmo mesh direto da voz, sem topologia em árvore. Alternativa descartada: cortar câmera do v1 — contradiria o nome do próprio produto.
10. **Link de mensagem é endereçável; canal e comunidade não.** §4 ganha uma terceira rota só pra mensagem (`/m/:code`). A distinção que mantém o raciocínio original de §4 de pé: canal selecionado é *estado de navegação* (não vale endereçar), enquanto link de mensagem é *referência compartilhada a um artefato específico* que viaja para fora da sessão — colado noutro canal, num bloco de notas, noutro app — e precisa resolver na chegada, exatamente como o convite. **Emenda de 2026-11-30 (B77):** o endereço é o deep link de protocolo `uniduni://m/<MSGREF>` (`backend-v2.md` §3.5), não uma rota do router — ver §4.
11. **Apelido é auto-atribuído.** Cada pessoa define o próprio apelido por comunidade (§8, 1.4); moderador não renomeia os outros no v1. Evita inventar uma permissão `gerenciar apelidos` que não está no checklist de §10 (3.2) nem no `CLAUDE.md`.

### Fora de escopo explícito (v1)

- Mensagens diretas (DM) entre usuários — `CLAUDE.md` descreve apenas canais dentro de uma comunidade, nunca conversa 1:1 fora desse contexto.
- Diretório/descoberta pública de comunidades (premissa 2).
- Multi-dispositivo, export/import de identidade, migração de host (premissa 3). **Emenda de 2026-12-08:** export/import saíram desta lista (U-01), e várias contas no mesmo computador entraram (U-35); multi-dispositivo continua fora.
- Sistema de reputação ou moderação global entre comunidades — `CLAUDE.md:49` lista "moderação em escala sem autoridade central" como **problema em aberto**, não como feature resolvida. O mock cobre apenas moderação por-comunidade via cargos/permissões.
- Notificação nativa do SO, bandeja do sistema, deep link de protocolo customizado (premissa 1).

## 1. Princípios de produto

1. **Nada de servidor central em lugar nenhum da UX.** Toda tela que em produtos equivalentes dependeria de uma API central (login com senha, diretório de comunidades, "esqueci minha senha") precisa ser repensada em termos P2P (identidade local, convite, backup de chave) ou explicitamente removida.
2. **A saúde da conexão é informação de primeira classe.** Como não existe "o servidor está de pé" garantido, o estado de conexão (com o host, com peers de voz, com a árvore de multicast) é sempre visível, nunca escondido atrás de um spinner genérico.
3. **Honestidade sobre limitações conhecidas.** Onde a arquitetura tem um problema em aberto (CGNAT, reparo de árvore, consentimento de repasse, moderação em escala — `CLAUDE.md:45-49`), a interface comunica a limitação em vez de fingir que não existe (ex.: banir alguém não impede tecnicamente que volte com identidade nova por outro convite — o texto de confirmação de ban diz isso).
4. **Dark-only, superfícies por elevação.** Sem tema claro no v1. Hierarquia visual vem de variação de luminância entre camadas de superfície + borda sutil de 1px, não de sombra (sombra preta tem pouco contraste sobre fundo já escuro).
5. **Consistência com o gênero onde não há motivo pra divergir.** Layout de 3-4 colunas, rail de comunidades, lista de canais agrupados por categoria — são padrões testados (Discord) que o usuário já entende; a diferenciação de produto está nos pontos genuinamente P2P (saúde de conexão, modo cache offline, topologia de compartilhamento de tela), não em reinventar a navegação básica.

## 2. Modelo de domínio (entidades mockadas)

Todas as telas abaixo referenciam este modelo. Os dados não vêm de nenhuma API — vivem em fixtures locais (ex.: um módulo `mocks/` consumido pelas stores Zustand) e devem ser internamente consistentes entre telas (o mesmo usuário, os mesmos IDs, aparecem em todas as specs abaixo).

| Entidade | Campos relevantes para a UI |
|---|---|
| **Identity** (identidade local) | par de chaves (não exibido, só existência), `displayName`, `avatarColor`/`avatarEmoji`, `statusPresence` (online/ausente/ocupado/invisível) |
| **Community** | `id`, `nome`, `ícone`, `descrição`, `hostPeerId`, `souEuOHost: bool`, `createdAt`, `memberCount`, `categorias[]`, `canais[]`, `cargos[]`, `connectionHealth` |
| **Category** | `id`, `nome`, `canais[]`, `colapsada: bool` |
| **Channel** | `id`, `tipo` (texto \| voz), `nome`, `tópico?`, `categoriaId`, `naoLidas: int`, `mencoesPendentes: int`, `silenciado: bool`, `somenteLeituraParaCargos[]` (quem **não** posta aqui — é assim que `#avisos` existe; única permissão por-canal do v1, §10 3.4), `participantesVoz[]` (só se tipo=voz) |
| **Role** (cargo) | `id`, `nome`, `cor` (do conjunto curado, ver §5.1), `posição` (hierarquia), `permissões[]`, `mencionável: bool`, `membroCount` |
| **Member** | identidade + `roles[]` *dentro desta comunidade*, `apelido?`, `joinedAt`, `presence`, `banido: bool` |
| **Message** | `id`, `autorId`, `canalId`, `conteúdo` (markdown), `timestamp`, `editado: bool`, `respondendoA?: messageId`, `fixado: bool`, `reações[]`, `anexos[]`, `menções[]`, `threadId?` |
| **Thread** | `mensagemRaizId`, `respostas[]`, `participantes[]`, `naoLidas: int` |
| **Reaction** | `emoji`, `contagem`, `usuários[]` |
| **Attachment** | `nome`, `tamanhoBytes`, `tipo`, `progressoDownload: 0-100`, `peersDisponíveis: int`, `hostDisponível: bool` |
| **VoiceSession** | `canalId`, `participantes[{identityId, falando: bool, mudo: bool, ensurdecido: bool, câmeraOn: bool, compartilhandoTela: bool}]` |
| **ScreenShareSession** | `apresentadorId`, `modo` (estrela \| árvore), `espectadores[]`, `qualidade`, `saúdeÁrvore` (ok/reparando/degradada) |
| **Invite** | `código`, `comunidadeId`, `criadoPor`, `expiraEm?`, `usosMax?`, `usosAtuais`, `revogado: bool` |
| **ModerationAction** | `tipo` (kick \| ban \| timeout \| deleteMessage \| createRole \| deleteRole \| createChannel \| deleteChannel \| createCategory \| deleteCategory), `alvoId`, `autorId`, `motivo?`, `timestamp`. O log de 3.3 é da comunidade, não só de punições — §2 já registra "criou o cargo Contribuidor", e mudança de estrutura de canais (§10, 3.4) entra pela mesma porta |
| **ConnectionHealth** | por comunidade: `hostStatus` (online/offline/reconectando); por voz: `meshStatus`; por compartilhamento: `saúdeÁrvore` |

### Dataset de referência

Usado consistentemente em todas as telas e fluxos abaixo — quem implementar deve usar exatamente estes valores como fixtures padrão, para que os screenshots/estados batam com esta spec.

**Identidade atual (usuário testando o app):** Ana Torres (`@ana`), avatar com iniciais "AT" sobre fundo violeta, presença "online".

**Comunidades da Ana (aparecem no rail, nesta ordem):**

1. **Vale do Código** — ícone "VC" sobre fundo azul-petróleo, 340 membros, host = Rafael Mendes (Ana é membro comum, cargo "Contribuidor"). `connectionHealth.hostStatus = online`.
2. **Clã Noturno** — ícone 🎮, 58 membros, **host = Ana** (a própria usuária — usada para especificar as telas de administração/host). `connectionHealth.hostStatus = online`.
3. **Ateliê Aberto** — ícone 🎨, 12 membros, host = Bianca Souza. `connectionHealth.hostStatus = offline` (usada para especificar o estado "host offline / modo cache").

**Estrutura de "Vale do Código" (comunidade principal de referência para as telas de conteúdo):**

- Categoria **INÍCIO**: `#avisos` (texto, somente-leitura para não-moderadores, 1 não lida), `#apresentações` (texto)
- Categoria **TEXTO**: `#geral` (texto, 12 não lidas, 1 menção pendente), `#ajuda-frontend` (texto), `#ajuda-backend` (texto, silenciado por Ana)
- Categoria **VOZ**: 🔊 `Sala de Estudos` (voz, 3 participantes conectados agora: Rafael, Diego, Bianca), 🔊 `Papo Aberto` (voz, vazia)

**Cargos em Vale do Código** (do topo pro fundo da hierarquia):

| Cargo | Cor | Permissões-chave |
|---|---|---|
| Fundador | dourado (`role-gold`) | todas |
| Moderador | azul-petróleo (`role-blue`) | kick, ban, timeout, deletar mensagem, gerenciar canais |
| Contribuidor | verde (`role-green`) | fixar mensagem, mencionar @everyone |
| Membro (padrão, todo mundo tem) | cinza-neutro (`role-neutral`) | enviar mensagem, falar em voz |

**Membros visíveis na lista (amostra):** Rafael Mendes (Fundador, host, online), Bianca Souza (Moderador, online, ativa em Ateliê Aberto como host), Diego Alves (Contribuidor, online, em `Sala de Estudos`), Ana Torres (Contribuidor, online, usuária atual), Fernanda Lima (Membro, ausente) + agregador "307 offline".

**Mensagens de exemplo em `#geral`** (para popular a spec da tela de canal de texto):
```
Rafael Mendes — hoje 09:14
Bom dia! Subi a build nova do onboarding, testem quando puderem 🚀

Diego Alves — hoje 09:16
testando agora

Diego Alves — hoje 09:20 (editado)
👍 rodou liso aqui, só achei o texto do botão de convite meio pequeno

Bianca Souza — hoje 09:41
@Ana Torres bora revisar a fila de moderação depois do almoço?
  [fixado]

Ana Torres — hoje 09:43
  ↳ respondendo a Bianca Souza
  bora, te chamo na Sala de Estudos
```

**Arquivo de exemplo (para spec de compartilhamento estilo torrent):** `aula-webrtc-completa.mp4`, 1.24 GB, enviado por Rafael, 3 peers disponíveis + host, progresso de download 62% no momento em que Ana abre a tela.

**Convite de exemplo:** link `p2p.app/invite/x7K2qM` / código curto `X7K2QM`, criado por Rafael, sem expiração, sem limite de usos.

## 3. Arquitetura de informação

Telas e painéis são organizados em 4 camadas. A camada muda como cada item é especificado — "tela" (rota ou vista de tela cheia, navegação exclusiva) vs. "painel/modo" (vive dentro de outra tela, não substitui o que está por trás).

### Camada 0 — Entrada e identidade (pré-shell, sequencial, bloqueante)

Nada funciona sem isso: em P2P "conta" é um par de chaves local, não existe estado "deslogado navegando". **Emenda de 2026-12-08 (U-35):** um computador pode ter várias contas, uma aberta por vez; "Adicionar conta" leva a esta camada numa conta vazia, e trocar de conta recarrega o app inteiro na outra — a Camada 0 continua sem estado "deslogado".

- **0.1 Onboarding / criar identidade local** — tela cheia, primeira coisa que qualquer instalação nova mostra.
- **0.2 Hub vazio** — não é uma tela nova; é o *shell* (Camada 1) com conversas, o botão "+" e o avatar na barra lateral e as opções de entrar ou criar uma comunidade no centro. Existe sempre que `comunidades.length === 0`.
- **0.3 Entrar via convite + preview** — modal/tela sobreposta, acionável tanto do hub vazio quanto (via CTA persistente) de dentro do shell já povoado.
- **0.4 Criar comunidade / virar host** — modal/tela sobreposta, acionável do hub vazio **e** de um botão "+" persistente no rail (não é um evento único do primeiro uso).

### Camada 1 — Estrutura (chrome que hospeda tudo abaixo; não é destino isolado de navegação)

- **1.1 Shell principal** — rail de comunidades | lista de canais | área de conteúdo | painel de membros colapsável, mais uma **barra de chamada de voz persistente** quando Ana está conectada a um canal de voz (fica visível mesmo navegando outros canais de texto).
- **1.2 Painel de busca** — overlay estilo command palette (Cmd/Ctrl+K), com dois escopos: inline-no-canal (busca rápida no canal atual) e global-com-filtros (todos os canais da comunidade, por autor/data/tipo). Um motor, dois pontos de entrada — não duas telas.
- **1.3 Painel de membros** — coluna direita colapsável do shell.
- **1.4 Popover de perfil de membro** — acionado a partir da lista de membros, do nome/avatar do autor de uma mensagem, de um participante de voz (tile da grade), de uma linha de participante na lista de canais (1.1) ou do bloco de identidade da barra de usuário (1.1, para o próprio perfil). Mesmo componente, vários gatilhos.

### Camada 2 — Conteúdo (onde o tempo de uso se concentra)

- **2.1 Canal de texto** — mensagens + composer + anexos inline + reações + menções + fixados + edição/exclusão.
- **2.2 Painel de thread** — sub-painel deslizante (lado direito, sobrepõe o painel de membros quando aberto) acionado a partir de "responder em thread" numa mensagem. Não é rota própria.
- **2.3 Canal de voz** — grade de participantes, fala ativa, mute/deafen, entrar/sair.
- **2.4 Compartilhamento de tela/vídeo** — **sub-modo do canal de voz** (ativado de dentro da chamada, não é tela irmã): viewer com tile grande do compartilhamento ativo, indicador de topologia (estrela/árvore), contagem de espectadores, fallback TURN visível.

### Camada 3 — Administração (baixa frequência, alta necessidade quando acessada)

- **3.1 Configurações** — identidade, dispositivos de voz/vídeo, aparência, rede (diagnóstico NAT/CGNAT), notificações.
- **3.2 Gestão de cargos e permissões** — dentro de "Configurações da comunidade" (só visível para quem tem permissão).
- **3.3 Ferramentas de moderação** — log de auditoria, lista de banidos/timeout, dentro de "Configurações da comunidade".
- **3.4 Gestão de canais e categorias** — criar/editar/mover/excluir canal e categoria, para quem tem `gerenciar canais`. Única entre as telas da Camada 3 que **não** é tab de "Configurações da comunidade": os gatilhos vivem na própria lista de canais (1.1) e o detalhe abre em modal.
- **3.5 Aviso de saída do host** — confirmação ao fechar o app hospedando gente conectada. Não tem gatilho de interface: quem dispara é o sistema operacional/navegador.

### Estados transversais de conexão P2P (não são telas — sobrepõem qualquer camada acima)

- Host offline → modo cache local somente-leitura (réplica Hypercore existente, sem novas mensagens).
- Host prestes a fechar o app com pessoas conectadas → aviso ativo ("N pessoas online, fechar desconecta todo mundo").
- Buscando peers via DHT (conectando).
- Reparo de árvore de multicast em andamento (nó do meio caiu).
- Falha total de NAT/CGNAT (nem direto nem TURN resolve) — distinto de "degradado via TURN".
- Prompt de consentimento para repassar upload de espectador (multicast tree).
- Preview de convite para comunidade da qual Ana foi banida.

### Mapa de telas (visão em árvore)

```
Onboarding (0.1)
  └─ Shell (1.1)
      ├─ Hub vazio (0.2)                         [quando 0 comunidades]
      │   ├─ Entrar via convite + preview (0.3)
      │   └─ Criar comunidade (0.4)
      ├─ [Rail] "+" persistente
      │   ├─ Entrar via convite + preview (0.3)
      │   └─ Criar comunidade (0.4)
      ├─ [Comunidade ativa]
      │   ├─ [Lista de canais] "+" / menu de contexto      [só com `gerenciar canais`]
      │   │   └─ Criar / editar / excluir canal e categoria (3.4)
      │   ├─ Categoria → Canal de texto (2.1)
      │   │   ├─ Painel de thread (2.2)
      │   │   ├─ Painel do canal: fixados/arquivos/links (2.1.2)
      │   │   └─ Anexo/arquivo inline (card, não é tela)
      │   ├─ Categoria → Canal de voz (2.3)
      │   │   ├─ Câmera (2.3.2)
      │   │   └─ Compartilhamento de tela/vídeo (2.4)
      │   ├─ Painel de busca (1.2)                [Cmd/Ctrl+K, de qualquer canal]
      │   ├─ Painel de membros (1.3)
      │   │   └─ Popover de perfil (1.4)
      │   └─ Configurações da comunidade
      │       ├─ Geral
      │       ├─ Cargos e permissões (3.2)
      │       └─ Moderação / auditoria (3.3)
      ├─ Configurações de conta (3.1)              [identidade/presença/dispositivos/aparência/rede]
      │   — acessível independente de comunidade ativa
      └─ Aviso de saída do host (3.5)              [ao fechar o app hospedando gente conectada]
```

## 4. Navegação

**Três rotas reais, resto é estado.** O app usa `react-router` com apenas três rotas endereçáveis:

| Rota | Resolve para |
|---|---|
| `/` | Sem identidade → Onboarding (0.1). Com identidade e 0 comunidades → Hub vazio (0.2). Com comunidade ativa salva → Shell (1.1) nela. |
| `/invite/:code` | Preview de convite (0.3). Precisa existir como URL de verdade porque é o alvo de um link compartilhado *fora* do app — inclusive por quem nunca abriu o app antes (a rota guarda o convite pendente, manda pro onboarding se não houver identidade, e retoma o preview depois de criada). |
| `/m/:code` | Mensagem específica (§9, 2.1 — "Copiar link da mensagem"). O `code` identifica comunidade + canal + mensagem num token só, para não vazar ids legíveis pra quem não é membro. Resolve abrindo o shell no canal certo com a mensagem destacada (mesmo highlight de 1.2). **Estados de falha, todos sem vazar conteúdo:** quem não é membro daquela comunidade vê "Este link é de uma comunidade da qual você não faz parte" com CTA "Colar um convite" (0.3); quem é membro mas ainda não sincronizou aquele trecho do histórico vê "Esta mensagem ainda não chegou neste dispositivo" (premissa 6) e cai no canal certo, no fim do que já tem; mensagem deletada vê "Esta mensagem não existe mais", com "A mensagem foi apagada, ou o canal em que ela estava." — o desfecho `deleted` cobre os dois casos (§15.6 de `backend-v2.md`, emenda de 2026-11-28), e a frase não escolhe um. **Emenda de 2026-12-02 (B15):** `deleted` cobre também a mensagem oculta por ban, que volta se o ban for revogado — "não existe mais" passa a ser falso. O título é "Esta mensagem não está disponível" e o texto "A mensagem foi apagada ou ocultada pela moderação, ou o canal em que ela estava foi apagado." |

**Emenda de 2026-11-30 (B77) — os links que viajam para fora são os de `backend-v2.md` §3.5, e as duas rotas internas saem.** O app é Electron com `MemoryRouter`: ele começa em `/`, e nada navegava até `/invite/:code` ou `/m/:code` — quem chega de fora chega pelo deep link de protocolo (§3.5), que o main valida e o renderer posiciona (`assinarDeepLinks`, `DeepLinkMensagem`). As duas rotas, herdadas do protótipo web, eram código que nunca rodava, e a de mensagem tinha um efeito pior: o botão copiava `https://p2p.app/m/<code>`, com `[communityId, channelId, messageId]` legível no `code` e um domínio de exemplo que ninguém do projeto possui — inerte no app, e uma prévia de link num app de mensagens entregava os ids a um servidor alheio sem ninguém clicar. Fica decidido:

1. **Convite** é `uniduni://join/<CODE16>` (já era o que se copiava, emenda de 2026-09-06 em §10 3.1b).
2. **Mensagem** é `uniduni://m/<MSGREF>`, com o MSGREF que o núcleo dá a cada mensagem projetada (`MessageDto.ref`, `backend-v2.md` §15.6.1). Os desfechos de falha são os cinco de `query.resolveMessageLink`, desenhados por `DeepLinkMensagem` — os mesmos estados que a linha `/m/:code` acima descrevia, sem rota.
3. **Só `/` existe.** O que a tabela acima chamava de rota endereçável é, no produto, um deep link; o princípio continua: canal selecionado é estado de navegação, link de mensagem é referência compartilhada.

Tudo mais — comunidade/canal selecionado, painéis abertos (membros/busca/thread/configurações), modais, estado de voz/tela compartilhada — **fica fora do router, em Zustand**. Motivo: nenhuma dessas coisas é um recurso endereçável por servidor (não há API por trás de uma rota `/comunidade/:id/canal/:id` pra "carregar") — é estado de sessão efêmero, e duplicar entre router e store é receita pra bug de sincronização. Persistência de "última comunidade/canal aberto" entre sessões usa o middleware `persist` do próprio Zustand (localStorage), sem dependência nova.

**Por que `react-router` e não uma alternativa mais magra:** Hyperswarm/Hypercore/Hyperdht não rodam em sandbox de browser puro (precisam de socket raw pra DHT/hole-punching) — é bem provável que a versão com backend real deste app não seja "só um site", e sim empacotada em Electron/Tauri/Bare (ver premissa 1, §0). `react-router` tem `MemoryRouter` pronto para exatamente esse caso ("app empacotado sem URL de verdade"), então esta mesma tabela de 3 rotas sobrevive à migração sem reescrita — só as duas rotas compartilháveis (convite e mensagem) ganhariam depois um protocolo customizado (`comunidadep2p://invite/...`, `comunidadep2p://m/...`) alimentando o `MemoryRouter` na entrada. Isso não é trabalho desta spec, só a razão da escolha.

**Entrada manual de convite:** além do link direto, a tela 0.3 tem um campo "colar código ou link" (como o "Join a Server" do Discord) — necessário para demo/dev já que não existe mecanismo real de compartilhamento externo no mock.

**Navegação dentro do shell (Camada 1-2):**

- Clique num ícone do rail → troca comunidade ativa (Zustand), mantém o painel/canal do tipo mais recente aberto nela (ou o primeiro canal de texto da primeira categoria, se for a primeira visita).
- Clique num canal na sidebar → troca o canal ativo dentro da comunidade e fecha a thread do canal anterior.
- [Rascunhos da sessão](../frontend/src/store/rascunhos.ts) são isolados por conta, comunidade, canal e thread ou por conversa direta. O texto, as referências da resposta, as menções confirmadas e os dados do anexo já preparado ficam em memória. A troca de conta ou o fechamento do aplicativo encerra essa sessão. Os bytes preparados por `blob.stage` seguem o ciclo de vida do núcleo.
- A busca de mensagem foca o resultado. A de canal abre o campo de escrita quando disponível. A de pessoa abre o painel de membros filtrado pelo nome.
- Entrar em canal de voz **não troca a área de conteúdo principal** se Ana estava vendo um canal de texto — abre o painel da chamada (§9, 2.3.1) e, opcionalmente, o usuário pode clicar no nome do canal ali para expandir a grade de participantes/tela compartilhada como overlay. Sair do canal de voz fecha o painel.
- `Cmd/Ctrl+K` de qualquer lugar dentro do shell → abre painel de busca (1.2) como overlay.
- Clique em avatar/nome → popover de perfil (1.4), não navega para outra tela.
- Breadcrumb implícito no cabeçalho do canal (ícone da comunidade + nome do canal) — clicável para reabrir painel de membros.

## 5. Design system

O [mapa da interface](../screenshots/README.md) reúne os caminhos de navegação e 54 comparações visuais. Para ver as telas lado a lado, abra [a galeria](../screenshots/index.html) localmente.

Dark-only (v1). Tokens nomeados por **papel semântico**, nunca a escala crua do Tailwind (`neutral-800` etc.) direto nos componentes — assim trocar um valor não exige tocar em componente nenhum.

### 5.1 Superfícies e elevação

4 níveis, do fundo pra frente. Diferenciação por luminância + borda 1px, não por sombra (sombra preta tem pouco contraste sobre fundo já escuro).

| Token | Valor | Uso |
|---|---|---|
| `surface-app` | `#0E0F14` | Fundo do rail de comunidades, fundo geral por trás de tudo |
| `surface-sidebar` | `#14151F` | Lista de canais, painel de membros, painéis de configuração |
| `surface-primary` | `#1B1D29` | Conteúdo do canal e corpo dos modais |
| `surface-elevated` | `#252837` | Popover, caixa de mensagem, dropdown, menu de contexto, painel de thread, toast |
| `surface-overlay-scrim` | `rgba(8,9,13,0.72)` | Fundo escurecido atrás de modal |
| `border-subtle` | `rgba(255,255,255,0.08)` | Divisórias discretas (entre mensagens de mesmo autor) |
| `border-default` | `rgba(255,255,255,0.135)` | Bordas de card, input, divisórias de seção |
| `border-strong` | `rgba(255,255,255,0.23)` | Foco, borda de elemento ativo/selecionado |

Modais, popovers e painéis de entrada usam a sombra `0 20px 64px rgba(0,0,0,0.36)`.

### 5.2 Texto

| Token | Valor | Uso |
|---|---|---|
| `text-primary` | `#F2F3F5` | Corpo de mensagem, títulos |
| `text-secondary` | `#BDC1D3` | Metadados, labels, texto de apoio |
| `text-tertiary` | `#999FB8` | Timestamps, placeholders, texto desabilitado-adjacente |
| `text-disabled` | `#82889F` | Texto/ícone de controle desabilitado |
| `text-on-accent` | `#FFFFFF` | Texto sobre botão/superfície de cor `accent` |

### 5.3 Cor de destaque (accent — violeta/índigo)

| Token | Valor | Uso |
|---|---|---|
| `accent-default` | `#7B6EF6` | Seleção e borda de campo em foco |
| `accent-readable` | 54% do destaque e 46% de branco | Links, menções e foco por teclado |
| `accent-action` | 85% do destaque e 15% de preto | Fundo do botão primário |
| `accent-action-hover` | 90% do destaque e 10% de preto | Botão primário sob o ponteiro |
| `accent-hover` | `#8F84F8` | Hover sobre elemento `accent` (clareia — convenção dark UI) |
| `accent-active` | `#6659E0` | Pressed/active |
| `accent-muted-bg` | `rgba(123,110,246,0.16)` | Fundo do canal ativo/selecionado na sidebar, fundo de menção `@ana` |

**Emenda de 2026-12-08 — cor de destaque por conta.** Os valores acima são o **padrão**. A aba Aparência (§10 3.1) deixa cada conta escolher outra cor de destaque, local (não viaja, não replica, não aparece para mais ninguém). Os cinco papéis derivam da cor escolhida: `accent-default` é ela; `accent-hover` e `accent-active` são ela clareada e escurecida em 0,06 de luminosidade OKLCH (a relação dos valores padrão); `accent-muted-bg` é ela a 16% de opacidade; e `text-on-accent` continua branco enquanto o branco contrastar ao menos 3:1 com ela, e passa à tinta que contrasta mais abaixo disso. A sobrescrita é estilo inline em `:root`; "Restaurar padrão" a remove. **A cor 7 do catálogo de avatar e ícone (`accent` em `backend-v2.md` §6.4.2) não é este token:** ela é dado do log e tem variável própria e fixa, `avatar-accent` `#7B6EF6` — sem isso, a minha cor de destaque repintaria o avatar dos outros.

### 5.4 Paletas semânticas (4 sistemas paralelos, não intercambiáveis)

Mesmo vocabulário cromático (verde=bom, âmbar=atenção, vermelho=ruim, azul=neutro/informativo), mas cada sistema tem token próprio — um cargo nunca deve "parecer" um status de sistema por acidente.

**Presença** (dot estático, 8px, borda 2px na cor da superfície por trás para "recortar" do avatar):

| Token | Valor | Estado |
|---|---|---|
| `presence-online` | `#3BD16F` | Online |
| `presence-idle` | `#F5B942` | Ausente |
| `presence-dnd` | `#ED5B5B` | Ocupado / não perturbe |
| `presence-offline` | `#5B6270` | Offline (dot vazado, sem preenchimento) |

**Emenda de 2026-12-10 — forma além da cor.** Online, ausente e ocupado se distinguiam só pela cor, e a regra que esta seção aplica ao indicador de fala, abaixo, vale aqui: cor nunca é a única pista (daltonismo). O dot mantém tamanho, borda e tokens, e ganha forma: **ausente** é lua (o canto de cima à esquerda recortado), **ocupado** leva uma barra horizontal na cor da superfície, **online** é cheio e **offline** continua vazado. Na miniatura `xs`, que não mostra presença em lista, o dot fica só na cor.

**Indicador de fala ativa** — nunca só cor: anel animado (glow pulsante, 2px, `presence-online` mesmo tom) ao redor do avatar, + barras de waveform sutis no canto. Precisa ser diferenciável de "presença online" mesmo quando os dois aparecem juntos no mesmo avatar (um participante de voz que também está online) — a diferença é forma (anel + movimento) e não matiz, por acessibilidade (daltonismo).

**Cor de cargo** — conjunto curado de 7, pré-validadas para contraste como texto (nome de usuário colorido no chat). **Emenda de 2026-12-08 (U-36, `backend-v2.md` §6.4.2):** além delas, o cargo pode ter uma cor personalizada. Como texto, ela é clareada (luminosidade OKLCH, a mesma matiz) até 4,5:1 contra ~~`surface-app`~~ `surface-elevated` (2026-12-23: a superfície mais clara em que um nome aparece; medida na mais escura, a cor ficava em 3,9:1 na conversa); como ponto ao lado do nome, vai como foi escolhida. O avatar também ganha cor personalizada (fundo nela, tinta escura ou branca por contraste) e foto. **Emenda de 2026-12-22:** `role-neutral` vale para o ponto e para a amostra. Como texto, o nome de quem não tem cor de cargo usa `text-primary`: em cinza, ele ficava mais apagado que a própria mensagem. **Emenda de 2026-12-23:** o vermelho era `#E5636B`, que não chegava a 4,5:1 sobre `surface-elevated`, o fundo do cartão da pessoa.

`role-gold #E8B84B` · `role-blue #4FA3D1` · `role-green #4CC38A` · `role-red #E6676F` · `role-purple #A98CF0` · `role-pink #E572B0` · `role-neutral #9AA0AC` (cor do cargo padrão, todo membro tem).

**Saúde de conexão P2P** — o sistema mais novo do produto (Discord não precisa disso porque o servidor deles "sempre está de pé"). Estado "reconectando" nunca depende só de cor — leva animação (pulse/spinner), porque semanticamente é muito diferente de "offline" (estado parado/final) mesmo caindo na mesma família de cor neutra/âmbar:

| Token | Valor | Motion | Estado |
|---|---|---|---|
| `conn-ok` | `#3BD16F` | — | Host/peer conectado normalmente |
| `conn-degraded` | `#F5B942` | — | Funcionando via fallback TURN (não é erro, é modo alternativo) |
| `conn-reconnecting` | `#F5B942` | pulse contínuo ~1.2s | Buscando peer/reparando árvore, ativo e transitório |
| `conn-offline` | `#5B6270` | — | Host offline, modo cache (não é erro, é estado estável) |
| `conn-failed` | `#ED5B5B` | — | Falha total de NAT/CGNAT, nem direto nem TURN resolve |

**Feedback de sistema** (toast, validação de formulário) — nomeado separado dos anteriores mesmo resolvendo pra cor parecida:

`feedback-success #3BD16F` · `feedback-warning #F5B942` · `feedback-danger #ED5B5B` · `feedback-info #4FA3D1`.

### 5.5 Tipografia

Família: `Inter` (fallback `system-ui, -apple-system, "Segoe UI", sans-serif`) — amplamente hintada, gratuita, usada em produtos comparáveis (Discord, Linear), boa legibilidade em corpo pequeno. Monoespaçada só para blocos de código no composer/mensagem: `"JetBrains Mono", "SFMono-Regular", Consolas, monospace`.

3 pesos: Regular (400), Semibold (600, ênfase — nomes de autor, item ativo), Bold (700, headings).

7 degraus:

| Token | Tamanho / altura de linha | Peso | Uso |
|---|---|---|---|
| `text-caption` | 11px / 16px | 600 | Labels de seção em maiúsculas (letter-spacing 0.04em) — "TEXTO", "VOZ" |
| `text-meta` | 12px / 16px | 400 | Timestamps, contagem de membros, hints de formulário |
| `text-body` | 14px / 20px | 400 | Corpo da interface e campos de formulário |
| `text-body-emphasis` | 14px / 20px | 600 | Nome de autor, item ativo, label de botão |
| `text-heading-3` | 15px / 20px | 700 | Nome de canal no cabeçalho, títulos de seção em painel |
| `text-heading-2` | 20px / 24px | 700 | Título de modal |
| `text-heading-1` | 22px / 28px | 700 | Títulos de tela e estados vazios |

O texto das mensagens usa 15px com linha de 22px. As telas de identidade e primeira comunidade usam títulos de 26px com linha de 32px.

### 5.6 Espaçamento e grid

Escala nativa do Tailwind 4 (múltiplos de 4px). Múltiplos "oficiais" do produto, para manter ritmo vertical consistente:

`4px` (gap ícone-label) · `8px` (padding de botão pequeno, gap avatar-nome) · `12px` (padding de item de lista) · `16px` (padding padrão de painel/card, gap entre grupos de mensagens de autores diferentes) · `24px` (padding de modal, gap entre seções de configurações) · `32px` (padding de tela cheia) · `48px`/`64px` (empty states centralizados).

Grid do shell (larguras fixas, não fluidas, em desktop):

| Coluna | Largura |
|---|---|
| Rail de comunidades | 72px fixo |
| Lista de canais | 240px fixo (colapsável) |
| Conteúdo | flexível, mínimo 480px |
| Painel de membros / thread | 280px fixo (colapsável, um de cada vez) |

### 5.7 Iconografia

Linha (outline, peso de traço consistente), não preenchida — combina com a densidade de informação da UI. Tamanhos: 16px (dentro de input/badge pequeno), 20px (padrão — itens de lista, botões secundários), 24px (ações primárias da barra de chamada: mudo, ensurdecer, sair, compartilhar tela). Biblioteca sugerida (não trava a implementação): Lucide — open-source, combina com Tailwind.

### 5.8 Raio de borda

`radius-sm` 6px (controles pequenos) · `radius-md` 9px (botões e listas) · `radius-lg` 14px (painéis e ícones de comunidade) · 16px (modais) · `radius-full` (avatar de usuário, dots de presença, pills).

### 5.9 Motion

| Token | Duração | Uso |
|---|---|---|
| `duration-fast` | 100ms | Hover, toggle, feedback de clique |
| `duration-base` | 180ms | Abrir/fechar painel lateral, modal, dropdown |
| `duration-slow` | 320ms | Transição de tela cheia (passos do onboarding) |

Easing: `ease-out` em entradas, `ease-in` em saídas. Pulse de "reconectando" / "fala ativa": loop contínuo ~1.2s, opacidade 0.5↔1.

**`prefers-reduced-motion` é respeitado globalmente.** Todo motion desta spec é decorativo — nenhuma informação existe *só* na animação —, então com movimento reduzido as transições viram corte seco (`duration` 0, e não quase zero: com 0.01ms a posição também transita, e popover, menu e tooltip piscavam no canto da janela antes de ir para o lugar) e os loops contínuos param num estado estável. Duas exceções que **não** podem simplesmente parar, porque §5.4 as define como "forma + movimento, nunca só cor": o pulse de `conn-reconnecting` vira um ícone de spinner estático acompanhado do rótulo textual ("Reconectando…"), e o anel de fala ativa vira anel sólido de espessura constante — a distinção contra o dot de presença passa a ser só a forma (anel em volta do avatar vs. dot no canto), que já basta.

### 5.10 Data, hora e números

Um app P2P não tem servidor pra normalizar isto — cada réplica carimba a mensagem com o relógio de quem escreveu, e quem lê está em outro fuso. Regras fechadas, para toda a spec:

| Contexto | Formato |
|---|---|
| Carimbo de mensagem (hoje) | `hoje 09:14` — 24h, sempre. O prefixo é o que a transcrição de §2 mostra, e é o que manda |
| Carimbo de mensagem (ontem) | `ontem 09:14` |
| Carimbo de mensagem (mesmo ano) | `12 mar 09:14` |
| Carimbo de mensagem (ano anterior) | `12 mar 2025 09:14` |
| Separador de dia na lista | `HOJE` · `ONTEM` · `QUINTA, 12 DE MARÇO` (`text-caption`, maiúsculas via CSS — a função devolve capitalização normal) |
| Tempo relativo (log de auditoria, "entrou em") | `há 2 dias`, `há 3 semanas` — nunca relativo além de ~1 ano, aí vira data absoluta |
| Contagem regressiva (timeout ativo) | `12min 30s` restantes, atualizando a cada segundo |
| Tamanho de arquivo | `1,24 GB` — vírgula decimal, base 1000, uma casa decimal |
| Contagem grande | `340 membros`; badge numérico trunca em `99+` (§6) |

**Fuso e locale:** tudo é renderizado no fuso e no locale **de quem lê** (`pt-BR` no v1, sem seletor de idioma — traduzir não está no escopo). O timestamp que viaja entre peers é absoluto (UTC), nunca texto já formatado — do contrário uma mensagem enviada às 23h em São Paulo apareceria "hoje" para um peer em Lisboa onde já é o dia seguinte. **Relógio de peer adiantado:** mensagem que chega com carimbo no futuro é exibida com o horário local de chegada e um tooltip discreto "O relógio de quem enviou está adiantado" — nunca uma mensagem "de amanhã" no topo da lista, e nunca reordenação silenciosa.

## 6. Biblioteca de componentes

Cada componente tem estados explícitos — nenhum é "estático" por padrão. Lista não-exaustiva de variações; a lógica de estado (qual state machine cada um usa) é detalhada nas specs de tela onde aparecem.

| Componente | Variações / estados obrigatórios |
|---|---|
| **Avatar** | Tamanhos P (24px) / M (32px) / G (80px, perfil). Camadas opcionais combináveis: dot de presença, anel de fala ativa (animado), badge de cargo. Fallback: iniciais sobre cor gerada a partir do ID do usuário. **Emenda de 2026-12-08 (U-36):** camada de base opcional **foto** (WebP quadrado, `object-cover`, mesma forma do avatar), pedida por id (`query.avatarImage`) e guardada num cache LRU do renderer; enquanto não chega, ou se não chegar, ficam as iniciais. Sem foto, a cor pode ser **livre** (fundo inline, tinta escura ou branca pelo maior contraste). **Emenda de 2026-12-24 (U-37):** a comunidade usa a mesma camada para a imagem dela, que vale no lugar do emoji. |
| **Botão** | Variantes: primário (`accent`), secundário (superfície elevada + borda), ghost (sem fundo), destrutivo (`feedback-danger`), ícone-only. Estados: default, hover, active, focus (anel `accent-readable`), disabled, loading (spinner substitui label). Altura é fixa por degrau (32/36/44px), então o rótulo **nunca quebra linha**: a segunda linha não caberia e transbordava por cima do padding, com o botão aparecendo sem respiro. Rótulo que não cabe é rótulo longo demais, ou fileira apertada demais. |
| **Input de texto / Textarea** | Estados: default, focus, erro (borda `feedback-danger` + mensagem abaixo), disabled. Textarea do composer cresce até um máximo (~40% da altura da viewport) antes de rolar. |
| **Select, Toggle, Slider, Checkbox, Radio** | Padrão de formulário; slider usado para volume de entrada/saída em Configurações. **Emenda de 2026-12-22:** o rótulo e a descrição do Toggle também o alternam. |
| **Seletor de cor** (emenda de 2026-12-08) | Amostras curadas primeiro (círculos de 28px, `aria-pressed`, anel `border-strong` na escolhida) e a amostra "Cor personalizada" por último (gradiente de matizes; com a cor livre escolhida, ela mesma). A personalizada abre **no lugar**, nunca em popover — o seletor vive em Configurações, que é modal, e um popover abriria atrás do scrim —, com área de saturação/brilho (arrastar, ou setas; `Shift` dá passo maior), faixa de matiz, campo hex (`#rgb`, `#rrggbb`; inválido ganha borda `feedback-danger` e não sai) e amostra do rascunho. Dois modos: **imediato**, em que a cor livre sai enquanto se arrasta (rascunho de cargo, cor de destaque local), e **com "Aplicar"**, quando cada mudança custa uma escrita no log (cor do avatar). Aviso opcional de contraste abaixo do painel: avisa, nunca recusa. |
| **Segmented control** | Grupo de rádio apresentado como botões colados, 2-3 opções curtas e mutuamente exclusivas visíveis de uma vez (nunca escondidas atrás de um select). Único uso desta spec: escolher Texto/Voz ao criar canal (§10, 3.4). Estados: opção ativa (`accent-muted-bg` + `text-primary`), inativa (`text-secondary`), foco (anel `border-strong`), grupo inteiro desabilitado. Navegação por setas ←/→, como todo grupo de rádio. |
| **Badge / Pill** | Contagem de não-lidas (numérica, trunca em "99+"), pill de cargo colorido, pill "AO VIVO" (canal de voz com gente dentro), pill "NOVO". |
| **Tooltip** | Aparece após 500ms de hover, texto curto, nunca a única fonte de uma informação crítica. **Emenda de 2026-12-22:** sem espaço no lado pedido, abre no oposto, nunca por cima do próprio gatilho; nos botões de cabeçalho abre para baixo, para não cobrir a `TitleBar`. De um botão ao vizinho, abre sem nova espera. |
| **Menu de contexto** | Acionado por botão direito ou botão "⋯" — em mensagem, membro, canal, comunidade. Itens variam por permissão (ver §10, Gestão de cargos e permissões / Moderação). **Emenda de 2026-12-10 (fatia de menus do plano de interface):** (1) **onde abre** — pelo botão direito ou long-press, no ponto do gesto, à direita e abaixo dele, virando para o outro lado do mesmo ponto quando não cabe e nunca saindo da janela; pelo "⋯", ancorado no botão; pela tecla Menu/Shift+F10, no canto do item focado. (2) **Teclado** — abre com o foco no primeiro item, ↑/↓ circulam, Home/End vão às pontas, Tab e Esc fecham e devolvem o foco a quem o tinha. O Esc fecha só o menu, nunca o painel ou a busca por baixo. (3) **Todo menu de contexto tem um gatilho visível ao foco** (§19.4): o "⋯" do item de canal e o "Desafixar" recebem Tab, e o cabeçalho de categoria ganha "⋯" com os mesmos itens do botão direito. (4) **"Copiar texto"** entra no menu da mensagem, logo antes de "Copiar link da mensagem": copia a seleção feita dentro da mensagem ("Copiar seleção") ou o conteúdo inteiro, e some quando a mensagem não tem texto. É leitura, e fica também com a escrita suspensa (2.1, item 3). (5) **Fora dos menus do produto**, o botão direito mostra o menu de edição do sistema: Recortar/Copiar/Colar/Selecionar tudo num campo de texto, Copiar sobre uma seleção, e nada no resto. **Emenda de 2026-12-23:** menu, popover e tooltip param abaixo da barra de título (28px): ela arrasta a janela mesmo com algo por cima, e o item que ficasse ali não recebia o clique. |
| **Dropdown menu** | Seleção de opção única (ex.: dispositivo de microfone em Configurações). |
| **Modal / Dialog** | Confirmação (ação destrutiva sempre passa por aqui) e formulário (criar comunidade, criar convite, criar cargo). Fecha com `Esc`, clique no scrim, ou botão explícito — nunca só clique-fora silencioso em formulários com dado não salvo (pede confirmação de descarte). **Emenda de 2026-12-22:** o clique no scrim não vale nos primeiros 500ms nem como segundo clique de um duplo clique — quem clicava duas vezes no botão via o modal abrir e fechar num piscar. **Emenda de 2026-12-22:** as ações do formulário ficam sempre à vista, e o conteúdo rola por baixo delas: em 800×600 o botão que decide caía fora do diálogo. A janela de Configurações (3.1 e 3.1b) mede 960×680 em toda aba, sem mudar de tamanho na troca. **Emenda de 2026-12-24:** um link do sistema (`uniduni://`) aberto sobre um formulário com alteração não fecha nada sozinho: a pergunta de descarte aparece com “O link que você abriu fecha esta janela.”, e o link segue ou espera conforme a resposta. |
| **Painel deslizante** | Membros, busca, thread, configurações — desliza da direita, `duration-base`, um de cada vez (abrir um fecha outro que estava aberto no mesmo slot). |
| **Toast** | Canto inferior direito, empilha até 3, some sozinho em 4s (exceto erro, que fica até dispensado manualmente). **Emenda de 2026-12-10:** com um compositor na tela, a pilha sobe para logo acima dele — continua no canto inferior direito, sem cobrir enviar e emoji. **Emenda de 2026-12-22:** com um modal aberto, a pilha é desenhada dentro dele, por cima do scrim. Fora, o aviso ficava borrado e sem clique. **Emenda de 2026-12-23:** com a grade da chamada aberta, a pilha fica acima dos controles, e não por cima de “Sair da chamada”. **Emenda de 2026-12-24:** com um modal aberto, a pilha fica no alto da janela, ao centro, logo abaixo da barra de título. Embaixo estão as ações do modal, e em 800×600 o aviso da recusa cobria o botão de tentar de novo. O prazo do aviso não recomeça quando um modal abre ou fecha; recomeça quando se para nele para ler. |
| **Tabs** | Usado em Configurações (Geral / Cargos / Moderação), no painel do canal (Fixados / Arquivos / Links — §9, 2.1.2) e nas sub-abas de moderação (3.3). |
| **Barra de progresso** | Upload/download de arquivo (determinística, %), saúde de árvore de multicast (indeterminística quando "reparando"). |
| **Dot de status** | Ver §5.4 — presença e saúde de conexão reaproveitam o mesmo componente base, cores diferentes, nunca no mesmo lugar da UI (não colidem visualmente). |
| **Skeleton loader** | Formato do conteúdo real (linhas de mensagem, círculos de avatar) — nunca spinner genérico de tela cheia depois do primeiro carregamento. |
| **Item de lista de canal** | Estados: default, hover, ativo (fundo `accent-muted-bg`), não-lido (texto mais claro + dot), com menção pendente (badge numérico `feedback-danger`), silenciado (ícone mudo, sem destaque de não-lido), canal de voz com gente dentro (uma linha por participante abaixo do nome: avatar + nome de exibição). **Emenda de 2026-12-01:** canal de voz com limite mostra "ocupação/limite" à direita ("3/10"), em `feedback-warning` quando chega ao limite — e pode passar dele ("12/10"), porque baixar o limite não tira ninguém. Quem está fora da chamada recebe do host só as cinco primeiras pessoas (`backend-v2.md` §17.6) e a contagem; acima de cinco, a lista termina em "e mais N pessoas" — antes ela mostrava cinco e calava o resto. |
| **Item de lista de membro** | Agrupado por cargo (maior hierarquia primeiro), com dot de presença; offline agrupados e colapsados por padrão. |
| **Barra de usuário** | Rodapé fixo da coluna da lista de canais, ao lado do rail (240 × 64px). Avatar + dot de presença, nome de exibição e presença por extenso à esquerda; à direita, mudo, ensurdecer e engrenagem (3.1). O bloco de identidade é clicável — abre o popover do próprio perfil (1.4) — e tem estado de hover próprio, distinto dos três ícones. Detalhada em §8, 1.1. |
| **Linha/bolha de mensagem** | Agrupa mensagens consecutivas do mesmo autor (sem repetir avatar/nome se <5min de intervalo). Hover revela barra de ações flutuante (reagir, responder, responder em thread, mais opções). Estados: enviando (opacidade reduzida), falha no envio (ícone de alerta + "tentar novamente"), pendente offline (ícone de relógio, ver fluxo B4), editada (label "(editado)"), destacada (ao chegar via link/busca, highlight breve). |
| **Tile de participante de voz/vídeo** | Avatar + anel de fala + ícones de estado (mudo/ensurdecido/câmera) sobrepostos no canto. |
| **Command palette (busca)** | Abre pelo botão Buscar na lista de canais ou com `Cmd/Ctrl+K`. Lista resultados agrupados por tipo (mensagens, canais, membros) conforme digita. |
| **Banner de status** | Full-width, topo da área de conteúdo, cores de `conn-*` — host offline, reconectando, etc. **O fundo é a cor do tom lavada a 15% sobre o que estiver atrás**, nunca uma superfície fixa mais escura que a área de conteúdo: uma faixa escura entre o header e a lista lê como buraco, como se o header tivesse sido cortado, e a severidade fica dependendo só do ponto de 8px. Não-modal, não bloqueia interação com o que já carregou. |
| **Painel da chamada** | No Desktop/Tablet, acima da barra de usuário, com o canal atual, sair, câmera e tela; no Mobile, barra fixa no rodapé da viewport com avatares dos participantes, mudo e sair. Vive enquanto a chamada existe, mesmo navegando outros canais e outras comunidades. Layout e conjunto de controles variam por breakpoint — detalhado em §9, 2.3.1. |
| **Card de anexo/arquivo** | Nome, tamanho, ícone por tipo, barra de progresso quando baixando, contagem de peers/seeders, estado "indisponível" (zero peers e host offline). **Emenda de 2026-12-23:** o nome comprido é cortado no meio, para a extensão ficar à vista, e as ações são botões; estados em §11, B8. |
| **Divisor de mensagens** | Linha "Novas mensagens" (ao reabrir canal com não-lidas) e separador de data (ao mudar o dia). |
| **Composer** | Textarea + toolbar (anexar, emoji, formatação) + botão enviar. Estado: vazio (placeholder "Conversar em #geral"), com texto, enviando anexo (barra de progresso inline), bloqueado (canal somente-leitura para o cargo atual — ver `#avisos`), fila offline (ver premissa 5). |

**Emenda de 2026-12-11 — o teclado nos componentes (§19.4).** **Tabs:** uma parada de Tab na lista inteira (a aba ativa); as setas da orientação andam e ativam, Home e End vão às pontas; nas Configurações a aba controla um `tabpanel` ligado a ela. No Mobile, só o clique troca para a tela do conteúdo — a seta só troca a aba. **Command palette:** o Tab dá a volta dentro do painel; antes saía para o canal atrás do scrim. **Painel deslizante:** ao abrir, o foco vai para o painel (a menos que algo dentro dele já o tenha), e ao fechar volta ao gatilho. **Menu:** ganha item de escolha única (`menuitemradio`, com a marca da escolhida) e divisor entre grupos.

**Emenda de 2026-12-23 — uma parada de Tab nas colunas da esquerda.** O rail e a lista de canais são uma parada cada um: o último item focado ou, sem ele, o ativo. ↑ e ↓, Home e End andam pelos itens (no rail, as conversas, as comunidades e o "+"; na lista, os cabeçalhos de categoria, os canais, quem está nas salas e "Nova categoria"), e os botões "+" e "⋯" de uma linha ficam a um Tab dela. Abrir outro item leva a parada com ele. Antes, quem usa o teclado passava por cada canal e cada "⋯" para chegar à conversa. A lista de conversas diretas segue a mesma regra: pedidos e conversas, na ordem da tela, são uma parada só, e as ações da linha (“⋯”; no pedido, Aceitar, Recusar e Bloquear) ficam a um Tab dela. Quando a linha com o foco sai do lugar, ele vai com a conversa (aceita ou bloqueada) ou fica com a linha que tomou o lugar (recusada ou esquecida). A lista de canais e a de membros fazem o mesmo quando um canal é excluído ou alguém muda de grupo.

**Emenda de 2026-12-23 — uma parada de Tab nas listas de mensagens.** No canal, na thread e na conversa direta, o Shift+Tab a partir do campo de escrever vai à última mensagem focada ou, sem ela, à mais nova. ↑ e ↓, Home e End andam entre as mensagens; a mais alta que a janela rola até o fim antes de passar à seguinte. Com o foco na mensagem, a barra de ações aparece, e o Tab entra nela. Pelo clique a barra não fica acesa: ela segue o ponteiro. Com Shift, Ctrl ou Alt as teclas continuam sendo da seleção de texto. Antes, chegar a uma mensagem antiga pelo teclado era passar por todas as ações de todas as mais novas.

**Emenda de 2026-12-24 — o foco com a caixa aberta.** Quando a linha de uma lista sai (banir, expulsar, excluir), o foco vai à linha que tomou o lugar, também se a ação veio do menu. Com o cartão ou a confirmação ainda aberto, o foco não vai para a linha atrás dele: só volta à lista quando a caixa fecha.

Breakpoints referenciados nas specs de tela abaixo (detalhados na íntegra em §16): **Desktop** ≥1280px · **Tablet** 640–1279px · **Mobile** <640px.

## 7. Especificação por tela — Camada 0 (entrada e identidade)

### 0.1 Onboarding / criar identidade local

**Objetivo:** gerar a identidade local (par de chaves, não exibido) e capturar nome de exibição + avatar antes de liberar qualquer outra tela.
O painel de entrada tem até 924px. A ilustração e a marca ficam à esquerda e o formulário à direita. O nome de exibição aceita de 2 a 32 caracteres, com contador e prévia das iniciais. A cor inicial é sorteada. A pessoa pode selecionar uma das oito amostras ou sortear outra. O mesmo seletor aparece na criação e na edição da comunidade. Foto e cor personalizada ficam em Minha conta (U-36). **Emenda de 2026-12-24 (U-37):** no da comunidade há também a imagem.

O botão Criar identidade fica disponível com um nome válido. A restauração usa o mesmo painel e exibe as orientações de backup antes da escolha do arquivo.

**Estados:** vazio (disabled) · preenchendo (válido) · erro (nome inválido — borda `feedback-danger` + texto abaixo do campo) · confirmando (loading) · sucesso (transição `duration-slow`).
**Feedback visual:** contador "12/32" muda de `text-tertiary` pra `feedback-warning` acima de 28 caracteres.
**Navegação:** tela inicial absoluta (rota `/` sem identidade); sem "voltar" — **emenda de 2026-12-08 (U-35):** salvo quando ela foi aberta por "Adicionar conta", e então há "Voltar para <conta>", que descarta a conta vazia; ao concluir vai para o Hub vazio (0.2) ou, se havia convite pendente (chegada via `/invite/:code` sem identidade), retoma o preview do convite (0.3) automaticamente.
Abaixo de 780px, o formulário ocupa uma única coluna de até 470px. A área de entrada permite rolagem vertical para acomodar avisos e erros.

**Emenda de 2026-12-22 — campo em branco não é erro.** Sair do nome vazio não marca nada. A tela abre com “É como as pessoas vão ver você. Não há cadastro nem senha: ela nasce e fica neste computador.”, a dica do nome é “Você pode mudar quando quiser.” e o rodapé avisa “Não existe “esqueci minha senha”. Se este computador falhar, só um backup traz sua identidade de volta. Faça o seu em Configurações, na aba Minha conta.” Na restauração, só a frase secreta errada marca o campo dela; as outras recusas aparecem acima do botão.

**Emenda de 2026-12-24:** numa conta adicionada, “Voltar para <conta>” fica desligado enquanto a identidade é criada, enquanto o aceite do cofre é gravado e depois de pronta. Voltar descarta a conta vazia, e ela poderia ter acabado de ganhar uma identidade.

### 0.2 Hub vazio

**Objetivo:** primeiro estado do shell quando `comunidades.length === 0` — orientar a única decisão possível (entrar ou criar).
A barra lateral mantém conversas e o botão + no topo. No rodapé, só o avatar com o indicador de presença. O avatar abre as configurações da conta. Ao passar o ponteiro ou focar pelo teclado, a dica mostra o nome e “Configurações de conta”. Durante uma chamada, aparecem também os controles de microfone e áudio.

O painel “Sua primeira comunidade” oferece “Criar comunidade” (0.4) e “Entrar com convite” (0.3). Abaixo de 640px, os botões ficam empilhados. O painel desaparece quando a primeira comunidade entra na lista.

### 0.3 Entrar via convite + preview

**Objetivo:** entrar numa comunidade a partir de link/código, sempre mostrando preview antes de confirmar — nunca entra "às cegas".
**Layout:** modal centralizado (~440px) sobre scrim; ou tela cheia quando chega via `/invite/:code` direto sem shell por trás (primeira comunidade).
**Estrutura em 2 passos:** Passo 1 (só se aberto pelo "+", não por link direto) — campo "Cole um link ou código de convite" + botão "Continuar". Passo 2 (preview, sempre visto antes de confirmar) — ícone e nome da comunidade, contagem de membros, nome de quem criou o convite, botão primário "Entrar em [nome]", botão secundário "Cancelar".
**Conteúdo mockado (preview bem-sucedido):** ícone "VC", "Vale do Código", "340 membros", "Convite de Rafael Mendes".
**Ações:** colar código, confirmar, cancelar.
**Interações:** validação ao colar/digitar (debounce ~400ms, skeleton no card de preview enquanto resolve).
**Estados:**
- Resolvendo (skeleton no lugar de ícone/nome/contagem).
- Sucesso (preview completo, botão habilitado).
- Código inválido/expirado (`feedback-danger`, "Este convite não é válido ou expirou").
- Convite revogado (mesmo tratamento textual do inválido — não diferenciar tecnicamente pro usuário).
- **Banido desta comunidade**: preview distinto — ícone acinzentado, "Você não pode entrar em Vale do Código" sem contagem de membros nem nome de quem convidou (não vaza informação da comunidade pra quem foi banido), botão único "Cancelar".
- Já é membro: "Você já está em Vale do Código", botão único "Ir para a comunidade".
- Entrando (loading no botão primário, ~800ms simulado).
**Feedback visual:** transição passo 1 → 2 é `duration-base` (slide/fade), não reload abrupto.
**Navegação:** acionável do Hub vazio, do "+" do rail, ou direto via `/invite/:code`. Ao confirmar, fecha/navega e abre 1.1 já na comunidade nova, no primeiro canal de texto da primeira categoria.
**Responsividade:** Mobile → modal vira tela cheia (sem scrim, sem cantos arredondados).

**Emenda de 2026-12-23 — toda recusa tem saída.** Convite inválido, expirado ou revogado oferece “Usar outro convite”; código malformado, “Voltar e corrigir”; sem alcançar quem hospeda, a tela mostra o código digitado e “Corrigir código”.

### 0.4 Criar comunidade / virar host

**Objetivo:** capturar os dados mínimos pra criar uma comunidade, deixando explícito que ela depende da máquina de Ana continuar rodando — a decisão de produto mais importante desta tela.
**Layout:** modal centralizado (~480px).
**Estrutura:** título `heading-2` "Criar comunidade"; campo "Nome da comunidade" (obrigatório, 2-40 caracteres); seletor de ícone (mesma lógica cor+iniciais do avatar de identidade); campo opcional "Descrição" (até 120 caracteres); **emenda de 2026-12-24 (U-37):** no seletor de ícone, "Escolher imagem"; **aviso permanente e não-dispensável** (não é toast que some) abaixo do formulário: "Esta comunidade fica hospedada neste computador. Se ele ficar offline, outras pessoas não conseguem enviar novas mensagens até você voltar." com ícone `conn-degraded`; botão primário "Criar e virar host".
**Ações:** preencher nome/ícone/descrição, confirmar.
**Interações:** validação inline igual à 0.1 (contador de caracteres; "duplicado" aqui significa mesmo nome de outra comunidade que Ana já participa, só pra evitar confusão visual no rail — não é unicidade global, que não existe em P2P).
**Estados:** preenchendo · erro de validação · criando (loading ~600ms) · sucesso.
**Feedback visual:** toast de sucesso ao concluir — "Vale do Código criada — você é o host" (exemplo com o nome digitado).
**Navegação:** acionável do Hub vazio ou do "+" persistente no rail. Ao concluir, navega pra 1.1 já na comunidade nova, pré-populada com categoria "GERAL" e canal `#geral` (nunca uma comunidade sem nenhum canal).
**Responsividade:** modal → tela cheia em Mobile, mesma regra da 0.3.

## 8. Especificação por tela — Camada 1 (estrutura)

### 1.1 Shell principal

**Objetivo:** chrome persistente que hospeda toda a navegação pós-identidade.
**Layout (Desktop, esquerda→direita):** rail de comunidades (72px) · lista de canais (240px) · área de conteúdo (flexível) · painel de membros/thread (280px, um de cada vez, fechado por padrão). Painel da chamada logo acima da barra de usuário quando há voz ativa, ambos no rodapé da coluna da esquerda.
**Componentes:** praticamente toda a biblioteca (§6) aparece aqui em algum estado.
**Hierarquia visual:** rail em `surface-app` (mais escuro) → lista de canais `surface-sidebar` → conteúdo `surface-primary` (mais claro) → painéis flutuantes `surface-elevated`. Comunidade ativa no rail tem barra vertical `accent-default` de 4px à esquerda do ícone; ícone muda de circular pra `radius-lg` quando ativo/hover (convenção do gênero: só o ativo "quadra").
**Conteúdo do rail (topo→base):** ícones das comunidades de Ana na ordem do dataset (§2) — Vale do Código, Clã Noturno, Ateliê Aberto —, separador, botão "+" (criar/entrar) e espaço flexível. O avatar de Ana ficava aqui no rodapé e era a porta de 3.1; quem faz os dois papéis agora é a **barra de usuário** (abaixo), no rodapé da lista de canais — o avatar sozinho não dizia nome nem presença, e duas portas para a mesma tela na mesma coluna seriam ruído.
**Conteúdo da lista de canais:** nome da comunidade ativa no topo (clicável → painel de membros), categorias colapsáveis (ver dataset §2 pra Vale do Código), canal de voz lista os participantes ativos abaixo do nome, um por linha (avatar + nome de exibição — a tira de avatares nus dizia quantos estavam na sala, não quem); clicar numa dessas linhas abre o popover de perfil (1.4), como em qualquer outro lugar onde uma pessoa é exibida. Para quem tem `gerenciar canais`, mais três afordâncias discretas (especificadas em §10, 3.4): "+" no cabeçalho da lista, "+" no header de cada categoria e "+ Nova categoria" no fim da lista.
**Barra de usuário (rodapé da lista de canais):** faixa de 64px na largura da lista (240px), em `surface-sidebar`, a cor dela, com `border-subtle` no topo. À esquerda, avatar M com dot de presença, nome de exibição (`text-body-emphasis`) e a presença por extenso embaixo (`text-meta`, `text-tertiary`) — o bloco inteiro é um alvo clicável, com hover próprio, e abre o popover do **próprio** perfil (1.4), onde já moram trocar presença, editar apelido e o caminho para 3.1. À direita, três botões de 28px com 6px entre eles: **mudo**, **ensurdecer** e **engrenagem** (abre 3.1 direto, para quem quer as configurações e não o perfil). O estado ligado de mudo/ensurdecer é vermelho **e** troca o ícone para a versão cortada — cor nunca é pista única (§5.4). Sem identidade (antes de 0.1) a barra não existe; sem comunidade ativa (Hub vazio) ela existe, mas o bloco de identidade não abre popover, porque apelido e cargos são por comunidade (§2, Member) e não há nenhuma. **Emenda de 2026-12-08 (U-35):** o popover do próprio perfil ganha "Trocar de conta", que abre 3.1 na seção de contas; sem comunidade ativa, o bloco de identidade abre essa seção direto. A barra não ganha ícone novo.

Os ícones de áudio silenciado ficam sobre o fundo da barra. O fundo vermelho aparece ao passar o ponteiro ou pressionar o botão. No Mobile, cada alvo de 44px inclui 3px transparentes de cada lado. Isso mantém os 6px entre os fundos e deixa mais espaço para o nome e a presença.

**Microfone e ensurdecer** guardam a preferência neste computador. Quem fecha o microfone entra na próxima chamada com ele fechado, inclusive em conversas diretas. A trilha já nasce com essa escolha antes de haver conexão. Durante a chamada, o botão reflete também a restrição de fala do canal. No karaokê, a dica indica quando é preciso esperar a vez. Ensurdecer fecha o microfone e interrompe o som das vozes, das telas e dos avisos de entrada e saída. Voltar a ouvir respeita o estado anterior do microfone. Com “Apertar para falar”, ele só abre com a tecla pressionada.

**Ações:** trocar comunidade, trocar canal, colapsar/expandir categoria, abrir busca, abrir configurações, abrir painel de membros, entrar/sair de voz, e — com `gerenciar canais` — criar/editar/excluir canal e categoria (3.4).
**Interações:** hover no ícone de comunidade mostra tooltip com o nome; clique em canal de voz entra direto sem confirmação (sair pode ter aviso — ver flow C11); botão direito num canal ou no header de uma categoria abre o menu de contexto de 3.4 (só com permissão). Reordenar canal/categoria por drag-and-drop fica **fora do v1** (não mencionado no CLAUDE.md — ordem é fixa por ordem de criação).

**Emenda de 2026-12-11 — arrastar canais.** Quem tem `gerenciar canais` arrasta o canal na lista, com o host conectado (a op é síncrona, 3.4). O arrasto começa quando o mouse anda 4px com o botão pressionado sobre a linha — o clique continua abrindo o canal. A linha levanta (§17) e um traço de 2px em `accent` marca onde ela vai cair, na mesma categoria ou em outra; soltar sobre o cabeçalho de uma categoria aberta põe o canal no topo dela, e sobre uma recolhida, no fim. Perto das bordas a lista rola sozinha; `Esc` cancela. Soltar manda **um** `channel.move` (`backend-v2.md` §15.4), e nada troca de lugar antes de o núcleo aceitar (confirma-depois-desenha, A25/U-02): até a resposta o traço fica onde foi solto e a linha é anunciada "movendo"; a recusa vira toast de erro com o motivo. No toque o long-press continua sendo o menu, porque arrastar com o dedo é rolar a lista. O caminho sem arrasto (§19.4) está no menu do canal (3.4). Categorias continuam na ordem de criação (Apêndice A).

**Emenda de 2026-12-11 — arrastar categorias.** O cabeçalho da categoria arrasta do mesmo jeito, com as mesmas condições, e leva os canais junto: o traço marca a fresta entre duas categorias, e soltar manda **um** `category.move` (`backend-v2.md` §7.4.2, §15.4). A op é nova: um host num binário anterior a recusa ("O host desta comunidade ainda usa uma versão anterior do Uniduni"), e quem ainda está num binário anterior passa a só ler a comunidade, com o aviso de atualizar (§9 2.1), a partir da primeira categoria movida. No menu da categoria (3.4), "Mover para cima" e "Mover para baixo" são o caminho sem arrasto. O canal arrastado nunca cai entre duas categorias: a fresta entre elas, para um canal, é o fim da de cima ou o topo da de baixo, pelo alvo mais perto.
**Estados:** comunidade com host offline → ícone com opacidade 60% + dot `conn-offline` sobreposto; comunidade/canal ativo vs. inativo; canal não-lido (negrito + dot) vs. lido; categoria colapsada/expandida (lembrado por comunidade, client-side).
**Não-lidas no rail** (sem isso, não-lida e menção só existem dentro da comunidade que já está aberta — e a premissa 7 põe as duas no v1): ícone de comunidade com qualquer canal não-lido ganha um **traço branco curto** à esquerda, mais curto que a barra `accent-default` de 4px do estado ativo (mesma gramática do gênero: comprimento = ativo > não-lido > nada); comunidade com **menção pendente** ganha badge numérico `feedback-danger` no canto inferior direito do ícone, truncando em "99+" (§6). Canal silenciado (1.1.1) não conta pro traço de não-lida, mas **menção direta continua contando** — silenciar reduz ruído, não esconde alguém te chamando pelo nome. Comunidade inteira silenciada em 3.1 (Notificações → "Nada") não mostra nem traço nem badge.
**Feedback visual:** troca de canal tem fade rápido (`duration-fast`) pra evitar flash vazio.
**Navegação:** ponto central — quase tudo nesta spec é alcançável a partir daqui.
**Responsividade:** **Desktop** 4 colunas completas. **Tablet** painel de membros/thread vira overlay flutuante (não ocupa coluna fixa), acionado por botão no cabeçalho do canal. **Mobile** uma coluna por vez, navegação sequencial rail → lista de canais → conteúdo com botão "voltar" (comportamento completo em §16).

**Emenda de 2026-12-11 (fatia de shell do plano de interface) — o ícone do rail, o canal de voz sem host e o microfone que caiu.**

1. **Menu do ícone da comunidade** (botão direito ou long-press), na ordem de §15: "Marcar como lida" (só com não-lida ou menção; é o `channel.markRead` de §9 2.1 em cada canal com não-lida ou menção, silenciado incluído, porque a menção dele conta no badge) · divisor · "Notificar todas as mensagens", "Notificar só menções" e "Não notificar" — o nível por comunidade de 3.1, como escolha única com a marcada à vista; o grupo some com as notificações desligadas em 3.1, onde o nível não faz nada · divisor · "Convidar pessoas" (com `create_invite`; abre 3.1b já no formulário de convite) · "Configurações da comunidade" · divisor · "Sair da comunidade", com o modal de 3.1b. Quem hospeda não vê "Sair": host encerra, e encerrar fica em 3.1b com a dupla confirmação. A comunidade histórica (U-17) fica só com "Configurações". A permissão de convidar é a do último roster conhecido da comunidade; 3.1b confere de novo ao abrir. Antes o menu tinha só "Configurações", e sair estava a três passos.
2. **O nome acessível do ícone diz o que o desenho diz:** o nome, o estado ("encerrada", "somente leitura" ou "host offline") e as menções pendentes ou "mensagens não lidas". O ponto e o traço eram `aria-hidden`, e o badge ficava fora do botão — no Tab pelo rail, ouvia-se só o nome. O badge passa a `aria-hidden`, para a contagem não ser dita duas vezes.
3. **Canal de voz sem host.** Voz precisa do host de pé (§11, B4). O canal de voz fica visível e desligado (`aria-disabled`), com o motivo no tooltip e no nome acessível: "Voz precisa do host conectado", "Voz indisponível: este aplicativo e o de quem hospeda usam versões diferentes" ou "Voz indisponível até a escolha da cópia que fica". Antes o clique virava um toast de erro. Quem já está na chamada continua podendo trazer a grade de volta. **Emenda de 2026-12-11 (`backend-v2.md` §9.6):** a sala em que a pessoa não tem `voice_speak` — negada por uma permissão do canal ou da categoria — fica desligada do mesmo jeito, com o motivo "Você não pode entrar nesta sala". O host recusaria a entrada; a linha continua visível, porque o canal não é oculto (Apêndice A).
4. **Microfone que caiu.** O aviso da grade (2.3) aparece também no painel recolhido (2.3.1), com "Escolher microfone", e o botão de microfone da barra de usuário ganha um ponto de aviso no canto, com o motivo no rótulo — com a grade recolhida, a pessoa falava para ninguém sem saber.

**Emenda de 2026-12-23 — a coluna da esquerda diz como cada comunidade está.**

1. **A linha sob o nome da comunidade** sempre diz algo, e o ícone do rail diz o mesmo no nome acessível e no tooltip: “Host online”, “Você é o host”, “Conectando…”, “Reconectando…”, “Host offline”, “Versões diferentes”, “Cópias divergentes”, “Encerrada” e “Somente leitura”. Antes só o primeiro existia, e nos outros casos a linha sumia. O ponto do rail acompanha, com a cor de §12.
2. **A sala em que estou** aparece no verde de "ao vivo", e cada pessoa dela mostra se fala, se está muda e se transmite, sem abrir a grade.
3. **Categoria recolhida** soma o que esconde: o traço de não lida, ou o número de menções.
4. **Rail que não cabe na janela.** Só as comunidades rolam; conversas e "+" ficam no lugar. Uma menção fora da vista ganha um atalho na borda, que rola até ela.
5. **Comunidade sem canal de texto** diz por quê na área de conteúdo: “Só canais de voz por aqui”, “Nenhum canal ainda”, “Buscando os canais…” ou “Os canais ainda não chegaram”.
6. **Nome cortado** (comunidade, canal, categoria, cargo, pessoa) mostra o inteiro no tooltip, e só quando está cortado.

**Emenda de 2026-12-24 — a moldura da janela.** A barra de título e o rail são uma peça só, em `surface-app` e sem linha entre os dois; a lista, o conteúdo e o painel lateral ficam encaixados nela, e a lista tem o canto de cima arredondado (`radius-lg`).

1. **Barra de título** de 28px, com a marca e o nome pequenos no canto esquerdo, alinhados aos ícones do rail: arrasta a janela, o duplo clique maximiza ou restaura, e à direita ficam minimizar, maximizar e fechar.
2. **O rail** desce a janela inteira. O escudo de "sem o cofre do sistema" (3.1) fica no pé dele.
3. **A barra de usuário** e o painel da chamada (2.3.1) são o rodapé da lista, e não da moldura: 240px, em `surface-sidebar`, a cor da lista, com uma linha `border-subtle` em cima de cada um. O nome que não cabe aparece inteiro no tooltip. No Hub vazio (0.2), o avatar no pé do rail dá acesso às configurações da conta.
4. **O perfil permanece no rodapé** com microfone, ensurdecer e configurações, tanto na grade aberta quanto com a chamada recolhida. Abaixo de 640px, com a grade aberta, o avatar e os três controles ficam em coluna no pé do rail.
5. **A barra da chamada** ocupa a última linha da grade em `surface-primary`. Seus 64px de altura alinham a borda superior ao rodapé da lista. As ações da fila ficam no cabeçalho do karaokê. A seta da música abre um painel flutuante, sem mover a grade.
6. **O destaque da lista** é do que está na tela. Com a grade aberta, a sala fica no verde de "ao vivo" com contorno, e o canal de texto que continua atrás perde o dele até a grade recolher.
7. **Gravar** é um círculo com o miolo cheio; gravando, um quadrado em vermelho.
8. **No Mobile**, modais e telas cheias começam abaixo da barra de título, que cobria o alto do cabeçalho deles.

#### 1.1.1 Menu de contexto do canal (todos os membros)

**Objetivo:** dar ação às duas propriedades de canal que o dataset §2 já exibe mas que nenhuma tela produzia — silenciado (`#ajuda-backend` nasce assim) e não-lido. Este menu é de **todo membro**, sem permissão nenhuma; os itens de gestão (§10, 3.4) se somam a ele para quem tem `gerenciar canais`, na mesma ordem de §15 (conteúdo primeiro, destrutivo por último, separados por divisor).

**Layout:** menu de contexto padrão (§6), acionado por botão direito, pelo "⋯" que aparece no hover do item, ou long-press em Mobile.

**Itens, nesta ordem:**
- **Marcar como lido** — some quando o canal já está lido. Zera contador e menções e move o divisor "Novas mensagens" (§6) para o fim; não navega pro canal.
- **Silenciar canal** / **Reativar notificações** — alterna `silenciado` (§2). Silenciado, o item de canal perde o destaque de não-lida e ganha o ícone de mudo (§6, item de lista de canal), mas **menções diretas continuam gerando badge** — a mesma regra do rail em 1.1.
- **Copiar link do canal** — só aparece pra canal de texto; produz um link `/m/:code` apontando pra primeira mensagem não lida (§4). Sem mensagem nenhuma no canal, o item some. **Emenda de 2026-11-30 (B77):** o link é o de mensagem de §4 emendado (`uniduni://m/<MSGREF>`). A primeira não lida é achada por `firstUnreadSeq` — a âncora do divisor —, não pela posição na página, que errava o alvo com a não lida fora da janela de 50; mensagem apagada e bolha ainda não observada não são alvo, e sem alvo com link o item some.
- Divisor + itens de 3.4, quando houver permissão.

**Ações equivalentes fora do menu** (§19.4 exige caminho não-dependente de hover/botão direito): "Marcar como lido" também acontece por `Shift+clique` no canal e por `Esc` com o canal aberto e rolado até o fim; silenciar também está no cabeçalho do canal (2.1), no ícone de sino ao lado da busca.

**Estados:** canal lido (sem "Marcar como lido") · canal silenciado (item invertido) · canal de voz (sem "Marcar como lido" nem "Copiar link" — voz não tem histórico) · comunidade inteira silenciada em 3.1 (o item de canal segue disponível e independente; o mais restritivo vence na hora de notificar).

**Escopo do silenciamento:** é preferência **local de quem lê**, não propriedade da comunidade — não vai pro log de auditoria, não aparece pra mais ninguém, e persiste por dispositivo junto das outras preferências de 3.1. Sem duração ("silenciar por 1 hora") no v1 (Apêndice A).

**Responsividade:** Mobile → long-press abre bottom sheet em vez de menu ancorado, mesma lista.

### 1.2 Painel de busca

**Objetivo:** encontrar mensagens/canais/membros, com dois escopos (inline no canal atual e global com filtros) no mesmo componente.
O botão Buscar da barra lateral e Ctrl+K abrem a busca da comunidade. A lupa do cabeçalho limita a busca inicial ao canal. Com o campo vazio e sem filtros, as setas percorrem os canais recentes e Enter abre o canal selecionado. O painel centralizado de 600px usa `surface-primary` com campo sobre `surface-elevated`.
**Estrutura:** campo com placeholder "Buscar em Vale do Código" (ou "Buscar em #geral" se aberto pelo ícone de busca do canal — escopo inicial = canal atual, expansível pra comunidade inteira); linha de filtros (chips: Autor, Canal, Data, Tipo — anexo/link/fixado; o operador explícito de canal tem precedência sobre o canal ativo, evitando restrição cruzada); resultados agrupados por tipo (Mensagens, Canais, Membros) conforme digita.
**Conteúdo mockado:** buscar "revisar" retorna a mensagem de Bianca Souza em `#geral` (dataset §2), trecho destacado, contexto (autor, canal, "hoje 09:41").
**Ações:** digitar, aplicar/remover filtro, clicar resultado (navega e destaca a mensagem), limpar, fechar (`Esc`).
**Interações:** navegação por teclado entre resultados (setas + Enter); debounce ~250ms.
**Estados:** vazio (mostra canais visitados recentemente) · digitando sem resultado (skeleton) · com resultados · sem resultados ("Nada encontrado para 'xyz'") · **resultado potencialmente incompleto** — comunidade com host offline (ex. Ateliê Aberto) mostra banner no topo dos resultados: "Buscando só no histórico salvo neste computador — Ateliê Aberto está offline".
**Navegação:** `Cmd/Ctrl+K` de qualquer lugar dentro de uma comunidade ativa; ícone de lupa no cabeçalho do canal.
**Responsividade:** Mobile → tela cheia em vez de overlay.

**Emenda de 2026-12-23 — a busca chega à mensagem e diz o que lhe falta.**

1. **Escolher uma mensagem antiga vai até ela.** Se ela está fora do trecho carregado, as páginas do canal vêm até lá, no máximo 500 mensagens além das já carregadas (§9 2.1, emenda de mesma data), e o canal abre com ela destacada. Voltar a digitar desiste. Canal de voz escolhido na busca entra na chamada.
2. **Quando começa.** Sem filtro, com uma palavra de duas letras; antes disso, a tela diz “Continue digitando”.
3. **Pessoas** são achadas pelo apelido, pelo nome e pelo identificador, que aparece no resultado.
4. **O aviso de lista incompleta diz o motivo.** Além do host offline, têm frase própria a comunidade encerrada ou de que se saiu, as versões diferentes, as cópias divergentes, a reconexão, o histórico ainda chegando e o escrito por uma versão mais nova.

### 1.3 Painel de membros

**Objetivo:** listar quem está na comunidade, agrupado por cargo, com presença.
**Layout:** coluna direita (280px) em Desktop; overlay em Tablet/Mobile.
**Estrutura:** grupos por cargo em ordem de hierarquia (Fundador → Moderador → Contribuidor → Membro), header `text-caption` com nome do cargo + contagem ("MODERADOR — 1"); offline agrupados no fim sob "OFFLINE — 307", **colapsado por padrão**. Linha: avatar + dot de presença, nome/apelido, ícone pequeno se em voz agora.
**Conteúdo mockado:** Rafael, Bianca, Diego, Ana, Fernanda + agregador offline (dataset §2).
**Ações:** clicar abre popover de perfil (1.4); **botão direito (ou long-press em Mobile) abre o menu de contexto de membro** — o mesmo de §6, já disponível na linha de participante de voz da lista de canais (1.1), e que §6 sempre previu "em membro" (emenda de 2026-09-06: o painel de membros é a superfície onde a lista de gente vive, e era a única que não tinha o gatilho); busca rápida no topo filtra por nome.
**Estados:** carregando (skeleton) · lista normal · grupo offline expandido/colapsado.
**Emenda de 2026-12-10 (`deltas-ux-v2.md` U-37).** O grupo "Offline — N" é a lista dos membros sem presença, recolhida por padrão; abre num clique e sozinha durante a busca. Dentro de cada grupo a ordem é a do nome mostrado (apelido, senão nome), com o identificador desempatando, e o membro com nome repetido (L-5) leva a marca de U-37 ao lado do nome.
**Navegação:** aberto pelo nome da comunidade no cabeçalho da lista de canais, ou ícone dedicado no cabeçalho do canal; fecha o painel de thread se aberto (mesmo slot, §6).
**Responsividade:** Tablet/Mobile → drawer deslizando da direita por cima do conteúdo.

**Emenda de 2026-12-23 — o teclado e a busca.** Ao abrir, o foco vai ao campo “Buscar membro”; vindo da busca, à pessoa escolhida. As setas vão do campo à lista e andam pelas pessoas e pelo grupo offline; Home e End vão às pontas. O campo acha por apelido, nome e identificador. Nome que não cabe aparece inteiro na dica.

### 1.4 Popover de perfil de membro

**Objetivo:** ver detalhes de um membro e agir sobre ele sem sair do contexto atual.
**Layout:** popover ancorado no elemento que disparou (avatar/nome), `surface-elevated`, ~320px.
**Estrutura:** avatar tamanho G + dot de presença; nome de exibição + apelido (se houver) + identificador; cargos como pills coloridas (§5.4); data de entrada ("Entrou em 12 mar 2026"); seção de ações condicionais à permissão de Ana (ver **Gestão de cargos e permissões**, §10).
**Conteúdo mockado:** popover de Diego Alves — pill verde "Contribuidor", "Entrou em 3 jan 2026", presença online.
**Ações condicionais:** "Atribuir cargo" (se Ana gerencia cargos), "Silenciar/Ensurdecer nesta chamada" (só se ambos em voz juntos), "Timeout", "Expulsar", "Banir" (só se cargo de Ana for hierarquicamente superior ao do alvo).
**Ações no próprio perfil** (substituem o bloco de moderação, que nunca aponta pra si mesma):
- **"Editar apelido nesta comunidade"** — abre um campo inline no próprio popover (não um modal): 1-32 caracteres, salva com `Enter`, limpa com o botão "Usar meu nome" que remove o apelido e volta a exibir o nome de identidade. Apelido é **por comunidade** (§2, Member) e definido pela própria pessoa (premissa 11): em Vale do Código Ana pode ser "Ana (design)" enquanto segue "Ana Torres" em Clã Noturno. Muda o nome dela na lista de membros (1.3), nas mensagens já enviadas (o nome é resolvido na renderização, não copiado na mensagem) e no autocomplete de menção (2.1.1).
- **"Definir presença"** — submenu com os quatro estados de §2/§5.4: Online, Ausente, Ocupado, Invisível. É o caminho rápido; o mesmo seletor existe em 3.1 → Minha conta. "Invisível" mostra Ana como offline pros outros, com aviso no próprio submenu de que ela continua recebendo tudo normalmente. **Emenda de 2026-12-01:** o aviso dos dois seletores passa a levar também o texto obrigatório de U-27 (`deltas-ux-v2.md`) — Invisível não esconde que o computador está conectado; ele faltava nos dois.
- **"Editar perfil"** — abre 3.1 na aba **Minha conta** (nome de exibição e cor do avatar, que são globais, ao contrário do apelido). É o destino que faltava a esta ação.
**Estados:** padrão · próprio perfil de Ana (bloco acima em vez de ações de moderação) · editando apelido (campo inline, contador, `Esc` cancela) · perfil de alguém banido (só alcançável via log de auditoria — mostra "Banido" no lugar do cargo, sem ações exceto "Ver no log").
**Emenda de 2026-12-10 — o nome do contato, numa linha.** Quando Ana deu um nome de contato à pessoa numa conversa direta (`deltas-ux-v2.md` U-33, emenda de 2026-09-13), o popover mostra, sob o identificador, "Nas suas conversas: <nome>". É o único lugar da comunidade em que ele aparece: o título continua o nome (ou apelido) que a pessoa usa ali, e mensagens, lista de membros e chamada não mudam.
**Emenda de 2026-12-10 — falar com a pessoa.** Fora do próprio perfil, o popover ganha um botão com a ação de conversa direta de `deltas-ux-v2.md` U-33 (emenda de 2026-12-10, "a conversa a partir da comunidade"), com o rótulo pelo estado da conversa ("Enviar pedido de conversa", "Enviar mensagem", "Ver pedido enviado"…). O mesmo item entra no menu de contexto de membro (1.3, §6), logo depois de "Ver perfil", e o botão direito no avatar ou no nome do autor de uma mensagem e no tile de participante da chamada abre esse menu no ponto do gesto.
**Navegação:** fecha ao clicar fora ou `Esc`; nunca navega pra "outra tela" — estritamente contextual. **Emenda de 2026-12-10:** a ação de conversa é a exceção, e é do próprio ato: falar com a pessoa é ir até a conversa. O popover fecha e o app troca para o destino de conversas — depois da confirmação, quando ela é um pedido.
**Responsividade:** Mobile → bottom sheet (desliza de baixo) em vez de popover ancorado.

**Emenda de 2026-12-23 — a mesma ordem no cartão e no menu.** Conversar, ajustar a chamada, moderar. O foco entra na primeira ação e volta a quem abriu o cartão. Com o host fora do ar, cargos, moderação e apelido ficam desligados no cartão, com o motivo escrito; no menu, o diálogo o diz. Cargos mudam um por vez, com indicador até a resposta. Onde não se escreve mais, essas ações somem.

**Emenda de 2026-12-23 — quem já não está na comunidade.** O nome continua nas mensagens, e o cartão também: “Esta pessoa não faz mais parte desta comunidade” ou “Esta pessoa foi banida desta comunidade” no lugar dos cargos e da data de entrada. As ações que restam são duas: abrir a conversa que já existe com ela e, com permissão, “Banir” (`backend-v2.md` R-28), porque quem sai antes de ser banido deixa as mensagens e volta com um convite. O diálogo diz então “{nome} não entra mais com esta identidade. As mensagens que enviou somem, mas voltam se você revogar o banimento.”

**Emenda de 2026-12-23 — em timeout, o cartão diz até quando.** Para quem pode ver a lista de timeouts, o cartão mostra “Em timeout até 22:40” (noutro dia, com a data), e “Aplicar timeout” dá lugar a “Remover timeout”, no cartão e no menu. Remover não pede confirmação (§15), e um aviso diz o resultado.

## 9. Especificação por tela — Camada 2 (conteúdo)

### 2.1 Canal de texto

**Foco ao escrever (29/12/2026).** Abrir ou selecionar novamente um canal de texto ou
uma conversa direta leva o cursor à caixa disponível. Abrir uma thread leva à caixa de
resposta dela. Enviar pelo botão devolve o foco imediatamente. Se um clique no fundo
deixou o teclado sem destino, digitar uma letra leva à caixa e preserva a primeira letra.
Uma busca, um diálogo, uma seleção de texto e a tecla configurada para falar têm prioridade.
Chegadas de mensagens e atualizações de presença não deslocam o foco.

**Objetivo:** ler e enviar mensagens, com recursos completos — markdown, menções, reações, resposta inline, threads, fixar, editar/deletar, anexos (escopo "completo, estilo Discord" confirmado com o usuário).
**Layout:** header do canal (nome, tópico, ícones: thread/fixados/busca/membros) + lista de mensagens (scroll cronológico, scroll-to-bottom ao entrar) + composer fixo na base.
**Hierarquia visual:** header em `surface-primary` com `border-subtle` na base; mensagens consecutivas do mesmo autor agrupadas (avatar/nome só na primeira, <5min de intervalo); hover revela barra de ações flutuante à direita da mensagem.
**Componentes:** divisor de mensagens (linha "Novas mensagens" / separador de data), linha de mensagem, composer, card de anexo, pill de menção (`accent-muted-bg` quando é `@ana`), reação (chip com emoji + contagem, destacado se Ana reagiu).
**Conteúdo mockado:** thread de `#geral` do dataset (§2) — Rafael, Diego (com edição), Bianca (fixada), Ana (resposta inline).
**Ações disponíveis:** enviar mensagem; anexar arquivo; formatar (negrito/itálico/código inline/bloco de código/link); mencionar `@membro`, `@cargo`, `@everyone` (se permitido); reagir com emoji; responder inline; responder em thread; fixar/desafixar (se permissão); editar mensagem própria; deletar mensagem própria ou, com permissão de moderação, de qualquer um; copiar link da mensagem; rolar histórico pra cima (infinite scroll); pular pra "primeira não lida".
**Interações:** hover em mensagem mostra toolbar (reagir, responder, responder em thread, "⋯"); digitar `@` abre autocomplete de membros/cargos filtrando por texto (comportamento detalhado em 2.1.1); contador "X está digitando…" no rodapé, acima do composer. **Hover num chip de reação** mostra tooltip com quem reagiu — até 6 nomes, depois "e mais N". **Emenda de 2026-09-05:** a fonte dos nomes é `query.reactors` (§15.6, `DR-47`), pedida quando o ponteiro ou o foco chega ao chip — **não** `Reaction.usuários[]`. O fio da lista de mensagens (§15.6.1) carrega só `{emoji, count, mine}`: quem mais reagiu não está nele, e o tooltip que lia aquela lista anunciava a reação sem nome nenhum sempre que ela era de outra pessoa. Enquanto a consulta não volta, o tooltip diz a contagem ("5 pessoas reagiram com 👍"), que é o que se sabe. Em Mobile, long-press no chip abre a mesma lista como bottom sheet. "Copiar link da mensagem" produz a rota `/m/:code` de §4 — e é o único lugar da spec que a gera (emenda de 2026-11-30, B77: produz `uniduni://m/<MSGREF>`, com o MSGREF que o núcleo dá à mensagem; a bolha ainda não observada não tem link, e a ação não aparece para ela).

**Emenda de 2026-09-05 — alvo fora do trecho carregado.** A lacuna: nem o deep link `/m/:code` nem o resultado de busca diziam o que fazer quando a mensagem apontada está fora da janela de 50 do canal (§23.3). Fica decidido: **navega-se ao canal e diz-se o que houve** — "Esta mensagem está fora do trecho carregado deste canal — role para cima para chegar nela". Não se busca a mensagem antiga só para destacá-la (seria paginar até ela sem a pessoa ter pedido), e não se cala: cair no canal certo sem destaque e sem aviso fazia o link parecer quebrado. Mensagem apagada continua com o desfecho próprio ("Esta mensagem não existe mais"; "não está disponível" desde a emenda de 2026-12-02 em §4), e comunidade da qual não se faz parte continua com o de §18 — nenhum dos dois vaza se a mensagem existe.
**Emenda de 2026-12-23 — ir até a mensagem é pedir as páginas dela.** A regra acima não paginava por falta de pedido, e escolher um resultado da busca, uma fixada, um arquivo, um link ou uma citação, ou abrir o link de uma mensagem, **é** o pedido. O canal traz as páginas anteriores até ela, no máximo dez, e a mostra com o destaque e o foco. Enquanto vêm, o lugar de onde se pediu diz que está indo (um indicador na linha; no link, o diálogo “Abrindo o link” continua), e fechá-lo ou pedir outra desiste. O aviso fica para a mensagem além desse limite: “A mensagem é antiga demais para abrir direto. Role para cima até chegar nela.” Vale um pedido por vez na tela inteira.
**Emenda de 2026-12-23 — a citação leva à mensagem, e quem saiu tem nome.** “respondendo a …” é um botão que vai à mensagem citada; a apagada, a oculta e a de dentro da thread continuam só texto. O trecho aparece sem os sinais do markdown. O autor que não está mais na lista de membros aparece com o nome que veio na mensagem (`author`, `backend-v2.md` §15.6.1), e não como "Membro desconhecido".
**Emenda de 2026-12-24 — o convite na mensagem.** Um link `uniduni://join/…` no canal, na thread ou na conversa direta ganha um cartão embaixo do texto: “Convite para uma comunidade”, “Você vê qual é antes de entrar.” e o botão “Entrar”, que abre a prévia de 0.3 por cima da conversa. Mensagem que é só o link mostra só o cartão; numa frase, o texto fica como foi escrito. No máximo três cartões por mensagem, e o convite repetido conta uma vez. O link do esquema antigo (`comunidadep2p://`) vale igual; o código solto, sem link, continua texto. O cartão não diz o nome da comunidade: perguntar antes do clique mostraria o IP de quem lê a quem a hospeda (`backend-v2.md` §15.6.1).
**Estados:** canal vazio ("Este é o início de #nome-do-canal") · carregando histórico (skeleton) · mensagem enviando (opacidade reduzida) · falha no envio (ícone de alerta + "Tentar novamente") · pendente offline (ícone de relógio — ver fluxo B4, premissa 5) · scroll fora do fim (botão flutuante "↓ Novas mensagens") · canal somente-leitura para o cargo atual (ex.: `#avisos` pra quem não é Moderador+ — composer substituído por aviso "Só moderadores podem postar aqui").
**Emenda de 2026-12-11 — o que vale é a permissão do canal (`backend-v2.md` §9.6).** O canal pode negar ou conceder, por cargo, nove das permissões de §10 3.2: enviar, anexar, reagir, mencionar @everyone, fixar, gerenciar mensagens, falar, silenciar outros e compartilhar tela. A tela lê o `myPermissions` do canal (§15.6) — já resolvido pelo núcleo para quem pergunta — e não mais a união dos cargos. Sem `send_messages` no canal, o composer sai e o aviso diz "Você não pode enviar mensagens neste canal" (o somente-leitura por cargo continua com a frase dele); sem `attach_files`, o botão de anexar some; sem `mention_everyone`, `@everyone` some do autocomplete; reagir, responder, fixar e apagar mensagem de outra pessoa seguem a mesma regra, e na voz silenciar outros, comandar a fila e compartilhar tela seguem a permissão da sala da chamada. Esconder segue §15: a ação é da permissão, não do momento. Canal que ainda não passou por `query.structure` usa a união dos cargos, como antes.
**Emenda de 2026-12-01 (B18) — a escrita cuja resposta se perdeu não é falha.** Se o núcleo reinicia com uma escrita de mensagem em voo (enviar, editar, apagar, fixar, reagir, abrir thread), ou se a resposta estoura o prazo, a tela não sabe ainda se a op entrou na fila — o núcleo a grava **antes** de responder. Até a fila dizer (backend-v2 §15.2, emenda B18), a mensagem segue **enviando** e o chip, a edição ou a fixação seguem desenhados, sem aviso. Se a fila disser que entrou, é pendente como qualquer outra; se disser que foi aceita, assenta; só se disser que **nunca entrou** aparece a falha — "Não foi possível enviar (o núcleo reiniciou antes de registrar)" na bolha, ou o aviso "Não foi possível reagir à mensagem (…)" nas demais —, e aí "Tentar novamente" envia de novo, porque não há o que reenviar. Antes, a falha saía na hora: a reação sumia e era entregue depois para todos menos quem reagiu, e o "Tentar novamente" do envio mandava uma segunda mensagem. Na conversa direta e nas escritas de estrutura, que não têm fila para responder, o aviso desses dois casos diz que a resposta se perdeu e pede para conferir antes de repetir — nunca que a ação não aconteceu.

**Emenda de 2026-12-01 (B65) — disco cheio na linha da mensagem.** O disco cheio de quem hospeda deixava a bolha "enviando" para sempre, e o envio recusado aqui mostrava o texto inglês do núcleo. Fica decidido:

1. **Pendente porque o host está sem espaço** — a última tentativa da fila voltou `E_STORAGE_FULL` (`backend-v2.md` §11.4, emenda B65): "Pendente — X está sem espaço em disco; será enviada quando houver espaço". Para quem hospeda, o disco é o daqui: "Pendente — o disco deste computador está cheio". A marca segue a fila: some quando a retentativa seguinte não a traz.
2. **Envio recusado aqui** — o disco não aceitou nem o enfileiramento: "Não foi possível enviar (sem espaço em disco neste computador)", com o "Tentar novamente" de sempre.
3. **Escrita imediata recusada** (estrutura, cargo, comunidade): "Faltou espaço em disco e a mudança não foi gravada." **Conversa direta**, que grava no core daqui (`backend-v2.md` §31.10): "A mensagem não foi escrita: faltou espaço em disco neste computador."
4. Nenhuma dessas frases traz número: a faixa de §12 diz o resto.
**Feedback visual:** mensagem que chega via link/busca recebe highlight breve (`accent-muted-bg`, ~1.5s, fade out); toast "Link copiado" ao copiar link de mensagem.
**Navegação:** abre painel de thread (2.2), busca escopada (1.2), aba de fixados (dentro do próprio header do canal, via tabs — ver §6).
**Responsividade:** **Mobile** composer permanece fixo na base mesmo com teclado virtual aberto (viewport ajustada); barra de ações da mensagem vira acionável só por long-press em vez de hover.

**Emenda de 2026-11-30 (B75) — mensagem apagada.** A lacuna: quem apagava a própria mensagem via a linha sumir, quem não apagou via uma linha com a nota de U-20 escrita como texto, e reabrir o app trocava uma coisa pela outra para a mesma pessoa. Fica decidido:

1. **A linha fica, marcada, para todo mundo.** Avatar, nome e carimbo como os de qualquer linha; no lugar do conteúdo, "Mensagem apagada" (em `text-tertiary`, itálico — o mesmo texto da conversa direta). O registro existe: respostas o citam e a thread que ele enraíza continua (2.2, regra 3).
2. **Sem anexo, sem reação, sem ação.** A linha apagada não tem barra de ações nem menu de contexto: o `fold` recusa toda escrita sobre ela (`E_MESSAGE_DELETED`, R-8), e o link dela tem desfecho próprio (§4, link de mensagem). Oferecer reagir, responder, fixar ou editar era oferecer uma recusa certa — e editar abria o editor com a nota de U-20 dentro.
3. **Quem apagou vê o mesmo, na hora.** A marca nasce do pedido; se o núcleo recusar, a linha volta ao que era com o aviso nomeado de §12, como toda escrita otimista.
4. **A citação diz "Mensagem apagada".** A resposta a uma mensagem apagada mostra o autor citado e "Mensagem apagada" no lugar do trecho (§15.6.1, emenda de 2026-11-30). A citação vem do `replyTo` projetado, o que também a faz aparecer quando a citada está fora do trecho carregado.

**Emenda de 2026-11-30 (B72) — aplicativo desatualizado para a comunidade.** `backend-v2.md` §7.2 regra 5 manda a UI dizer "seu cliente está desatualizado" e o núcleo recusar a escrita; nenhuma tela lia a marca, e o compositor ficava de pé com cada envio voltando recusado. Fica decidido:

1. **Faixa no canal**, `StatusBanner` em tom degradado, abaixo do cabeçalho de modo histórico: "Seu aplicativo está desatualizado para esta comunidade: parte dela foi escrita por uma versão mais nova do Uniduni e não pode ser lida aqui. Atualize para voltar a escrever."
2. **O compositor sai**, como no canal somente-leitura, e o aviso no lugar dele diz a causa: "Escrever aqui está suspenso até você atualizar o aplicativo". O aviso tem uma frase por causa — cargo ("Só moderadores podem postar aqui"), modo histórico ("Não dá mais para escrever nesta comunidade") e versão. Antes ele dizia "Só moderadores podem postar aqui" também numa comunidade encerrada ou de que a pessoa foi removida, onde ninguém posta.
3. **A thread e o menu da mensagem seguem o canal.** Com a escrita suspensa — por versão ou por modo histórico —, o composer da thread (2.2) sai junto, e o menu da mensagem fica só com "Copiar link da mensagem" (e "Copiar texto", que é leitura — emenda de 2026-12-10 em §6). Antes os dois só sabiam do cargo, e ofereciam responder, reagir, fixar, editar e apagar numa comunidade em que o núcleo recusa tudo isso.
4. **Sair continua possível** (`backend-v2.md` §7.2 regra 5 e §11.1, emendas de 2026-11-30), com o texto de U-29 para este caso.

**Emenda de 2026-12-01 (B82) — o relógio de quem hospeda.** `backend-v2.md` §11.4 manda a UI do host exibir "um aviso acionável" quando o relógio da máquina está atrás do último carimbo do log, e nem o aviso nem o alarme existiam. Fica decidido:

1. **Faixa no canal, só para quem hospeda**, `StatusBanner` em tom degradado, logo abaixo da faixa de aplicativo desatualizado: "O relógio deste computador está N atrás do último registro de X. A comunidade continua aceitando mensagens, carimbadas com o horário do último registro até o relógio alcançá-lo. Acerte a data e a hora do sistema." `N` é o atraso por extenso, na maior unidade inteira ("12 minutos", "3 horas", "1 dia").
2. **Acionável é dizer o que fazer.** A comunidade não para (é isso que §11.4 protege), então a faixa não oferece botão: a ação é do sistema operacional, e a frase a nomeia.
3. **Some sozinha** quando o relógio volta a andar à frente do log — o núcleo emite `core.clockSuspect` nas duas transições, e a lista de comunidades (`clockSkewMs`) é relida.

**Emenda de 2026-12-02 (B15) — o estado do host, a mensagem oculta e o horário marcado.** Três dados chegavam do núcleo e a tela os mostrava errado ou não os mostrava: o `HostStatus` de nove valores (`backend-v2.md` §15.6) caía em três, com toda abertura dizendo "Reconectando…" e o host em outra versão aparecendo como offline; a ocultação por ban (§18.2) valia só para quem modera; e `clockSkewed` (§6.7) era descartado. Fica decidido:

1. **Conectar não é reconectar.** `unknown` e `connecting` mostram "Conectando a {comunidade}…", no tom de `conn-reconnecting`; "Reconectando…" fica para `reconnecting`, que é perder o contato que existia. `ended` e `unauthorized` caem em offline e quem explica é o modo histórico (`endedAt`/`removedReason`); `forked` também, até ter produtor (B70).
2. **Host em outra versão** (`incompatible`, `backend-v2.md` §16.3, emenda de 2026-12-02). Faixa no canal, `StatusBanner` em tom degradado: "Este aplicativo e o de quem hospeda {comunidade} usam versões diferentes do Uniduni. Dá para ler o que já está aqui, mas não escrever, até as duas ficarem iguais." O compositor sai, com "Escrever aqui está suspenso até as versões ficarem iguais", e a thread e o menu da mensagem seguem a regra 3 da emenda de 2026-11-30 (B72). Aplicativo desatualizado tem precedência: com os dois, a faixa e o aviso são os dele. A recusa `E_VERSION_UNSUPPORTED` diz "Este aplicativo e esta comunidade estão em versões diferentes do Uniduni. Escrever aqui fica suspenso até elas ficarem iguais." — sem "Atualize", porque vale também quando é o host que está atrás. Os gatilhos de estrutura, cargo, convite e moderação ficam desligados como com o host offline (U-02/U-23), e a dica diz "só muda quando este aplicativo e o de quem hospeda estiverem na mesma versão"; a lista de canais diz "{comunidade}: a estrutura de canais só muda quando…". A faixa de busca parcial diz "Buscando só no histórico salvo neste computador — este aplicativo e o de quem hospeda usam versões diferentes". O aviso de voz diz "Voz indisponível: este aplicativo e o de quem hospeda {comunidade} usam versões diferentes". Em nenhum desses lugares a tela diz "offline": o host está conectado.
3. **Mensagem oculta.** A consulta já não devolve a oculta; a linha que sobra é a raiz de thread com resposta à mostra (`backend-v2.md` §18.2, emenda de 2026-12-02). Ela fica marcada como a apagada (emenda de 2026-11-30, B75): avatar, nome e carimbo, e no lugar do conteúdo "Mensagem oculta" (`text-tertiary`, itálico), com o detalhe "Quem escreveu foi banido desta comunidade. A mensagem volta se o ban for revogado." no `title`. Sem anexo, sem reação, sem barra de ações e sem menu. A citação de uma oculta mostra o autor e "Mensagem oculta" no lugar do trecho. Fixados, Arquivos e Links (2.1.2) não a listam. Ban e revogação chegam por `members.changed`, que relê o canal aberto e as threads já lidas da comunidade.
4. **Horário marcado.** Com `clockSkewed`, o carimbo da linha é a chegada ao host (`hostTs`), seguido de um chip "horário de chegada" em `conn-degraded` com o tooltip "Quem escreveu marcou {data e hora}. A mensagem pode ter esperado na fila até quem hospeda estar online, ou o relógio de quem escreveu estava errado." O texto não culpa o relógio: a mensagem que esperou na fila é marcada também, e é a causa comum. Marcado, nunca corrigido e nunca escondido — como na conversa direta (`backend-v2.md` §31.6, RD-5).

**Emenda de 2026-12-02 (B70) — a comunidade bifurcada.** `forked` passou a ter produtor (`backend-v2.md` §18.9, emenda de 2026-12-02) e deixa de cair em offline, como o item 1 da emenda anterior previa. Fica decidido:

1. **Faixa no canal**, com as duas ações. Para quem hospeda: "{comunidade} foi hospedada de dois computadores ao mesmo tempo" — "Esta identidade abriu a comunidade neste computador e em outro, e as duas cópias divergiram. O que já está aqui continua legível, mas ninguém escreve até você escolher qual computador fica com ela: neste, “Continuar hospedando aqui”; no outro, “Excluir esta cópia”." "Continuar hospedando aqui" pede confirmação: "Esta cópia passa a ser a da comunidade, e a escrita volta. Depois, exclua a cópia do outro computador. Quem ficou com a cópia de lá vai precisar de um convite novo para voltar." Para o membro: "As cópias de {comunidade} divergiram" — "Quem hospeda abriu esta comunidade em dois computadores ao mesmo tempo, e esta cópia não bate com a de outra pessoa. O que já está aqui continua legível; escrever fica suspenso. Quando quem hospeda tiver escolhido o computador que fica, use “Verificar de novo”: se este aviso voltar, esta cópia ficou para trás — exclua-a e peça um convite novo." "Verificar de novo" não pede confirmação, porque não apaga nem decide nada. "Excluir esta cópia" pede confirmação na tela e passa pelo diálogo nativo de `community.forget`.
2. **O compositor sai**, com "Escrever aqui está suspenso até a escolha da cópia que fica". A thread e o menu da mensagem seguem a regra 3 da emenda de 2026-11-30 (B72). Histórico e aplicativo desatualizado têm precedência; versão diferente vem depois.
3. **O resto, como com o host em outra versão.** Os gatilhos de estrutura, cargo, convite e moderação ficam desligados com a dica "só muda depois da escolha da cópia que fica"; a lista de canais diz "{comunidade}: a estrutura de canais só muda depois da escolha da cópia que fica"; a busca parcial diz "Buscando só no que esta cópia já tinha — as cópias desta comunidade divergiram e esperam uma escolha"; o aviso de voz diz "Voz indisponível: as cópias de {comunidade} divergiram e esperam uma escolha"; a saída (U-29) diz "Como as cópias desta comunidade divergiram, as outras pessoas podem só ver sua saída depois que quem hospeda escolher a cópia que fica." A recusa `E_COMMUNITY_FORKED` diz "As cópias desta comunidade divergiram. Escrever fica suspenso até quem hospeda escolher a cópia que fica."
4. **Conversa direta bifurcada** (`backend-v2.md` §31.13, emenda de 2026-12-02). A faixa diz "Esta conversa foi escrita deste computador e de outro com a mesma identidade, e a cópia daqui divergiu da que a outra pessoa tem. Aqui ela fica só para leitura: a conversa segue no computador cuja cópia bate com a dela." Some o "escolher qual ramo manter": não há escolha. O compositor fica visível e desabilitado, como já era, e "Esquecer conversa" continua no menu.
5. **`blocked`** não é produzido em v1 (`backend-v2.md` §14.5, emenda de 2026-12-02). Se chegar, a tela o trata como `stalled`.

**Emenda de 2026-12-10 (fatia de mensagens do plano de interface) — o canal que se lê inteiro, e as ações que existem de verdade.**

1. **Histórico.** A lista abre na página mais nova (50, §23.3) e, perto do topo, pede a anterior (`query.messages` com `cursor`, `direction:'before'`): é o "rolar histórico pra cima" das ações acima. Enquanto ela vem, três linhas de skeleton no topo; se falhar, "Não foi possível carregar as mensagens anteriores." com "Tentar de novo". O botão "Carregar mensagens anteriores" fica no topo enquanto houver histórico, para o teclado (§19.4) e para a página que não enche a tela. O que entrou por cima não move o que se lia. A releitura da página nova a cada evento não descarta o trecho carregado; `message.updated` de mensagem desse trecho a relê sozinha (`query.message`); o ban ou a revogação (`members.changed`) relê só a página nova, porque a ocultação de §18.2 não avisa mensagem a mensagem.
2. **Carregando e falha da primeira leitura.** Até a primeira página chegar, o skeleton de "carregando histórico"; se ela falhar, "Não foi possível carregar as mensagens de #canal." com "Tentar de novo". Antes, os dois casos mostravam "Ninguém enviou mensagem neste canal ainda".
3. **Lido.** O canal aberto, rolado até o fim e com a janela à vista e em foco chama `channel.markRead` (`backend-v2.md` §6.15: "`lastReadSeq` avança com o canal aberto e rolado até o fim, ou por `channel.markRead`"), e o mesmo fazem "Marcar como lido", `Shift+clique` e `Esc` no fim (§8 1.1). Antes, nenhum deles chegava ao núcleo, e a releitura seguinte trazia as não-lidas de volta. O divisor "Novas mensagens" fica onde a leitura parou **ao abrir** o canal (o corte congelado da conversa direta, U-33); a mensagem que chega enquanto se lê no fim é lida na hora, sem divisor.
4. **A mensagem que ainda não saiu.** A bolha que o log não projetou (enviando, pendente, falhou) não tem id que uma op conheça: reagir, responder, abrir thread, fixar, editar e deletar saem do menu dela, que fica com "Copiar texto". A própria **pendente** ou que **falhou** ganha "Descartar" — no menu ("Descartar mensagem", "Ela ainda não saiu daqui") e na linha de entrega, ao lado de "Tentar novamente" —, que é `message.cancelQueued` (`backend-v2.md` §11.7): sem modal, porque nada chegou ao registro. Enviando não se descarta (`E_ALREADY_SENT`). O motivo entre parênteses de "Não foi possível enviar (…)" e dos avisos de B18 é frase, nunca o código cru: as recusas de §20.2 e os descartes de §11.7 têm texto.
5. **Anexo (emenda de 2026-12-29).** O canal, a thread e a conversa direta aceitam um anexo por mensagem com legenda opcional. Se o campo ficar vazio ou contiver só espaços, a caixa envia “Imagem”, “Vídeo”, “Áudio”, “Documento” ou “Arquivo”, conforme o tipo. Os dois registros continuam exigindo um texto de 1 a 4.000 caracteres (`backend-v2.md` §8.6 e §31.7.5). O nome do arquivo aparece no cartão e fica fora do Markdown e das menções.
   - Com a prévia pronta, a conversa mostra só a imagem ou o primeiro quadro do vídeo e a eventual legenda. Uma legenda sem edição exatamente igual ao rótulo automático do tipo (“Imagem” ou “Vídeo”) fica oculta. O registro original continua disponível para edição e busca.
   - Clique na mídia para ampliar a imagem ou reproduzir o vídeo. O botão “⋯” aparece com o mouse, com foco pelo teclado ou em telas de toque. Ele reúne nome, tamanho, disponibilidade, abertura no sistema quando permitida e acesso à pasta. O clique direito e o toque longo também abrem esse menu. O cartão de arquivo continua disponível durante o download, na visualização manual e quando a prévia falha.
   - O clipe abre o diálogo do sistema (ADR A15). A escolha e a gravação não têm prazo. A faixa exibe nome, tamanho e “preparando…” com a opção “Cancelar anexo”. O envio espera o preparo. Quando termina, a faixa diz “pronto para enviar”. Em caso de recusa, ela mostra o motivo e “Fechar aviso”.
   - `Ctrl+V` com uma imagem de até 32 MiB cria uma miniatura no rascunho em memória. Remover a miniatura preserva o texto. Ao confirmar com `Enter` ou com o botão de envio, a caixa chama `file.stageImage` e aguarda o resultado antes de enviar. Colar texto, inclusive células de uma planilha com prévia, continua inserindo o texto. Arrastar arquivos ou colar outros tipos orienta a usar o clipe (B93).
6. **Teclado.** `↑` com o composer vazio abre em edição a última mensagem própria já projetada e não apagada; `Esc` no composer desfaz o "respondendo a"; "Responder" leva o foco ao campo.
7. **Seletor de emoji.** Abre do lado preferido (para baixo na mensagem, para cima no composer) e vira quando não cabe dentro do que rola — na última mensagem do canal ele abria cortado sob o composer.
8. **Uma caixa só (emenda de 2026-12-22).** Canal, thread e conversa direta usam a mesma caixa de escrever. `Ctrl+B`, `Ctrl+I` e `Ctrl+E` põem e tiram a marca. Quando ela tem menos de 400px, o texto ocupa a linha inteira e os botões descem. **Emenda de 2026-12-23:** o limite é 560px, e os botões de formatação aparecem em qualquer largura; antes sumiam nas janelas menores.
9. **Limite à vista (emenda de 2026-12-22).** A partir de 3.800 caracteres a caixa diz quantos restam; acima de 4.000, quantos passaram. O texto não é cortado e a mensagem não sai até caber. A edição segue a mesma regra.
10. **"Digitando…" (emenda de 2026-12-22)** não ocupa altura, então a lista não pula quando alguém começa a escrever. Até três pessoas, os nomes; acima disso, quantas são. Na thread ele não aparece.
11. **O começo e o fim da conversa (emenda de 2026-12-22).** Lido até o começo, o histórico abre com “Este é o início de #canal” e o tópico: a conversa curta, que encosta na base, parecia ter um buraco em cima. Fora do fim, o botão flutuante diz “Novas mensagens” quando há; sem novidade ele é só a seta (“Ir para o fim da conversa”), e só depois de uma tela inteira acima do fim. O foco vai com ele para o campo de escrever.
    **Emenda de 2026-12-24:** “Novas mensagens” só aparece por mensagem que chegou depois do que já se viu no fim. Página antiga que entra por cima, mensagem apagada e releitura da conversa direta não contam, e nenhuma delas tira a leitura do lugar.
12. **Muitas mensagens de uma vez (emenda de 2026-12-23).** Quando chegam mais do que cabe numa página, a nova não encosta no que estava na tela, e juntar as duas escondia, sem aviso, o que ficou no meio. A tela mostra um trecho só, sem buraco: quem está no fim passa ao novo, quem lê mais acima fica no seu até ir ao fim, e rolar para cima traz o que falta.
13. **O motivo entre parênteses (emenda de 2026-12-23)** de “Não foi possível enviar (…)” é só o que houve, a primeira frase da recusa (`backend-v2.md` §20.2). Mensagem que o núcleo descartou da fila (§11.7) sai como uma nova em “Tentar novamente”: o envelope antigo já não existe.
14. **↑ no campo vazio (emenda de 2026-12-23)** abre a edição da minha última mensagem que ainda dá para editar, no canal, na thread e na conversa direta. Com texto no campo, a seta é do texto.
    **Emenda de 2026-12-24:** só entre as mensagens que estão na tela; a que espera em “Novas mensagens” não abre. Enquanto a edição é gravada, o editor não muda nem fecha, e um segundo `Enter` não grava de novo.
15. **O canal excluído com mensagens na fila (emenda de 2026-12-23)** não deixa linha que diga por que elas não saíram. Quem diz é um aviso, uma vez: “2 mensagens não foram enviadas: #canal de Comunidade não existe mais”.

**Emenda de 2026-12-23 — em timeout, a tela diz até quando.** A caixa de escrever do canal e da thread dá lugar a “Você está em timeout até 22:40” (noutro dia, com a data) e, quando houver, ao motivo que quem aplicou escreveu. As ações que escrevem continuam à vista e desligadas, com essa mesma frase: é um estado que passa, e não falta de permissão (§15). Tudo volta sozinho quando o prazo vence, com o rascunho onde estava. Antes a caixa ficava aberta, e cada envio voltava recusado.

#### 2.1.1 Autocomplete de menção (@)

**Quando aparece:** ao digitar `@` no composer (canal de texto 2.1 ou composer de thread 2.2), seguido opcionalmente de texto de filtro.
**Layout:** dropdown ancorado imediatamente acima do composer (abre pra cima — o composer fica na base da tela), largura igual à do composer, `surface-elevated`, altura máxima ~6-8 linhas visíveis com scroll interno pra mais.
**Estrutura, agrupada em ordem fixa (nunca interleaved — a seção já indica o tipo, sem depender só de um ícone pequeno):**
- **`@everyone`** — linha única no topo, só aparece se Ana tiver a permissão `mention_everyone` nesta comunidade (some da lista pra quem não tem, nunca aparece desabilitado — mesma regra de ocultar-não-desabilitar do menu de contexto de moderação, §15). Ícone genérico de "todos" + "everyone" + secundário `text-tertiary` "Notifica todos os membros do canal".
- **Seção "CARGOS"** (header `text-caption`, só aparece se houver ao menos um cargo mencionável correspondente ao filtro): swatch circular 16px preenchido com a cor do cargo (`role-*`, §5.4) no lugar de avatar + nome do cargo em `text-body-emphasis` + secundário "N membros". Respeita o toggle "Mencionável" de cada cargo (§10, 3.2) — no dataset, todo cargo exceto o cargo base "Membro" é mencionável por padrão.
- **Seção "MEMBROS"** (header `text-caption`): avatar P (24px) com dot de presença + nome de exibição/apelido, colorido com a cor do cargo principal do membro (mesma convenção do nome do autor nas mensagens) + secundário `text-tertiary` com o nome do cargo principal. Ordenado online → ausente → offline, alfabético dentro de cada grupo de presença.
**Emenda de 2026-12-10 (`deltas-ux-v2.md` U-37):** o secundário do membro é "Cargo · identificador" ("Moderador · @k3f9-2mqa"), porque o cargo sozinho não separa duas pessoas com o mesmo nome e o mesmo cargo (L-5); dentro de cada grupo de presença, a ordem alfabética é a do nome mostrado (apelido, senão nome), com o identificador desempatando.
**Conteúdo mockado:** digitar `@bi` em Vale do Código retorna só "MEMBROS — Bianca Souza" (secundário "Moderador"). Digitar `@` sozinho (sem filtro) retorna a lista default: `@everyone` (Ana tem `mention_everyone` como Contribuidor) → CARGOS: Fundador, Moderador, Contribuidor → MEMBROS: Rafael, Diego, Bianca (online, nessa ordem), depois Fernanda (ausente).
**Ações:** navegar com ↑/↓ (wrap-around — do último volta pro primeiro), confirmar com `Enter` ou `Tab`, clicar numa linha com o mouse, fechar com `Esc` (mantém o `@` e o texto já digitado como texto comum, sem inserir menção) ou apagando o `@` com backspace.
**Interações:** mesmo padrão de navegação por teclado da busca (1.2) — setas movem a seleção, Enter confirma — com duas diferenças específicas de autocomplete inline: `Tab` funciona como atalho adicional equivalente a `Enter` (convenção padrão desse tipo de componente), e digitar espaço ou pontuação encerra o filtro e fecha o dropdown (na busca 1.2 o usuário continua digitando livremente). Sem debounce perceptível — filtro local sobre membros/cargos já carregados da comunidade, não é busca assíncrona.
**Estados:** lista default (só `@` digitado, sem filtro) · filtrando com resultados · filtrando sem resultados (linha única "Nenhum resultado para '@xyz'", compacta, sem ilustração — diferente do empty state de tela cheia) · linha selecionada (fundo `accent-muted-bg`, mesma convenção de item ativo usada em toda a spec).
**Feedback visual:** ao confirmar, a menção vira um token não-editável inline no composer (pill compacta — `accent-muted-bg` para cargo/everyone, cor do cargo do membro para pessoa); um único `Backspace` no token remove a menção inteira, não caractere por caractere — inclusive quando o cursor está depois do espaço que a confirmação insere.

**Emenda de 2026-09-05 — o que É menção no envio.** A lacuna: a spec não dizia o que acontece quando alguém digita `@Ana` ou `@everyone` à mão, sem confirmar no dropdown. Fica decidido:

1. **Só menção confirmada notifica.** O `mentions` da op (§15.4 `message.send`) leva exclusivamente os ids escolhidos no autocomplete. Texto digitado à mão é texto — não há adivinhação de quem é "@Ana" quando existem duas Anas, e o `fold` não aceitaria um palpite como dado. O feedback já é visível dos dois lados: o espelho do composer só destaca o que foi confirmado, e a mensagem enviada só vira pill o que está em `mentions`.
2. **Confirmada é a palavra inteira.** Um token vale como menção onde ele é a palavra completa: escolher `@Dan` e seguir digitando até `@Danilo` **não** manda o id do Dan. O casamento por "o texto contém o token" notificava quem a mensagem não menciona.
3. **Homônimos são pessoas distintas.** Duas pessoas com o mesmo nome de exibição produzem o mesmo token. Cada confirmação é uma entrada própria, e o envio casa **por ocorrência**: duas confirmações levam os dois ids só se o token aparecer duas vezes no texto. Antes, a segunda escolha apagava a primeira e uma das duas pessoas não era notificada.
4. **O `Esc` vale para a mensagem em que foi dado.** Enviar limpa a memória do `@` dispensado; um `@` na mesma posição da mensagem seguinte reabre o dropdown normalmente.
5. **A escolha inicial é a que alcança menos gente (emenda de 2026-12-22):** pessoa, depois cargo; `@everyone` só quando é o único resultado. Com ele no topo da lista e já marcado, `@` e `Enter` avisavam a comunidade inteira. O mouse só escolhe quando se move, e não por estar parado onde a lista abriu.
6. **A lista e o teclado (emenda de 2026-12-23):** o foco fica no campo, que anuncia a lista e a opção marcada a quem usa leitor de tela. Sair do campo a fecha.
**Navegação:** existe só dentro do composer (2.1 e 2.2); fecha automaticamente ao enviar a mensagem, apertar `Esc`, ou trocar de canal.
**Responsividade:** **Mobile** mesma lógica, dropdown ocupa até ~40% da altura da viewport, ancorado acima do teclado virtual — sem mudança estrutural.

#### 2.1.2 Painel do canal — Fixados / Arquivos / Links

**Objetivo:** dar destino ao ato de fixar e superfície ao acervo do canal. Até aqui a spec citava estas abas duas vezes (§9 2.1, "aba de fixados no header do canal"; §6, linha de Tabs) sem nunca defini-las — fixar uma mensagem não levava a lugar nenhum, e o `Attachment` de §2 só existia dentro da mensagem onde foi postado.

**Layout:** painel deslizante direito de 320px, **mesmo slot** de membros/busca/thread (§6) — abrir fecha o que estava ali. Tabs horizontais no topo: Fixados · Arquivos · Links.

**Estrutura — Fixados:** mensagens fixadas do canal, mais recente primeiro, cada uma como linha compacta (avatar P, autor, carimbo por §5.10, duas linhas de conteúdo truncadas). Clicar navega até ela no canal com o mesmo highlight de 1.2. Hover revela "Desafixar" para quem tem `pin_messages`.
**Estrutura — Arquivos:** todos os anexos do canal em cards compactos (§6, card de anexo), com nome, tamanho, quem enviou, data, e o estado de disponibilidade P2P que o card já define (peers, host, progresso). É a única tela onde o problema "arquivos ficam no host e se distribuem entre quem já baixou" (`CLAUDE.md:20-22`) aparece agregado em vez de mensagem a mensagem.
**Estrutura — Links:** URLs extraídas das mensagens do canal, com título do domínio, quem postou e data. Sem preview/unfurl (exigiria buscar a página — não existe servidor pra fazer isso por você, e fazer do cliente vazaria o IP de todo mundo pro site linkado; **decisão de privacidade, registrada no Apêndice A**).

**Conteúdo mockado:** Fixados → a mensagem de Bianca "@Ana Torres bora revisar a fila de moderação…" (única fixada no dataset §2). Arquivos → `aula-webrtc-completa.mp4`, 1,24 GB, de Rafael, 62%, "3 peers + host". Links → vazio, ilustrando o empty state.

**Ações:** trocar de aba, navegar até a mensagem de origem, desafixar (com permissão), baixar arquivo, copiar link.
**Estados:** cada aba tem empty state próprio, nomeando o que falta (§12) — "Nenhuma mensagem fixada neste canal" com dica "Fixe uma mensagem pelo menu dela", "Nenhum arquivo compartilhado aqui ainda", "Nenhum link compartilhado aqui ainda" · carregando (skeleton) · **host offline** → banner igual ao da busca (1.2): "Mostrando só o que está salvo neste computador" (premissa 6).
**Navegação:** ícone de alfinete no cabeçalho do canal (2.1), ao lado de busca e membros. Fecha com `Esc` ou reclique, respeitando a ordem de camadas (§18, popover/modal por cima primeiro).
**Responsividade:** Tablet → overlay flutuante; Mobile → tela cheia com "voltar" (§16).

**Emenda de 2026-12-23 — o painel lê o canal inteiro.** As abas saíam das mensagens carregadas: uma fixada de um mês atrás não existia, e a aba dizia que não havia nenhuma. Fica decidido:

1. **A fonte é a consulta** (`query.pinned`, `query.files` e `query.links`, `backend-v2.md` §15.6), da mais nova para trás em lotes de 25, com “Carregar mais”. O que muda no canal refaz a lista, e fixar ou desafixar aparece na hora. O teto de 8 links sai.
2. **Arquivos e links dizem de onde vieram:** quem enviou e quando, num botão que leva à mensagem. O card do arquivo é o da mensagem e baixa dali mesmo; o link tem “Copiar link”. “Buscar arquivo por nome” procura até mil arquivos para trás.
3. **Falhar não é estar vazio:** “Não foi possível carregar as mensagens fixadas.” (ou os arquivos, ou os links), com “Tentar de novo”; se já havia lista, ela fica, com “Não foi possível atualizar esta lista.”
4. “Desafixar” some onde não se escreve mais.

### 2.2 Painel de thread

**Objetivo:** sub-conversa aninhada a uma mensagem raiz, sem poluir o canal principal.
**Layout:** painel deslizante direito (mesmo slot que membros/busca — ver §6), 320px.
**Estrutura:** mensagem raiz fixada no topo (fundo levemente destacado de `surface-elevated`), respostas abaixo em ordem cronológica, composer de thread na base.
**Conteúdo mockado:** thread a partir de "@Ana Torres bora revisar a fila de moderação depois do almoço?" (Bianca), com a resposta de Ana já visível como primeira reply.
**Ações:** responder na thread, reagir, fechar painel.
**Emenda de 2026-12-10:** reagir não tinha caminho — as linhas da thread vinham sem barra de ações. A raiz e as respostas têm a barra e o menu da mensagem (§6, 2.1), sem "Responder" e sem "Responder em thread", que abririam uma thread dentro da thread.
**Estados:** vazio (“Escreva a primeira resposta”; emenda de 2026-12-23: era "Seja o primeiro a responder") · com respostas · não lida (badge no indicador "💬 N respostas" abaixo da mensagem raiz, no canal principal).
**Emenda de 2026-12-24:** sem a permissão de enviar mensagens no canal, a caixa de escrever não aparece na thread, como já não aparecia no canal.
**Navegação:** aberto por "Responder em thread" no menu de uma mensagem, ou clicando no indicador "💬 N respostas" já existente sob ela.
**Responsividade:** Mobile → tela cheia (substitui o canal, com botão "voltar").

**Emenda de 2026-09-05 — a âncora da thread e a reconciliação com o canal.** A lacuna: a página do canal traz a janela de 50 de §23.3 e `query.thread` traz a thread inteira; a spec não dizia como as duas se combinam quando elas discordam. Fica decidido:

1. **A raiz é dado, não dedução.** O indicador "💬 N respostas" ancora na `threads.root_message_id` respondida por `query.thread` (§15.6). Deduzi-la como o registro de menor `seq` da página estava errado: uma thread aberta há tempo tem a raiz **fora** da janela, e o palpite pendurava o indicador numa resposta — de onde ele nunca mais saía, porque a thread passava a constar como conhecida.
2. **A leitura da thread respeita o estado local.** O que `query.thread` devolve passa pelo mesmo recorte que a página do canal: resposta apagada nesta sessão não aparece no painel, e resposta editada aparece com o texto novo. Sem isso a thread contradizia a conversa — a mesma mensagem, apagada no canal e viva no painel. **Emenda de 2026-11-30 (B75):** "não aparece" passa a ser "aparece marcada", como no canal (2.1, emenda de 2026-11-30) — a regra continua sendo a de não contradizer a conversa, e a conversa agora mantém a linha.
3. **Raiz removida não perde as respostas.** `query.thread` continua respondendo a thread cuja raiz foi tombstonada; o que sai é o badge de não-lidas (`query.thread.unread` filtra `root_deleted`). O painel abre pela raiz tombstonada como abriria por qualquer outra: o registro existe, o conteúdo é o de U-20. **Emenda de 2026-11-30 (B75):** a raiz aparece como "Mensagem apagada" (2.1), não com a nota de U-20, que é do modal. E a thread de raiz apagada **não recebe resposta nova**: o `fold` recusa `message.send` com `threadId` de raiz tombstonada (R-8, §6.8). O painel troca o composer por "A mensagem que abriu esta thread foi apagada. As respostas continuam aqui, mas a thread não recebe novas." — antes ele oferecia um composer cujo envio era sempre recusado.

### 2.3 Canal de voz

**Controles da chamada (30/12/2026).** Nos canais comuns, a ordem é câmera, tela,
música, gravação e sair. No karaokê, música e gravação vêm antes de câmera e tela.
A navegação por teclado segue a mesma ordem. As ações dependem das permissões
e do suporte a gravação local.

A nota musical liga e desliga o envio do som do computador. A seta ao lado abre
os ajustes antes ou durante a transmissão. O volume vai de 0% a 300% e fica
salvo neste computador. O botão de restaurar volta ao nível capturado de 100%.
Ligar **Reverb** revela os destinos Voz, Música e Voz e música e o ajuste de
intensidade. Esc fecha o painel e devolve o foco à seta. Iniciar, interromper ou
perder a captura mantém o microfone no estado escolhido no perfil.

O tratamento de voz escolhido em Dispositivos se aplica ao microfone. Ao capturar o
som do sistema, o aplicativo pede dois canais a 48 kHz e desliga cancelamento de eco,
supressão de ruído e ganho automático nessa fonte.

**Captura no Linux.** Se a música e o som da tela ficarem baixos ao mesmo tempo,
confira o volume do monitor da saída padrão em `pavucontrol`, na aba **Dispositivos
de entrada**, ou use `pactl get-source-volume @DEFAULT_MONITOR@`. Esse nível afeta
todos os aplicativos que capturam a saída. Os controles do Uniduni ajustam apenas
o áudio da chamada.

Na grade expandida sem transmissão ou participante fixado, uma pessoa ocupa uma coluna. Duas ou quatro usam duas colunas. No desktop, três ou mais de quatro usam três colunas. Sem câmera, as linhas dividem a altura disponível e permitem rolagem quando necessário. O cabeçalho mostra a contagem e a borda destaca a fala ativa.

**Objetivo:** comunicação de voz em mesh P2P direto entre participantes (`CLAUDE.md:11`).
**Layout:** ao entrar, a área de conteúdo principal (se Ana estava olhando aquele canal) muda pra grade de participantes; se Ana estava em outro canal de texto, abre como overlay expandido a partir do painel da chamada (§4).
A grade reúne os participantes com avatar, anel de fala e ícones de estado. A barra inferior concentra as ações de mídia e o botão de sair. Os controles pessoais ficam no perfil (§8, 1.1).
**Conteúdo mockado:** `Sala de Estudos` com Rafael, Diego, Bianca conectados (dataset §2); Diego com anel de fala ativo no momento inicial da tela.
**Ações:** mutar/desmutar microfone, ensurdecer/desensurdecer, ativar câmera, compartilhar tela (abre 2.4), sair do canal, ajustar volume individual por participante (slider no popover de perfil, 1.4, quando aberto durante a chamada).
**Interações:** clicar num tile abre popover de perfil (1.4) com slider de volume adicional específico da chamada. O popover abre ao lado do clique (pelo teclado, a partir do centro do tile), e não ao lado do tile: sozinho na sala, ele ocupa a área toda e não sobra lado.
**Estados:** conectando (skeleton dos tiles + banner `conn-reconnecting` "Conectando…") · reconectando (o host perdeu a sessão — emenda de 2026-12-01 abaixo) · conectado normal · peer com problema pontual de conexão (ícone de sinal fraco só no tile dele, não afeta os demais) · mesh parcialmente degradado (um peer específico não conecta com Ana mas conecta com os outros — banner "Conexão instável com Diego Alves", `conn-degraded`) · saindo.

> **Emenda de 2026-08-26 (§91) — "Conectando…" é banner, e sozinho não é conectando.**
> Os três estados da chamada moram no mesmo lugar e falam a mesma língua: "Conectando…"
> era o único solto como parágrafo, sem ponto de cor nem o movimento que §5.4 pede de
> transitório, e lia como legenda em vez de estado. Passa a `StatusBanner` no tom
> `reconnecting`, ao lado de `conn-degraded` e `conn-failed`.
>
> E **entrar sozinho não é "conectando"**: não há par com quem conectar, que é a mesma
> leitura que a malha já fazia ao não armar o prazo de L-11 nesse caso. Quem entrava
> primeiro num canal ficava em "Conectando…" para sempre, com o próprio tile preso em
> esqueleto — nunca se via na grade da chamada em que já estava.

> **Emenda de 2026-12-01 (B48) — reconectando: o host perdeu a chamada, e ela volta sozinha.**
> Quando quem hospeda cai ou reinicia, a sessão da chamada morre no host (`backend-v2.md`
> §17.4, emenda de 2026-12-01). A chamada **não** acaba na tela: ela entra num quarto estado,
> *reconectando*, com o banner `conn-reconnecting` *"A conexão com quem hospeda caiu.
> Reconectando à chamada…"*, a grade reduzida a quem está voltando (esqueleto, como em
> conectando), câmera, tela e música desligadas. A volta é automática: tenta na hora e de novo
> quando o host volta a ficar online, sem clique. A frase não promete prazo — ninguém mediu
> quanto um host leva para voltar —, e quem não quiser esperar sai pelo botão de sempre. Uma
> recusa que nova tentativa não muda (canal excluído, sem permissão) encerra a espera no banner
> de falha, com o motivo.
>
> No canal em modo fila, quem tinha lugar na fila e voltou sem ele lê, no painel da fila, *"Você
> perdeu o seu lugar na fila quando a chamada caiu. Entre de novo para pedir a vez."*, em tom de
> aviso — não é erro de ninguém, é o que a queda levou (`backend-v2.md` §16.4). Era o "todos
> mudos" sem explicação: a fila morre com o host, e quem tinha a vez voltava mudo e sem saber
> por quê.
**Feedback visual:** anel de fala reflete quem está falando em tempo real (no mock, simula ciclando entre participantes).
**Navegação:** o painel da chamada (detalhado em 2.3.1) permite voltar a navegar canais de texto sem sair da chamada.
**Responsividade:** **Mobile** grade vira lista vertical compacta com carrossel horizontal se >4 participantes.

**Emenda de 2026-12-11 — a gravação local diz o que fez.** Começar, falhar e terminar eram o mesmo silêncio. Começar mostra "Gravando o áudio do canal neste computador"; sem áudio da chamada para gravar, "Não foi possível gravar (ainda não há áudio da chamada para gravar)"; parar com arquivo, "Gravação baixada"; parar sem arquivo, "A gravação não gerou arquivo". A gravação continua sem sinalizar a ninguém (`backend-v2.md` §17.2 regra 5). Como ela não sobrevive à chamada, **sair da chamada gravando pede confirmação**, como sair compartilhando a tela (C11): "Você está gravando o áudio do canal. Sair descarta a gravação: o arquivo só é salvo quando você para de gravar.", com "Sair e descartar".

**Emenda de 2026-12-23 — a gravação acompanha a chamada.** O arquivo leva quem entra depois de ela começar e o microfone trocado no meio. Antes ficava só com quem estava lá no primeiro instante.

**Emenda de 2026-12-23 — a grade na janela mínima.** Em 800×600 o painel da fila ocupa temporariamente a área do palco. Com mais de uma transmissão, ou com alguém fixado ao lado, cada uma diz de quem é, sempre à vista: “Tela de Caio Nunes”, “Sua tela”. A conexão de quem assiste fica no canto de cima, longe dos botões, que quebram a linha em vez de sair do quadro.

**Emenda de 2026-12-31 — o palco do karaokê.** O centro mostra quem está na vez, com avatar ou câmera e contagem regressiva. O aro do avatar acompanha o relógio. Falar anima as ondas laterais quando o sistema permite movimento. A vez autoriza o envio de áudio e preserva o estado do microfone escolhido no perfil. Com a chamada recolhida, um aviso informa a chegada do turno. O Modo Música começa desligado em cada turno e só pode ser ativado por quem está no palco. Na barra de chamada e na versão recolhida, a seta mantém os ajustes disponíveis durante a espera.

O cabeçalho reúne **Fila** e a ação da vez (**Entrar na fila**, **Sair da fila** ou **Passar a vez**). O lugar de quem espera aparece sob o nome do canal. Abra **Fila** para ver a ordem e estimativas, escolher se deseja voltar ao fim e moderar conforme as permissões do canal. O painel de participantes e o chat temporário abrem pelo cabeçalho. A conversa cresce a partir do campo de escrita e conserva a ordem cronológica. A rolagem automática para quando a pessoa sobe para ler o histórico. Os três painéis compartilham o mesmo espaço e fecham com Esc. O painel usa o mesmo componente da lista de membros. Na janela larga, o cabeçalho e o rodapé se alinham aos da chamada. Abaixo de 1280 px, o painel abre sobre a chamada e oferece ali as ações da fila. O aro se esvazia no sentido horário, a partir das 12h. Pausar congela o tempo e o aro de quem já está no palco. A fila, as reações e a conversa estão descritas em [Karaokê](recursos-locais-e-voz.md#karaokê).

**Emenda de 2026-12-24 — parar está sempre à mão.** Quem perde a permissão de compartilhar com a tela ou a música no ar continua vendo o botão que as encerra. Sem permissão e sem nada no ar, os dois somem, como antes.

**Emenda de 2026-12-22 — a conexão é dita por pessoa.** Quem ainda não tem conexão comigo mostra “Conectando…” no tile, sem aviso. “Conexão instável” e “Sem conexão com você” vão escritos no tile, além do ícone. O aviso nomeia até duas pessoas e conta o resto: “Conexão instável com Bia, Caio e mais 2 pessoas”; “Sem conexão com Bia. Vocês não se ouvem nesta chamada.” Quem eu silenciei tem ícone próprio, “Silenciado por você”.

#### 2.3.1 Painel da chamada (estado recolhido)

É a representação compacta da mesma sessão de voz de 2.3 — existe sempre que Ana está conectada a um canal de voz e não está olhando a grade expandida (por exemplo, navegando um canal de texto, ou até numa comunidade diferente da que hospeda a chamada, per fluxo C11). Layout muda por breakpoint porque o espaço disponível é fundamentalmente diferente (240px da coluna da lista no Desktop/Tablet vs. largura total no Mobile) — não é só uma versão "espremida" do mesmo painel.

**Desktop e Tablet — e o Mobile com a lista de canais em foco** (é o mesmo componente; o que muda é só o alvo de toque, 44px onde não há ponteiro):
- Container: a largura da lista de canais, ancorado **logo acima da barra de usuário** (§8, 1.1) e nunca no lugar dela: uma é a chamada de agora, a outra é a identidade permanente. Fundo `surface-sidebar`, `border-subtle` no topo, padding 8px, duas linhas com 8px de gap.
- **Linha 1.** O alto-falante de 18px em `conn-ok` acompanha o nome do canal em `text-body-emphasis`. A seta para cima ao lado do nome indica que essa área expande a grade (§4). Quando a chamada é de outra comunidade, o nome dela aparece abaixo do canal em `text-meta` e `text-tertiary`. Cada nome tem sua própria linha com reticências. O tooltip mostra os nomes completos ao passar o mouse ou focar pelo teclado. À direita, o telefone na horizontal sobre fundo vermelho suave indica **sair da chamada**.
- **Linha 2.** Câmera, Tela e Música dividem uma faixa de 48px em `surface-primary`. No karaokê, Música vem primeiro. Cada ação tem 44px de altura, ícone de 18px e rótulo embaixo. Música reserva espaço para a seta de ajustes. A captura ativa troca de ícone e ganha fundo `accent-muted-bg`. Durante a captura inicial, “Ligando…” vem com uma dica que identifica o recurso. O botão mantém o foco e ignora novos cliques. Sem `voice_share_screen`, as opções de iniciar música e tela somem (§15). Quem já transmite pode parar. **Tela** abre o seletor de fonte de 2.4 ou encerra a transmissão em curso.
- **Mudo e ensurdecer** ficam na barra de usuário (§8, 1.1) e valem também fora da chamada.
- **Sem stack de avatares.** A versão anterior deste painel carregava a miniatura de quem estava dentro, e o argumento era que ela seria a única pista visual disso. Deixou de ser: a lista de canais mostra os participantes por nome, um por linha (§8, 1.1), e quem está numa comunidade diferente da chamada tem o nome da comunidade escrito na linha 1 e a grade a um clique. O Mobile mantém a stack, porque lá a lista de canais não está na tela junto do conteúdo.

**Mobile** (<640px):
- Container: largura total da viewport, 64px de altura, fixo no rodapé, `surface-elevated`, `border-subtle` no topo, padding 12px. Existe **enquanto o conteúdo está em foco** — que é quando a coluna da esquerda saiu da tela (§16) e a chamada ficaria sem nenhuma superfície. Com a lista de canais em foco, quem faz este papel é o painel do Desktop, acima da barra de usuário: as duas juntas empilhavam dois microfones a 60px de distância, e o de baixo repetia o de cima.
- **Uma linha só** (mais espaço horizontal disponível que no Desktop): à esquerda, stack de avatares (24px cada, máximo 3 + badge "+N") + ao lado, nome do canal (`text-body-emphasis`) e, numa segunda linha de texto pequena abaixo, nome da comunidade em `text-tertiary` — mesma regra condicional (só mostra se a comunidade da chamada for diferente da ativa). À direita, só 2 controles — **mudo** e **sair** — cada um com área de toque de 44px (convenção de touch target mínimo) mesmo com ícone visualmente menor; ensurdecer/câmera/compartilhar ficam só na vista expandida (2.3), pra não lotar uma barra estreita com alvos de toque pequenos demais.
- Toque em qualquer área fora dos 2 botões expande pra 2.3 em tela cheia.

**Emenda de 2026-12-22.** O que o painel ou a barra já tinham aberto, o seletor de fonte e a
confirmação de saída, continua quando a grade abre sozinha. **Modo Música** mostra "Ligando…"
entre o clique e o som, e ignora cliques nesse intervalo; o volume mostrado é o que toca, também
ao ligar e ao trocar de microfone. **Compartilhar tela** já oferece parar enquanto a transmissão
está começando, e parar ali cancela a tentativa.

**Emenda de 2026-12-23 — o painel diz em que pé a chamada está.** A linha 2 tem Música, Câmera e Tela, e o rótulo só muda em “Ligando…” e “Parar tela”. Câmera ligada é a câmera sem corte; desligada, a cortada. Nada no painel altera a largura da coluna. Sem a chamada de pé, uma linha sob o canal diz “Conectando…”, “Reconectando…” ou o motivo do encerramento, e o alto-falante dá lugar a outro ícone. Reconectando, os três botões ficam desligados, com “Disponível quando a chamada voltar”; encerrada, somem. Os erros da música, da câmera e do microfone aparecem aqui, os dois últimos com “Escolher câmera” e “Escolher microfone”.

**Anel de fala ativa — visível mesmo recolhido**, nos avatares da stack do Mobile: mesmo token de cor/animação do anel expandido (2.3, `presence-online` com pulse, §5.4), só escalado para o tamanho menor. Mantém a regra de acessibilidade já estabelecida — forma + movimento, não só cor — mesmo em miniatura. O badge de overflow "+N" nunca recebe anel, por não representar uma pessoa específica.

#### 2.3.2 Câmera

**Objetivo:** dar superfície ao "vídeo" do nome do produto (`CLAUDE.md:1`). Até aqui `câmeraOn` existia em §2, "ativar câmera" era ação de 2.3, e o único efeito especificado era um **ícone** no tile (§6) — ligar a câmera não mudava nada do que se vê.

**Topologia (premissa 9):** câmera vai pelo **mesh direto da voz**, igual ao áudio — cada participante manda seu vídeo pra cada outro. A árvore de multicast de `CLAUDE.md:12-19` é para transmissão a audiência (compartilhamento de tela, 2.4), não para uma chamada de poucos. Consequência que a interface precisa admitir: com muita gente de câmera ligada o upload de cada um cresce linearmente. **Não há teto de câmeras** (emenda de 2026-08-26, §90): o `MAX_CAMERAS` = 6 que ficava aqui era número ilustrativo, e a interface não desenha portão que o núcleo não aplica. O que a tela deve fazer é o tratamento assimétrico de sempre — vídeo de um par que trava vira ícone de sinal fraco no tile dele, e conexão degradada devolve o avatar, porque o áudio tem prioridade.

**Layout:** o tile do participante (§6) troca o avatar pelo vídeo, mantendo tudo o que já estava sobreposto — anel de fala, ícones de estado, nome no canto inferior. Proporção 16:9, recorte `cover`, `radius-md`. Tiles sem câmera continuam mostrando avatar, na mesma grade: **não** há duas grades separadas.

**Estrutura:** grade da 2.3, com os tiles de câmera ganhando prioridade de tamanho quando há mistura (vídeo ativo é maior que avatar, na proporção que couber). Vídeo **espelhado só para você mesma** (convenção universal: você se vê como no espelho, os outros te veem como você é).

**Conteúdo mockado:** o mock não captura câmera de verdade (mesma postura de 2.4 para tela) — o tile mostra uma superfície de vídeo simulada com o avatar em movimento suave sobre `surface-app`, suficiente para validar layout, proporção e prioridade da grade.

**Ações:** ligar/desligar câmera (botão de 24px na barra de controles de 2.3, ao lado de mudo/ensurdecer), escolher dispositivo (atalho para 3.1 → Dispositivos), fixar um tile como principal (clique duplo — desfaz com outro clique duplo). **Emenda de 2026-12-22:** o clique simples do mouse espera 220 ms pelo segundo antes de abrir o perfil; pelo teclado, abre na hora.
**Estados:** desligada (avatar) · iniciando ("Ligando câmera…", ~800ms) · ligada · **sem permissão do sistema operacional** → erro nomeado ("O sistema bloqueou o acesso à câmera") com atalho pra 3.1 → Dispositivos, nunca falha silenciosa · vídeo de um peer travando (ícone de sinal fraco no tile dele, mesmo tratamento assimétrico do áudio em B7) (o botão de câmera não tem estado "limite atingido": não há teto — §90).
**Navegação:** existe só dentro do canal de voz (2.3); a barra recolhida (2.3.1) **não** mostra vídeo — só a stack de avatares, como já especificado.
**Responsividade:** Mobile → no máximo 2 tiles de vídeo visíveis por vez no carrossel de 2.3; o resto continua acessível rolando.

### 2.4 Compartilhamento de tela/vídeo

**Som da transmissão (29/12/2026).** Na sala e na chamada direta, o botão de alto-falante
abre o volume da tela, com opção de silenciar e voltar a 100%. O intervalo é de 0% a 300%.

- Quem apresenta pode ajustar **Volume enviado com a tela** se a fonte forneceu áudio.
  Vale para todos os espectadores e cada nova transmissão começa em 100%.
- Quem assiste altera só o que ouve. O aplicativo lembra a escolha por conta,
  comunidade e apresentador, separada da conversa direta. A saída geral, o ensurdecimento
  e o silenciamento da pessoa continuam valendo. A voz tem seu próprio controle.
- Em tela cheia, o primeiro Esc fecha o ajuste aberto. Outro Esc reduz a tela.

**Objetivo:** representar a parte mais diferenciadora da arquitetura do produto — estrela vs. multicast em árvore, fallback TURN, reparo de árvore (`CLAUDE.md:12-19`). É o item de maior originalidade de toda a spec (sem equivalente direto no Discord).
**Layout:** dentro do canal de voz (2.3) — sub-modo, não tela irmã. Tile do compartilhamento ativo ocupa a maior área, thumbnail strip dos demais participantes abaixo/lateral.
**Estrutura:** tile principal + badge de topologia (**"Transmissão direta"** com ícone de estrela quando ≤5 espectadores, ou **"Retransmissão em árvore"** com ícone de nós conectados quando >5 — `CLAUDE.md:13-14`) + contagem de espectadores + indicador de qualidade + ícone de fallback TURN quando ativo, com tooltip "Conexão direta bloqueada por NAT restritivo — usando retransmissão" (`CLAUDE.md:19`).
**Conteúdo mockado:** Rafael compartilhando tela pra 7 espectadores → modo árvore ativo; Ana é um dos nós que retransmite pro próximo nível, com badge discreto **"Você está retransmitindo para 2 pessoas"** (só aparece pra quem de fato está repassando — `CLAUDE.md:15-18`).
**Ações:** iniciar compartilhamento (escolher janela/tela — mock simula sem captura real de tela), parar, ajustar qualidade, expandir pra tela cheia; **só o apresentador** também pode expandir o badge de topologia pra ver a saúde da árvore de distribuição (detalhado em 2.4.2) — pra espectadores o badge é só informativo, não clicável.

> **Emenda de 2026-08-26 (§87, delta U-25) — "ajustar qualidade" não é ação dos dois papéis.**
> Esta linha lista as ações sem separar por papel, e foi assim que o seletor de qualidade foi
> parar na tela do espectador. Em estrela o perfil é aplicado no `RTCRtpSender` do
> apresentador: quem pedia não era quem pagava. **Apresentador:** resolução, taxa de quadros
> e qualidade (presets e personalizado). **Espectador:** um controle só — ocultar/mostrar o
> vídeo recebido, que é exibição local. A parte da árvore desta seção já tinha saído com B26.

> **Emenda de 2026-12-07 (B37, delta U-25) — ocultar passa a parar de receber.** O
> "Ocultar vídeo" do espectador deixa de ser exibição local: é `share.leave`, e quem
> apresenta para de enviar a esta máquina; "Mostrar vídeo" é `share.join` de novo e passa
> por "Preparando…" até a imagem chegar. O lugar do vídeo diz "Vídeo oculto — {apresentador}
> continua transmitindo — você deixou de receber esta tela". A escolha vale para aquela
> transmissão e não volta sozinha quando o anúncio dela chega de novo. É o controle de custo
> de quem assiste a várias telas ao mesmo tempo, que continuam sem teto
> (`backend-v2.md` §17.5).

> **Emenda de 2026-12-22 — a transmissão que não começou diz por quê.** No lugar do vídeo, o
> motivo e "Tentar novamente", que repete a mesma fonte; compartilhar de novo pela barra ou
> pelo painel abre o seletor e troca o erro pela tentativa nova. Só quem fecha a caixa do
> sistema não vê erro. Som: "Transmitir o áudio da janela" fica desligado e manda usar Tela
> inteira, porque o som de uma janela ainda não se separa do da máquina (`backend-v2.md` §17.5).
> A opção de som exige isolamento confirmado. No Linux ela transmite os outros aplicativos
> na saída padrão pelo PipeWire. No Windows 11 usa a exclusão do áudio do próprio processo.
> Sem isolamento, o seletor oferece a imagem e explica por que o áudio fica desligado.

> **Emenda de 2026-12-22 — a grade abre com a imagem, e não com o anúncio.** Quando outra pessoa
> começa a compartilhar, ela ainda está escolhendo o quê, e pode desistir: a grade recolhida só
> abre quando a primeira imagem chega, e uma vez por transmissão. Passados 10 s sem imagem,
> "Preparando…" dá lugar a "A imagem ainda não chegou. Quem compartilha pode estar escolhendo o
> que mostrar.", com "Tentar novamente" e sem tom de erro. **Sem conexão direta a tela não vai**
> (`backend-v2.md` §17.3), e os dois lados leem isso: quem apresenta, numa faixa com o nome de
> quem não recebe; quem assiste, no lugar da imagem, com a grade abrindo para dizê-lo.

**Estados:**
- Iniciando ("Preparando compartilhamento…").
- Ativo, modo estrela (≤5 espectadores) — sem nós intermediários ainda, badge não é expandível nem pro apresentador.
- Ativo, modo árvore (>5 espectadores) — transição estrela→árvore mostra brevemente "Otimizando distribuição…" (não é instantâneo/abrupto, pra não parecer bug) quando o espectador nº6 entra.
- **Reparando árvore** — nó do meio caiu (`CLAUDE.md:46-47`): banner "Reorganizando transmissão…" cor `conn-reconnecting` (com pulse), espectadores afetados veem um buffer breve em vez de tela congelada sem explicação. Apresentador recebe o mesmo banner mais um sinal adicional no painel de saúde da árvore — ver 2.4.2.
- Fallback TURN ativo (ver badge acima).
- Encerrado.
**Feedback visual:** todas as transições de estado usam banner não-bloqueante no topo do tile, nunca um modal que interrompe a visualização.
**Navegação:** acessível só de dentro do canal de voz (2.3).
**Responsividade:** **Mobile** tile principal ocupa quase a tela inteira, thumbnails viram tira horizontal scrollável no rodapé.

#### 2.4.1 Modal de consentimento de repasse (viewer vira nó da árvore)

Cobre diretamente o problema em aberto "consentimento de usar upload de espectador para repassar a outros" (`CLAUDE.md:48`) — o mock representa a pergunta ao usuário, não a resolve tecnicamente.

**Quando aparece:** a árvore de multicast precisa que Ana (espectadora com upload/NAT favoráveis) vire nó intermediário pra mais 1-2 pessoas.
**Conteúdo:** modal pequeno (~360px), título "Ajudar a retransmitir?", corpo "Sua conexão pode retransmitir esta transmissão para outras 2 pessoas, usando um pouco do seu upload. Isso não afeta sua visualização.", checkbox "Lembrar minha escolha para esta comunidade", botões "Recusar" (secundário) e "Aceitar" (primário).
**Estados:** aguardando resposta · aceito (badge "Você está retransmitindo…" aparece no tile, ver acima) · recusado (Ana continua como folha da árvore, sem impacto negativo — texto não usa tom de culpa).
**Navegação:** aparece como modal sobre o canal de voz, não interrompe áudio.

#### 2.4.2 Painel do apresentador — saúde da árvore de distribuição

Só o apresentador vê isso — nunca espectadores, nem os que estão retransmitindo (esses veem só o badge discreto sobre a própria contribuição, já descrito em 2.4/2.4.1, não a árvore inteira). Existe porque o produto trata saúde de conexão como informação de primeira classe (§1, princípio 2) e porque o apresentador é quem carrega a responsabilidade prática de um compartilhamento instável — merece mais visibilidade que "está tudo bem" ou "algo mudou".

**Quando aparece:** badge de topologia (2.4) ganha um indicador extra (▾) só pro apresentador, só em modo "Retransmissão em árvore" — em modo estrela não há nó intermediário nenhum pra listar, então o badge fica só informativo, igual ao que espectadores veem.

**Layout:** clicar no badge (interativo só pro apresentador — ver §9, 2.4) abre um popover ancorado logo abaixo dele, `surface-elevated`, ~280px — mesma linguagem visual do popover de perfil (1.4).

**Estrutura:** título "Retransmitindo através de N pessoas" (N = quantidade de nós de **primeiro nível**, não o total de espectadores); uma linha por nó de primeiro nível — avatar P + nome + dot de status (`conn-ok` / `conn-degraded` / `conn-reconnecting` / `conn-failed`, mesmos tokens de §5.4) + secundário "retransmitindo para N pessoas". Só o primeiro nível aparece individualmente — a árvore não é desenhada em profundidade, porque nem o apresentador tem visibilidade direta de conexões que não são suas (coerente com a natureza P2P: cada nó só enxerga seus vizinhos diretos); a contagem de cada linha já agrega tudo que está abaixo dela na árvore.

**Conteúdo mockado:** Rafael compartilhando pra 7 espectadores (mesmo cenário de 2.4/2.4.1) — painel mostra "Retransmitindo através de 2 pessoas": linha "Ana Torres — retransmitindo para 2 pessoas" (`conn-ok`) e linha "Diego Alves — retransmitindo para 3 pessoas" (`conn-ok`). 2 + 3 = 5 espectadores de segundo nível, mais os próprios Ana e Diego, fecha os 7 do badge.

**Alerta durante reparo de árvore:** sim, e o apresentador recebe mais sinal que o espectador, nunca menos:
- O mesmo banner não-bloqueante "Reorganizando transmissão…" (`conn-reconnecting`, 2.4) aparece igual pro apresentador — consistência de linguagem visual, sem tela/modal separado.
- **Exclusivo do apresentador:** se o painel estiver aberto no momento da falha, a linha do nó afetado muda pra `conn-reconnecting` (pulse) em vez de sumir ou virar erro genérico — no exemplo acima, se Diego cai, a linha dele pulsa em âmbar enquanto a árvore reconecta os 3 espectadores que dependiam dele.
- Se o painel estiver **fechado** no momento da falha, o badge de topologia ganha um dot pequeno pulsante sobreposto ao ícone (mesmo `conn-reconnecting`) — convite discreto pra abrir e ver o quê, sem toast nem modal (mantém a regra já estabelecida em 2.4: transições usam banner não-bloqueante, nunca interrompem a visualização).
- Depois que a árvore se reorganiza, a linha volta a `conn-ok` (a contagem pode mudar, se espectadores foram redistribuídos pra outro nó) e o dot no badge some.

**Ações:** nenhuma sobre nós individuais no v1 — não dá pra forçar reconexão ou remover um nó manualmente. É um painel só de visibilidade, mesma postura de honestidade já adotada em 2.4.1: o mock representa o problema em aberto de reparo de árvore (`CLAUDE.md:46-47`), não finge resolvê-lo com um botão mágico.
**Responsividade:** Mobile → popover vira bottom sheet, mesma convenção do popover de perfil (1.4).

## 10. Especificação por tela — Camada 3 (administração)

### 3.1 Configurações de conta

**Objetivo:** gerenciar identidade local, dispositivos, aparência, notificações e diagnóstico de rede — independente de qualquer comunidade ativa.
**Layout:** modal/tela grande (~720px) com tabs verticais à esquerda (~180px) e conteúdo à direita.
**Estrutura (tabs):**
- **Minha conta** — nome de exibição (editável), avatar (regenerar cor), **seletor de presença** (Online / Ausente / Ocupado / Invisível — os quatro estados de §2 e §5.4, que até aqui tinham sistema de cor, dot e ícone especificados mas nenhum lugar onde se escolhe um; atalho equivalente no popover do próprio perfil, §8 1.4), identificador local (somente leitura, ex.: `@ana` truncado), botão "Sair desta identidade" em zona de perigo (`feedback-danger`, com confirmação — apaga a identidade local deste dispositivo; texto deixa claro que não há recuperação porque não há conta central). **Emenda de 2026-12-08 (U-36):** "regenerar cor" vira o seletor de cor de §6 ("Cor do avatar", com "Usar esta cor" na personalizada) e "Escolher foto"/"Trocar foto"/"Remover foto", com o modal de enquadramento de U-36. **Emenda de 2026-12-08 (U-35, U-01):** a aba abre com **"Contas neste computador"** (lista, "Trocar", "Adicionar conta" e o texto da L-30), ganha "Fazer backup da identidade", e a zona de perigo passa a "Remover esta conta deste computador", com o impacto do que a conta hospeda e um atalho para o backup — o backup é a recuperação que a frase antiga negava.
- **Dispositivos** — select de microfone, select de câmera, select de saída de áudio, sliders de volume de entrada/saída com medidor de nível ao vivo (mock: anima aleatoriamente quando "testando"), botão "Testar microfone".
- **Aparência** — informativo nesta v1: "Tema escuro (único disponível nesta versão)" sem toggle funcional — não inventar um seletor de tema que não faz nada.
  **Emenda de 2026-12-08 — "Cor de destaque".** Acima do bloco do tema, que continua informativo, a seção "Cor de destaque": a frase "A cor dos botões principais, links, seleção e menções. Vale só para você, nesta conta e neste computador: ninguém mais vê a sua escolha.", o seletor de cor de §6 com seis atalhos (o violeta padrão e as matizes azul, verde, dourado, vermelho e rosa de §5.4) e a cor personalizada, e "Restaurar padrão" quando a cor não é a padrão. A cor aplica na hora. Com contraste abaixo de 3:1 contra `surface-app`, o seletor avisa "Pouco contraste com o fundo escuro: links e menções nesta cor ficam difíceis de ler." — avisa, não recusa. A preferência é da conta (§3.6, U-35), guardada pelo renderer como as outras preferências de conta; a derivação dos papéis está em §5.3.
- **Notificações** — toggle geral, e por-comunidade (lista com switch "Tudo" / "Só menções" / "Nada" por comunidade). Os dois governam **badge e som** (§10, 3.1a e `backend-v2.md` §15.4, emenda de 2026-09-09): não há interruptor de som separado, e a aba não desenha um.
- **Rede** — diagnóstico somente-leitura: tipo de NAT detectado (mock: "NAT moderado — conexão direta funciona na maioria dos casos" ou, pra ilustrar o problema em aberto de CGNAT, "CGNAT detectado — você pode ter dificuldade para retransmitir compartilhamentos de tela para outros", `CLAUDE.md:45`), contagem de peers conectados agora, botão "Executar diagnóstico novamente".
  **Emenda de 2026-12-01 (B29, B81, U-22, L-18, B82) — a aba deixa de ser mock e ganha os blocos que a spec já pedia, nesta ordem:**
  1. **Indicador de configuração não padrão (U-21)**, só quando há algo a mostrar e sem como dispensar: "Configuração de rede não padrão ativa", a frase "Estes valores vieram do ambiente ou da linha de comando com que o app foi aberto, e não desta tela", a lista — cada chave pelo que ela é e pelo nome com que se desfaz ("Pasta de dados do app (--user-data-dir)") — e "Se não foi você quem configurou, alguém com acesso a este computador configurou." Fonte: `query.preferences` → `network.nonDefault` (`backend-v2.md` §25.5, emenda de 2026-12-01).
  2. **"Configuração ajustada ao abrir o app"** (B82), o aviso de 3.1 de `config.invalid` que `backend-v2.md` §27.2 pede, só quando há algo a mostrar: "Estes valores estavam fora do que o app aceita, e ele usou outro no lugar:", uma linha por valor — a chave, de onde veio ("variável de ambiente" ou "config.json"), o pedido e o usado ("P2P_OUTBOX_MAX_ITEMS (variável de ambiente): pedido 99999, usado 5000.") —, e "A configuração é lida só quando o app abre: corrija ou apague o valor e reabra o app para este aviso sumir." Chave ignorada no arquivo não repete o valor; arquivo ilegível vira uma linha só ("config.json: JSON inválido. O arquivo inteiro foi ignorado."). Mesma família visual do indicador de U-21, logo abaixo dele. Fonte: `query.preferences` → `network.invalidConfig`.
  3. **"Integridade das comunidades"** (emenda de 2026-12-01), só quando há algo a mostrar, um bloco por comunidade com o nome dela: a frase de U-22 (o host confirmou operações que continuam fora do histórico, `backend-v2.md` §25.6) e o alarme de §24.5 (L-18) — "O histórico desta comunidade tem N registros com assinatura inválida. É sinal de que quem hospeda adulterou o registro ou de que os dados se corromperam. O app continua conectado: isto é um alarme, não uma defesa." Fonte: `query.preferences` → `network.integrity`, **relida ao abrir a aba**, porque as contagens mudam com o núcleo vivo.
  4. **"Descoberta de endereço em chamadas"** — a chave "Usar servidor público quando a comunidade não responder" (`settings.setThirdPartyStun`) com o aviso de `backend-v2.md` §17.2 logo abaixo, e não num tooltip: a quem o app pergunta primeiro (quem hospeda ou, numa conversa direta, a outra pessoa), quando escala ao servidor público e que ele vê o IP, o nome do servidor sem o prefixo `stun:`, o que desligar custa ("chamadas entre redes diferentes podem não conectar"), que o diagnóstico também deixa de consultá-lo, e que a mudança vale a partir da próxima chamada. Com a origem no ambiente a chave fica desabilitada e o texto diz por quê. Sem resposta do núcleo, o bloco não aparece — a tela não desenha uma chave cujo estado não conhece.
  5. **"Limites da rede"** — a declaração de U-26 (sem descoberta em rede local: "Dois computadores na mesma rede local, sem acesso à internet, não se encontram") e o texto obrigatório de U-27, a segunda superfície que `backend-v2.md` §25.8 L-20 nomeia (a primeira é o seletor de presença). A seção de relay voluntário de U-13 continua fora: depende do B30.
  6. **Diagnóstico**, agora de `diag.run`: os três nomes de §24.3 (o terceiro, `open`, é "Sem NAT restritivo — outros pares alcançam este dispositivo diretamente"), e a contagem de peers medida. A aba mede ao abrir, uma vez por sessão; antes da primeira medida diz "Ainda não medido." e o botão é "Executar diagnóstico". Até esta emenda o estado nascia "NAT moderado" com 12 peers, e o botão sorteava um número entre 8 e 19.
**Ações:** editar nome, trocar avatar, ajustar dispositivos/volume, alternar notificações, reexecutar diagnóstico, sair da identidade.
**Estados:** cada campo segue os estados padrão de formulário (§6); diagnóstico de rede tem estado "executando" (skeleton ~1.5s simulado) e "concluído". **Emenda de 2026-12-01:** o "executando" dura o que `diag.run` leva, não 1,5 s simulados, e há um terceiro estado, "ainda não medido".
**Navegação:** aberta pela engrenagem da barra de usuário (§8, 1.1), e também pelo "Editar perfil" do popover do próprio perfil (1.4); fecha voltando pro shell na comunidade que estava ativa antes.
**Responsividade:** Mobile → tabs viram lista própria (tela cheia), selecionar uma navega pra tela cheia do conteúdo com botão "voltar" pras tabs.

**Emenda de 2026-12-11 — Minha conta, Notificações e o teclado nas configurações.**

1. **"Conversas diretas" (quem pode abrir conversa, U-33) mora em Minha conta**, logo abaixo da chave pública de que ela trata; estava em Notificações. Cada conta é um diretório de dados inteiro (U-35), então a escolha é da conta: "Preferência desta conta" e "vale só para esta conta", no lugar de "desta instalação" e "nesta máquina".
2. **Remover a foto pede confirmação**: "A foto sai do seu perfil em todas as comunidades e conversas, e o avatar volta a mostrar a cor. Quem já a recebeu continua com ela no histórico. Para usá-la de novo, você escolhe o arquivo outra vez." (U-36: a UI não promete que ela some de quem já a viu.)
3. **O enquadramento da foto anda pelas setas**, um décimo do que se vê por toque, na mesma direção do arrasto; antes, pelo teclado, a foto ia sempre centrada. O círculo de "Escolher imagem" perde a borda tracejada, que dizia "solte o arquivo aqui" sem aceitar arquivo solto.
4. **Seletor de cor (§6):** a área de saturação e brilho anuncia "Saturação N%, brilho N%" — o hex não dizia para onde a seta leva —, e o hex inválido diz "Use seis dígitos hexadecimais, como #3A7BD5." além da borda vermelha (§5.4).
5. **Notificações por comunidade:** cada grupo "Tudo / Só menções / Nada" tem o nome da comunidade como rótulo de grupo.

**Emenda de 2026-12-23 — as configurações de conta, aba por aba.**

1. **Minha conta** segue Identidade, Backup da identidade, Conversas diretas, Contas neste computador, Privacidade e Zona de perigo, e não mais as contas primeiro: quem abre a aba procura a própria identidade. Em Contas fica à vista “Cada conta tem a própria identidade e as próprias comunidades. Só uma fica aberta por vez, e as outras ficam offline.”; os dois textos obrigatórios de U-35 moram em “O que acontece com as contas fechadas”. "Trocar de conta" abre a aba já nessa seção.
2. **Backup.** Sem nenhum: “Faça um backup desta identidade” e “Se este computador falhar, só ele traz você de volta. Não existe “esqueci minha senha”.” Com um, a data do último e “Ele leva todas as suas comunidades. Guarde o arquivo fora deste computador.” Comunidade criada depois dele: “1 comunidade ainda não está nele. Faça outro para incluí-la.”
3. **Sem o cofre do sistema** (L-2), Privacidade diz “Sua identidade está sem a proteção do cofre do sistema.” e “As comunidades e a sua chave privada ficam legíveis neste computador: quem tiver acesso a este usuário do sistema consegue ler o histórico e se passar por você. Ative o GNOME Keyring ou o KWallet, e o Uniduni passa a guardar a chave nele na próxima vez que abrir.” O indicador permanente é um escudo cortado no pé do rail, à vista em toda tela da conta, que leva a esta seção.
4. **Rede.** O diagnóstico é uma conclusão, não um nome de NAT: “Conexão direta liberada”, “Conexão direta na maioria dos casos”, “Conexão direta difícil nesta rede” ou “Sem resposta da rede”, cada uma com o que muda para quem usa, e o detalhe técnico numa linha menor. O botão é “Medir de novo”. A chave do STUN vira “Usar um servidor público quando quem hospeda não responder”, em “Ajuda para conectar chamadas”.
5. **Sobre.** “O Uniduni consulta as versões publicadas no GitHub. Você escolhe quando baixar e quando reiniciar.” A falha diz “Não foi possível atualizar”, o motivo em português e “Detalhe técnico” sob demanda. A versão da Microsoft Store tem os textos dela (`docs/microsoft-store.md`). A faixa no topo do shell anuncia a versão com “Baixar” e “Detalhes” (esta aba); quem baixou por ela vê ali o andamento e a falha, e, pronta, “Reiniciar agora”. Dispensar vale para aquela versão.
6. **Dispositivos.** “Reduzir eco e ruído” avisa que pode abafar a voz de quem canta com o Modo Música. “Apertar para falar” diz “O microfone só abre enquanto você segura a tecla.” e aceita qualquer tecla menos Tab; com o cursor num campo de texto, a que não escreve (F2, Ctrl) continua valendo, e escolher uma que escreve avisa disso. "Testar som" toca o som de Notificação na saída e no volume escolhidos, mesmo com as notificações desligadas; o catálogo de 3.1a continua com seis sons.
7. **Notificações.** “Som nas mensagens novas e contador nas comunidades e conversas, só dentro do Uniduni. Chamadas sempre tocam.” Desligadas, o rail não conta nada, e um pedido de conversa deixa só o traço, sem número. Comunidade encerrada não aparece na lista.

### 3.1a Retorno sonoro (emenda de 2026-09-09, §136)

**Objetivo:** o produto avisa com som, e esta seção é o que ele toca, quando toca e — a metade
que dá defeito — **quando se cala**. Até aqui a spec falava de badge e de mudo e não dizia se
existia som; o que segue não inventa política nova, deriva cada gatilho de regra já escrita, e
onde a derivação escolheu um lado a escolha está dita.

**Catálogo de sons**

| Som | Toca quando |
|---|---|
| **Ensurdecer** | a pessoa desliga o áudio pelo controle do fone |
| **Reativar áudio** | a pessoa volta a ouvir pelo controle do fone ou pelo aviso da chamada direta |
| **Silenciar microfone** | a pessoa fecha o microfone pelo botão |
| **Ativar microfone** | a pessoa abre o microfone pelo botão, inclusive quando isso também reativa o áudio |
| **Entrar no canal** | esta máquina entra num canal de voz (§9, 2.3) |
| **Sair do canal** | esta máquina sai da chamada — inclusive quando o host a encerra sem motivo a mostrar |
| **Alguém entrou** | outra pessoa aparece no roster da chamada; numa conversa direta, o par atende (§31.15) |
| **Alguém saiu** | outra pessoa some do roster; numa conversa direta, a chamada que **estava de pé** acaba |
| **Notificação** | chega mensagem que não é minha, num canal ou numa conversa, e um pedido de conversa nova (§31.9) |
| **Chamada recebida** | uma conversa direta está chamando **aqui** — e este é o único que toca **em laço** |

Cada comando do fone ou do microfone toca uma única confirmação local, inclusive fora de
chamada. Um novo comando interrompe a confirmação anterior. Restaurar preferências, apertar
para falar ou mudar o estado do outro controle como consequência do gesto não gera outro som.

**1. Os avisos de mensagens seguem `settings.setNotifications`.** O flag
global apaga o aviso inteiro; o nível por comunidade gradua badge e som juntos. É a decisão de
`backend-v2.md` §15.4 (emenda de 2026-09-09), e a razão está lá: "avisa mas não faz som" e "não
avisa" são a mesma escolha da pessoa em dois lugares. Não há slider de volume de aviso — o som
sai pelo dispositivo de saída e no volume de saída de 3.1 (**Dispositivos**), como o áudio dos
pares desde `B47`.

**2. Canal silenciado continua avisando menção direta.** É a regra do badge de §8, 1.1.1, e o
som segue o badge sem exceção — silenciar um canal é dizer "não me interrompa por conversa", não
"não me chame pelo nome". Nível **"Só menções"** faz o mesmo por comunidade inteira; **"Nada"**
cala inclusive a menção, que é o que a palavra diz.

**3. O canal aberto com a janela em foco não avisa.** Quem está lendo já viu a mensagem chegar,
e um som para o que está na tela é ruído. Sem foco, o mesmo canal avisa — a janela atrás de
outra é a situação em que o aviso serve para alguma coisa.

**4. Ensurdecer cala os avisos da chamada, e só eles.** Entrar, sair, alguém entrando e alguém
saindo **são** a chamada, e ensurdecer é "não quero ouvir esta chamada" (§17.4, `L-12`, onde
ensurdecer é enforcement local). A **notificação** não é a chamada e continua tocando — o badge
também não some quando se ensurdece. A **chamada recebida** também continua: ela não é a chamada
que se ensurdeceu, e calá-la transformaria uma preferência sobre *esta* chamada numa chamada
perdida. **Emenda de 2026-12-23:** vale também na chamada direta, que não tem ensurdecer próprio
mas obedece ao da barra de usuário (§8, 1.1): ele cala a voz do par, o som da tela dele e os sons
de entrada e saída. A regra anterior dizia que lá ele não calava nada.

**5. Nada anuncia sobre o outro lado o que não se sabe.** `chamando` **não toca**: deste lado
não há atestado nenhum de que o aparelho do outro esteja tocando, e é a mesma disciplina que faz
a faixa dizer "Chamando…" e não "tocando lá", e que impede `delivered` de virar "lido" (§31.11).
Pela mesma razão, a chamada que **nunca conectou** não anuncia saída de ninguém: ela falhou, e
quem diz isso é a faixa de desfecho.

**6. Entrar numa sala cheia não anuncia a sala.** O primeiro roster de uma sessão é linha de
base, nunca evento — quem já estava lá não entrou; entrei eu, e disso o som de entrada já cuidou.
Pela mesma razão, a **reentrada automática** depois de um reinício do núcleo (`B43`) é silenciosa
nos dois sentidos: ninguém saiu e ninguém voltou, o que houve foi uma recuperação que a pessoa
não viu acontecer. E um roster que muda várias pessoas de uma vez toca **um** aviso de cada tipo,
não um por pessoa.

**7. O que o boot descobre é histórico, não notícia.** Os sons só passam a valer depois da
primeira sincronização: a réplica que acabou de chegar produz não-lidas de conversas inteiras, e
um app que sobe tocando a caixa de entrada é pior do que um app mudo. Pela mesma razão há um
piso entre dois avisos (**1,5 s**), que faz um lote de canais chegando junto soar uma vez.

**8. Conversa direta.** O aviso de mensagem segue o flag global mais o **mudo por conversa** já
decidido em `backend-v2.md` §31.16 (emenda de 2026-09-04, B63(b)) — não há nível por conversa
porque uma conversa não é uma comunidade. Pedido de conversa nova (`pending-in`) avisa sempre que
o flag global permitir: ainda não é conversa, e por isso não tem mudo a consultar (§31.9 regra 4).

**Onde isso mora no código:** `frontend/src/live/sons.ts`, sobre `frontend/src/assets/sons/`.
Os `<audio>` ficam no mesmo container escondido do áudio dos pares — elemento solto é suspenso
pelo Chromium com a janela ocluída — e o áudio sai do build como **arquivo**, nunca embutido em
`data:`, porque a CSP de §25.4 regra 4 escrita da forma óbvia (`media-src 'self'`) recusaria o
embutido sem erro visível.

### 3.1b Configurações da comunidade — Geral

**Objetivo:** editar metadados da comunidade e gerenciar convites (visível pra quem tem `manage_community`; host sempre tem).
**Layout:** mesmo padrão modal/tabs de 3.1, mas escopado à comunidade ativa — tabs "Geral", "Cargos" (3.2), "Moderação" (3.3).
**Gating dentro da aba Geral (emenda de 2026-09-06):** a aba inteira é alcançável por todo membro, porque "Sair da comunidade" mora nela e é de todo mundo. O que é gated é cada seção: **identidade da comunidade** (nome, descrição, "Salvar alterações") só aparece com `manage_community` — §7.4.5 dá `community.update` a ela, e mostrar o formulário para quem não a tem é oferecer um `E_PERMISSION_DENIED`; **convites** só com `create_invite`; a zona de perigo mostra "Encerrar comunidade" só ao host. Sem `manage_community`, a aba Geral abre direto no que a pessoa pode fazer.
**Estrutura (Geral):** nome/ícone/descrição editáveis (mesmos campos de 0.4, agora em modo edição; a imagem de U-37 entra no mesmo "Salvar alterações"), lista de convites ativos (código **quando disponível** — U-04, ver abaixo —, criado por, usos, expiração, botões "Copiar link" e "Revogar" por linha) + botão "Criar novo convite" (formulário: expiração opcional, limite de usos opcional), zona de perigo no fim: "Sair da comunidade" (todo mundo) ou, se Ana é o host, **"Encerrar comunidade"** (`feedback-danger`, dupla confirmação — texto explícito: "Isso desconecta todos os membros permanentemente. Não pode ser desfeito.").
**Ações:** editar metadados, criar convite, revogar convite, sair/encerrar comunidade.
**A lista de convites e o que se copia dela (emenda de 2026-09-06).** Três regras, e as três estavam sendo violadas na mesma linha:
- **U-04 é sobre a linha inteira, não só sobre o código.** `query.invites` entrega o código apenas dos convites criados nesta instalação e diz isso em `codeAvailable` (`F-21`: o segredo do convite nunca entra no log, senão qualquer membro emitiria convite em nome de outro). Sem código, a linha mostra **"Código não disponível neste computador"** e a ação de copiar **não aparece**; quem criou, usos, expiração e **Revogar** continuam — revogar usa a `invitePublicKey`, que existe para todo convite. O texto obrigatório da delta aparece sob a lista quando houver ao menos uma linha assim. O que existia era o oposto: a interface punha a chave pública de 64 hex no campo do código, exibia-a em fonte monoespaçada como se fosse um, e oferecia copiar um link que não resgata nada.
- **O que se copia é `uniduni://join/<CODE16>`.** É a única forma que o sistema operacional abre (§3.5 tem rota de protocolo só para `join/`, `m/` e `u/`) e é aceita pelo campo "cole um link ou código" de 0.3 — uma string serve os dois caminhos. O `p2p.app/invite/<code>` que era copiado vem do dataset ilustrativo de §2, não é rota de protocolo, não tem esquema (então nem casa a segunda gramática de `codeOrLink` de §15.4) e é inerte onde quer que seja colado; `p2p.app` é domínio que ninguém possui e que o produto nunca resolve.
- **O toast diz o que aconteceu.** "Link copiado" só depois de a escrita na área de transferência resolver; se rejeitar, "Não foi possível copiar o link", em variante de erro. Vale para todo botão de copiar da spec (link de canal em §15, link de mensagem em 2.1, chave pública em 3.1) — ver `backend-v2.md` §25.4 regra 7 para a permissão que faltava e para a regra geral.
**Estados:** salvo automaticamente com toast "Alterações salvas" (debounce ~800ms após parar de digitar) — sem botão "Salvar" separado, consistente com a natureza local-first (não há "enviar pro servidor"). **Emenda de 2026-12-22:** há botão de salvar, aqui e em 3.2 e 3.4, desligado enquanto nada mudou (U-23: cada campo salvo é um registro no log de todo mundo). O que foi mexido resiste a trocar de aba e de cargo, e fechar a janela pergunta antes de descartar.
**Navegação:** aberta pelo nome da comunidade no cabeçalho da lista de canais → "Configurações da comunidade", ou pelo menu de contexto do ícone da comunidade no rail.
**Emenda de 2026-12-11.** A recusa de sair ou encerrar aparece **dentro** do modal de confirmação, que continua aberto; antes ela era escrita na zona de perigo, atrás dele. "Convidar pessoas", no menu do ícone do rail (§8 1.1), abre esta aba já no formulário "Criar convite". No modal de moderação (3.3, D12) com o host fora do ar, o motivo do botão desligado aparece também como texto ("A moderação só muda com o host conectado."), e não só no `title`, que teclado e toque não mostram (U-23).
**Emenda de 2026-12-23 — convites e encerramento.**
- “Criar convite” termina no mesmo diálogo com o link pronto, até quando ele vale e “Copiar link”: o link é a única porta de entrada, e aparecia só num toast de 4 s. O convite novo entra no alto da lista. Com o host fora do ar, a seção diz por que a lista não muda.
- A frase de U-05 é “Não há aprovação manual: quem tem o link entra direto. Se um link vazar, revogue o convite.”
- A dupla confirmação de encerrar é digitar o nome da comunidade e, depois, o diálogo do sistema. Ao texto obrigatório se soma: “Ninguém mais escreve nem entra. O que cada pessoa já recebeu continua legível no computador dela.”
**Responsividade:** mesma regra de 3.1.

### 3.2 Gestão de cargos e permissões

**Objetivo:** criar/editar cargos, definir permissões e hierarquia, atribuir cargos a membros.
**Layout:** tab dentro de Configurações da comunidade; lista de cargos à esquerda (~240px, ordenada por hierarquia, arrastável pra reordenar) + editor do cargo selecionado à direita.
**Estrutura do editor:** nome do cargo (1-32 caracteres), seletor de cor (as 7 opções curadas de `role-*`, §5.4; **emenda de 2026-12-08 (U-36):** o seletor de cor de §6, com as 7 e a personalizada, no modo imediato sobre o rascunho e com o aviso de contraste como texto), toggle "Mencionável" (permite `@cargo`), checklist de permissões agrupada por categoria (**Geral**: gerenciar comunidade, gerenciar canais, ver log de auditoria; **Texto**: enviar mensagens, anexar arquivos, adicionar reações, mencionar @everyone, fixar mensagens, gerenciar mensagens; **Voz**: falar, silenciar outros, compartilhar tela; **Moderação**: convidar pessoas, expulsar, banir, aplicar timeout, gerenciar cargos), aba secundária "Membros com este cargo" (lista + botão remover).
**Conteúdo mockado:** os 4 cargos do dataset (§2) — Fundador (todas as permissões, não-editável/não-deletável, sempre no topo), Moderador, Contribuidor, Membro (cargo padrão, não pode ser deletado, mas permissões são editáveis).
**Ações:** criar cargo ("+ Novo cargo"), editar nome/cor/permissões/hierarquia, deletar cargo (exceto Fundador e Membro), atribuir/remover membro de um cargo (pelo popover de perfil 1.4 ou por aqui).
**Regra de hierarquia (aplicada em toda a spec, não só aqui):** um membro só pode gerenciar cargos, expulsar, banir ou aplicar timeout em outro membro cujo cargo de maior hierarquia esteja **abaixo** do seu próprio. Nunca em cargo igual ou superior. O Fundador/host nunca pode ser alvo de nenhuma ação de moderação.
**A tela não oferece o que o núcleo já recusa (emenda de 2026-09-06, §20.3 regra 8 de `backend-v2.md`).** Concretamente, nesta aba:
- **Cargo com hierarquia igual ou superior à do autor** abre em modo leitura: nome, cor, mencionabilidade, permissões, "Excluir cargo" e os controles de reordenar ficam **desabilitados com o motivo dito** ("Este cargo está acima do seu na hierarquia"). Desabilitado e não escondido porque o cargo em si é informação legítima — quem administra precisa ver que ele existe e o que ele concede.
- **Cargo Fundador** é imutável em **todo** campo, não só nome e cor: mencionabilidade e permissões também. Motivo dito: "O cargo Fundador não é editável".
- **Cargo base** não oferece as 11 permissões que `R-11` proíbe (gerenciar comunidade/canais/cargos/mensagens, banir, expulsar, timeout, mencionar @everyone, ver log de auditoria, silenciar outros, convidar pessoas): as caixas ficam desabilitadas com o motivo ("O cargo base é de todo mundo — permissão de gestão ou moderação nele valeria para a comunidade inteira"). Desabilitadas, não escondidas: o checklist é o catálogo, e sumir com metade dele faria parecer que a permissão não existe.
- **Permissão que o autor não tem** não é concedível a ninguém (`R-5`): a caixa fica desabilitada com o motivo ("Você não tem esta permissão"). O Fundador tem as 17 e não vê nenhuma desabilitada por este motivo.
- **Reordenar** só alcança as posições estritamente abaixo do topo do autor, e o **cargo base** não se move: ele é o piso fixo da hierarquia.
- **Aba "Membros com este cargo"**: "Remover" some para membro que o autor não pode moderar (Fundador, host corrente, ou hierarquia igual/superior) — aqui é ação de moderação, então vale a regra de esconder de §15.
- **Atribuir cargo pelo popover de perfil (1.4)**: a lista oferece só cargos estritamente abaixo do topo do autor, e o **cargo base nunca sai** do conjunto enviado (`R-3` — remover o base é recusado).
**Estados:** salvo automaticamente (mesmo padrão de 3.1b) · conflito ao tentar deletar cargo com membros (confirmação: "Este cargo tem 12 membros. Remover o cargo, não os membros?") · tentativa de reordenar cargo pra cima do próprio (bloqueado, tooltip explicando).
**Emenda de 2026-12-22 — criar, salvar e excluir cargo.** “Novo cargo” abre um formulário, e nada existe até “Criar cargo”. Editar tem o botão de salvar de 3.1b, e o que foi mexido num cargo espera enquanto se vê outro. A confirmação de excluir diz o que as pessoas perdem: “12 pessoas perdem este cargo e o que ele permite. Elas continuam na comunidade.”, mais as permissões dele nos canais, que vão junto. O motivo das permissões desligadas do cargo base é “Todo mundo tem este cargo. Por isso, permissão de gestão ou moderação nele fica desligada: ela valeria para a comunidade inteira.”
**Emenda de 2026-12-24 — o cargo que some, e a recusa que fica no lugar.** Se outra pessoa exclui o cargo aberto, o editor fecha com o aviso “O cargo X foi excluído por outra pessoa”, e o foco vai à lista. Uma recusa aparece no cargo em que foi pedida, mesmo que se tenha passado a outro. Nada fecha com uma escrita em voo.
**Navegação:** tab dentro de Configurações da comunidade.
**Responsividade:** Mobile → lista de cargos e editor viram duas telas sequenciais (lista → seleciona → editor tela cheia → voltar).

### 3.3 Ferramentas de moderação

**Objetivo:** dar visibilidade e controle sobre ações de moderação já tomadas — escopo deliberadamente **por-comunidade, via cargos**, não um sistema de reputação global (`CLAUDE.md:49` marca "moderação em escala sem autoridade central" como problema em aberto, não resolvido).
**Layout:** tab dentro de Configurações da comunidade, com sub-tabs: **Log de auditoria** / **Banidos** / **Timeouts ativos**.
**Estrutura — Log de auditoria:** lista cronológica reversa, cada linha com ícone por tipo de ação, descrição ("Bianca Souza baniu `Usuário#4471`"), motivo (se informado), responsável, timestamp relativo; filtros por tipo de ação, por responsável, por intervalo de data.
**Estrutura — Banidos:** lista de identidades banidas (identificador truncado — não há e-mail/nome real garantido em P2P), quem baniu, quando, motivo; ação "Revogar banimento" por linha; **nota de honestidade fixa no topo da tela** (não é um tooltip escondido): "Banir impede a entrada com esta identidade específica. Como não há autoridade central, a pessoa pode tecnicamente voltar com uma identidade nova através de outro convite."
**Estrutura — Timeouts ativos:** lista com contagem regressiva de tempo restante, ação "Remover timeout" por linha.
**Conteúdo mockado:** entrada de log "Bianca Souza baniu `Usuário#4471` — motivo: spam de link — há 2 dias"; entrada "Rafael Mendes criou o cargo Contribuidor — há 3 semanas"; nenhum timeout ativo no momento (estado vazio ilustrado abaixo).
**Ações:** filtrar log, revogar banimento, remover timeout.
**Estados:** log vazio ("Nenhuma ação de moderação registrada ainda") · lista de banidos vazia · lista de timeouts vazia · carregando (skeleton).
**Navegação:** tab dentro de Configurações da comunidade; visível para quem tem `view_audit_log`, `ban_members` **ou** `timeout_members` (emenda de 2026-09-06 — §15.6 de `backend-v2.md` dá a `ban_members` e a `timeout_members` a leitura da sua própria lista, e gatear a aba só por `view_audit_log` deixava sem caminho quem tem a permissão de escrita).
**Gating dentro da aba (emenda de 2026-09-06):** cada sub-tab aparece pela permissão da **sua** consulta — "Log de auditoria" com `view_audit_log`, "Banidos" com `view_audit_log` ou `ban_members`, "Timeouts ativos" com `view_audit_log` ou `timeout_members`. E o botão de ação de cada linha depende da permissão de **escrita**, não da de leitura: "Revogar banimento" exige `ban_members`, "Remover timeout" exige `timeout_members`. Quem só tem `view_audit_log` lê as três listas e não vê botão nenhum — ação de moderação sem permissão **some** (§15).
**Emenda de 2026-12-23 — as três listas vão até o fim.**
- **Log.** Os três filtros (ação, responsável, período) consultam o log inteiro no núcleo, e não o que já estava na tela. Responsável oferece quem tem hoje permissão para agir e quem aparece nos registros lidos, que pode ter saído; nome repetido leva o identificador. Período tem os mesmos três da busca (§8 1.2). Sem resultado, “Nenhum registro com estes filtros” e “Limpar filtros”. Registro novo entra no alto sem recolher o que "Carregar mais" trouxe. Uma ação que esta versão não conhece nunca aparece com o nome interno.
- **Banidos e timeouts** são lidos até o fim, sem "Carregar mais", dizem quem aplicou, e o timeout sai da lista quando vence no relógio deste computador.
- **No alto do log**, a ressalva de U-07 em voz direta: “Só quem tem a permissão “Ver log de auditoria” vê esta lista. Como cada membro guarda uma cópia da comunidade, ela não é um segredo técnico.” O texto literal continua no editor de cargo, onde a permissão é dada.

**Responsividade:** Mobile → sub-tabs viram um seletor no topo (dropdown) em vez de tabs horizontais, pra caber a largura.

### 3.4 Gestão de canais e categorias

**Objetivo:** criar, editar, mover e remover canais e categorias. Visível só para quem tem `gerenciar canais` (host sempre tem) — a permissão já existe no checklist de 3.2 desde a primeira versão desta spec; esta tela é o que ela finalmente controla.

**Onde vive:** ao contrário de 3.1b, 3.2 e 3.3, **não é uma tab de "Configurações da comunidade"**. A lista de canais (1.1) já é a representação da árvore de canais; recriá-la dentro de um modal de configurações seria manter duas árvores em sincronia sem ganho nenhum. A gestão acontece in loco, na própria lista, e o detalhe abre em modal — mesmo padrão do popover de perfil (1.4): vários gatilhos, um destino.

**Layout:** modais de ~440px em `surface-elevated`, centralizados sobre scrim (§5.1), por cima do shell.

**Gatilhos (todos na lista de canais, 1.1 — nenhum aparece sem `gerenciar canais`):**
- **"+" no cabeçalho da lista**, ao lado da engrenagem que abre 3.1b → modal "Criar canal" sem categoria pré-selecionada.
- **"+" no header da categoria**, revelado no hover (Desktop/Tablet) ou sempre visível (Mobile, onde não há hover) → modal "Criar canal" com aquela categoria já escolhida.
- **Menu de contexto do item de canal** — botão direito, "⋯" no hover, ou long-press em Mobile → "Editar canal", divisor, "Excluir canal" (destrutiva por último, §15). **Emenda de 2026-12-11:** antes de "Editar canal" vêm "Mover para cima" e "Mover para baixo", cada um só quando há para onde dentro da categoria, e "Mover para outra categoria…", só quando há outra: abre um modal com a lista das categorias e põe o canal no fim da escolhida. É o caminho de teclado e de toque para o arrasto de §8 1.1.
- **Menu de contexto do header da categoria** → "Criar canal aqui", "Renomear categoria", divisor, "Excluir categoria" — pelo botão direito ou pelo "⋯" do cabeçalho (emenda de 2026-12-10: antes só o botão direito chegava aqui). **Emenda de 2026-12-11:** depois de "Renomear categoria" vêm "Mover para cima" e "Mover para baixo", cada um só quando há para onde — o caminho sem arrasto de §8 1.1.
- **Emenda de 2026-12-11 — permissões por canal.** "Renomear categoria" passa a ser **"Editar categoria"**, com as abas Nome e Permissões. "Editar canal" e "Editar categoria" aparecem com `gerenciar canais` **ou** `gerenciar cargos`: a aba Visão geral do canal, a aba Nome da categoria e os outros itens dos dois menus continuam exigindo `gerenciar canais`, e a aba Permissões exige `gerenciar cargos` — é a permissão que o núcleo cobra em `overwrite.set` (`backend-v2.md` §9.6). Quem tem só uma das duas vê só a aba dela, sem a lista de abas.
- **"+ Nova categoria"** no fim da lista, em `text-tertiary`, revelado no hover da lista.

**Estrutura — modal "Criar canal"** (formulário com botão explícito, §13):
- **Tipo** — segmented control Texto (`#`) / Voz (🔊), padrão Texto. Converter tipo depois de criado não existe (Apêndice A).
- **Nome** — obrigatório, 1-32 caracteres. Canal de **texto** normaliza pra slug ao vivo (minúsculas, acentos removidos, espaço → hífen, descarta o que não for `a-z0-9-`) com prévia sob o campo: "Vai aparecer como **#ajuda-design**". Canal de **voz** preserva o que foi digitado, com maiúsculas e espaços — é o que o dataset §2 mostra ("Sala de Estudos", não "sala-de-estudos").
- **Categoria** — select das categorias existentes, com "+ Nova categoria…" como última opção: escolhê-la troca o select por um campo de nome inline, em vez de empilhar um segundo modal sobre o primeiro.
- **Tópico** — opcional, até 120 caracteres, só para canal de texto (§2 não dá tópico a canal de voz).
- **Somente-leitura** — toggle, desligado por padrão. Ligado, revela a lista de cargos da comunidade com checkbox "pode postar", pré-marcando os que têm permissão de moderação. É exatamente como `#avisos` do dataset §2 existe, e é a **única permissão por-canal do v1** — não há canal privado nem canal oculto (Apêndice A). **Emenda de 2026-12-11:** deixou de ser a única — a aba Permissões, abaixo, ajusta nove permissões por canal; canal oculto continua fora.
- **Só em canal de voz — emenda de 2026-12-01.** Esta lista não tinha os campos de voz, e o formulário já tinha um desde 2026-08-28:
  - **Modo de fala** — select "Fala livre" / "Fila (karaokê)" / "Apenas administradores" (`backend-v2.md` §6.6, R-29); na fila, a duração do turno (30–3600 s).
  - **Limite de participantes** (B38) — campo numérico **vazio por padrão**, e vazio é "sem limite". Não há valor sugerido nem placeholder com número: a capacidade da malha não foi medida (`backend-v2.md` §17.6), e um número ali leria como recomendação. Aceita inteiros a partir de 1; fora disso, "Use um número inteiro a partir de 1, ou deixe vazio para não ter limite." A dica do campo diz as duas regras que a pessoa precisa saber antes de mexer: "Baixar o limite não tira ninguém da chamada, e quem gerencia canais entra mesmo com a sala cheia." Na edição, apagar o número tira o limite.

**Estrutura — modal "Editar canal":** os mesmos campos exceto Tipo, com **salvamento automático** (debounce ~800ms + toast "Alterações salvas", §13 — mesmo padrão de 3.1b e 3.2) e uma zona de perigo no fim com "Excluir canal", igual à de 3.1b. Trocar a categoria aqui é como um canal se move entre categorias, já que não há arrasto (Apêndice A). **Emenda de 2026-12-11:** agora há arrasto (§8 1.1) e "Mover para outra categoria…" no menu do canal; trocar a categoria aqui continua valendo e põe o canal no fim da categoria de destino. **Emenda de 2026-12-22:** o salvamento é por botão, como em 3.1b (U-23).

**Emenda de 2026-12-24 — o formulário aberto e as mudanças dos outros.** Vale para canal, categoria, cargo e identidade da comunidade. O rascunho guarda só os campos em que a pessoa mexeu; os outros acompanham o que chega. Salvar não desfaz, portanto, o que outra pessoa mudou nesse meio tempo, e um formulário intocado nunca pergunta por descarte. O que se digita enquanto o salvar está em voo continua como rascunho. A categoria escolhida que alguém excluiu dá lugar a uma que existe. Exceção conhecida: as permissões de um cargo são gravadas como lista inteira.

**Estrutura — "Renomear categoria":** modal mínimo de um campo (1-32 caracteres) com botão explícito. Categoria não tem nada além do nome no modelo (§2). **Emenda de 2026-12-11:** vira "Editar categoria", com a aba Nome (este campo) e a aba Permissões.

**Estrutura — aba Permissões (emenda de 2026-12-11, `backend-v2.md` §9.6).** Existe em "Editar canal" (abas Visão geral | Permissões) e em "Editar categoria" (abas Nome | Permissões), só para quem tem `gerenciar cargos`. Cada aba tem o seu botão de salvar; trocar de aba não perde o que foi mexido na outra.
- **Faixa de sincronização (só no canal).** Sincronizado: "Sincronizado com a categoria JOGOS. Mudar algo aqui faz este canal ter permissões próprias." Próprio: "Este canal tem permissões próprias." com o botão "Sincronizar com JOGOS", que pede confirmação nomeando a consequência (§15): "As permissões próprias de #sala são descartadas e o canal passa a seguir as de JOGOS."
- **Cargos, à esquerda.** O cargo base sempre primeiro, como "Todos (cargo base)"; depois os que têm ajuste aqui, na ordem da hierarquia; por fim "Adicionar cargo", um menu com os demais. O Fundador nunca aparece: as permissões do canal não valem para ele.
- **Grade, à direita.** Só as permissões que fazem sentido ali — as seis de texto num canal de texto, as três de voz numa sala, as nove numa categoria —, com os rótulos de 3.2. Cada uma tem três estados, **Negar ✕ · Herdar / · Permitir ✓**, num `radiogroup` com setas; a cor nunca é a única pista (§5.4). Ao lado, o resultado para quem tem só o cargo base e o cargo escolhido: "Permitido" ou "Negado".
- **Bloqueios com motivo, nunca escondidos** (o mesmo padrão de 3.2): cargo igual ou acima do topo de quem edita → a grade inteira fica em leitura com "Este cargo está acima do seu na hierarquia"; permissão que quem edita não tem **ali** → a linha fica desligada com "Você não tem esta permissão neste canal"; no cargo base, "Permitir" fica desligado nas permissões que R-11 proíbe a ele, com "O cargo base não pode receber esta permissão". Se o cargo escolhido está no somente-leitura do canal, a linha de "Enviar mensagens" diz "Somente-leitura também vale aqui".
- **Salvar.** Botão explícito "Salvar permissões": uma `overwrite.set` por cargo mexido, com a entrada inteira dele; "Herdar" em tudo tira o cargo da lista. Num canal sincronizado, o primeiro salvar o separa da categoria (o núcleo copia a lista dela antes). Recusa aparece dentro do modal, como nas outras abas.
- **Host offline** → a aba abre em leitura, com o motivo de sempre ("a estrutura de canais só muda com o host conectado").
- **Mover canal sincronizado de categoria** (arrasto, menu ou Visão geral) troca as permissões dele quando as das duas categorias diferem. Nesse caso um toast `info` diz: "#sala agora segue as permissões de JOGOS."

**Confirmações destrutivas** (§15 — cada uma nomeia a consequência exata, nunca "Tem certeza?"):
- **Excluir canal de texto** — "Excluir #ajuda-frontend? As mensagens deste canal somem para todo mundo. Não pode ser desfeito." Acompanhada da nota de honestidade P2P, no mesmo espírito da nota de banimento de 3.3 (princípio 3): "Quem estiver offline agora só vê o canal sumir ao reconectar — até lá, a réplica local dessa pessoa ainda tem as mensagens." **Emenda de 2026-12-22:** “Quem está offline só vê o canal sumir quando voltar. Até lá, a cópia no computador dessa pessoa ainda tem as mensagens.”
- **Excluir canal de voz com gente dentro** — a confirmação conta quem está: "3 pessoas estão em Sala de Estudos agora. Excluir tira todas da chamada."
- **Excluir categoria** — dois caminhos no mesmo modal, mesmo padrão do "Remover o cargo, não os membros?" de 3.2: "Mover os N canais para «select de categoria»" (primária, padrão) ou "Excluir a categoria e os N canais" (destrutiva). Categoria vazia é excluída direto, sem modal — destrutivo de baixo custo (§15). **Emenda de 2026-12-22:** é uma escolha com um botão só, que diz o que fará. As opções são “Mover os 4 canais para outra categoria” (padrão, com a lista das categorias) e “Excluir os 4 canais junto”, que nomeia os canais; o botão é “Excluir categoria” ou “Excluir categoria e 4 canais”. Quando o último canal de texto está ali, a segunda opção fica desligada e diz por quê.

**Regra do último canal:** a comunidade nunca fica sem nenhum canal (§7, 0.4). Excluir o último é bloqueado — o item some do menu de contexto e a zona de perigo do modal de edição mostra o motivo no lugar do botão: "Toda comunidade precisa de pelo menos um canal". **Emenda de 2026-12-22:** o que não pode faltar é um canal **de texto**, que é o que R-7 cobra (`backend-v2.md` §8.3), e a frase é “Toda comunidade precisa de pelo menos um canal de texto, e este é o único.” Antes a tela deixava pedir a exclusão do último de texto quando havia uma sala de voz, e o núcleo recusava.

**Conteúdo mockado:** Ana é Contribuidora em Vale do Código e **não tem** `gerenciar canais` — nenhum "+" nem item de menu aparece pra ela ali (ocultar-não-desabilitar, §15). Dois caminhos exercitam a tela: **Clã Noturno**, onde Ana é host (§2), criando `#regras` na categoria GERAL; e **Vale do Código** com o afinador de cargo (§19.1) assumindo Moderador, mesma saída que o fluxo D12 já usa para o ban.

**Ações:** criar canal (texto ou voz), editar nome/tópico/somente-leitura, mover canal de categoria, excluir canal, criar categoria, renomear categoria, excluir categoria.

**Registro no log de auditoria:** criar e excluir canal ou categoria entram no log de 3.3, como já acontece com cargos ("Rafael Mendes criou o cargo Contribuidor", §2). O log é da comunidade, não só de punições. **Emenda de 2026-12-11:** "Ana mudou as permissões do canal avisos" (ou "da categoria JOGOS") e "Ana sincronizou o canal avisos com a categoria". O log guarda o canal ou a categoria, não o cargo (`backend-v2.md` §9.6), então a frase não nomeia o cargo.

**Estados:**
- Campos nos estados padrão de formulário (§13) · **nome duplicado** na mesma comunidade → erro inline no blur ("Já existe um canal #ajuda-design nesta comunidade") · **nome que normaliza pra vazio** (ex.: só emoji num canal de texto) → "Use ao menos uma letra ou número" · **nome > 32 code points** → "O nome pode ter no máximo 32 caracteres" (§8.6) · **somente-leitura sem cargo** → bloqueio com erro inline ("Selecione ao menos um cargo com permissão para postar") e botão desabilitado.
- **Criando** → botão em loading (§6). **Criado** → o canal aparece na lista, vira o canal ativo e o composer recebe foco, com o empty state de 2.1 ("Este é o início de #ajuda-design"). Sem toast: o resultado visível já é a confirmação (§12).
- **Host offline** (ex.: Ateliê Aberto) → gatilhos ficam **visíveis e desabilitados**, com tooltip "Ateliê Aberto está offline — a estrutura de canais só muda com o host conectado". Exceção deliberada à regra de ocultar-não-desabilitar de §15: lá o motivo é permissão (a ação não é sua), aqui é estado de rede transitório (a ação é sua, o momento é que não é) — esconder faria parecer que a permissão sumiu.
- **Canal ativo excluído** → navega pro primeiro canal de texto da comunidade, com toast "#ajuda-design foi excluído".

**Navegação:** modais abrem sobre o shell e fecham com `Esc`, clique no scrim ou botão explícito — com pedido de descarte quando o formulário de criação já tem texto (§6). Nenhum gatilho sai da lista de canais; não há rota nem tab nova.

**Responsividade:** **Tablet** igual a Desktop. **Mobile** menu de contexto por long-press (não há botão direito nem hover), "+" da categoria sempre visível em vez de revelado no hover, e modais em tela cheia com "fechar" explícito (§16).

### 3.5 Aviso de saída do host

**Objetivo:** impedir que quem hospeda derrube a comunidade sem perceber. §3 lista este estado transversal desde a primeira versão da spec ("host prestes a fechar o app com pessoas conectadas → aviso ativo") e nunca o especificou — é o estado mais próprio deste produto que existe, porque aqui o "servidor" é a janela que alguém está prestes a fechar.

**Quando aparece:** Ana hospeda ao menos uma comunidade **e** há gente conectada nela (membros online sincronizando, ou qualquer chamada de voz em andamento) **e** ela dispara o fechamento do app — botão de fechar da janela/aba, `Cmd/Ctrl+W`, "Sair" do menu do sistema. Nunca aparece se ninguém está conectado: fechar o app sozinha é rotina, não evento.

**Layout:** modal de confirmação (§6, ~420px) sobre scrim, com o app ainda funcionando por trás — não é uma tela de despedida.

**Estrutura:** título "Fechar o app desconecta 12 pessoas" — quando o impacto é só uma chamada e ninguém mais está online, o título nomeia a chamada em vez de exibir um zero ("Fechar o app encerra a chamada de voz"); um card por comunidade hospedada, com o ícone dela, o nome e as contagens em linha, cada uma com seu ícone e **só quando maior que zero** (👤 "12 pessoas online" · 🔊 "3 em chamada", esta em `conn-degraded`, porque perder uma chamada é mais brusco que perder sincronia); nota de honestidade fixa, no espírito do princípio 3, sobre a superfície de aviso de §6 (tom lavado a 10-15%, nunca uma caixa cinza igual à do card acima): "Enquanto seu dispositivo estiver fechado, ninguém envia novas mensagens nesta comunidade — só leem o que já sincronizaram." **Emenda de 2026-12-22:** “Enquanto o Uniduni estiver fechado, ninguém envia novas mensagens nesta comunidade: as pessoas só leem o que já receberam.”

**Emenda de 2026-12-23:** o que ainda está só neste computador, e o que acontece enquanto o impacto não chega, está em U-06 (`deltas-ux-v2.md`).

**Nenhuma contagem inclui quem está fechando.** O custo do fechamento é o que ele faz com os outros; contar-se junto produzia "0 pessoas online, 1 numa chamada de voz" — a chamada em que a própria pessoa estava sozinha, oferecida a ela como motivo para não fechar o app.

**Botões:** a ação opcional ("Avisar quem está online") sai da fileira de decisão e fica sozinha acima dela, largura inteira — enfileirada com as outras duas, tinha o mesmo peso do par que decide o fechamento e as três juntas quebravam a linha. Abaixo, separados por divisor, "Cancelar" (primário, foco inicial — a ação segura é a padrão) e "Fechar mesmo assim" (`feedback-danger`, por último, como nos outros diálogos de §15).

**Conteúdo mockado:** Ana hospeda Clã Noturno (§2, 58 membros); o aviso conta 12 online e a chamada de `Sala de Estudos` de 2.3 quando ela existe.

**Ações:** cancelar (volta ao app, nada muda) · fechar mesmo assim · **"Avisar quem está online"** (ação secundária, opcional): posta uma mensagem de sistema no canal padrão de cada comunidade afetada — "Ana Torres vai ficar offline; a comunidade fica em modo leitura até ela voltar" — antes de fechar. Sem isso, quem está do outro lado só descobre pelo banner de host offline (B4), depois do fato.

**Estados:** nenhum host / ninguém conectado → o aviso **não aparece**, fecha direto · uma comunidade afetada · várias comunidades afetadas (lista, uma linha cada) · chamada de voz em andamento (a contagem separa "N online, M em chamada" — perder uma chamada é mais brusco que perder sincronia).

**Limitação declarada:** num app web o navegador não deixa customizar o diálogo de saída nem garantir que ele apareça — o mock representa a decisão de produto, e a versão empacotada (premissa 1, Electron/Tauri/Bare) é que consegue cumpri-la de verdade. Documentado aqui em vez de fingir que o browser coopera.

> **Emenda de 2026-08-26 (§92) — os dois guardas não se somam, e empilhá-los travava o app.**
> No navegador, `beforeunload` com `preventDefault` faz o browser **perguntar**, e quem
> decide é a pessoa. No Electron não há pergunta: o `preventDefault` **veta o fechamento em
> silêncio**, indefinidamente. Enquanto os dois estavam ligados ao mesmo tempo, o guarda de
> web vetava a saída que o guarda de Electron — o main segurando o `close` e perguntando o
> impacto — tinha acabado de conceder, e nem "Fechar mesmo assim" escapava.
>
> O gatilho era exatamente a condição desta tela: **hospedar com gente conectada**. Sem
> ninguém online o `beforeunload` nem era registrado, e por isso o smoke de 2026-08-23
> passou. A regra passa a ser: **com shell, o guarda é o do shell**; o `beforeunload` só
> vale fora do Electron, onde é a única defesa que existe.
>
> "Cancelar" também passou a cancelar de verdade: o prazo de 10 s que o main mantinha para
> o caso de silêncio do renderer fechava a janela por trás de quem tinha acabado de
> desistir, e o guarda ficava gasto — o fechamento seguinte passava sem perguntar nada.

**Responsividade:** Mobile → modal em tela cheia (§16); o gatilho equivalente é o app ir pra segundo plano por tempo prolongado, não o fechamento imediato da aba.

## 11. User flows

15 fluxos priorizados em 4 tiers (Fundacionais → Diferenciador P2P → Uso diário → Administrativo). Formulários simples de uma tela só (ex.: editar dispositivo de áudio) não têm fluxo dedicado — estão cobertos na spec da própria tela.

### Tier A — Fundacionais

#### A1. Criar identidade local

**Entrada:** primeira abertura do app, nenhuma identidade local existe, rota `/`.
**Sequência e resposta da interface:**
1. App detecta ausência de identidade → renderiza Onboarding (0.1) direto, sem flash de outra tela.
2. Ana digita "Ana Torres" → contador de caracteres atualiza, botão primário habilita.
3. Ana clica "Gerar outra cor" (opcional) → avatar muda instantaneamente, sem chamada assíncrona.
4. Ana clica "Criar identidade" → botão entra em loading (~600ms, simula geração do par de chaves).
5. Identidade salva (Zustand + `persist`) → transição `duration-slow` para o Hub vazio (0.2).
**Estados intermediários:** vazio → preenchendo → confirmando (loading) → sucesso.
**Resultado final:** identidade local persistida; Hub vazio exibido.
**Exceções:** nome só com espaços → erro inline em vez de submeter; tentativa de Enter com campo inválido → mesmo erro inline, sem navegar.

#### A2. Entrar via convite + preview

**Entrada:** "Entrar com convite" (Hub vazio ou "+" do rail) **ou** URL direta `/invite/x7K2qM` aberta fora do app.
**Sequência e resposta da interface (caminho mais complexo — chegada por link, sem identidade ainda):**
1. App abre em `/invite/x7K2qM`, verifica identidade local — não existe.
2. Guarda o código pendente em Zustand (a URL já foi consumida) → redireciona pro fluxo A1.
3. Ao concluir A1, retoma automaticamente: abre 0.3 já no Passo 2 (preview), sem exigir colar o código de novo.
4. Preview resolve (skeleton ~400ms) → "Vale do Código, 340 membros, convite de Rafael Mendes".
5. Ana clica "Entrar em Vale do Código" → loading ~800ms → shell (1.1) abre na comunidade nova, primeiro canal de texto da primeira categoria.
**Estados intermediários:** sem identidade → onboarding → preview resolvendo → preview pronto → entrando → dentro da comunidade.
**Resultado final:** Ana é membro de Vale do Código.
**Exceções:** código inválido/expirado (erro, botão desabilitado) · Ana banida (preview reduzido, sem contagem/convidador, só "Cancelar") · Ana já é membro (atalho "Ir para a comunidade") · convite revogado entre o clique e o carregamento (mesmo tratamento do inválido).

#### A3. Criar comunidade / virar host

**Entrada:** "Criar uma comunidade" (Hub vazio) ou "+" no rail a qualquer momento.
**Sequência e resposta da interface:**
1. Abre modal 0.4.
2. Ana preenche nome "Clã Noturno", ícone 🎮, descrição opcional.
3. Aviso fixo sobre depender da própria máquina fica sempre visível (não é dispensável, não é tooltip escondido).
4. Ana clica "Criar e virar host" → loading ~600ms.
5. Toast "Clã Noturno criada — você é o host" → shell abre na comunidade nova, pré-populada com categoria "GERAL" + canal `#geral`, cargo "Fundador" atribuído a Ana automaticamente.
**Estados intermediários:** preenchendo → validando → criando → sucesso.
**Resultado final:** nova comunidade no rail; `connectionHealth.hostStatus = online` (é a própria máquina de Ana).
**Exceções:** nome vazio/só espaços (erro inline) · nome duplicado entre comunidades de Ana (aviso não-bloqueante — não há unicidade global em P2P, então é só um alerta de confusão visual, não impede criar).

### Tier B — Diferenciador P2P (maior risco de design, sem precedente direto no Discord)

#### B4. Comunidade com host offline → modo cache + reconexão

**Entrada:** Ana clica no ícone de "Ateliê Aberto" no rail (host Bianca, `hostStatus = offline` no dataset).
**Sequência e resposta da interface:**
1. Shell abre a comunidade → banner no topo da área de conteúdo: "Ateliê Aberto está offline — mostrando histórico salvo neste computador" (`conn-offline`, cinza, sem animação — estado estável, não transitório).
2. Canais e histórico carregam normalmente a partir da réplica local — sem skeleton infinito nem erro, o cache é dado válido.
3. Composer permanece habilitado; mensagens enviadas ganham ícone de relógio ("pendente — será enviada quando Ateliê Aberto voltar") em vez de check de entregue.
4. (Assíncrono) Host volta a ficar online → banner muda pra "Reconectando…" (`conn-reconnecting`, com pulse) brevemente → some; mensagens pendentes trocam o ícone de relógio por enviado.
**Estados intermediários:** offline (estável) → reconectando (transitório, com motion) → online (banner some).
**Resultado final:** Ana navegou/leu tudo que já sincronizou; mensagens enviadas offline chegam quando o host reconecta.
**Exceções:** Ana tenta entrar em canal de voz com host offline → bloqueado com mensagem clara ("Voz precisa que o host esteja online") em vez de tentar e falhar silenciosamente · busca nessa comunidade mostra o banner de resultado incompleto (§8, 1.2) · **Ana fecha e reabre o app com mensagens ainda pendentes** → a fila é durável (premissa 5): as mensagens reaparecem no canal com o mesmo ícone de relógio, na posição cronológica em que foram escritas, e o banner do canal soma a contagem ("Ateliê Aberto está offline — 2 mensagens suas aguardando envio"). Uma fila que evapora ao reabrir transformaria "será enviada quando o host voltar" em mentira.

#### B5. Compartilhar tela — estrela → árvore → reparo

**Entrada:** Rafael (apresentador) já está no canal de voz `Sala de Estudos` e clica "Compartilhar tela". Fluxo documentado do ponto de vista de Ana, espectadora.
**Sequência e resposta da interface:**
1. Tile de Rafael muda pra "Preparando compartilhamento…" (~1s).
2. Compartilhamento ativo, badge "Transmissão direta" (ícone de estrela) — 3 espectadores (≤5).
3. Mais pessoas entram; ao ultrapassar 5, badge transiciona: "Otimizando distribuição…" (~1-2s) → "Retransmissão em árvore" (ícone de nós).
4. Se a conexão de Ana for elegível, ela recebe o modal de consentimento de repasse (B6) neste momento.
5. Um nó intermediário cai (simulado) → espectadores afetados veem banner "Reorganizando transmissão…" (`conn-reconnecting`) por alguns segundos, com buffer breve em vez de congelamento sem explicação.
6. Árvore se reorganiza → banner some, vídeo normal.
7. Rafael clica "Parar compartilhamento" → tile volta ao normal pra todos.
**Estados intermediários:** iniciando → estrela → transicionando → árvore → reparando → árvore estável → encerrado.
**Resultado final:** espectadores voltam a ver normalmente após o reparo; Rafael controla início/fim.
**Exceções:** Rafael tem NAT/CGNAT que impede até o fallback TURN → espectadores veem "Falha ao conectar à transmissão" (distinto de "carregando"), com "Tentar novamente" · Ana entra depois que já está em modo árvore há tempo → entra direto em árvore, sem ver a transição (só quem já assistia quando ela ocorreu vê a animação).

#### B6. Consentimento de retransmissão de upload do espectador

**Entrada:** consequência do B5 (passo 3-4) — a árvore precisa de mais um nó intermediário e Ana é candidata.
**Sequência e resposta da interface:**
1. Modal 2.4.1 aparece sobre o canal de voz de Ana, sem pausar áudio/vídeo por trás.
2. Ana lê "Sua conexão pode retransmitir esta transmissão para outras 2 pessoas, usando um pouco do seu upload. Isso não afeta sua visualização."
3a. Ana clica "Aceitar" → modal fecha, badge "Você está retransmitindo para 2 pessoas" aparece no tile do compartilhamento.
3b. Ana clica "Recusar" → modal fecha, nada muda pra ela; a árvore busca outro nó (fora de vista).
4. Se Ana marcou "Lembrar minha escolha para esta comunidade", a escolha fica salva localmente e o modal não reaparece nesta comunidade — sem tela dedicada de gerenciar isso no v1, só o texto do próprio modal confirmando que foi salvo.
**Estados intermediários:** aguardando resposta → decidido.
**Resultado final:** participação de Ana na árvore reflete sua escolha, sem tom de culpa no texto em caso de recusa.
**Exceções:** app em segundo plano/aba inativa quando o modal apareceria → espera até Ana voltar a focar a aba, nunca assume "recusa" por inatividade/timeout.

#### B7. Entrar em canal de voz — mesh parcial

**Entrada:** Ana clica em `Sala de Estudos` na sidebar.
**Sequência e resposta da interface:**
1. Ana entra imediatamente (sem tela de "pedido pra entrar" — voz é livre pra quem tem `voice_speak`).
2. Tiles dos participantes já presentes aparecem com skeleton breve (~500ms) enquanto o mesh estabelece conexão individual com cada peer.
3. Conexão com Rafael e Diego estabelece normalmente. Conexão com Bianca falha (simulado) → tile dela mostra ícone de sinal fraco + "Sem conexão com você" — assimétrico, não derruba a chamada toda (Bianca segue normal pros outros).
4. Painel da chamada aparece na base da lista de canais, acima da barra de usuário.
**Estados intermediários:** conectando → parcialmente conectado (com falha pontual) → estável.
**Resultado final:** Ana ouve/fala com quem conectou e sabe explicitamente que não está ouvindo Bianca, em vez de achar que ela está calada.
**Exceções:** falha total (nenhum peer conecta) → banner "Não foi possível conectar à chamada de voz" com "Tentar novamente", em vez de grade vazia sem explicação.
**Emenda de 2026-12-01 — a recusa do host na entrada fala com o nome dela.** "Tentar novamente" só faz sentido contra falha que pode passar; contra uma recusa, a frase diz qual foi: sala cheia ("O canal está cheio: chegou ao limite de participantes que quem administra definiu.", B38), sem permissão de falar, em timeout, banido, não-membro, host fora do ar, canal apagado, comunidade encerrada. Até esta emenda toda recusa do host saía como "Não foi possível ligar o microfone": o erro de IPC tem `name`, e a tela tratava qualquer erro com `name` como falha de captura.

**Emenda de 2026-12-23 — recusa, queda e fim são três telas.** O título diz qual foi: “Não foi possível entrar na chamada”, “Falha na conexão” ou “Chamada encerrada”, com o motivo embaixo, “Tentar novamente” só quando pode adiantar e “Fechar”. O vermelho é do que quebrou: ser recusado e a chamada acabar não são defeito. Sem chamada não há barra de controles, e no painel “Sair da chamada” vira “Fechar aviso”. Recusada a troca de um canal para outro, a pessoa sai também do anterior: aquela chamada já foi fechada deste lado, e ela ficava na lista de lá, muda para todos.

#### B8. Download de arquivo estilo torrent

**Entrada:** Ana abre `#geral` e vê o card do anexo `aula-webrtc-completa.mp4` (1.24 GB, 62% baixado — estado inicial do dataset).
**Sequência e resposta da interface:**
1. Card mostra nome, tamanho, barra de progresso (62%), "3 peers + host disponíveis".
2. Progresso avança automaticamente (ou por clique em "Baixar", se ainda não iniciado).
3. Progresso chega a 100% → card muda pra "Baixado", ação "Abrir"/"Mostrar na pasta" (mock: só ícone, sem ação real de SO), indicador discreto "Disponibilizando para outros" (seeding automático, sem ação explícita de Ana).
**Estados intermediários:** não iniciado → baixando (X%, Y peers) → concluído (seedando).
**Resultado final:** arquivo "baixado" localmente; Ana passa a ser peer disponível pra outros.
**Exceções:** zero peers e host offline → "Indisponível no momento — nenhum peer com este arquivo está online" em vez de progresso travado em 0% · peer específico desconecta no meio → progresso continua a partir dos restantes ("1 peer desconectou, continuando com 2"), sem reiniciar do zero.

> **Emenda de 2026-08-27 — o download é sob demanda; receber a mensagem não baixa nada.**
> O passo 2 estava sendo lido como "o card pede o download ao montar", e o efeito era que
> toda pessoa com o canal aberto começava a puxar o arquivo assim que a mensagem chegava.
> Isso gasta banda e disco de quem não pediu nada, e num anexo de 1,24 GB o custo é de
> cada membro da comunidade ao mesmo tempo — o oposto do que a distribuição estilo torrent
> deveria oferecer.
>
> O passo 2 passa a ser explícito: **nenhum `blob.download` sai sem clique**. O card em
> repouso mostra nome, tamanho e uma ação — "Baixar", ou "Retomar download" quando já há
> bytes de uma sessão anterior (o Hypercore retoma pelo bitfield, §13.4), ou "Baixar
> novamente" depois de um cancelamento. Barra de progresso, contagem de peers e "Cancelar"
> existem **enquanto** o download desta sessão está em voo, e é o pedido em voo — não o
> percentual — que decide qual dos dois o card mostra: progresso parado sem job por trás
> era exatamente o "travado em 0%" que as exceções deste fluxo proíbem.
>
> Segue valendo o que não depende do gatilho: peers/host vêm do bitfield vivo (§15.6.1) e
> só significam algo durante um download; o seeding pós-conclusão continua automático e
> sem ação de Ana; e o anexo da própria bolha nasce em 100% porque o autor já tem o
> arquivo (§13.1).

**Emenda de 2026-12-23 — o card diz em que pé o arquivo está.**

1. **Carregando e falha.** Enquanto a consulta do anexo não volta, um esqueleto da altura do card; se ela falhar, “Não foi possível carregar este anexo.” com “Tentar de novo”. Antes a mensagem aparecia sem sinal nenhum de que tinha arquivo.
2. **Quem tem.** “procurando quem tem o arquivo…”, quantas pessoas conectadas o têm e, no fim, “conferindo o arquivo…”: o 100% chega antes da conferência (`backend-v2.md` §13.4), e “Abrir” ali seria recusado. Sem ninguém: “Indisponível no momento: ninguém com este arquivo está online.”
3. **Falhar tem motivo e saída.** “O arquivo chegou corrompido. Baixe de novo ou peça que enviem outra vez.” e “Não foi possível começar o download.”, com “Tentar novamente”.
4. **O arquivo de quem enviou** diz só “Disponibilizando para outros”: ele nunca foi baixado.
5. **Tipo que o Uniduni não abre** (`revealMode: folder`, programas inclusive): só “Mostrar na pasta”, e o aviso “O Uniduni não abre este tipo de arquivo. Só abra pela pasta se você confia em quem enviou.”

### Tier C — Uso diário (padrão conhecido, mas com estados específicos)

#### C9. Enviar mensagem + anexar arquivo

**Entrada:** Ana está em `#geral`, clica no composer.
**Sequência e resposta da interface:**
1. Ana digita texto com markdown (`**importante**`) — sem preview WYSIWYG, renderiza só depois de enviado.
2. Ana clica em anexar → seletor de arquivo do SO (mock simula escolha) → chip de anexo acima do composer (nome + tamanho + "x" pra remover).
3. Ana pressiona Enter → mensagem aparece na lista com opacidade reduzida ("enviando") + barra de progresso pequena no chip.
4. Confirmação (~800ms) → opacidade normal, progresso do anexo desaparece.
**Estados intermediários:** digitando → anexo adicionado → enviando → enviado.
**Resultado final:** mensagem visível pra todos; anexo vira card de download pros demais (ver B8).
**Exceções:** anexo acima do teto ilustrativo (ex. 8GB) → erro inline "Arquivo muito grande" antes de tentar enviar · canal em modo cache offline → mensagem entra na fila (ver B4).

#### C10. Buscar histórico com filtros

**Entrada:** Ana pressiona `Cmd/Ctrl+K` de dentro de Vale do Código.
**Sequência e resposta da interface:**
1. Painel de busca (1.2) abre, foco automático no campo.
2. Ana digita "revisar" → resultados após debounce, agrupados por tipo, mensagem de Bianca em destaque.
3. Ana adiciona filtro "Autor: Bianca Souza" (chip) → lista restringe.
4. Ana clica no resultado → painel fecha, `#geral` abre com scroll automático até a mensagem, que recebe highlight breve.
**Estados intermediários:** digitando → resultados → filtrado → navegado.
**Resultado final:** Ana está no canal certo, na mensagem certa.
**Exceções:** busca em comunidade com host offline → banner de resultado incompleto (§8, 1.2) · sem resultados → estado vazio com sugestão "Tente remover um filtro".

#### C11. Persistência de chamada de voz ao trocar de canal/comunidade

**Entrada:** Ana está em `Sala de Estudos` (voz) e clica em `#ajuda-frontend` (texto, mesma comunidade).
**Sequência e resposta da interface:**
1. Área de conteúdo troca pra `#ajuda-frontend` normalmente — a chamada **não** é encerrada.
2. O painel continua visível com “Sala de Estudos”, sair, música, câmera e tela. “Vale do Código” só aparece abaixo do canal quando Ana abre outra comunidade no passo seguinte.
3. Ana clica noutra comunidade no rail (ex.: Ateliê Aberto) → chamada continua ativa mesmo trocando de comunidade (sessão de voz é independente da navegação).
4. Ana clica no nome da chamada. O rail seleciona **Vale do Código**, a lateral mostra os canais com **Sala de Estudos** em destaque e a grade de participantes (2.3) cobre o chat anterior. O mesmo vale quando Ana vem de uma conversa direta.
5. **Recolher chamada** devolve o chat anterior com o rascunho. Se Ana escolher outro canal ou conversa, a grade recolhe e o destino escolhido fica aberto.
**Estados intermediários:** voz ativa + navegando texto → voz ativa em comunidade diferente → voz expandida sobre o conteúdo.
**Resultado final:** Ana navega livremente enquanto conversa, volta pra chamada quando quiser.
**Exceções:** Ana clica "Sair" na barra persistente enquanto compartilha tela → confirmação ("Você está compartilhando sua tela. Sair também encerra o compartilhamento?"); sem compartilhamento ativo, sai direto sem confirmação.

### Tier D — Administrativo (menor originalidade, exceções específicas)

#### D12. Moderação rápida + log de auditoria

**Entrada:** Bianca Souza (Moderador) clica com o botão direito numa mensagem de spam de `Usuário#4471` em `#geral`.
**Sequência e resposta da interface:**
1. Menu de contexto mostra, além das ações padrão, "Apagar mensagem" e "Banir Usuário#4471" (Bianca tem permissão e hierarquia superior ao alvo).
2. Bianca clica "Banir" → modal de confirmação (nunca ação de um clique só): nome do alvo, campo opcional "Motivo", e **duas** notas de honestidade fixas, ambas obrigatórias: a de §10, 3.3 ("a pessoa pode tecnicamente voltar com identidade nova…") e a de `L-7` (§6.12 de `backend-v2.md`), que a spec do núcleo obriga a UI a dizer **no modal de ban** e que faltava aqui (emenda de 2026-09-06): o ban impede a replicação **futura**, mas **não retira do alvo o que ele já replicou para a máquina dele**. **Emenda de 2026-12-22:** o modal diz o efeito e as duas notas em frases curtas: “{nome} sai da comunidade e não entra mais com esta identidade. As mensagens que enviou somem, mas voltam se você revogar o banimento. Convites que tiver criado param de valer.”; “A pessoa ainda pode voltar com outra identidade e um novo convite.”; “O que já chegou ao computador de {nome} continua lá: banir só impede que chegue mais.”
3. Bianca confirma → toast "Você baniu Usuário#4471" (emenda de 2026-12-22; era "Usuário#4471 foi banido") · mensagens dele são removidas do canal · entrada nova aparece no log de auditoria (3.3) em tempo real.
**Estados intermediários:** menu aberto → confirmando → processando (~500ms) → concluído.
**Resultado final:** `Usuário#4471` não entra mais em Vale do Código com esta identidade; ação registrada e visível pra outros Moderadores+.
**Exceções:** Ana (Contribuidor, sem permissão) vê o mesmo menu **sem** as opções de moderação (item nem aparece — nunca aparece desabilitado, pra não sugerir uma ação inacessível) · tentativa de banir alguém com cargo igual/superior → ação nem aparece no menu, pela regra de hierarquia (§10).

#### D13. Gestão de cargos e permissões

**Entrada:** Rafael (Fundador) abre Configurações da comunidade → aba Cargos (3.2) → "+ Novo cargo".
**Sequência e resposta da interface:**
1. Editor abre em branco: nome vazio, cor não selecionada (obrigatório escolher uma das 7), nenhuma permissão marcada. **Emenda de 2026-12-22:** é um formulário, e o cargo só passa a existir no passo 3, com “Criar cargo”; antes um "Novo cargo" vazio nascia para a comunidade inteira no clique.
2. Rafael digita "Revisor de Design", escolhe `role-pink`, marca "Enviar mensagens", "Adicionar reações", "Fixar mensagens".
3. Clica em “Criar cargo” → o cargo entra na lista.
4. Rafael arrasta o novo cargo pra posição entre "Contribuidor" e "Membro" na lista.
5. Rafael vai ao popover de perfil (1.4) de um membro → "Atribuir cargo" → seleciona "Revisor de Design".
**Estados intermediários:** criando → salvo → reordenando → atribuindo.
**Resultado final:** novo cargo existe, posicionado corretamente na hierarquia, com ao menos um membro atribuído.
**Exceções:** tentativa de arrastar acima de "Fundador" → bloqueado (Fundador é sempre topo, posição fixa) · tentativa de deletar o cargo padrão "Membro" → bloqueado ("Todo membro precisa de um cargo base").

#### D14. Criar um canal de texto

**Entrada:** Rafael (Fundador) passa o mouse no header da categoria TEXTO em Vale do Código e clica no "+" que aparece.
**Sequência e resposta da interface:**
1. Modal "Criar canal" (§10, 3.4) abre com Tipo = Texto e Categoria = TEXTO já preenchida.
2. Rafael digita "Ajuda Design" → a prévia sob o campo acompanha em tempo real: "Vai aparecer como #ajuda-design".
3. Preenche o tópico "Críticas e revisões de interface", deixa Somente-leitura desligado e clica "Criar canal" (botão entra em loading).
4. Modal fecha · `#ajuda-design` aparece **no fim** da categoria TEXTO (ordem de criação, §14) · vira o canal ativo · composer focado · conteúdo mostra "Este é o início de #ajuda-design" (2.1) · entrada nova no log de auditoria (3.3).
**Estados intermediários:** preenchendo → validando → criando → canal ativo.
**Resultado final:** canal existe, é navegável e aceita mensagem imediatamente.
**Exceções:** Ana (Contribuidora, sem `gerenciar canais`) não vê o "+" em lugar nenhum · nome colidindo com canal existente → erro inline no blur e botão bloqueado · em Ateliê Aberto (host offline) o "+" aparece desabilitado com o motivo · escolher "+ Nova categoria…" no select cria categoria e canal na mesma confirmação · canal de **voz** pula o campo Tópico e mantém o nome como digitado.

#### D15. Excluir um canal com chamada acontecendo

**Entrada:** Rafael decide remover 🔊 Sala de Estudos — onde Rafael, Diego e Bianca estão conversando agora (§2).
**Sequência e resposta da interface:**
1. Botão direito no canal → menu de contexto com "Excluir canal" por último, depois do divisor (§15).
2. Modal de confirmação nomeia as duas consequências: "3 pessoas estão em Sala de Estudos agora. Excluir tira todas da chamada." mais a nota P2P sobre a cópia no computador de quem está offline (§10, 3.4).
3. Rafael confirma → a chamada encerra para todo mundo (o painel da chamada some, como em C11) · o canal some da lista · quem estava com ele aberto cai no primeiro canal de texto · entrada no log de auditoria.
**Estados intermediários:** menu aberto → confirmando → processando (~500ms) → concluído.
**Resultado final:** canal não existe mais e ninguém fica preso numa chamada órfã.
**Exceções:** se fosse o último canal **de texto** da comunidade, "Excluir canal" nem aparece (regra do último canal, §10 3.4) · quem não tem `gerenciar canais` não vê o item · excluir o canal de voz onde a **própria Ana** está a desconecta junto, sem tratamento especial · excluir um canal de texto troca a contagem de participantes por "As mensagens deste canal somem para todo mundo".

## 12. Estados transversais (catálogo de referência)

Padrão geral por trás das variações já listadas em cada tela (§7-10) — mantém consistência entre partes da spec escritas em momentos diferentes.

**Loading:** primeira carga de uma lista usa skeleton no formato do conteúdo real (nunca spinner de tela cheia depois da primeira renderização do shell). Ação pontual (enviar, confirmar, salvar) mostra loading no próprio controle que disparou, nunca um overlay bloqueando a tela inteira.

**Empty:** sempre com ícone/ilustração simples, uma frase explicando o motivo (nunca só "Nada aqui"), e uma ação primária quando existe uma óbvia. O texto sempre nomeia o que está faltando especificamente (canal, resultado de busca, cargo) — nunca um empty state genérico reaproveitado sem adaptar a frase. **Emenda de 2026-12-24:** a frase só entra quando diz algo que o título não diz: o motivo, ou o caminho que não está à vista (“Fixe uma mensagem pelo menu dela.”). “Nenhum banimento ativo” se basta. O título continua nomeando o que falta, e a ação primária continua existindo quando é óbvia.

**Error:** erro de validação de formulário é inline, junto ao campo, nunca só um toast genérico. Erro de ação (ex.: falha ao entrar em voz) é banner ou toast com ação de recuperação nomeada ("Tentar novamente"), nunca só "Algo deu errado".

**Falhas do próprio app (emenda de 2026-11-28, B80).** Quatro estados substituem a área de conteúdo inteira, sempre **abaixo da `TitleBar`**: a janela é `frameless`, e o que fecha, minimiza e arrasta não pode depender da tela que falhou. Todos em tela cheia, título `heading-1` (§5.5). **Emenda de 2026-12-22:** a barra de título fica por cima também dos modais, e a janela se arrasta, minimiza e fecha com um deles aberto.

- **"Abrindo o Uniduni…"** (com mais de uma conta, "Abrindo a conta de {nome}…"): enquanto a sessão IPC-R sobe (§15.2 de `backend-v2.md`), com indicador de atividade e sem ação. O cartão só aparece depois de 300ms, para não piscar numa partida rápida. **Emenda de 2026-12-22:** era "Conectando ao núcleo", palavra que não diz nada a quem usa. **Emenda de 2026-12-23:** “Abrindo a conta…”, enquanto o código da janela carrega, e “Abrindo as configurações…”, na primeira abertura delas, seguem a mesma regra: só aparecem depois de 300ms, com o texto à vista e sem scrim.
- **"O Uniduni não respondeu"** — "Suas conversas estão guardadas neste computador, mas não foi possível abri-las agora. Tente de novo. Se não adiantar, feche e abra o aplicativo.", e **"Tentar novamente"**, que refaz o aperto de mão (§15.2); nunca a recarga. O motivo vem abaixo, como veio, em monoespaçada: é diagnóstico. **Emenda de 2026-12-22:** era "O núcleo não respondeu", com o diagnóstico no lugar da explicação.
- **"Abra o Uniduni no computador"** — a janela não está rodando dentro do shell Electron. Só acontece em desenvolvimento; sem ação.
- **Esta tela quebrou** — uma exceção de render em qualquer tela. Texto: "O erro está abaixo. Nada foi perdido: o que já estava no disco continua lá.", seguido da mensagem do erro como veio, em bloco monoespaçado (é diagnóstico, não texto de produto, e não é traduzida). A ação primária é **"Tentar novamente"**: redesenha as telas sem refazer a sessão com o núcleo. A secundária é **"Recarregar a janela"**, com a frase "Recarregar reconecta tudo do zero e encerra chamadas em andamento." logo abaixo — por §15.2, recarregar é a operação mais cara do produto, e a tela não a oferece como se fosse barata.
  - **A chamada continua, e a tela devolve o controle dela.** A malha de voz, a captura e o áudio não fazem parte das telas, então a falha derruba os controles e deixa a chamada de pé — de comunidade ou de conversa direta, a que estiver chamando ou conectada. Com uma delas viva, a tela diz o que segue ligado ("Você continua na chamada — microfone aberto, câmera ligada, tela compartilhada. Os controles dela estavam nesta tela.", com só o que se aplica, em faixa `conn-degraded`) e oferece **"Silenciar microfone"**/**"Ativar microfone"** e **"Sair da chamada"**, pelos mesmos caminhos dos painéis de chamada. Sair compartilhando a tela pede a confirmação de §11 C11, como nos outros pontos de saída. Uma chamada tocando do lado de cá, ainda não atendida, não aparece: nada foi capturado. Um erro dentro desta parte some com ela, e não com a tela de falha.
  - O ouvinte de saída do host (U-06) e a espera de deep link (§3.5) ficam fora deste limite: precisam sobreviver à falha da tela.

**Disco cheio (emenda de 2026-12-01, B65).** O núcleo que encheu o disco parava de gravar e a tela não dizia nada. O armazenamento dos cores só volta quando o núcleo é reaberto, e é o próprio núcleo que pede isso quando o espaço aparece (`backend-v2.md` §15.2, emenda B65). Fica decidido:

- **Faixa no topo do shell**, abaixo da faixa de atualização, em `feedback-danger`, **sem botão de dispensar** — o estado é do disco, e ela some sozinha quando ele passa: "O disco deste computador está cheio e o Uniduni parou de gravar. Libere espaço: ele volta sozinho."
- **"Tentar agora"** pergunta ao núcleo na hora (`core.storageCheck`), em vez de esperar a próxima conferência. Enquanto pergunta, "Conferindo..."; se o disco continua cheio, a faixa acrescenta "Ainda sem espaço."
- **Quando o núcleo sai para reabrir**, a faixa passa a `conn-reconnecting`, sem botão: "Espaço liberado. O Uniduni está reabrindo o armazenamento." Daí em diante vale o ciclo de reinício de `backend-v2.md` §15.2, e o núcleo novo nasce sem a faixa.
- **A folga não aparece.** O espaço que o núcleo espera é configuração (`P2P_STORAGE_RESUME_FREE_BYTES`, `backend-v2.md` §27.2) e não foi medido como número de produto; a tela não o anuncia.

**Success:** ação rápida (criar, salvar, copiar) usa toast discreto de 4s. Ação de consequência maior (banir, encerrar comunidade) não usa toast — o próprio resultado visível (item some da lista, membro banido não aparece mais) já é a confirmação, evitando redundância.

**Estados P2P-específicos (consolidado):**

| Estado | Cor / motion | Onde aparece |
|---|---|---|
| Host offline (cache) | `conn-offline`, estático | Rail (ícone opaco), banner de comunidade, busca, composer |
| Reconectando | `conn-reconnecting`, pulse | Banner de comunidade, reparo de árvore |
| Degradado (via TURN) | `conn-degraded`, estático | Badge de compartilhamento de tela |
| Falha total (NAT/CGNAT) | `conn-failed`, estático + ícone de alerta | Entrada em voz, compartilhamento de tela |
| Fila offline (mensagem pendente) | ícone de relógio, sem cor semântica dedicada | Linha de mensagem; contagem no banner do canal ao reabrir o app (premissa 5, B4) |
| Host prestes a sair (você hospeda) | `feedback-danger` no botão de confirmação, sem cor no corpo | Modal de saída (§10, 3.5) — único estado desta tabela disparado por **você**, não pela rede |

## 13. Formulários e validações

Validação inline, em tempo real onde é barato (contadores de caractere) e no blur/submit onde é caro (nomes duplicados). Formulários de **edição** (comunidade, cargo, canal) salvam automaticamente com debounce ~800ms, sem botão "Salvar" — consistente com não haver "enviar pro servidor" num produto local-first (**emenda de 2026-12-22:** salvam por botão, porque cada campo salvo vira um registro no log de todo mundo; U-23 e §10, 3.1b). Formulários de **criação** (identidade, comunidade, cargo, convite, canal, categoria) têm botão de ação explícito, porque criar é um passo discreto que o usuário espera confirmar.

| Formulário | Campos e regras |
|---|---|
| Criar identidade (0.1) | Nome: obrigatório, 2-32 caracteres, sem checagem de unicidade (não existe unicidade global em P2P) |
| Criar/editar comunidade (0.4, 3.1b) | Nome: obrigatório, 2-40 caracteres, aviso não-bloqueante se duplicado entre comunidades de Ana · Descrição: opcional, até 120 caracteres |
| Entrar via convite (0.3) | Código/link: obrigatório, validado de forma assíncrona (resolve ou erro) |
| Criar convite (3.1b) | Expiração: opcional (padrão "nunca") · Limite de usos: opcional (padrão "ilimitado"), inteiro ≥1 se preenchido |
| Criar/editar cargo (3.2) | Nome: obrigatório, 1-32 caracteres · Cor: obrigatório, uma das 7 curadas · Permissões: nenhuma obrigatória (cargo pode ser só decorativo) |
| Criar/editar canal (3.4) | Nome: obrigatório, 1-32 caracteres · em canal de texto vira slug ao vivo (`a-z0-9-`) e não pode normalizar pra vazio · duplicidade checada no blur, **bloqueante** dentro da mesma comunidade (diferente do nome de comunidade, onde duplicar só avisa — aqui o nome é o endereço do canal) · Tópico: opcional, até 120 caracteres, só em canal de texto · Categoria: obrigatória · Somente-leitura: desligado por padrão; ligado, exige ao menos um cargo com "pode postar" |
| Criar/renomear categoria (3.4) | Nome: obrigatório, 1-32 caracteres, duplicidade só avisa (categoria é rótulo visual, não endereço) |
| Apelido nesta comunidade (1.4) | Opcional, 1-32 caracteres; campo inline, salva no `Enter`, "Usar meu nome" limpa. Vazio ou só espaços = remover apelido, não erro — é o jeito natural de desfazer |
| Nome do contato (conversa direta — `deltas-ux-v2.md` U-33, emenda de 2026-09-13) | Opcional, 1-32 code points, local deste aparelho; modal com botão explícito, "Usar o nome da pessoa" limpa. Vazio ou só espaços = remover, não erro — a mesma regra do apelido |
| Banir/expulsar/timeout (D12) | Motivo: opcional, até 200 caracteres, vai pro log de auditoria como texto livre |
| Enviar mensagem | 1-4000 code points; o contador aparece a partir de 3.800, e acima do limite o envio espera sem cortar o texto (§9, 2.1) |
| Editar mensagem | Mesmas regras da criação; não pode ficar vazia (esvaziar = usar "Apagar", não editar pra vazio) |

## 14. Busca, filtros, ordenação, paginação

- **Mensagens dentro de um canal:** sem paginação numerada — scroll infinito pra cima, carregando em lotes de ~50 conforme aproxima do topo já carregado.
- **Busca (1.2):** sem paginação visível — top ~20 resultados por grupo (Mensagens/Canais/Membros), com "Ver todos os resultados de mensagens" expandindo in-line (nunca navega pra outra tela).
- **Lista de membros (1.3):** sem paginação — agrupada por cargo, grupo "Offline" colapsado por padrão. Acima de ~200 membros num grupo expandido, a lista deve ser virtualizada (renderizar só linhas visíveis) — detalhe de implementação, não visível ao usuário.
- **Log de auditoria (3.3):** paginação por botão "Carregar mais" (lotes de 25), mais recente primeiro — nunca paginação numerada, é um feed, não uma tabela de referência. **"Carregar mais" busca o lote seguinte na fonte** (`nextCursor` de `query.auditLog`, §15.6 de `backend-v2.md`), não revela mais linhas de um array já carregado: o botão some quando a consulta responde sem `nextCursor`, e não antes (emenda de 2026-09-06). Os filtros de tipo/responsável continuam sendo aplicados sobre o que já veio; um filtro que não acha nada na página carregada não é "nada encontrado" enquanto houver mais páginas, e a tela diz isso. **Emenda de 2026-12-23:** os filtros passam a ser da consulta, sobre o log inteiro (§10, 3.3), e a ressalva deixa de existir.
- **Lista de banidos / timeouts (3.3):** mesma regra do log de auditoria. **Emenda de 2026-12-22:** as duas são lidas até o fim, sem botão.
- **Ordenação:** rail de comunidades = ordem de entrada/criação (não alfabética, não reordenável no v1). Canais dentro de categoria = ordem de criação — canal novo (3.4) entra **no fim** da sua categoria, e canal movido para outra categoria entra no fim da categoria de destino. Categorias = ordem de criação, categoria nova no fim da lista. Membros = agrupado por cargo/hierarquia, depois alfabético dentro do grupo. **Emenda de 2026-12-11:** o "no fim" é o cliente que garante — sem dica de posição o núcleo põe o item **no topo** (`backend-v2.md` §6.4.1, emenda de 2026-12-11), e até aqui a interface nunca mandava dica, então canal e categoria novos nasciam em primeiro. Criar canal, trocar a categoria no "Editar canal" e criar categoria mandam como vizinho o último item do destino. Canais e categorias deixam de ter ordem fixa: arrastar escolhe a posição (§8 1.1).
- **Filtros:** busca (autor/canal/data/tipo, chips combináveis) e log de auditoria (tipo de ação/responsável/data) são os dois únicos pontos de filtro desta spec — ambos client-side sobre o dataset já carregado (o mock não simula filtro server-side). **Emenda de 2026-12-23:** os dois consultam o núcleo.

## 15. Modais, menus de contexto e feedback

- **Toda ação destrutiva ou irreversível passa por modal de confirmação nomeando a consequência exata** — nunca um "Tem certeza?" genérico. Lista fechada de ações que exigem confirmação: sair de comunidade, encerrar comunidade (host), banir, expulsar, apagar mensagem (a própria ou de outro autor), excluir cargo, excluir canal, excluir categoria **que tenha canais dentro**, sair da identidade, fechar o app hospedando gente conectada (§10, 3.5).
- **Ações destrutivas reversíveis dentro da própria sessão** (remover timeout, revogar convite) não pedem confirmação — baixo custo de engano, fáceis de refazer/entender.
- **Emenda de 2026-11-30 (B75):** deletar a própria mensagem saiu da segunda lista e entrou na primeira. Ela estava ali por ser "reversível dentro da sessão", o que era verdade no mock — deletar era uma lista de ids — e não é no produto: a op entra no log e não se desfaz (A26). O modal é o mesmo para a própria mensagem e para a de outro autor, e carrega a nota de U-20 (emenda de 2026-11-30).
- **Menu de contexto:** item aparece só se a permissão permite — nunca desabilitado-mas-visível para ações de moderação (ver D12). Itens sempre agrupados: ações de conteúdo primeiro, ações destrutivas por último, separadas por divisor.
- **Toast:** canto inferior direito, empilha até 3 (o 4º substitui o mais antigo), 4s de duração exceto erro (fica até dispensado manualmente ou substituído). Nunca usado para erro de validação de formulário — isso é inline (§12). **Emenda de 2026-12-10:** o 4º substitui o mais antigo **que não é erro**; um erro só é substituído quando a pilha inteira é de erros. Antes um toast de sucesso derrubava a recusa que acabara de aparecer, sem ninguém a ter lido. E toda chamada diz a variante: com "sucesso" por padrão, falhas saíam verdes e sumiam em 4s.
- **Painéis deslizantes** (membros/busca/thread/configurações) ocupam sempre o mesmo slot à direita — abrir um fecha o outro que estava aberto ali, nunca empilham.
- **Um verbo por ato (emenda de 2026-12-22):** *apagar* mensagem · *excluir* canal, categoria, cargo e cópia de comunidade · *remover* foto, anexo, filtro, cargo de um membro, pessoa da chamada e conta deste computador · *revogar* convite e banimento · *encerrar* e *sair* da comunidade. "Deletar" saiu da interface: a mesma mensagem era "Deletar mensagem" no menu e "Mensagem apagada" no lugar dela, e cargo se deletava enquanto canal se excluía.
- **A tela fala de pessoas e de computadores, não das peças do sistema (emenda de 2026-12-22):** "pessoas conectadas", não peers nem pares; "a cópia deste computador", não réplica nem log; "o Uniduni", não núcleo, shell ou processo; "banimento", não "o ban". "Host" é o estado da conexão, e a pessoa é "quem hospeda". Ficam o que o texto obrigatório dos deltas fixa e os termos que a própria tela explica (relay, thread, timeout, log de auditoria).
- **Todo texto justifica a presença dele (emenda de 2026-12-24).** A tela fica com o que a pessoa precisa ler e perde o que ela já vê: descrição que repete o título, instrução de controle comum e explicação de como funciona por dentro. Consequência, limite, privacidade, segurança e comportamento que surpreende **continuam escritos**, com todos os fatos dos textos obrigatórios dos deltas. O que some da vista mas nomeia um controle fica no nome acessível.
  - **Pontuação.** Sem ponto final: título, subtítulo curto, botão, item de menu, rótulo, placeholder, dica curta, status, vazio de uma linha e confirmação curta em toast (“Link copiado”). Com ponto: explicação, descrição de configuração, erro (no campo, na ação e no toast) e todo texto de mais de uma frase. Título que pergunta leva “?”. Travessão não entra em frase de tela.
  - **Vocabulário.** “De novo”, nunca “novamente” (“Tentar de novo”); “o Uniduni” e “este computador”, nunca “o app”, “o aplicativo” ou “aparelho”; “Somente leitura”, sem hífen; o irreversível se diz “Não pode ser desfeito.”
  - **Rótulo dentro do contexto.** Num diálogo ou seção que já nomeia o objeto, o campo é “Nome” ou “Tipo”, não “Nome do canal”. O botão que confirma repete o verbo e o objeto: “Criar comunidade”, “Encerrar comunidade”.
  - **Motivo de recusa em toast** vem depois de dois-pontos, não entre parênteses: “Não foi possível reagir à mensagem: seu cargo não tem permissão para esta ação.”
  - **Frases citadas antes desta data.** Onde esta spec cita uma redação anterior, valem estas regras e a redação do código; os textos obrigatórios têm a nova em `deltas-ux-v2.md`, na linha de cada um.

## 16. Responsividade

Três breakpoints, usados consistentemente em todas as telas de §7-10:

| Breakpoint | Largura | Comportamento geral |
|---|---|---|
| **Desktop** | ≥1280px | 4 colunas fixas: rail (72px) + lista de canais (240px) + conteúdo (flex) + painel direito (280px, quando aberto) |
| **Tablet** | 640–1279px | 3 colunas: rail (72px) + lista de canais (240px, recolhível por botão) + conteúdo (flex). Painéis direitos (membros/busca/thread/configurações) **não** ocupam coluna fixa — viram overlay flutuante ancorado à direita (~340px) com leve scrim, fecha ao clicar fora **Emenda de 2026-12-22:** o painel e o scrim começam abaixo da `TitleBar`: cobertos, minimizar, maximizar e fechar sumiam enquanto o painel estivesse aberto. |
| **Mobile** | <640px | 1 coluna, navegação sequencial empilhada (ver abaixo) |

**Navegação em Mobile — 3 telas empilhadas + overlays:**

1. **Comunidades** — rail vira lista vertical em tela cheia (ícone + nome de cada comunidade, não só ícone).
2. **Canais** — lista de canais da comunidade selecionada, tela cheia, seta "voltar" no topo leva a 1.
3. **Conteúdo** — canal de texto ou voz selecionado, tela cheia, seta "voltar" leva a 2.

Painéis (membros, busca, thread, configurações) e modais abrem **por cima** dessa pilha, sempre em tela cheia, sempre com "voltar"/"fechar" explícito — nunca overlay flutuante pequeno em Mobile (não há espaço). Popover de perfil (1.4) vira bottom sheet. A barra de chamada do Mobile (§9, 2.3.1) fica fixada no rodapé da viewport **independente de qual das 3 telas está em foco** — é a única coisa que sobrevive à navegação sequencial, e é por isso que ela, ao contrário do painel do Desktop, ainda carrega o mudo: a barra de usuário não está na tela junto do conteúdo.

**Regra geral de colapso:** o rail (identidade de qual comunidade) é o elemento mais persistente e o último a desaparecer da tela; painéis de detalhe/administração são os primeiros a virar overlay/tela-cheia. Nenhuma tela desta spec introduz conteúdo ou ação nova em Mobile que não exista em Desktop — só reorganiza.

## 17. Microinterações

| Interação | Comportamento |
|---|---|
| Hover em item de lista (canal, membro) | Fundo clareia sutilmente, `duration-fast` |
| Hover em mensagem | Barra de ações flutuante aparece com fade, `duration-fast`, sem deslocar o texto |
| Envio de mensagem | Entra na lista com leve slide-up + fade |
| Anel de fala ativa | Pulse contínuo ~1.2s, opacidade 0.6↔1, enquanto a pessoa fala |
| Troca de canal | Fade cruzado rápido no conteúdo — evita flash em branco |
| Abrir/fechar painel lateral | Slide da direita, `duration-base`; em Desktop sobrepõe o conteúdo (não empurra — evita reflow de texto em leitura) |
| Reagir a mensagem | Emoji "salta" (scale 1→1.2→1) ao ser adicionado |
| Toast | Entra com slide-up + fade, sai com fade puro |
| Badge de não-lido | Aparece com pop (scale 0→1) ao incrementar |
| Arrastar pra reordenar cargo | Item levanta levemente (sombra), os demais deslizam pra abrir espaço |
| Arrastar canal ou categoria (emenda de 2026-12-11) | A linha levanta (sombra) e um traço de 2px em `accent` marca o destino; os demais não deslizam, porque nada troca de lugar antes de o núcleo aceitar (U-02) |
| Hover no header da categoria | "+" de criar canal (3.4) aparece com fade, `duration-fast`, sem deslocar o nome da categoria |
| Canal criado | Entra na lista com o mesmo pop de badge (scale 0.96→1) e já nasce selecionado — o destaque é a seleção, sem highlight extra por cima |
| Canal excluído | Item sai com fade + colapso de altura, `duration-fast`, pra lista não "pular" |
| Indicador "digitando…" | Pontos animados em loop |
| Botão em loading | Spinner substitui o label sem mudar a largura do botão (evita pulo de layout) |
| Copiar link/código | Ícone de copiar vira check por ~1.5s antes de reverter |
| Chamada recebida (conversa direta) | Cartão desce do topo com fade, `duration-base`; halo em volta do avatar se expande e some em loop de ~1.2s enquanto toca. Com movimento reduzido fica só o anel estático (`deltas-ux-v2.md` U-33, emenda de 2026-09-13) |

## 18. Edge cases

- Nome de usuário/comunidade extremamente longo → trunca com reticências + tooltip com o nome completo.
- Mensagem extremamente longa → colapsa após ~15 linhas com "Mostrar mais".
- Lista de membros muito grande (300+) → virtualização (§14) + grupo offline colapsado por padrão.
- Múltiplos compartilhamentos de tela simultâneos no mesmo canal de voz → grade de tiles grandes (não só um "principal"), cada um com badge de topologia independente.
- Host permanentemente offline (nunca mais volta) → sem estado técnico diferente de "offline" comum; depois de um limite ilustrativo (ex.: 30 dias) a comunidade pode ganhar um rótulo informativo "Inativa há muito tempo" no rail — não a remove da lista.
- Voz com apenas 1 participante (Ana sozinha) → grade mostra só o tile dela, sem placeholder vazio estranho. **Emenda de 2026-08-26 (§91):** o hint "Convide alguém pra {canal}" saiu — decisão do operador. A grade com um tile só já diz que não há mais ninguém, e o convite não é ação desta tela. Estar sozinho é um estado normal e **terminal** da chamada, não uma espera a ser preenchida com texto.
- Compartilhamento de tela cai pra 0 espectadores → apresentador vê aviso discreto "Ninguém está assistindo agora", mas o compartilhamento **continua ativo** até ele parar manualmente (não encerra sozinho).
- Ana é Fundador/host e tenta "sair" da própria comunidade → bloqueado com explicação: quem é host precisa encerrar a comunidade explicitamente (zona de perigo, 3.1b) — transferência de host está fora de escopo (§0), então a única saída é encerrar.
- Nome de arquivo extremamente longo → trunca no meio preservando a extensão visível (`aula-webrtc-com(…)pleta.mp4`).
- Mensagem deletada que tinha reações → reações somem junto, sem estado "zumbi".
- Duas edições concorrentes num mesmo cargo (dois Fundadores hipotéticos) → fora do escopo de resolução real (mock não simula concorrência de verdade); o padrão "salva automaticamente" (§13) implica último-a-salvar-vence — limitação documentada aqui, não escondida.
- Link de convite vazado/compartilhado sem querer → sem mecanismo de aprovação manual de entrada (não está no `CLAUDE.md`, não foi inventado); a mitigação disponível é revogar o convite existente (3.1b).
- Excluir o único canal que sobrou → bloqueado (regra do último canal, §10 3.4); o caminho pra ficar sem comunidade é "Encerrar comunidade", não esvaziá-la canal por canal.
- Excluir a última categoria com canais dentro → o caminho "Mover os N canais" fica sem destino; o modal cai só na opção destrutiva, e ela é bloqueada se levar junto o último canal da comunidade (regra acima). Na prática: pra remover a última categoria é preciso criar outra antes.
- Canal de texto criado com nome que já existe **em outra comunidade** → permitido; o nome do canal é único por comunidade, não global (não existe namespace global em P2P).
- Nome de canal só com emoji ou acentos que somem na normalização (ex.: "🎉") → erro de validação, não canal com nome vazio (§13). Canal de **voz** aceita, porque não vira slug.
- Alguém entra num canal de voz no exato momento em que ele é excluído → prevalece a exclusão; a pessoa cai fora da chamada com o mesmo tratamento de D15, sem estado "conectada a canal inexistente".
- Ana perde `gerenciar canais` (cargo alterado por outro moderador) com o modal de 3.4 aberto → o modal fecha na próxima interação, com toast "Você não gerencia mais os canais desta comunidade" — não salva pela metade nem congela a tela.
- Host offline no meio de uma edição de canal com auto-save pendente → o debounce descarta o salvamento e o campo volta ao último valor confirmado, com o banner de host offline já visível (§12) explicando; nada entra em fila (diferente de mensagem, premissa 5 — estrutura de canais é do host, não replicável otimisticamente).
- Categoria colapsada recebe um canal novo → expande sozinha, senão a criação parece não ter surtido efeito.
- Fila offline pendente quando o canal de destino é excluído (ou Ana sai da comunidade) antes do host voltar → a mensagem é descartada com aviso nomeado ("2 mensagens não foram enviadas: #ajuda-design não existe mais"), nunca some calada nem fica pendente para sempre.
- Presença "Invisível" e entrar em canal de voz → voz é presença por definição (a pessoa aparece no tile e na lista de participantes). Ao entrar, aviso único e discreto: "Entrar na chamada mostra que você está online". Não bloqueia; a alternativa seria uma chamada com participante fantasma.
- Apelido igual ao nome de outra pessoa da comunidade → permitido, sem checagem de unicidade (a mesma postura de §13 para nome de identidade — não existe unicidade global em P2P). Menções continuam resolvendo por identidade, não por texto.
- Mensagem fixada é deletada → some da aba Fixados (2.1.2) junto, sem deixar linha órfã, mesma regra das reações de mensagem deletada.
- Canal silenciado com menção direta → badge de menção aparece mesmo assim (1.1.1); silenciar reduz ruído, não esconde alguém te chamando pelo nome.
- Link de mensagem (`uniduni://m/…`, §4 emendado) de uma comunidade que Ana já deixou → mesmo tratamento de "não é membro" (§4), sem revelar que ela já esteve lá.
- Todas as câmeras da chamada ligadas ao mesmo tempo em conexão fraca → o áudio tem prioridade declarada (2.3.2): o vídeo degrada ou pausa antes de a voz falhar, com o tile mostrando o avatar de volta e um ícone de sinal fraco.
- Relógio do dispositivo de quem envia muito adiantado → mensagem não vai pro "futuro" no topo da lista; regra em §5.10.
- Movimento reduzido ativo no sistema (§5.9) durante um reparo de árvore → o pulse vira spinner estático com rótulo textual; o estado nunca depende só da animação que foi desligada.

## Apêndice A — Decisões de escopo tomadas ao longo do documento

Consolidação de todo corte de escopo feito durante a especificação (além dos listados em §0), pra quem for implementar não reintroduzir por engano:

- Sem drag-and-drop de canais/categorias — ordem fixa por criação (§8, 1.1). **Emenda de 2026-12-11:** canais e categorias passam a ser arrastáveis (§8 1.1).
- Sem tema claro — dark-only (confirmado com o usuário, §0).
- Sem transferência de host entre dispositivos (§0, edge case em §18).
- Sem aprovação manual de entrada em convite — só convite válido/revogado/banido (§18).
- Sem paginação numerada em nenhuma lista — scroll infinito, "carregar mais", ou virtualização, conforme o caso (§14).
- ~~Sem color-picker livre para cargos — 7 cores curadas fechadas (§5.4, §10).~~ **Emenda de 2026-12-08 (U-36):** o cargo e o avatar ganharam a cor personalizada, e o avatar a foto.
- Sem notificação nativa do SO nem bandeja do sistema (premissa 1, §0).
- Sem sistema de reputação/moderação entre comunidades — só por-comunidade via cargos (§0, §10).
- Sem edição colaborativa em tempo real com resolução de conflito — última escrita vence (§18).
- Sem canal privado nem canal oculto por cargo — a única permissão por-canal do v1 é "somente-leitura" (§10, 3.4). Visibilidade de canal é toda-ou-nada por comunidade. **Emenda de 2026-12-11:** nove permissões passam a valer por canal e por cargo (§10 3.4, aba Permissões; `backend-v2.md` §9.6). Canal oculto e canal privado continuam fora: o log é um só e chega inteiro a todo membro, então esconder seria fingir (ADR A32).
- Sem converter canal de texto em canal de voz (ou vice-versa) depois de criado — o tipo é escolhido na criação e fica (§10, 3.4).
- Sem mover canal entre **comunidades**, e sem categoria aninhada — a árvore tem exatamente dois níveis (§10, 3.4).
- Sem limite de participantes, bitrate ou região por canal de voz — não há servidor pra dimensionar, e `CLAUDE.md` não descreve nada disso.
- Sem arquivar canal (só excluir) e sem lixeira/desfazer — coerente com "não pode ser desfeito" das confirmações de §15.
- Sem silenciar canal "por 1 hora / até amanhã" — o mute de 1.1.1 é liga-desliga; duração exigiria agendamento local que nada mais na spec usa.
- Sem moderador renomear o apelido de outra pessoa — apelido é auto-atribuído (premissa 11), o que evita inventar uma permissão fora do checklist de §10 (3.2).
- Sem preview/unfurl de link na aba Links nem nas mensagens (§9, 2.1.2) — buscar a página exigiria ou um servidor central (que não existe) ou uma requisição de cada cliente, vazando o IP de todo mundo pro site linkado. Decisão de privacidade, não de esforço.
- Sem câmera na árvore de multicast — vídeo de câmera é mesh, só compartilhamento de tela usa árvore (premissa 9, §9 2.3.2).
- Sem seletor de idioma — `pt-BR` fixo (§5.10). Fuso e formatos seguem o dispositivo de quem lê.
- Sem rota endereçável para canal ou comunidade — só identidade/convite/mensagem (§4, premissa 10).

## 19. Verificação

Como confirmar que uma implementação bate com esta spec, sem depender de backend real:

1. **Checklist por tela**: percorrer §7-10 tela por tela e confirmar que todo estado listado ("Estados") é alcançável no mock — via dados fixos que já nascem naquele estado (ex.: Ateliê Aberto já carrega com `hostStatus = offline`) ou via um afinador de estado só-de-desenvolvimento (recomendado: um painel de debug, fora desta spec de produto, que force `conn-reconnecting`, `conn-failed`, reparo de árvore, etc. sob demanda — sem isso, estados de rede são difíceis de disparar manualmente num mock sem rede real).
2. **Consistência do dataset**: todo nome/ID usado numa tela (§2) deve bater com o mesmo nome/ID nas outras — Ana, Rafael, Bianca, Diego, Fernanda e as 3 comunidades devem se comportar como as mesmas entidades em qualquer tela onde aparecerem.
3. **Verificação de acessibilidade pontual**: confirmar que o indicador de fala ativa é distinguível do dot de presença sem depender só de cor (forma + movimento, §5.4); confirmar contraste de texto das 7 cores de cargo sobre `surface-primary`.
4. **Verificação de responsividade**: cada tela de §7-10 testada nos 3 breakpoints (§16), confirmando que nenhuma ação some sem um caminho equivalente.
5. **Consistência interna**: nenhuma tela referencia um estado, permissão ou componente que não esteja definido em §5, §6 ou no Apêndice A — este documento é a fonte única, não deveria exigir inventar nada na hora de implementar.

## Status de implementação

Registro do que já existe em código, parte por parte, para quem for implementar a próxima. A spec acima continua sendo a fonte de verdade — esta seção só diz até onde ela já virou código.

### Parte 1 — Fundação do projeto + Onboarding (0.1) — implementada em 2026-08-11

**Escopo:** primeira fatia da ordem de dependência — design system em código, modelo de domínio, dataset de referência, roteamento, stores de identidade/convite e a tela 0.1 completa. Nenhuma tela das Camadas 1-3 foi iniciada.

#### O que está funcional

- **Design system (§5) inteiro em código**, em `frontend/src/styles/tokens.css`: as 4 superfícies + 3 bordas + scrim, os 5 degraus de texto, os 4 tokens de accent, os 4 sistemas semânticos paralelos de §5.4 (presença, cargo, saúde de conexão, feedback — cada um com token próprio, mesmo onde resolvem para a mesma cor), os 7 degraus tipográficos com peso/altura de linha/letter-spacing, raios, sombra de elevação, durações de motion e os breakpoints de §16 (`tablet:` 640px, `desktop:` 1280px). Nenhum valor de §5 ficou de fora e nenhum componente usa a escala crua do Tailwind.
- **Modelo de domínio (§2) tipado** em `src/domain/types.ts` — todas as entidades da tabela, inclusive as que só serão usadas nas Camadas 2-3 (`VoiceSession`, `ScreenShareSession` com `firstLevelRelays` de 2.4.2, `ModerationAction`, `Thread`, `Attachment`, `InvitePreview` com os 4 desfechos de 0.3).
- **Dataset de referência (§2) completo** em `src/mocks/dataset.ts`: Ana/Rafael/Bianca/Diego/Fernanda, as 3 comunidades com seus `hostStatus` (incluindo Ateliê Aberto já nascendo `offline` para o fluxo B4), a estrutura de canais/categorias de Vale do Código com as não-lidas e o `#ajuda-backend` silenciado, os 4 cargos com o catálogo de permissões de §10 (3.2), a transcrição de `#geral`, a thread de moderação, o anexo de 1.24 GB a 62%, o convite `x7K2qM`, as duas entradas do log de auditoria e as sessões de voz/compartilhamento de 2.3/2.4.
- **Componentes de §6 usados por 0.1**, em `src/components/ui/`: `Button` (5 variantes, incluindo loading com spinner que substitui o label sem mudar a largura — §17), `TextField` (default/focus/erro/disabled, contador e mensagem inline), `Avatar` (P/M/G, iniciais ou emoji, dot de presença com recorte de 2px e o dot vazado de offline, anel de fala ativa com waveform) e `Spinner`.
- **Roteamento de §4**: exatamente duas rotas (`/` e `/invite/:code`) em `react-router`, com `/` resolvendo por estado e qualquer outra URL redirecionando para `/`. Nada de painel, modal ou canal selecionado no router.
- **Tela 0.1 e fluxo A1 integralmente**, incluindo as exceções: nome só com espaços dá erro inline em vez de submeter, `Enter` com campo inválido mostra o mesmo erro sem navegar, contador vira `feedback-warning` acima de 28/32, "Gerar outra cor" nunca devolve a cor atual, loading de ~600ms e transição de saída em `duration-slow` antes de a rota trocar. Identidade persistida via `persist` do Zustand.
- **Fluxo A2, passos 1-2**: `/invite/:code` consome a URL, guarda o código pendente (normalizando link completo ou código curto, em qualquer caixa) e devolve para `/`, que mostra o onboarding quando não há identidade. Os passos 3-5 dependem de 0.3.

#### Observações

- **Tokens aplicados como variáveis CSS**, via `@theme static` do Tailwind 4: cada token de §5 existe como custom property em `:root` *e* como utilitário semântico. Os nomes de utilitário carregam o prefixo do namespace do Tailwind — `bg-surface-app`, `text-text-primary`, `border-border-default`, `text-heading-1` —, e as durações de motion, que não têm namespace próprio no Tailwind 4, são consumidas como `duration-(--duration-base)`.
- **Avatar: preenchimento sólido + tinta `surface-app`.** As 7 cores de cargo são validadas em §5.4 para contraste *como texto sobre superfície escura*; usadas como fundo, texto branco seria ilegível sobre `role-gold`. A paleta de avatar é o conjunto curado de §5.4 + o accent do produto — nenhuma paleta nova foi inventada.
- **Campos do domínio em inglês, textos de interface em português.** A spec descreve os campos em português (`souEuOHost`, `naoLidas`); o código usa o equivalente em inglês, com o mapeamento anotado onde não é óbvio.
- **Uma mensagem a mais no dataset:** §11 (B8) exige o card do anexo em `#geral`, mas a transcrição de §2 não o inclui. O anexo foi pendurado numa mensagem de Rafael às 08:52, *antes* do bloco transcrito, para não alterar a sequência documentada.
- **`prefers-reduced-motion` respeitado globalmente** — todo motion desta spec é decorativo, então desligá-lo não custa informação nenhuma.
- **Pendência deliberada:** `src/routes/ShellPlaceholder.tsx` não é uma tela da spec. Ocupa o destino do fluxo A1 enquanto 0.2/1.1 não existem e **deve ser deletado** quando a Camada 1 entrar — é o único arquivo descartável desta parte.
- **Dependências adicionadas:** `react-router-dom` (§4), `lucide-react` (§5.7) e `@fontsource-variable/inter` (§5.5, auto-hospedada, sem CDN).

#### Verificação feita (§19)

Todos os estados listados em 0.1 foram alcançados e conferidos em navegador headless: vazio/disabled, preenchendo, erro por espaços, erro por `Enter` inválido, contador em warning, confirmando (loading) e sucesso. Também conferidos: persistência da identidade e do convite pendente, `/invite/x7K2qM` sem identidade caindo no onboarding com o código guardado, e o layout de 0.1 em Mobile (card em 100% menos 32px, sem overflow horizontal). `tsc -b`, `vite build` e `oxlint` passam limpos.

#### Próxima parte sugerida

Fechar a Camada 0: **0.2 Hub vazio → 0.4 Criar comunidade → 0.3 Entrar via convite + preview**, que juntos tornam os fluxos A2 e A3 percorríveis de ponta a ponta. Exige uma store de comunidades (lista de participação + comunidade/canal ativos com `persist`, §4) e os componentes `Modal`, `Toast` e `Badge` de §6. O shell (1.1) entra junto ou logo depois, já que 0.2 é definido como o shell com o rail vazio.

### Parte 2 — Camada 0 completa (0.2, 0.4, 0.3) — implementada em 2026-08-11

**Escopo:** as três telas restantes da camada de entrada, mais o rail do shell (1.1) — sem ele o Hub vazio não existe, já que 0.2 é definido como "o shell com o rail contendo só o botão +". A lista de canais e a área de conteúdo do shell continuam fora.

#### O que está funcional

- **0.2 Hub vazio** com o texto de apoio exato da spec, ilustração de nós conectados, e os dois CTAs abrindo 0.4 e 0.3. Aparece sempre que `comunidades.length === 0` e é substituído assim que a primeira entra.
- **Rail de comunidades (§8, 1.1)** — 72px, ordem de entrada, barra vertical `accent-default` no ativo, ícone que sai de circular para `radius-lg` no ativo/hover, tooltip com o nome após 500ms, host offline com opacidade 60% + dot `conn-offline`, botão "+" com menu (criar/entrar) e avatar da identidade no rodapé.
- **0.4 Criar comunidade e fluxo A3 completo** — nome 2-40 com contador, seletor de ícone cor+iniciais, descrição opcional até 120, o **aviso permanente e não-dispensável** sobre a comunidade depender desta máquina (ícone `conn-degraded`), loading de 600ms, toast "X criada — você é o host", e a comunidade nascendo com categoria "GERAL", canal `#geral` e cargo Fundador atribuído. Nome duplicado gera aviso não-bloqueante, não erro — não existe unicidade global em P2P.
- **0.3 Entrar via convite e fluxo A2 completo**, com os cinco desfechos de preview alcançáveis: válido (Vale do Código, 340 membros, convite de Rafael Mendes), inválido, revogado (tratado como inválido, sem diferenciar para o usuário), banido (ícone acinzentado, sem contagem de membros nem quem convidou) e já-é-membro (botão único "Ir para a comunidade"). Passo 1 valida ao colar/digitar com debounce de 400ms; passo 2 mostra skeleton antes do card; entrar leva 800ms.
- **Chegada por `/invite/:code`**: sem nenhuma comunidade, o preview ocupa a tela inteira (não há shell por trás); com o rail já povoado, é modal sobre o shell. Cancelar consome o convite pendente em vez de reabrir o preview em loop.
- **Componentes novos de §6**: `Modal` (sobre `<dialog>` nativo), `Toast` + pilha, `Tooltip`, `Skeleton`, `TextArea` e `Menu`.
- **Stores novas**: `communityStore` (participação, comunidade/canal ativos, comunidades criadas, tudo persistido), `uiStore` (overlay aberto) e `toastStore`.

#### Observações

- **Duas fontes de dado convivem de propósito.** As comunidades de §2 vivem nas fixtures — o "mundo" que já existe — e a store guarda apenas de quais Ana participa; comunidades criadas no mock não existem em fixture nenhuma e moram na store. Resolver um id sempre passa por `selectCommunity`, que consulta os dois lugares.
- **Selectors que montam array novo passam por `useShallow`.** `useCommunityStore(selectJoinedCommunities)` derrubava o app com "Maximum update depth exceeded": o Zustand v5 compara por referência e um array recriado a cada render entra em loop. O acesso correto é o hook `useJoinedCommunities()`; o seletor cru ficou reservado para `getState()`.
- **Duas correções específicas do `<dialog>` nativo**, ambas encontradas em teste de navegador: o `preventDefault` do `onCancel` sintético do React não segura o dialog (precisa de listener nativo), e o close watcher do Chrome ignora esse `preventDefault` quando não houve ativação do usuário na página — daí a rede de segurança que reabre o dialog se o React ainda o considera aberto, preservando a ordem do top layer. Sem isso, `Esc` com formulário sujo fechava o modal por baixo da própria confirmação de descarte.
- **`h-fit`, não `h-auto`, no modal:** o `<dialog>` nativo vem com `inset: 0`, e altura automática entre top e bottom fixos estica o modal para a viewport inteira.
- **Três códigos de convite de mock** (`x7K2qM` válido, `X7REV0` revogado, `X7BAN1` banido) existem só para tornar os desfechos de 0.3 alcançáveis, como pede §19.1 — não fazem parte de §2. O estado "banido" é um atalho: no produto o banimento é da identidade, não do convite.
- **Afinador de estado de desenvolvimento** (`DevBar`, canto inferior esquerdo, só em `import.meta.env.DEV`): carrega o rail de §2 de uma vez, zera comunidades, apaga a identidade e lista os códigos de teste. É o painel recomendado por §19.1, explicitamente fora da spec de produto.
- **Pendência deliberada:** `CommunityWorkspacePlaceholder.tsx` ocupa as colunas de lista de canais e conteúdo até a Camada 1 chegar. É o único arquivo descartável desta parte — `ShellPlaceholder.tsx`, da parte 1, foi removido.

#### Verificação feita (§19)

Fluxos A2 e A3 percorridos de ponta a ponta em navegador headless, com input real de mouse e teclado (clique sintético não gera ativação do usuário e muda o comportamento do `<dialog>`). Conferidos: texto exato de 0.2; os cinco desfechos de 0.3, incluindo que o preview de banido não vaza contagem de membros nem quem convidou; contadores e aviso permanente de 0.4; confirmação de descarte por `Esc` com o formulário preservado ao voltar; convite pendente limpo ao cancelar; as duas variantes de layout de `/invite/:code`; estados do rail com o dataset de §2 carregado; e o modal em Mobile ocupando 390×780 sem cantos arredondados nem overflow horizontal. Zero erros de console. `tsc -b`, `vite build` e `oxlint` limpos.

#### Próxima parte sugerida

**1.1 Shell principal** completo: lista de canais (240px) com categorias colapsáveis, badges de não-lidas/menções, canal silenciado e participantes inline nos canais de voz; área de conteúdo; painel de membros (1.3). Isso remove o último placeholder e abre caminho para 2.1 (canal de texto), a tela onde o tempo de uso se concentra.

### Parte 3 — Lista de canais (1.1) + canal de texto em leitura (2.1 parcial) — implementada em 2026-08-11

**Escopo:** as duas colunas que faltavam no shell — lista de canais e área de conteúdo — com o canal de texto em **modo leitura**. Tudo que depende do composer (envio, markdown, autocomplete de menção 2.1.1, reações, toolbar de hover, thread 2.2) ficou deliberadamente de fora para não entrar pela metade. O painel direito de 280px (busca 1.2, membros 1.3, thread 2.2) também continua fora.

#### O que está funcional

- **Lista de canais (§8, 1.1)** — 240px em `surface-sidebar`, nome da comunidade no topo, categorias colapsáveis com o estado **lembrado por comunidade** e persistido (`collapsedCategoryIds` no `communityStore`), canais na ordem de criação (§14).
- **Item de lista de canal (§6) com todos os estados obrigatórios**: default, hover, ativo (`accent-muted-bg`), não-lido (texto em `text-primary` + peso de ênfase + dot na borda da lista), menção pendente (badge numérico `feedback-danger`, trunca em "99+"), silenciado (ícone mudo, texto em `text-tertiary`, sem destaque de não-lido) e canal de voz com gente dentro (pill "AO VIVO" + uma linha por participante abaixo do nome, com avatar e nome de exibição). No dataset de §2 os cinco estados coexistem na mesma tela: `#avisos` não-lido, `#geral` ativo + não-lido + 1 menção, `#ajuda-backend` silenciado, `Sala de Estudos` com Rafael/Diego/Bianca, `Papo Aberto` vazio.
- **Cabeçalho do canal (§9, 2.1)** — ícone por tipo, nome, tópico separado por divisória e os quatro ícones de ação à direita.
- **Lista de mensagens em leitura (§9, 2.1)** — agrupamento de mensagens consecutivas do mesmo autor dentro de 5 min (avatar e nome só na primeira; a hora aparece na medianiz no hover), separador de data, divisor "Novas mensagens", rótulo "(editado)", mensagem fixada (rótulo "Fixado" + superfície um degrau acima), resposta inline com autor e trecho da mensagem respondida, pill de menção em `accent-muted-bg`, nome do autor colorido pela cor do cargo mais alto (§5.4) e scroll-to-bottom ao entrar no canal.
- **Card de anexo (§6, §11 B8)** — `aula-webrtc-completa.mp4`, 1,24 GB, barra de progresso em 62% e "3 peers + host disponíveis", com os desfechos "Baixado · Disponibilizando para outros" e "Indisponível no momento" derivados dos próprios campos de `Attachment`.
- **`#avisos` somente-leitura** para quem não é Moderador+: no lugar do composer entra o aviso "Só moderadores podem postar aqui". A regra é por cargo (`selectIsChannelReadOnly`) — basta um cargo fora da lista de somente-leitura para liberar, então Ana (Contribuidora) lê e Bianca (Moderadora) postaria.
- **Empty state de canal sem mensagem** — "Este é o início de #nome-do-canal" com uma frase explicando o motivo (§12), alcançável em `#apresentações`, `#ajuda-frontend`, `#avisos` e no `#geral` de qualquer comunidade recém-criada.
- **Mobile (§16)**, parcial: abaixo de 640px a lista de canais e o conteúdo passam a ocupar uma coluna por vez, com seta "voltar" no cabeçalho do canal.

#### Observações

- **Onde fica "lido até aqui".** O divisor "Novas mensagens" precisa de uma âncora, e a spec não dava uma quando este documento foi escrito: entrou `firstUnreadMessageId` no `Channel` (no canal, não na mensagem — quem leu é quem lê). A resposta de Ana aparece *abaixo* do divisor de propósito: o divisor marca onde a leitura parou e só se move quando o canal é reaberto.
  **Correção de 2026-09-06 — a âncora é `firstUnreadSeq`, não um id.** A spec passou a dar
  uma: `local_read_state.firstUnreadSeq` (§6.15), entregue em `ChannelDto.firstUnreadSeq`
  (§15.6). O campo de id nunca teve escritor — nada no produto o preenchia, e o
  `<UnreadDivider>` simplesmente não renderizava —, e não poderia ter: o id da primeira não
  lida não existe antes de a página que a contém ser carregada, enquanto o `seq` existe desde
  a leitura anterior. `Channel.firstUnreadSeq` casa com `Message.seq`, e as bolhas otimistas
  (que não têm `seq`) nunca são a âncora, que é o comportamento certo.
- **Não-lidas não zeram ao abrir o canal.** §19.1 pede que todo estado continue alcançável no mock; se abrir `#geral` limpasse o contador, o estado "ativo + não-lido + menção" e o próprio divisor sumiriam no primeiro clique e não voltariam. O contador só vai virar dinâmico quando houver envio de mensagem (Parte 4).
- **O `unreadCount` de 12 em `#geral` nunca vira número na tela** — §6 manda dot para não-lido e badge numérico só para menção, então o 12 acende o dot e o badge mostra 1, a menção. Não é inconsistência com os 6 itens da transcrição de §2.
- **Quem é a identidade local dentro de uma comunidade.** Nas comunidades de fixture ela ocupa o lugar de Ana Torres (`selectLocalMemberRoleIds`) — o mock não tem rede para materializar duas pessoas, e §19.2 pede que Ana seja a mesma entidade em toda tela; nas comunidades criadas no app, é a fundadora. É o que decide o somente-leitura de `#avisos`.
- **Canal de voz não é clicável.** Entrar em voz não troca a área de conteúdo (§4) — a resposta certa ao clique é a barra de chamada persistente de 2.3.1, que ainda não existe. A linha fica com o visual completo (pill + avatares) e sem afordância de clique, em vez de fingir uma chamada.
- **Os quatro ícones de ação do cabeçalho ficam visíveis e inativos** (`aria-disabled`, com tooltip nomeando a ação): os destinos são painéis das partes seguintes (2.2, fixados, 1.2, 1.3). A regra de esconder-em-vez-de-desabilitar de §15 vale para ação de moderação sem permissão, não para navegação que ainda não existe.
- **Categoria colapsada esconde todos os canais**, inclusive os não-lidos. A spec só descreve colapsar (§8, 1.1); manter não-lidos visíveis é convenção do Discord que ela não pede.
- **Banner de host offline não entrou.** Ateliê Aberto abre em modo cache sem banner no topo do conteúdo — ele faz parte do fluxo B4, junto com a fila de mensagens pendentes do composer, e viria pela metade sem ele. Hoje o sinal de host offline está só no rail (ícone opaco + dot `conn-offline`).
- **Mobile ainda não tem a tela 1 de §16**: o rail continua rail em vez de virar lista vertical com nomes. As telas 2 e 3 (canais → conteúdo, com "voltar") funcionam.
- **Histórico curto encosta na base** da área de rolagem, como em qualquer chat — é onde o composer vai encostar na Parte 4.
- **Componentes novos de §6**: `Badge` (contagem numérica com "99+" e pill "AO VIVO"). O restante saiu de composição dos que já existiam.
- **Placeholders zerados:** `CommunityWorkspacePlaceholder.tsx` foi removido. Não há mais nenhum arquivo descartável no projeto.

#### Verificação feita (§19)

Todos os estados acima conferidos em navegador headless (1440×900 e 390×780), com o dataset de §2 carregado: os cinco estados do item de lista convivendo na mesma lista; 6 mensagens renderizando 5 blocos de autor (as duas de Diego, a 4 min de distância, agrupam) com a hora aparecendo na medianiz só no hover; separador "HOJE", divisor "Novas mensagens", "(editado)", "Fixado", "respondendo a Bianca Souza", pill `@Ana Torres` e o card do anexo com "1,24 GB · 3 peers + host disponíveis" e 62%; aviso de somente-leitura presente em `#avisos` e ausente em `#apresentações`; colapso de "TEXTO" escondendo os canais, gravado em `localStorage` (`{"com-vale-do-codigo":["cat-vale-texto"]}`), sobrevivendo ao reload e **não** vazando para o "GERAL" de Clã Noturno; comunidade aberta pela primeira vez (Ateliê Aberto) destacando na lista o mesmo canal que abriu no conteúdo; e Mobile sem overflow horizontal (`scrollWidth` 390 em viewport de 390), com a seta "voltar" alternando as duas colunas. Zero erros de JavaScript e nenhum aviso de console — a única entrada de erro é o `GET /favicon.ico` 404, do scaffold: o projeto não tem favicon nenhum. `tsc -b`, `vite build` e `oxlint` limpos.

Duas correções nasceram dessa verificação: numa comunidade aberta pela primeira vez o conteúdo caía no primeiro canal de texto mas a lista não destacava nada (a lista lia a store, o conteúdo lia o fallback — agora o id vem resolvido de cima, de uma fonte só), e a lista de mensagens passou a encostar na base em vez de flutuar no topo de uma área vazia.

#### Próxima parte sugerida

**2.1 completa + 2.2** — composer (com os estados de §6: vazio, com texto, anexo em envio, fila offline), envio, markdown básico, autocomplete de menção (2.1.1), reações, toolbar de hover na mensagem e painel de thread. É o que transforma o canal de leitura em canal de uso, e o composer é pré-requisito do fluxo B4 (fila offline) e do banner de host offline que ficou de fora aqui.

### Parte 4 — Composer, envio e fluxo B4 — implementada em 2026-08-11

**Escopo:** o canal de texto deixa de ser só leitura. Composer com anexo, envio, markdown básico, autocomplete de menção (2.1.1) e os estados P2P que só existem quando dá para escrever: fila local com host offline e banner de saúde do host (fluxo B4). Reações, toolbar de hover na mensagem, editar/deletar/fixar e o painel de thread (2.2) ficaram para a parte seguinte — dependem do mesmo slot de painel deslizante de 1.2/1.3 e andam juntos.

#### O que está funcional

- **Composer (§6, §9 2.1)** — textarea nativo que cresce até 40% da viewport antes de rolar, placeholder "Conversar em #canal", `Enter` envia e `Shift+Enter` quebra linha. Botão de anexo abre o seletor do SO, o arquivo escolhido vira chip com nome, tamanho e "x", e o erro inline "Arquivo muito grande" pertence ao mock: desde a emenda de 2026-09-04 (`backend-v2.md` §13.8) **não há teto de produto por arquivo** nem cota por membro, e o que o composer real precisa nomear é `E_STORAGE_FULL` — sem espaço em disco —, não tamanho (§11, C9).
- **Fluxo C9 inteiro** — a mensagem entra na lista na hora com opacidade reduzida, o anexo mostra "Enviando…" com barra de progresso, e a confirmação (~800ms) devolve a opacidade normal e transforma o anexo em card de seeding ("Disponibilizando para outros" — o arquivo é de Ana, ela é a origem dele).
- **Markdown básico (§0, premissa 8)** renderizado só depois do envio, sem preview WYSIWYG: negrito, itálico, código inline, bloco de código monoespaçado, `[texto](url)` e URL solta. Sem dependência nova — são ~80 linhas em `lib/markdown.tsx`, e o resultado é sempre elemento React, nunca HTML injetado.
- **Autocomplete de menção (§9, 2.1.1) completo** — `@everyone` no topo (só para quem tem `mention_everyone`; Ana tem, como Contribuidora), seção CARGOS com swatch da cor do cargo e contagem de membros, seção MEMBROS com avatar P, dot de presença, nome na cor do cargo principal e o cargo como secundário. `↑`/`↓` com wrap-around, `Enter` e `Tab` confirmam, `Esc` fecha mantendo o texto como texto comum, espaço ou pontuação encerram o filtro. A menção confirmada fica destacada dentro do composer e um único `Backspace` remove o token inteiro.
- **Estados de entrega da mensagem (§6)** — enviando (opacidade), falha ("Não foi possível enviar" + "Tentar novamente", que reenvia) e fila offline (ícone de relógio + "Pendente — será enviada quando X voltar").
- **Fluxo B4 inteiro** — Ateliê Aberto abre com o banner `conn-offline` "Ateliê Aberto está offline — mostrando histórico salvo neste dispositivo"; o composer continua habilitado e o que Ana escreve entra na fila local; quando o host volta, o banner vira "Reconectando…" com pulse (`conn-reconnecting`), o rail perde o dot de offline e, ao estabilizar, a fila é entregue e o banner some.
- **Indicador "está digitando…"** (§9, 2.1) no rodapé, acima do composer, com os pontos animados de §17.
- **Banner de status (§6)** como componente próprio, com os quatro tons de `conn-*` — é o mesmo que 2.4 vai usar para reparo de árvore.

#### Observações

- **A variante nova da armadilha do Zustand v5.** A Parte 2 já registrou que selector que monta array novo precisa de `useShallow`. Aqui isso **não bastou**: `useShallow` compara elemento a elemento por referência, e o seletor de candidatos de menção construía objetos novos a cada chamada — todo render era "diferente" e o app voltou a cair com "Maximum update depth exceeded". A regra completa é: `useShallow` só resolve quando os *elementos* já são estáveis. Montar objeto derivado é trabalho de `useMemo` sobre entradas estáveis, não de selector.
- **Cursor reposicionado em efeito de layout, nunca em `requestAnimationFrame`.** Inserir ou apagar uma menção mexe no texto por fora do input e exige recolocar o cursor. Com `rAF` o reposicionamento chega *depois* da próxima tecla quando o usuário digita rápido, e o texto sai embaralhado — foi exatamente o que o teste de navegador pegou (o `@bi` seguinte virava `ib@` e era enviado como mensagem). `useLayoutEffect` acerta antes do próximo evento.
- **Token de menção destacado, não editável-por-pill.** §9 2.1.1 pede um token visual dentro do composer. Em vez de trocar o textarea por `contenteditable` (que custaria seleção, undo e IME), o destaque vem de um espelho alinhado atrás do campo — mesma fonte, mesmo padding, mesmo wrap. O comportamento de §2.1.1 fica inteiro; o que o espelho não faz é dar padding horizontal ao token, que deslocaria o texto real.
- **Depois de `Esc`, a menção segue texto comum enquanto for editada.** A spec diz o que `Esc` faz, não o que acontece se o usuário continuar digitando o mesmo token. Aqui o dropdown só volta num `@` novo — coerente com "vira texto comum" e com o gênero.
- **A ordem dos membros segue a regra, não o exemplo.** §9 2.1.1 manda ordenar por presença e alfabeticamente dentro do grupo, mas o exemplo mockado lista "Rafael, Diego, Bianca", que não é alfabético. Vale a regra: Bianca, Diego, Rafael (online) e depois Fernanda (ausente). A identidade local também não aparece na própria lista — mencionar a si mesma não serve para nada, e o exemplo da spec já omitia Ana.
- **`connectionStore` é a fonte única de saúde de host.** O `hostStatus` da fixture diz como a comunidade *nasce*; o que muda em sessão vive na store e sobrepõe. Rail, banner e composer leem do mesmo lugar, então não podem discordar. Não é persistido: estado de conexão é sempre do agora.
- **Mensagens enviadas não são persistidas.** Recarregar devolve o canal ao estado documentado em §2 — que é justamente o que §19 manda conferir.
- **Sem check de entregue.** §11 B4 fala em "ícone de relógio em vez de check de entregue", mas §6 não lista "entregue" entre os estados da linha de mensagem, e um check em toda mensagem seria ruído. Só o desvio (fila, falha) aparece.
- **Fora do composer nesta parte:** os botões de emoji e de formatação da toolbar de §6. O seletor de emoji não tem spec própria e vai ser usado duas vezes — no composer e nas reações —, então entra junto com elas. Markdown, como §11 C9 descreve, é digitado.
- **Não-lidas continuam estáticas.** Abrir um canal ainda não zera o contador, pelo mesmo motivo da Parte 3 (§19.1: os estados precisam seguir alcançáveis).
- **Afinador de desenvolvimento ampliado** (§19.1): derrubar o host da comunidade ativa, trazê-lo de volta (com a reconexão de B4), forçar a falha do próximo envio e pôr Diego digitando. Sem rede real, nenhum desses estados é alcançável de outro jeito.

#### Verificação feita (§19)

34 checagens em navegador headless com teclado real (1440×900 e 390×780), cobrindo C9 e B4 de ponta a ponta: markdown renderizando negrito/código/link depois do envio; a mensagem aparecendo opaca e confirmando; lista default do autocomplete exatamente como §9 2.1.1 descreve (`@everyone` → Fundador, Moderador, Contribuidor → Bianca, Diego, Rafael, Fernanda), cargo base "Membro" ausente por não ser mencionável, `@bi` filtrando só Bianca, wrap-around do `↑` no topo, `Esc`, `Tab`, token destacado e `Backspace` apagando a menção inteira; chip de anexo, "Enviando…" e o card virando seeding; falha de envio e reenvio; banner offline, mensagem na fila, "Reconectando…", rail perdendo o dot e a fila sendo entregue; indicador de digitando; `#avisos` seguindo sem composer; e Mobile com composer e sem overflow horizontal. Nenhum erro de JavaScript — a única entrada de erro no console segue sendo o `GET /favicon.ico` 404 do scaffold. `tsc -b`, `vite build` e `oxlint` limpos.

Duas correções nasceram dessa verificação, ambas descritas em Observações: o loop de render do seletor de menções e o cursor reposicionado por `requestAnimationFrame`.

#### Próxima parte sugerida

**Painel deslizante e o que vive nele** — toolbar de hover na mensagem (reagir, responder, responder em thread, "⋯"), reações com seletor de emoji, editar/deletar/fixar com o menu de contexto de §15, e o painel de thread (2.2). Os três painéis do slot direito (thread 2.2, membros 1.3, busca 1.2) compartilham o mesmo componente e a regra de "abrir um fecha o outro" (§6), então vale construir o slot uma vez e encaixar 1.3 e 1.2 na sequência.

### Parte 5 — Ações na mensagem: toolbar, reações e menu de contexto — implementada em 2026-08-11

**Escopo:** tudo que acontece *na própria mensagem*. A barra de ações de hover, o menu de contexto de §15 com seus itens por permissão, reações com seletor de emoji, responder inline, editar, deletar, fixar e copiar link. O painel de thread (2.2) e os outros dois painéis do slot direito (membros 1.3, busca 1.2) ficaram juntos para a parte seguinte — os três dividem o mesmo componente deslizante e a regra de "abrir um fecha o outro" (§6).

#### O que está funcional

- **Barra de ações de hover (§6, §9 2.1, §17)** — aparece com fade, sem deslocar o texto, ancorada no canto superior direito da mensagem: reagir, responder e "⋯". Continua visível enquanto o menu ou o seletor de emoji estiverem abertos (senão o próprio movimento do mouse até o menu o fecharia) e também enquanto o foco estiver dentro da mensagem, para quem navega por teclado.
- **Menu de contexto (§6, §15)** — pelo "⋯", pelo botão direito, ou por long-press de 500ms no toque (§9, 2.1 responsividade). Ações de conteúdo primeiro, destrutivas por último, separadas por divisor. **Item que a permissão não autoriza não aparece**, nunca desabilitado: como Contribuidora, Ana vê "Adicionar reação", "Responder", "Fixar mensagem" e "Copiar link" na mensagem de outra pessoa — sem "Editar" e sem "Deletar".
- **Reações (§6, §9 2.1)** — chip com emoji e contagem, destacado quando a identidade local reagiu, alternando ao clicar; chip que zera some junto (§18). O emoji "salta" ao ser adicionado (§17). Seletor de emoji curado, sem dependência nova nem busca — mesma postura das 7 cores de cargo (§5.4).
- **Responder inline** — a barra "respondendo a X" aparece colada ao topo do composer, com cancelar; a mensagem enviada nasce com `replyToId` e a citação já renderizada (o preview de resposta existe desde a Parte 3).
- **Editar a própria mensagem (§13)** — editor inline, `Enter` salva, `Esc` cancela, `Shift+Enter` quebra linha. Esvaziar não salva: mensagem vazia se resolve com "Deletar" (§13), então o botão desabilita em vez de apagar por engano. Salvar marca "(editado)".
- **Deletar (§15)** — a própria mensagem some direto, sem confirmação (destrutivo reversível dentro da sessão); a de outro autor, só com `manage_messages`, passa por modal que nomeia a consequência exata ("A mensagem de Rafael Mendes será removida para todo mundo. Não pode ser desfeito.").
- **Fixar/desafixar** (Ana tem `pin_messages` como Contribuidora) e **copiar link da mensagem** com o toast "Link copiado" (§9, 2.1).
- **Composer completo (§6)** — o botão de emoji e os de formatação (negrito, itálico, código), que a Parte 4 tinha deixado pendentes esperando o seletor de emoji, agora existem.

#### Observações

- **Uma reação a mais no dataset.** §2 não transcreve reação nenhuma, mas §9 (2.1) exige o chip nos dois estados — com e sem a reação de Ana. Sem alguém já tendo reagido, "outros reagiram, você não" seria inalcançável, então a mensagem de Rafael das 09:14 nasce com 👍 de Diego e Bianca. Mesmo precedente da mensagem porta-anexo da Parte 1.
- **"Responder em thread" não está na toolbar.** §6 lista a ação, mas o destino é 2.2, que ainda não existe — abrir um painel inexistente seria pior que não oferecer. Entra junto com o painel.
- **Toda mutação é override por id.** Reagir, fixar, editar, deletar e trocar estado de entrega não tocam a fixture: viram um `Partial<Message>` por id no `messageStore`. Recarregar devolve o canal ao estado de §2 — que é o que §19 manda conferir. Deletar é lista de ids, não remoção.
- **Modal montado sob demanda.** Um `<dialog>` de confirmação por linha de mensagem (mesmo fechado) enchia o DOM e a árvore de acessibilidade com seis confirmações que ninguém pediu — apareceu na verificação, quando um seletor de texto casou com todas elas. Agora só monta quando pedido.
- **Afinador de cargo (§19.1).** Com uma identidade só, a UI que depende de permissão de moderação é inalcançável. O DevBar ganhou "Assumir <cargo do topo>", que sobrepõe os cargos locais da comunidade ativa; é o que torna verificáveis tanto "Deletar mensagem de outro autor" quanto o `#avisos` liberado para Moderador+. Não é persistido — cargo assumido é estado de sessão.
- **O link da mensagem é ilustrativo** (`p2p.app/m/<id>`): §4 define duas rotas e nenhuma delas é de mensagem. Quando a busca (1.2) existir, é ela que vai navegar até a mensagem, com o highlight breve de §9 (2.1).
- **Formatação some no Mobile.** Os três botões ficam a partir de Tablet para não espremer a barra do composer; o caminho equivalente (digitar `**`) continua disponível em qualquer largura, como §19.4 exige.
- **Sem "responder" nem "reagir" em canal somente-leitura** — as mesmas permissões que escondem o composer escondem as ações de escrita na mensagem.

#### Verificação feita (§19)

39 checagens em navegador headless: chip de reação nascendo sem destaque com contagem 2, indo a 3 destacado ao clicar e voltando ao clicar de novo; toolbar oculta sem hover e visível no hover; seletor de emoji abrindo, aplicando e fechando; menu de contexto com exatamente os itens que a permissão de Contribuidora autoriza; copiar link (conteúdo conferido no clipboard) e toast; fixar e desafixar trocando o rótulo "Fixado" de mensagem; responder inline com a barra no composer e a citação na mensagem enviada; edição inline com conteúdo carregado, vazio bloqueado, `Esc` descartando e "(editado)" aparecendo; deletar a própria mensagem sem modal; e, com o cargo assumido pelo afinador, "Deletar" aparecendo, o modal nomeando a consequência e o cancelar não deletando — mais o `#avisos` liberando o composer para o cargo alto e voltando a somente-leitura ao devolver o cargo. As 39 checagens da Parte 4 foram reexecutadas como regressão e seguem passando. Zero erros de console. `tsc -b`, `vite build` e `oxlint` limpos.

#### Próxima parte sugerida

**O slot de painel direito e seus três inquilinos** — painel deslizante (§6) com a regra de "abrir um fecha o outro", e dentro dele thread (2.2), membros (1.3) e busca (1.2, com `Cmd/Ctrl+K`). Vale notar uma contradição da spec a resolver ali: §5.6 e §16 descrevem o painel direito como **coluna fixa de 280px** no Desktop, enquanto §17 diz que abrir painel lateral **sobrepõe o conteúdo** no Desktop, para não causar reflow do texto em leitura. Duas seções contra uma linha — implementar como coluna e registrar a divergência, ou consultar quem escreveu a spec antes de decidir.

### Parte 6 — Painel direito: thread (2.2), membros (1.3) e perfil (1.4) — implementada em 2026-08-11

**Escopo:** o slot de painel deslizante e dois dos seus inquilinos, mais o popover de perfil que os dois acionam. A busca (1.2) ficou de fora — ela não é painel lateral, é command palette (ver Observações).

#### O que está funcional

- **Slot único de painel (§6, §15)** — membros e thread dividem o mesmo espaço, e abrir um fecha o outro por construção: o estado é um valor só no `uiStore`, não dois booleanos que poderiam ficar ambos verdadeiros. Fecha com `Esc`, com o "×" ou, no Tablet, clicando no scrim.
- **Layout por breakpoint (§16)** — **Desktop** coluna fixa no fluxo (280px membros, 320px thread), com o conteúdo cedendo espaço; **Tablet** overlay flutuante de 340px ancorado à direita, com scrim leve; **Mobile** tela cheia com "voltar".
- **1.3 Painel de membros** — agrupado por cargo do topo da hierarquia para baixo, com contagem no cabeçalho ("MODERADOR — 1"), avatar com dot de presença, nome na cor do cargo, ícone para quem está em voz agora, e busca rápida que filtra por nome (com empty state nomeando o termo). Cada membro aparece uma vez só, sob o cargo mais alto que tem.
- **1.4 Popover de perfil** — mesmo componente para os dois gatilhos que já existem (item da lista de membros e nome/avatar do autor de uma mensagem). Avatar G com presença, nome/apelido/identificador, cargos como pills coloridas e "Entrou em 3 de jan. de 2026" — a data que §8 usa no exemplo de Diego. Fecha com `Esc` ou clique fora, nunca navega, e não vaza da viewport (tenta a direita, cai para a esquerda, grampeia no topo). Em Mobile vira bottom sheet.
- **2.2 Painel de thread** — raiz fixada no topo separada por borda, respostas em ordem cronológica, composer próprio com placeholder "Responder na thread". Empty state "Seja o primeiro a responder" quando a thread acabou de nascer.
- **Entradas da thread** — o indicador "N respostas" sob a mensagem raiz no canal, e "Responder em thread" no menu de contexto (que a Parte 5 tinha deixado de fora justamente por não ter destino). Mensagem sem thread ganha uma na hora; com thread, o item vira "Ver thread".
- **Nome da comunidade abre os membros** (§8, 1.1) e o ícone "Membros" do cabeçalho do canal alterna o painel, ficando destacado enquanto ele está aberto.

#### Observações

- **A divergência de §17 foi resolvida a favor da coluna**, com aprovação de quem escreveu a spec: §5.6 (tabela do grid) e §16 (tabela de breakpoints) descrevem o painel direito como coluna fixa no Desktop; §17 diz que ele sobrepõe o conteúdo para evitar reflow do texto. Ficou coluna — duas seções contra uma linha —, e a divergência está anotada no próprio componente.
- **Larguras vêm de cada tela, não do grid genérico.** §5.6 lista "membros / thread — 280px"; §9 (2.2) pede 320px para a thread. Cada painel declara a sua e o slot honra.
- **A busca (1.2) não entra neste slot.** §15 a lista junto de membros/thread/configurações como painel deslizante, mas §8 (1.2) e §6 a descrevem como overlay centralizado no topo com scrim — command palette de `Cmd/Ctrl+K`. Vale a descrição da tela; a linha de §15 é a imprecisa.
- **Resposta de thread também aparece no canal.** É assim que §2 documenta: a resposta de Ana das 09:43 está na transcrição do canal *e* é a resposta da thread de moderação. A thread aqui é uma **vista** sobre as mensagens do canal, não um compartimento separado — diferente do Discord, igual ao dataset.
- **O indicador "N respostas" só aparece sob a raiz.** A resposta também carrega o `threadId`, e a primeira versão anunciava a thread embaixo das duas mensagens — apareceu na verificação, olhando o screenshot. Quem decide é o `rootMessageId` da thread, não a presença do campo.
- **Linha de mensagem dentro da thread não tem toolbar.** Reagir e responder ali abririam thread de dentro de thread, e a coluna de 320px não comporta a barra flutuante. A sub-conversa é leitura + composer.
- **Composer tem modo compacto.** No painel de 320px os seis controles espremiam o campo a ponto de o placeholder quebrar uma letra por linha (visto na verificação). O breakpoint do Tailwind mede a viewport, não o container, então quem sabe que o espaço é curto é quem monta o composer — a thread pede `compact` e perde os botões de formatação.
- **O grupo OFFLINE mostra só a contagem.** §2 define os offline de Vale do Código como um agregador ("307 offline"), sem registros individuais — não há lista para expandir, o que corresponde ao estado colapsado que §8 pede como padrão.
- **O popover de perfil não tem ações de moderação.** Atribuir cargo, timeout, expulsar e banir dependem de §10 (3.2/3.3) e do fluxo D12, que não existem. Para Ana, que é Contribuidora, o popover já está completo do jeito que está: a spec manda esconder o que a permissão não autoriza.
- **Ainda inertes no cabeçalho do canal:** "Threads" (lista de threads do canal, que a spec não detalha), "Mensagens fixadas" (aba de fixados, §6) e "Buscar" (1.2). "Membros" saiu da lista dos inertes.

#### Verificação feita (§19)

34 checagens em navegador headless: painel abrindo como coluna de 280px no Desktop com o conteúdo cedendo espaço; grupos por cargo na ordem da hierarquia com as contagens de §2 e o agregador "OFFLINE — 307"; busca rápida filtrando e explicando quando não acha; popover de perfil pelos dois gatilhos, com cargo em pill, a data de entrada de §8 e sem vazar da viewport; thread abrindo em 320px com raiz e resposta de §2, fechando o painel de membros ao abrir (slot único); resposta enviada dentro da thread aparecendo lá e elevando o indicador do canal para "2 respostas"; indicador ausente na mensagem que é resposta, não raiz; "Responder em thread" criando thread vazia; `Esc` fechando; nome da comunidade abrindo membros; e os três breakpoints (coluna 280 / overlay 340 com scrim / tela cheia 390 com "voltar"), sem overflow horizontal. As 39 checagens da Parte 4 e as 39 da Parte 5 foram reexecutadas como regressão e seguem passando. Zero erros de console. `tsc -b`, `vite build` e `oxlint` limpos.

#### Próxima parte sugerida

**1.2 Painel de busca** — command palette com `Cmd/Ctrl+K`, dois escopos (canal atual e comunidade inteira), chips de filtro (autor/canal/data/tipo), resultados agrupados por tipo, navegação por teclado, e o banner de "resultado potencialmente incompleto" quando o host está offline (o caso de Ateliê Aberto). É ela que fecha a Camada 1 e traz o highlight breve da mensagem alvo (§9, 2.1), que hoje não tem quem dispare. Depois disso sobram a Camada 2 de voz (2.3/2.4, a parte mais original da spec) e a Camada 3 de administração.

### Parte 7 — Busca (1.2) e fluxo C10 — implementada em 2026-08-11

**Escopo:** a última tela da Camada 1. Command palette com os dois escopos, filtros, resultados agrupados e a navegação que leva até a mensagem — incluindo o highlight de §9 (2.1), que existia na spec sem nada que o disparasse.

#### O que está funcional

- **Command palette (§8, 1.2)** — overlay centralizado no topo, 600px sobre scrim, `surface-elevated`; tela cheia no Mobile. Abre por `Cmd/Ctrl+K` de qualquer lugar dentro de uma comunidade ativa (escopo = comunidade) ou pela lupa do cabeçalho do canal (escopo = canal atual). Foco automático no campo, `Esc` fecha, clique fora fecha.
- **Escopo expansível** — no modo canal, um chip "Em #geral ×" mostra a restrição e removê-lo expande para a comunidade inteira, sem fechar nem perder o que já foi digitado. O placeholder acompanha ("Buscar em #geral" ↔ "Buscar em Vale do Código").
- **Filtros de §8 como chips** — Autor, Canal, Data (hoje / 7 dias / 30 dias) e Tipo (anexo / link / fixado). Cada um abre um menu, o chip aplicado mostra o valor e tem × próprio. Filtro sozinho, sem texto, já busca.
- **Resultados agrupados (§14)** — Mensagens, Canais, Membros, com a contagem no cabeçalho de cada grupo, teto de 20 por grupo e "Ver todos os resultados de mensagens" expandindo in-line. Mensagem mostra avatar, autor, canal e carimbo, com o trecho que casou destacado.
- **Navegação por teclado** — ↑/↓ percorrem os resultados dos três grupos como uma lista só, `Enter` ativa; o hover também move a seleção.
- **Fluxo C10 completo** — clicar (ou dar `Enter`) numa mensagem fecha a palette, abre o canal certo, rola até a mensagem e a destaca por ~1,5s em `accent-muted-bg`. Resultado de canal navega até ele; resultado de membro abre o painel de membros.
- **Estados de §8** — vazio mostra os canais visitados recentemente; digitando mostra skeleton; sem resultado diz "Nada encontrado para 'xyz'" e, se houver filtro, sugere removê-lo; e comunidade com host offline mostra o banner "Buscando só no histórico salvo neste dispositivo — Ateliê Aberto está offline".

#### Observações

- **A busca não é painel lateral.** §15 a lista junto de membros/thread/configurações como painel deslizante do slot direito, mas §8 (1.2) e §6 a descrevem como overlay centralizado com scrim — command palette. Vale a descrição da tela; a linha de §15 é a imprecisa. Divergência anotada no componente.
- **Histórico de canais visitados entrou na store.** O estado vazio de §8 pede "canais visitados recentemente", que não existia: `setActiveChannel` agora empilha até 5 ids por comunidade. É dado de sessão do leitor, como o colapso de categoria.
- **Canais e membros respondem só ao texto.** Filtrar "autor" ou "anexo" não se aplica a eles, e devolvê-los filtrados por critério que não os toca confundiria mais do que ajudaria. Os filtros valem para mensagens.
- **Resultado de membro abre a lista, não o popover.** O popover de 1.4 é ancorado num gatilho, e a palette fecha ao ativar — sem elemento para ancorar, o destino honesto é o painel de membros.
- **Mensagens mais recentes primeiro**, não por relevância: sem corpus grande, ordenar por score seria teatro; recência é um critério verdadeiro e previsível.
- **A busca varre só canais de texto.** Canal de voz não tem histórico para buscar.
- **Ainda inertes no cabeçalho:** "Threads" (lista de threads do canal, que a spec não detalha) e "Mensagens fixadas" (aba de fixados, §6). São os dois últimos.

#### Verificação feita (§19)

25 checagens em navegador headless: `Ctrl+K` e lupa abrindo com o escopo certo e o placeholder correspondente; foco automático; estado vazio com canais recentes; skeleton durante o debounce; a busca por "revisar" achando a mensagem de Bianca de §2 com canal, carimbo "hoje 09:41" e o trecho destacado; escopo expandindo de canal para comunidade; filtro de autor restringindo e a sugestão de remover filtro quando zera; filtro de tipo sozinho, sem texto; `Enter` navegando e destacando a mensagem alvo, com o highlight sumindo depois de ~1,5s; grupo de canais e navegação por teclado até ele; banner de resultado incompleto em Ateliê Aberto; e Mobile em tela cheia sem overflow horizontal. As 39 checagens da Parte 4, as 39 da Parte 5 e as 34 da Parte 6 foram reexecutadas como regressão e seguem passando. Zero erros de console. `tsc -b`, `vite build` e `oxlint` limpos.

Uma correção veio da verificação: o estado vazio ("canais recentes") piscava por 250ms no lugar do skeleton a cada primeira busca, porque a decisão olhava a query já debounced em vez da digitação viva.

#### Próxima parte sugerida

**Camada 2 — voz e compartilhamento de tela (2.3, 2.3.1, 2.4, 2.4.1, 2.4.2).** É o maior bloco que resta e o mais original da spec: grade de participantes com anel de fala, barra de chamada persistente que sobrevive à navegação entre comunidades, e o compartilhamento de tela com topologia estrela → árvore, fallback TURN, reparo de árvore, consentimento de repasse e painel do apresentador. Traz de uma vez os fluxos B5, B6, B7 e C11. Depois disso sobra a Camada 3 (3.1, 3.1b, 3.2, 3.3 + D12/D13), que destrava as ações de moderação do popover de perfil.

### Parte 8 — Voz e compartilhamento de tela (2.3, 2.3.1, 2.4, 2.4.1, 2.4.2) — implementada em 2026-08-11

**Escopo:** a Camada 2 de voz inteira, com os fluxos B5, B6, B7 e C11. Junto entraram duas dívidas antigas: o progresso do anexo, que não avançava sozinho (B8), e os botões do rail sem nome acessível, herdados da Parte 2. Ficaram de fora a Camada 3 inteira, os ícones "Threads" e "Mensagens fixadas" do cabeçalho do canal, e captura real de mídia — o mock simula.

#### O que está funcional

- **2.3 Canal de voz** — o canal de voz da lista, deliberadamente inerte desde a Parte 3, virou o ponto de entrada. Clicar entra na chamada e abre a grade **por cima** da área de conteúdo, sem trocá-la: o canal de texto continua atrás e segue destacado na lista (§4). Recolher devolve a barra persistente sem encerrar nada.
- **Tile de participante (§6)** — avatar, anel de fala (forma + movimento, nunca só cor) e ícones de estado sobrepostos: mudo, ensurdecido, câmera, compartilhando. Clicar abre o popover de perfil (1.4), que dentro da chamada ganha o **slider de volume individual** e, para quem tem `voice_mute_others`, "Silenciar nesta chamada".
- **Todos os estados de 2.3** — conectando (skeleton dos tiles + banner "Conectando…"), conectado, peer com problema pontual (sinal fraco só no tile dele), **mesh parcialmente degradado** (Bianca não conecta com Ana mas segue normal para os outros: tile "Sem conexão com você" + banner "Conexão instável com Bianca Souza") e falha total (banner `conn-failed` com "Tentar novamente").
- **Controles da chamada** — mudo, ensurdecer, câmera, compartilhar tela, atalho de dispositivos (visível e inativo até 3.1 existir) e sair, todos com nome acessível e ícones de 24px (§5.7).
- **2.3.1 Barra de chamada persistente** — Desktop/Tablet: 240×56 na base *da lista de canais*, `surface-elevated`, linha 1 com 🔊 + nome do canal (+ " · comunidade" só quando a chamada é de outra), linha 2 com a stack de avatares de 20px (3 + badge "+N") e os 3 controles compactos. Mobile: 390×64 fixa no rodapé da viewport, acima das três telas empilhadas, uma linha só e apenas **mudo e sair**, com alvo de toque de 44px. O **anel de fala continua visível na miniatura**, afinado para 1.5px; o badge "+N" nunca recebe anel.
- **Fluxo C11 inteiro** — trocar de canal de texto, trocar de comunidade e voltar: a chamada sobrevive a tudo, a barra acompanha (ganhando o sufixo da comunidade quando é outra) e clicar nela reexpande a grade sobre o conteúdo atual. Sair compartilhando pede confirmação nomeando a consequência; sem compartilhamento, sai direto.
- **2.4 Compartilhamento de tela** — badge de topologia ("Transmissão direta" com estrela até 5 espectadores, "Retransmissão em árvore" com nós acima disso), contagem de espectadores, seletor de qualidade, badge "Via TURN" com o tooltip de NAT restritivo, badge "Você está retransmitindo para N pessoas" só para quem de fato repassa, tela cheia, e o seletor simulado de janela/tela. Todas as transições usam banner não-bloqueante no topo do tile: "Otimizando distribuição…", "Reorganizando transmissão…", "Ninguém está assistindo agora" (§18) e a falha total com "Tentar novamente".
- **Fluxo B5 completo dos dois lados** — como espectadora (Rafael apresenta) e como apresentadora (Ana compartilha): preparando → estrela → otimizando → árvore → reparo → estável → encerrado.
- **2.4.1 / B6 Consentimento de repasse** — modal com o texto exato da spec, checkbox "Lembrar minha escolha para esta comunidade" (única coisa persistida desta parte), recusa sem tom de culpa e sem impacto, e a exceção da aba inativa: o modal **espera** o foco voltar em vez de assumir recusa por timeout.
- **2.4.2 Painel do apresentador** — só para quem apresenta, só em modo árvore: o badge ganha o ▾ e abre o popover de 280px com "Retransmitindo através de N pessoas" e uma linha por nó de primeiro nível (avatar, nome, dot de status, "retransmitindo para N pessoas"). Durante o reparo, a linha afetada pulsa em `conn-reconnecting` com o painel aberto e o badge ganha o dot pulsante com ele fechado; depois volta a `conn-ok`, com a contagem redistribuída. Nenhuma ação sobre nó individual — é painel de visibilidade.
- **Fluxo B7** e a exceção de B4 (voz com host offline é bloqueada com mensagem clara, em vez de tentar e falhar em silêncio).
- **Dívida do B8** — o progresso do anexo avança sozinho a partir dos 62% de §2 até "Baixado · Disponibilizando para outros", e a exceção do peer que cai no meio ("1 peer desconectou, continuando com 2") ficou alcançável.
- **Nome acessível nos botões do rail** — sem `aria-label`, o nome do botão de comunidade era o que estivesse desenhado: as iniciais, ou só o emoji.
- **Componentes novos de §6**: `Slider` (volume) e `Checkbox`. `Avatar` ganhou o degrau de 20px de 2.3.1 e `Popover`, o posicionamento abaixo do gatilho que 2.4.2 pede.

#### Observações

- **§2.4.2 pede duas coisas que não cabem na mesma tela, e as duas ficaram alcançáveis.** O conteúdo mockado põe Ana como nó de primeiro nível de um compartilhamento que ela não apresenta, enquanto o painel é exclusivo de quem apresenta — com uma identidade só, não dá para ver os dois ao mesmo tempo. Como espectadora, Ana recebe exatamente o badge "Você está retransmitindo para 2 pessoas" da spec; como apresentadora, vê o painel com a mesma aritmética (2 + 3 + os 2 nós = 7 espectadores). A distribuição é calculada, não fixa: o resto vai para o último nó, que é o que produz o 2 e o 3 do exemplo.
- **Quem falha no mesh é Bianca.** §9 (2.3) usa "Conexão instável com Diego Alves" no exemplo do banner e §11 (B7) diz que a conexão com Bianca falha. Vale o fluxo, que é o caminho percorrido; o sinal fraco de Diego — o outro estado, "problema pontual" — está no afinador.
- **Entrar na chamada abre a grade, mas nunca troca o conteúdo.** §9 (2.3) descreve a grade aparecendo ao entrar e §4 é taxativo que a área de conteúdo não muda. As duas coisas convivem porque a grade é overlay sobre a coluna de conteúdo: o canal de texto continua montado atrás, e recolher devolve a leitura no ponto em que estava.
- **Ensurdecer implica mudo** (e desensurdecer devolve a voz). A spec lista os dois controles sem definir a relação; é a convenção do gênero e evita o estado incoerente de "falo mas não ouço ninguém".
- **Um degrau de avatar a mais.** §6 fecha o Avatar em 24/32/80px, mas §9 (2.3.1) pede nominalmente 20px na stack da barra, com anel de 1.5px. Como 2.3.1 é a spec mais específica, entrou o degrau `xs`, usado só ali. A waveform não aparece nesse tamanho — 2.3.1 pede só o anel afinado, e as barrinhas em 20px viram sujeira.
- **Espectador de compartilhamento não é o mesmo que participante da chamada.** §2 já documenta isso: o compartilhamento de Rafael tem 7 espectadores num canal com 3 pessoas. A contagem do badge e a topologia leem a lista de espectadores; a grade mostra quem está na voz.
- **O consentimento é perguntado na transição estrela→árvore**, não a cada espectador novo — é quando a árvore passa a precisar de nó intermediário. Perguntar de novo a cada entrada viraria insistência, e a spec não pede.
- ~~**Qualidade é de quem assiste; parar é de quem apresenta.** §9 (2.4) lista as duas ações juntas sem separar por papel. Ajustar a própria recepção não afeta ninguém, então ficou disponível para todos; encerrar a transmissão, só para o apresentador.~~ **Corrigido em 2026-08-26 (§87, delta U-25).** A premissa era falsa: em estrela **não existe "própria recepção" para ajustar**. O perfil de §17.5 vira `maxBitrate` no `RTCRtpSender` do **apresentador**, então o pedido do espectador gastava o upload de outra pessoa — e essa pessoa não tinha como recusar. Resolução, taxa de quadros e qualidade passaram a ser de quem transmite; o espectador tem um controle só, "Ocultar vídeo", que é exibição local e não alcança a transmissão de ninguém. **Revisto em 2026-12-07 (B37):** "Ocultar vídeo" passou a parar de receber (`share.leave`). Continua sem alcançar a transmissão dos outros: quem apresenta só deixa de enviar a esta máquina (§9 2.4, emenda de 2026-12-07).
- **Tela cheia é CSS, não a Fullscreen API.** O objetivo é o tile ocupar a tela do app; pedir fullscreen do navegador exigiria gesto e permissão para um vídeo que não existe.
- **O volume individual aparece a partir da grade**, não da lista de membros. §8 (1.4) condiciona a "só se ambos em voz juntos", e é a grade que garante isso sem ambiguidade. "Ensurdecer nesta chamada" não existe: ensurdecer é estado de quem ouve, não algo que se aplica a outra pessoa — o equivalente é o slider em 0.
- **Sair é instantâneo.** §9 (2.3) lista um estado "saindo"; encerrar uma chamada local não tem latência para simular, e inventar meio segundo de espera seria teatro.
- **`useIsMobile` existe porque a diferença é estrutural.** Em Mobile a grade vira lista vertical, e carrossel horizontal acima de 4 participantes — isso muda o que é renderizado, não só como. Onde CSS resolve, continua valendo `tablet:`/`desktop:`; o hook não é atalho para isso.
- **Só a resposta ao consentimento sobrevive ao reload.** A chamada em si é estado do agora, como a saúde de host da Parte 4: recarregar devolve o app ao estado documentado em §2.
- ~~**Compartilhamentos simultâneos (§18) não entraram** — uma sessão de compartilhamento por chamada. É um edge case sem fluxo próprio, e a grade de tiles grandes que ele pede duplicaria toda a lógica de topologia por tile.~~ **Revertido em 2026-08-26 (§87, U-10 revogada).** O canal aceita várias transmissões, uma por apresentador, e a grade de tiles grandes de §18 voltou. O argumento de "duplicaria toda a lógica de topologia por tile" caducou com B26: não há mais topologia por tile a duplicar — a estrela é a única, e A20 tirou a árvore do v1.
- **Uma esquisitice pré-existente apareceu na regressão:** com o painel de membros e um popover de perfil abertos ao mesmo tempo, o primeiro `Esc` fecha só o painel — o popover, que está por cima, exige um segundo `Esc`. É a ordem de registro dos dois listeners de `Esc`, vinda da Parte 6. Não foi mexido nesta parte: cada `Esc` fecha uma camada, o que é defensável, mas quem encostar em 3.x pode querer inverter a prioridade.
- **Afinador de desenvolvimento ampliado** (§19.1): falha total do mesh, peer com sinal fraco, Rafael compartilhando, +1/0 espectadores, forçar TURN, queda de nó da árvore, falha na transmissão, esquecer o consentimento e o peer do anexo caindo. A queda de nó dispara **com 2s de atraso** de propósito: clicar no afinador fecha o popover de 2.4.2, e o estado a observar é justamente a linha pulsando com ele aberto.

#### Verificação feita (§19)

136 checagens em navegador headless (Chrome via CDP, com mouse e teclado reais — clique sintético não gera ativação do usuário), a 1440×900 e 390×780, distribuídas em cinco roteiros: voz e barra persistente (37), compartilhamento como espectadora (26), como apresentadora (27), bordas e dívidas (18) e regressão das Partes 3-7 (28).

Conferidos, entre outros: canal de voz clicável abrindo a grade sem trocar o conteúdo; "Conectando…" com skeleton e o mesh parcial de B7; anel de fala animado, com o peer sem mesh fora do ciclo de fala; os seis controles e o efeito de cada um no tile; a barra de 240×56 ancorada depois do rail com stack de 3 + "+1" e três controles; C11 completo, incluindo o sufixo da comunidade e a reexpansão; a sequência estrela → otimizando → árvore com 3, 5 e 6 espectadores; o texto exato do modal de consentimento, a recusa sem badge e a aceitação produzindo "Você está retransmitindo para 2 pessoas"; o reparo de árvore nas duas situações de 2.4.2 (painel aberto pulsando a linha, painel fechado pulsando o badge) e a volta a `conn-ok`; TURN com tooltip; falha de transmissão e retomada; o painel de 280px com a soma batendo com o badge; "Ninguém está assistindo agora" sem encerrar a transmissão; a confirmação de saída com compartilhamento ativo; a chamada sozinha com o hint de §18; voz bloqueada com host offline; o rail com nome acessível nos três ícones; o anexo saindo de 62% até "Baixado · Disponibilizando para outros" e o aviso de peer que cai; e, no Mobile, a barra de 390×64 fixa no rodapé com dois alvos de 44px, a grade em tela cheia e nenhum overflow horizontal. Zero erros de console. `tsc -b`, `vite build` e `oxlint` limpos.

Três correções nasceram da verificação: os espectadores do compartilhamento remoto passaram a ser encabeçados pela identidade local (sem isso Ana nunca virava nó de primeiro nível, e o badge de §2.4.2 era inalcançável); o afinador de "+1 espectador" passou a reconstruir a audiência a partir de quem está na chamada, e não só dos espectadores extras, para que a transição estrela→árvore fosse repetível; e a queda de nó ganhou o atraso de 2s descrito acima.

#### Próxima parte sugerida

**Camada 3 — administração (3.1, 3.1b, 3.2, 3.3 + fluxos D12 e D13).** É o que resta da spec: configurações de conta com diagnóstico de rede (onde o CGNAT de `CLAUDE.md:45` finalmente aparece nomeado), configurações da comunidade com convites e zona de perigo, gestão de cargos e permissões, e as ferramentas de moderação com o log de auditoria. É também o que destrava as ações condicionais do popover de perfil (1.4) — atribuir cargo, timeout, expulsar, banir —, hoje ausentes porque não têm destino, e o que aposenta o afinador de cargo do DevBar.

### Parte 9 — Camada 3: administração (3.1, 3.1b, 3.2, 3.3) — implementada em 2026-08-11

**Escopo:** a última camada da spec, com os fluxos D12 e D13. Configurações de conta, configurações da comunidade, cargos e permissões, ferramentas de moderação — e as ações condicionais do popover de perfil (1.4), que existiam na spec desde a Parte 6 sem destino para onde levar o clique. Com isto **toda a spec de §7 a §11 está em código**.

#### O que está funcional

- **3.1 Configurações de conta** — modal de 720px com as cinco tabs verticais de 180px. **Minha conta**: nome editável, "Gerar outra cor", identificador local e chave truncada em somente-leitura, e a zona de perigo com "Sair desta identidade" sob confirmação que diz o que não tem volta. **Dispositivos**: três selects, sliders de entrada/saída e "Testar microfone" com medidor de nível ao vivo. **Aparência**: informativa, sem toggle que não faz nada. **Notificações**: toggle geral mais Tudo / Só menções / Nada por comunidade. **Rede**: diagnóstico somente-leitura com os dois desfechos de §10 (NAT moderado e CGNAT), contagem de peers e re-execução com skeleton de ~1,5s.
- **3.1b Configurações da comunidade** — nome, descrição e ícone editáveis com **salvamento automático** (§13: debounce de 800ms e toast "Alterações salvas", sem botão Salvar); lista de convites ativos com quem criou, usos e expiração, copiar link, revogar e criar novo (expiração e limite opcionais); e a zona de perigo que muda com o papel: quem não hospeda vê "Sair da comunidade", quem hospeda vê **"Encerrar comunidade" com dupla confirmação** — §18 é explícita em que host não sai, encerra.
- **3.2 Cargos e permissões** — lista à esquerda ordenada por hierarquia, editor à direita: nome (1-32, obrigatório), as **7 cores curadas** (nunca color-picker livre), toggle "Mencionável", checklist de permissões agrupada nas quatro categorias de §10, e a aba "Membros com este cargo" com remoção por linha. Criar, editar, deletar (exceto Fundador e o cargo base Membro, com a confirmação que pergunta "Remover o cargo, não os membros?") e **reordenar a hierarquia por arrasto**, com o Fundador travado no topo.
- **3.3 Ferramentas de moderação** — sub-abas Log de auditoria / Banidos / Timeouts. O log traz as duas entradas de §2 com ícone por tipo, motivo, responsável e carimbo relativo, filtro por tipo de ação e "Carregar mais" em lotes de 25 (§14). Banidos abre com a **nota de honestidade fixa** de §10 e permite revogar. Timeouts mostra contagem regressiva ao vivo e remoção.
- **Fluxo D12 completo** — botão direito numa mensagem mostra "Banir <autor>" só para quem tem `ban_members` **e** hierarquia superior; o modal nomeia o alvo, aceita motivo e repete a nota de honestidade; confirmar dispara o toast, **tira as mensagens da pessoa do canal**, some com ela da lista de membros e registra a entrada no log em tempo real.
- **Fluxo D13 completo** — criar cargo em branco, nomear, escolher cor, marcar permissões, reordenar na hierarquia e atribuir a um membro pelo popover de perfil, com as duas exceções: não dá para arrastar acima do Fundador nem deletar o cargo base.
- **1.4 completo** — o popover ganhou "Atribuir cargo" (com a lista de cargos alternáveis), "Aplicar timeout", "Expulsar" e "Banir", todos condicionados a permissão **e** à regra de hierarquia de §10, num seletor único (`selectCanModerate`) em vez de repetir a checagem em cada ponto.
- **Componentes novos de §6**: `Tabs` (vertical e horizontal), `Toggle` e `Select` — o que faltava da linha de formulário. Entradas: avatar do rail → 3.1; engrenagem no cabeçalho da lista de canais e botão direito no ícone do rail → 3.1b.

#### Observações

- **O nome da comunidade continua abrindo os membros.** §8 (1.1) e §4 dizem que o nome no topo da lista de canais abre o painel de membros; §10 (3.1b) diz que ele abre as configurações. Duas seções contra uma: o nome ficou como estava e as configurações ganharam botão próprio ao lado, além do menu de contexto do ícone no rail que a própria §10 já oferecia como segunda porta.
- **A armadilha do Zustand v5 apareceu pela terceira vez, e agora na origem.** Editar a comunidade fazia `selectCommunity` mesclar fixture+override e devolver **objeto novo a cada chamada** — o app entrava em "Maximum update depth exceeded" no instante em que alguém digitava no nome. `useShallow` não salva disso (compara elemento a elemento por referência), e desta vez o problema não era do componente: era do seletor compartilhado. A correção é um cache `WeakMap` chaveado pelo próprio objeto de override, que morre junto com ele na próxima edição — assim toda tela que resolve uma comunidade ou um cargo recebe referência estável de graça.
- **Reordenar cargo tem arrasto e botões.** §10 (3.2) pede lista arrastável e §17 descreve o item levantando; o arrasto é por evento de ponteiro (não a API HTML5, que não sobrevive a teste com entrada real). Só que arrastar não existe no teclado, e §19.4 exige caminho equivalente — daí os botões de mover para cima/baixo, que aparecem no hover e no foco.
- **`deleteRole` entrou no domínio.** §2 lista quatro tipos de ação de moderação, mas o log de §2 já registra "criou o cargo Contribuidor", e o código da Parte 1 tinha acrescentado `createRole` e `revokeBan` por isso. Deletar cargo é o par que faltava.
- **Banir usa Diego, não `Usuário#4471`.** §11 (D12) narra o ban de `Usuário#4471`, que existe só como alvo no log de §2 — a pessoa foi banida há dois dias e não tem mensagem no canal para clicar com o botão direito. O fluxo é percorrido contra um membro real da transcrição, com o afinador de cargo assumindo o cargo alto; `Usuário#4471` segue aparecendo na lista de banidos, como §2 documenta, e é ele quem exercita "Revogar banimento".
- **O que a sessão edita não é persistido.** Nome de comunidade, cargos, convites criados, bans e timeouts são override de sessão, como as mensagens desde a Parte 4: recarregar devolve o app ao estado de §2, que é o que §19 manda conferir. Persistem só as preferências de 3.1 (dispositivos e notificações) — que são de quem usa, não da comunidade.
- **O afinador saiu de cima do avatar.** O DevBar estava em `left-4`, exatamente sobre o avatar da identidade no rodapé do rail — que agora é o gatilho de 3.1. Um afinador de desenvolvimento tapando um controle de produto é bug de dev, e apareceu no primeiro teste desta parte.
- **A esquisitice do `Esc` da Parte 8 foi corrigida.** Com painel e popover abertos ao mesmo tempo, o primeiro `Esc` fechava o painel de baixo e o popover exigia um segundo. Agora o painel ignora o `Esc` quando há popover ou modal aberto por cima: uma camada por vez, de cima para baixo.
- **`memberCount` dos cargos não é recalculado.** É o número que §2 documenta; recontar a cada atribuição faria a lista de Vale do Código discordar dos 340 membros da fixture, dos quais só 5 são materializados.

#### Verificação feita (§19)

70 checagens novas em navegador headless com entrada real (44 nas telas de configuração, 26 em moderação), a 1440×900 e 390×780. Conferidos, entre outros: o modal de 720×600 com as cinco tabs; medidor de nível animando durante o teste de microfone; aparência sem seletor de tema; os três níveis de notificação por comunidade; diagnóstico de rede com skeleton e conclusão; a Contribuidora vendo **só** a aba Geral e as abas Cargos/Moderação aparecendo com a permissão; convite criado, copiado e revogado; edição salvando sozinha com o nome novo aparecendo no shell atrás; os 4 cargos de §2 na ordem da hierarquia, as 7 cores, a reordenação e o Fundador travado; cargo novo com erro de nome obrigatório; log de auditoria com as duas entradas de §2, motivo, carimbo relativo e filtro por tipo; a nota de honestidade dos banidos; timeout aplicado, contado em regressiva e removido; "Banir" ausente para quem não tem permissão **e** ausente na mensagem do Fundador pela hierarquia; o ban levando as mensagens e o membro embora e registrando no log com o motivo digitado; a dupla confirmação de encerrar comunidade; e o Mobile com as tabs viradas lista, "voltar" e sem overflow horizontal.

As 136 checagens das Partes 3-8 foram reexecutadas como regressão e seguem passando — 206 no total. Zero erros de console. `tsc -b`, `vite build` e `oxlint` limpos.

Três correções nasceram da verificação: o loop de render de `selectCommunity` descrito acima, o afinador cobrindo o avatar do rail, e o log de "revogar banimento" que registrava o id cru em vez do identificador exibido quando o ban vinha da fixture de §2.

#### O que resta

Nenhuma tela **da spec como ela estava escrita naquele momento**. §7 a §11 estavam implementadas — Camadas 0, 1, 2 e 3, os 13 fluxos de então (A1-A3, B4-B8, C9-C11, D12-D13) e os estados transversais de §12. O que sobrava era fora do escopo: o backend P2P real (Hyperswarm/Hypercore/Hyperdht), que substitui as fixtures por réplica de verdade, e os itens marcados como fora do v1 no Apêndice A.

Depois disso a spec ganhou duas rodadas de correção, ambas pendentes de código: **§10 3.4** com os fluxos **D14/D15** (Parte 10), e os catorze buracos fechados na auditoria de 2026-08-12 (Parte 11). Ambas abaixo.

### Parte 10 — Gestão de canais e categorias (3.4, D14, D15) — implementada em 2026-08-12

**Por que esta parte existe:** a spec original ia da criação da comunidade direto pro uso dela, sem nunca dar um jeito de criar o segundo canal. Não foi corte — não estava em "Fora de escopo explícito" (§0) nem no Apêndice A, os dois lugares onde todo corte foi registrado. Três indícios de que era esquecimento, não decisão: o Apêndice A cortava "drag-and-drop de canais/categorias — **ordem fixa por criação**", o que pressupõe canais criados em runtime; a permissão `gerenciar canais` estava no checklist de 3.2 e no cargo Moderador (§2) sem nenhuma tela por trás; e §7 (0.4) manda a comunidade nascer com um canal "para nunca ficar sem nenhum", deixando toda comunidade criada no mock presa a um `#geral` só.

**Estado do código antes desta parte** (`frontend/src/store/communityStore.ts`): o bucket `createdChannels` existe e é populado uma única vez, por `createCommunity`; não há `createChannel`, `updateChannel`, `deleteChannel` nem nada de categoria. `ChannelList.tsx` tem só o botão de configurações no cabeçalho, sem "+" nem menu de contexto. Os canais visíveis vêm todos das fixtures de §2.

**Escopo:** §10 3.4 inteira — os cinco gatilhos na lista de canais, os modais de criar/editar canal, renomear/excluir categoria, as três confirmações destrutivas, a regra do último canal, o gating por `gerenciar canais` com a exceção de host offline (desabilitado, não oculto), o registro no log de auditoria, e os fluxos D14 e D15. Mais as regras de §13 (validação e slug), §14 (canal novo entra no fim), §15 (lista de confirmações), §17 (três microinterações novas) e os nove edge cases de §18.

**Por que vale fazer no mock, antes do backend:** é uma das superfícies que o backend real mais precisa acertar — cada criação de canal vira um append no log Hypercore do host, com propagação aos peers, checagem de permissão e reconciliação de quem estava offline. Validar a UX disso contra fixtures é mais barato do que descobrir o formato certo com Hyperswarm no meio. A camada de troca já está provada: ação no Zustand mexendo num bucket de override, exatamente como cargos e convites — trocar a mutação local por append no Hypercore não toca componente nenhum.

**Ponto conferido:** a observação da Parte 9 dizendo que "o que a sessão edita não é persistido" estava desatualizada — o `partialize` do `communityStore` exclui apenas `localRoleOverrides`, então canal criado, silenciado ou lido sobrevive ao reload. Ficou assim de propósito; voltar ao dataset de §2 é papel do `resetCommunities` do afinador (§19.1).

#### O que ficou funcional

- **Store** (`communityStore.ts`): `createChannel`, `updateChannel`, `moveChannel`, `deleteChannel`, `createCategory`, `renameCategory`, `deleteCategory` (com os dois caminhos — mover os canais ou levar tudo junto), mais `channelOverrides`/`categoryOverrides` e as listas de excluídos, na mesma divisão fixture-vs-sessão que comunidades e cargos já usavam. `selectChannel` e `selectCategory` passaram a mesclar override com o `WeakMap` de referência estável, herdando a correção da Parte 9.
- **Gatilhos na lista (§8, 1.1)**: "+" no cabeçalho, "+" por categoria (no hover em Desktop/Tablet, fixo em Mobile), "+ Nova categoria" no fim, menu de contexto no canal e no header da categoria. Nada aparece sem `manage_channels`.
- **Modais**: criar canal (segmented control Texto/Voz, slug ao vivo, categoria com "+ Nova categoria…" inline, tópico, somente-leitura com checklist de cargos), editar canal com auto-save e zona de perigo, renomear categoria, e as três confirmações destrutivas com a nota de honestidade P2P.
- **Regra do último canal** e **log de auditoria** (`createChannel`/`deleteChannel`/`createCategory`/`deleteCategory` entraram em `ModerationActionType` e no `describe()` de 3.3).
- **§8, 1.1.1 junto**: silenciar canal e marcar como lido saíram na mesma passada, porque dividem o mesmo menu.

#### Observações

- **A verdade sobre o host não está na fixture.** O primeiro teste falhou porque `ChannelList` lia `community.connectionHealth.hostStatus`, que o afinador não toca — quem sabe se o host caiu é o `connectionStore` (`useHostStatus`). Qualquer tela nova que dependa de host online tem a mesma armadilha.
- **`Esc` com formulário preenchido não fecha**, pede descarte (§15) — o teste precisou aprender isso, e é o comportamento certo.
- **Dois módulos separados por causa do fast refresh**: `useContextMenu` e o modelo do formulário (`channelFormModel.ts`) saíram dos arquivos de componente. O nome do modelo evita `channelForm.ts` ao lado de `ChannelForm.tsx`, que colidiria em sistema de arquivos sem distinção de maiúsculas.

#### Verificação feita (§19)

13 checagens em navegador headless a 1440×900, com o dataset de §2: Contribuidora sem nenhum gatilho visível; afinador assumindo o cargo e o "+" aparecendo; prévia "#ajuda-design" acompanhando a digitação; canal criado entrando no fim da categoria e virando o ativo; nome duplicado bloqueando com erro inline; `Esc` pedindo descarte; menu de contexto com silenciar (e o ícone de mudo aparecendo); exclusão com a nota P2P e o canal sumindo; e host derrubado deixando o "+" **visível e desabilitado** enquanto "Nova categoria" some. Zero erros de console além do 404 de favicon, que é do scaffold. `tsc -b`, `oxlint` e `vite build` limpos.

### Parte 11 — Buracos da spec fechados na auditoria de 2026-08-12 — implementada em 2026-08-12

**Por que esta parte existe:** depois do buraco da gestão de canais, a spec inteira foi auditada contra o código, seção por seção. Apareceram mais catorze buracos, e eles têm um padrão único que vale nomear porque prediz onde procurar o próximo: **a spec documenta estados nas fixtures sem nunca dar o verbo que os produz.** `#ajuda-backend` nasce silenciado, `#avisos` nasce somente-leitura, membros têm apelido, identidades têm quatro estados de presença — todos são substantivos de §2 sem ação correspondente em tela nenhuma. O sintoma no código é sempre o mesmo: **campo lido em N lugares, escrito em zero** (`muted` só em `mocks/dataset.ts`; `nickname` lido em quatro arquivos; `identityStore.ts:60` expõe `setPresence` sem um único chamador).

**O que foi acrescentado à spec:**

| # | Buraco | Onde foi fechado |
|---|---|---|
| 1 | Silenciar canal — prometido pela premissa 7, sem UI | §8, **1.1.1** (menu de contexto do canal) |
| 2 | Aviso de host fechando o app — listado em §3, nunca especificado | §10, **3.5** + linha em §12 + §15 |
| 3 | Seletor de presença — 4 estados no modelo, nenhum lugar pra escolher | §10 (3.1, aba Minha conta) + atalho em §8 (1.4) |
| 4 | Aba Fixados/Arquivos/Links — citada 2×, nunca definida | §9, **2.1.2** |
| 5 | Apelido — lido em 4 lugares do código, escrito em nenhum | §8 (1.4) + premissa 11 + §13 |
| 6 | Câmera sem superfície de vídeo (produto é "voz/vídeo/tela") | §9, **2.3.2** + premissa 9 |
| 7 | "Copiar link da mensagem" apontava pra rota inexistente | §4 (rota `/m/:code`) + premissa 10 + §9 (2.1) |
| 8 | Fila offline não durável — B4 prometia entrega diferida | Premissa 5 + B4 + §12 + §18 |
| 9 | Não-lida/menção invisíveis fora da comunidade aberta | §8 (1.1, "Não-lidas no rail") |
| 10 | "Editar perfil" (1.4) sem destino | §8 (1.4) → abre 3.1 |
| 11 | "Marcar como lido" inexistente | §8, 1.1.1 |
| 12 | `Reaction.usuários[]` sem superfície | §9 (2.1, tooltip do chip) |
| 13 | Data/hora/fuso/locale nunca especificados | §5.10 (novo) |
| 14 | `prefers-reduced-motion` implementado no código, ausente da spec | §5.9 |

**Um destes já tinha sido avistado de dentro.** A Parte 5 registrou, sobre o link de mensagem: *"§4 define duas rotas e nenhuma delas é de mensagem"* — o buraco nº 7 foi notado por quem implementava, virou nota de rodapé e nunca subiu pra spec. Vale como sinal de processo: observação de parte não fecha buraco; só a spec fecha. As notas históricas das Partes 1-9 seguem descrevendo o código daquele momento e **não** foram reescritas — onde elas conflitam com o texto acima, o texto acima é que vale.

**Três premissas novas, contestáveis** (§0, 9-11) — foram decisões tomadas para não travar o adendo, e são o que revisar primeiro: **câmera fica no escopo** e vai por mesh, não pela árvore (cortar contradiria o nome do produto); **link de mensagem ganha rota**, com o argumento de que canal selecionado é estado de navegação enquanto link de mensagem é referência a um artefato que viaja pra fora da sessão — se isso não convencer, o corte alternativo é remover "Copiar link da mensagem" de 2.1; **apelido é auto-atribuído**, para não inventar uma permissão fora do checklist de §10.

**Pendência herdada, ainda aberta:** §16 manda o rail virar lista vertical com nomes abaixo de 640px (a "tela 1" do Mobile). A Parte 3 registrou isso em 2026-08-11 e as Partes 4 a 11 não voltaram nela — `MobilePane` ainda só conhece `"channels" | "content"`. **É o que resta de toda a spec**: nenhum outro item de §7-§19 está sem código.

#### O que ficou funcional

Os catorze, em duas levas. **Primeira leva** (menus, badges e abas que já existiam): 1 silenciar canal e 11 marcar como lido em `ChannelContextMenu`; 9 traço de não-lida e badge de menção no rail (`CommunityIcon` + `selectCommunityUnread`); 3 presença em 3.1 e no popover; 5 apelido auto-atribuído, com `selectMemberLabel` passando a alimentar lista de membros, menções e autocomplete; 10 "Editar perfil" abrindo 3.1; 12 tooltip de quem reagiu. O 14 (`prefers-reduced-motion`) já estava no CSS desde a Parte 1 — faltava só na spec.

**Segunda leva** (superfície e infraestrutura novas):

- **4 · §9, 2.1.2** — `ChannelInfoPanel` no slot direito, com as três abas, empty state nomeado por aba, desafixar para quem tem `pin_messages`, banner de réplica parcial com host offline, e o alfinete do cabeçalho do canal como gatilho. A aba Links extrai URLs do corpo das mensagens e mostra host + URL, **sem unfurl** (Apêndice A).
- **13 · §5.10** — `lib/format.ts` passou a "12 mar 09:14" / "12 mar 2025 09:14", separador de dia com dia da semana, `formatCountdown` compartilhado com 3.3, relativo virando data absoluta além de ~1 ano, e `isClockAhead`/`displayDate` para o relógio adiantado.
- **2 · §10, 3.5** — `HostExitDialog` conta online e em chamada por comunidade hospedada, traz a nota de honestidade, tem "Cancelar" como ação padrão com foco e "Avisar quem está online" postando o aviso no canal padrão. O `beforeunload` fica registrado enquanto houver gente conectada **e não houver shell Electron** (§92: dentro do Electron ele veta a saída em silêncio, e quem guarda é o main).
- **6 · §9, 2.3.2** — tile troca o avatar por superfície de vídeo simulada (`animate-camera-drift`), espelhada só para quem se vê. Não há teto de câmeras (§90). Conexão degradada derruba o vídeo e devolve o avatar: o áudio tem prioridade.
- **7 · §4** — rota `/m/:code` com `lib/messageLink.ts` (base64url de comunidade+canal+mensagem, para o link não anunciar a estrutura), `MessageRoute` guardando a referência como o convite já fazia, e `MessageLinkResolver` com os três desfechos de falha.
- **8 · premissa 5** — `messageStore` ganhou `persist` com `partialize` que grava **só a fila**: mensagem entregue continua morrendo com a sessão (§19), pendente sobrevive. O banner de host offline soma a contagem, e excluir um canal descarta a fila dele com aviso nomeado (§18).

#### Observações

- **A armadilha do Zustand v5 apareceu pela quarta vez, e derrubou o app inteiro.** `useHostedImpact` montava a lista dentro do seletor e devolvia array novo a cada chamada — "Maximum update depth exceeded" no instante em que o shell montava, com tela branca. `useShallow` não salvaria: cada item também é objeto novo. A correção é a mesma da Parte 4 — o seletor devolve referências já estáveis (`useJoinedCommunities`) e a lista sai de um `useMemo`. Vale a regra: **seletor de Zustand nunca constrói objeto ou array novo**.
- **§5.10 contradizia §2 e foi corrigida na spec, não no código.** A tabela que a auditoria escreveu dizia que o carimbo de hoje é `09:14`; a transcrição de §2 e a implementação verificada desde a Parte 3 dizem `hoje 09:14`. O dataset é o registro mais antigo e já testado — a tabela é que estava errada.
- ~~**O aviso de saída só é alcançável pelo afinador.**~~ **Superado (§78 e §92).** No Electron o gatilho é real: o main segura o primeiro `close`, pergunta o impacto por `exit-impact` e espera a resposta do `HostExitListener`, montado na raiz. O afinador continua existindo para quem roda no navegador.
- **"Avisar quem está online" posta como o host, não como sistema.** §2 não tem tipo de mensagem de sistema, e inventar um seria mudar o modelo por causa de um botão; o texto ficou em primeira pessoa para não fingir uma voz que não existe.
- **O erro de permissão de câmera do sistema operacional ficou de fora.** O mock não chama `getUserMedia`, então não há como o erro acontecer de verdade; entraria só como mais um botão de afinador, e preferi não inflar o DevBar. É o único estado de 2.3.2 sem código.

#### Verificação feita (§19)

17 checagens novas em navegador headless a 1440×900: carimbo de §2 preservado; painel abrindo com a fixada de Bianca, o anexo de "1,24 GB · 3 peers + host" e o empty state de Links; menu da mensagem copiando um `/m/…`, a rota abrindo o canal certo e o link de comunidade alheia sendo recusado com CTA de convite; aviso de saída contando quem cai, com nota de honestidade e ação de avisar; câmera ligando e o tile ganhando a superfície de vídeo; e a fila offline aparecendo no banner e **sobrevivendo ao reload**. As 22 checagens das Partes 10-11 foram reexecutadas como regressão e seguem passando — 39 no total. Zero erros de console. `tsc -b`, `oxlint` e `vite build` limpos.

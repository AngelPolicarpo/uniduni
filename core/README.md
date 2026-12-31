# `core/` — o núcleo

A versão sem host único usa `src/l1/ordem` para calcular a ordem, `src/l2/consenso` para confirmá-la e
`src/l1/projector` para atualizar o banco local. A integração com a interface e o transporte fica em
`src/composition`. Para rodar as suítes e os ensaios de rede, veja o [guia de validação](../docs/validacao-sem-host.md).

## Histórico da implementação anterior

Os nomes de módulos e testes abaixo refletem as fases originais. A implementação atual substituiu
o host único e a fila de envio a ele.

Primeiro código de **produto** do repositório — tudo que existia antes daqui era
especificação (`docs/`) ou harness descartável de gate (`poc/`). Hoje ele divide o produto
com `frontend/` (o renderer, que lê deste núcleo pela IPC-R e carrega a mídia WebRTC) e
`app/` (o shell Electron que instancia os dois).

Aberto na **fase 2** de `backend-v2.md` §29 — `fold` e log —, liberada por **G1**
(`poc/poc-01-fold/out/gate-G1/`). A implementação inicial da **fase 3** agora também
contém `manifest`, `outbox` e `communityHost`, liberados pelo contrato emendado após G4.
Em **2026-08-20** a **fase 1 — fundação de fronteira** (§29, A16, §10.8) foi implementada
neste pacote como base Node pura para o Electron (G0/G10): `config`, `clock`, `keystore`,
`identity`, `ipcMain`/`ipcRenderer` com IPC-R (`epoch`/`subId`/`evSeq`/`ack`/`resync`) e
IPC-M, classes de autorização, deep link, lock composto, export/import e wipe retomável.
Hoje todas as fases do v1 estão implementadas (`backend-v2.md` §29, emenda de 2026-09-04);
o que continua aberto está em `docs/backlog.md`.

## O que o pacote é, e o que ele ainda não é

Node puro com fundação para Electron. As camadas L0 (`config`, `clock`, `keystore`,
`identity`, `manifest`, `view`, `corestore`) e L3 (`ipcMain`, `ipcRenderer`) já
implementam a fronteira de produto de §3.1 — `epoch`, `subId`, `evSeq`, ack de janela,
`evStale`/`resync`, IPC-M, classes de autorização, deep link, lock composto e
`safeStorage` via oráculo. O shell Electron (`main` + `utilityProcess` + `renderer` com
`MessageChannelMain` real, `safeStorage`, `dialog`, `shell.openPath`,
`setDisplayMediaRequestHandler` e `requestSingleInstanceLock`) agora existe em `app/`
(`app/src/main`, `app/src/utility`, `app/src/preload`) com os dois `MessageChannelMain`
de §3.1, probe `--password-store` de A13(5)(6) e ciclo `boot`→`draining` de §3.3; os
gates G0, G10 e G6 saíram `APROVADO` em `poc/`. **Nada em L1 importa de
ninguém acima** (§4) continua valendo, e a barreira de camadas quebra o build se violada.

## Camadas (§4)

```
src/l0/  infra      config clock keystore identity manifest view corestore swarm
src/l1/  domínio    errors opCodec idgen permissions fold projector dmCodec dmFold dmProjector
src/l2/  aplicação  communityHost communityClient outbox invites presence …
src/l3/  fronteira  ipcRenderer ipcMain rpcServer rpcClient
src/composition/    raiz de composição, fora da pilha
```

Um diretório por módulo, com o nome exato da tabela de §4 — exceto `logger` e `metrics`, que
moram em `src/composition/logger.ts`, e `mediaBridge`, que é da árvore adiada (§17.8) e não
existe. §4 manda que a violação de
fronteira **quebre o build**, e ela quebra:

```bash
npm run build      # tsc + a barreira de camadas
npm test           # build + node --test
npm run typecheck  # só os tipos
```

`scripts/check-layers.ts` é a regra. Ele transcreve a coluna "Depende de" de §4 e recusa
toda importação relativa que suba de camada ou que a tabela não declare. Rode-o depois de
criar qualquer diretório novo sob `src/`: módulo fora da tabela é violação, não omissão.

## Estado

| Módulo | Camada | Estado |
|---|---|---|
| `config` | L0 | **pronto na fase 1** — §27.2, `P2P_BUILD_CHANNEL`, `P2P_DATA_DIR`, `ipcSubWindow`/`ipcStaleMs`, congelada no boot, `prod`/`dev` com eliminação de código morto |
| `clock` | L0 | **pronto na fase 1** — §1.5, única fonte de "agora" injetável, `SystemClock`/`FixedClock` |
| `keystore` | L0 | **pronto na fase 1** — §3.2, §5.4, A13, oráculo IPC-M `wrap`/`unwrap` da Data Key, `FallbackKeystoreOracle` para `basic_text`, `ElectronSafeStorageOracle` (`safeStorage.encryptString`/`decryptString`), `IpcKeystoreOracle` via IPC-M e probe `gnome-libsecret→kwallet6→kwallet5` de A13(5)(6) com `relaunch` antes do lock |
| `identity` | L0 | **pronto na fase 1** — §5.1, §5.5, §6.1, A13, Ed25519 via `sodium-native`, XChaCha20-Poly1305 em repouso, Argon2id `MODERATE`, `computeHandle`, `export`/`import` com `identity-export/1`, `wipe` que zera `Buffer`; persiste em `manifest.secrets` (`data_key` + `identity_seed`) com `FULL` quando `ManifestDb` injetado (§10.2), fallback em arquivo para compatibilidade |
| `manifest` | L0 | **pronto** — `manifest.db` com `FULL` (§10.4): `secrets` (§10.2), `communities`, `member_blobs_core`, `invite_secrets`, `local_*` (§6.15), `local_outbox`/`local_author_seq` escopados, `meta` com `manifest_schema_version`/`wipe_state`/`install_id`/`identity_public_key`; `wipe_state` gravado antes da etapa (§18.6) |
| `view` | L0 | **pronto na fase 2** — `view.db`: schema de §10.3, `observed_ops`, PRAGMAs de §10.4, recria no bump de schema, dump ordenado de §28.4. Nenhuma regra de domínio (§4) |
| `corestore` | L0 | **implementado na fase 3** — abre core por chave para leitura e expõe porta de append para o host; não decide o que appendar |
| `swarm` | L0 | **pronto na fase 4** — §14.1/§14.2/§14.3, `Swarm` com `allocateConnections` (40% ativa ≥8, 40% host `HOST_MAX_PEERS`, round-robin + anti-starvation `BG_ROTATION_MS`), `authorizeReplicationChannel` + `firewallShouldRejectConnection` (T-25, pré-membro exceto §12.3), `join`/`leave`/`getStats`/`degraded` |
| `projector` | L1→L0 | **pronto** — inclui índice `observed_ops` somente para `APPLIED` |
| `errors` | L1 | **pronto** — os 92 códigos de §20.2, com paridade contra o normativo |
| `idgen` | L1 | **pronto** — §7.3 escopado, com determinismo por canal |
| `permissions` | L1 | **pronto** — §9.1 a §9.3, incluindo a ordem de HOLE-16 e R-5/R-11/R-22 |
| `opCodec` | L1 | **pronto** — §7.1, §7.2.1, forma canônica, hashes de §5.2 e os **38 `kind`s** de §7.4 com o registry de payload |
| `fold` | L1 | **pronto** — §8 inteiro: `DecisionState` (§8.1), os 16 estágios de §8.2, as 29 regras `R-*` vigentes (R-14 saiu em `opVersion = 3` e R-18 em 2026-12-25), os efeitos de §8.4 e os **38 `kind`s** |
| `dmCodec` | L1 | **implementado na fase 11** — encode/decode de `DmOp`/`DmEnvelope` por `DM_VERSION`, forma canônica, assinatura e AEAD sobre o material que ele mesmo constrói (§31.4) |
| `dmFold` | L1 | **implementado na fase 11** — a interpretação normativa da conversa direta, pura e total (§31.7) |
| `dmProjector` | L1→L0 | **implementado na fase 11** — persistência, reinterpretação e eventos da DM; irmão do `projector`, não extensão dele (§31.12, §31.13, §31.16.2) |
| `ipcMain` | L3 | **pronto na fase 1** — §3.5, §10.8, §15.3, §15.7, `parseDeepLink` gramática fechada, `AuthTokenStore` de uso único com TTL 60 s, `ProcessLock` com `flock`/`LockFileEx` (`fs-native-extensions`, `O_RDWR\|O_CREAT`, `install_id`, `lock.stolen`) — fecha G10 §3.1.2 |
| `ipcRenderer` | L3 | **pronto na fase 1** — §15.1, §15.2, A14, `IpcServer` com `epoch`/`subId`/`evSeq`, ack de janela 256, `evStale`/`resync`, classes `open`/`standard`/`main-confirmed`/`dev` (gateado por `P2P_BUILD_CHANNEL`), `IpcClient` com `handleCoreEpoch` (`E_CORE_RESTARTED`, descarta `subId`, `onCoreRestart`/`onStale`) para G6, `MemoryIpcPort` para teste sem Electron; `app/` provê `MessageChannelMain` real |
| `rpcServer` | L3 | **implementado** — lado host do RPC P2P de §16; cada método é um handler que a composição registra, sem regra de negócio |
| `rpcClient` | L3 | **implementado** — lado cliente do RPC P2P de §16; é a implementação da porta que a `outbox` declara |
| `communityHost` | L2 | **implementado na fase 3** — admissão com DS provisório, um grupo em voo e append fora do lock |
| `communityClient` | L2 | **pronto na fase 4** — §14.5 `computeReplicationState` + `lagOf`, `CommunityClient` com `watchdogTick` (`REPLICATION_WATCH_MS` 5 s, `REPLICATION_STALL_MS` 20 s, `HELLO_INTERVAL_MS` 30 s), `synced`/`catching-up`/`stalled`/`blocked`/`unauthorized`/`forked`, `markHello`/`markUnauthorized`/`markForked`, `allocationFor` via `swarm`, `computeUnreadForChannel` §6.15 |
| `presence` | L2 | **pronto na fase 4** — §6.16/§17.6 `PresenceManager` com `PRESENCE_TTL` 45 s/`TYPING_TTL` 5 s, rate-limit 5 s presença /2 s typing por canal, `invisible` não publica, `subscribeChannel` por interesse, host agrega `presence.changed` delta a cada `PRESENCE_TICK_MS` 2 s, `typing.changed` só para assinantes, `tick` expira e emite |
| `outbox` | L2 | **implementado na fase 3** — fila por canal, retry, recuperação de `sending` e reconciliação por `opId` |
| `invites` | L2 | **implementado na fase 5** — convite delegado e consumo atômico (§12, A08, G3) |
| `blobs` | L2 | **implementado na fase 6** — ownership, ticket, staging, download, GC e a barreira blob ↔ mensagem (§13, §22.4, A09, A15) |
| `search` | L2 | **implementado na fase 6** — consulta FTS5 sobre `view.db` (§23); o índice é mantido pelo `projector` |
| `voiceCoordinator` | L2 | **implementado na fase 7** — roster de voz, tickets de sessão e revogação (§17.4, A22) |
| `shareStar` | L2 | **implementado na fase 8** — sessão de tela em estrela, autorização, qualidade por espectador e saúde (§17.5, A19) |
| `relay` | L2 | **implementado em parte na fase 9** — consentimento, chave derivada, prova de posse, TTL e cota do voluntário TURN (§17.7, A21); endereço e credencial seguem em aberto (`docs/backlog.md` B30) |
| `directMessages` | L2 | **implementado na fase 11** — o serviço da conversa direta (§31) |
| `diagnostics` | L2 | **implementado** — NAT, peers e snapshot de métricas servidos por `diag.*` (§15.4) |
| `composition` | — | raiz de composição (§4, emenda de 2026-08-22): monta o grafo, injeta as portas e liga os ciclos de vida; abriga também `logger`/`metrics` (§4, emenda de 2026-11-28) e o `foldBuildId` de §10.6 |

**Validação da fase 3:** os testes locais cobrem persistência/reabertura do manifesto, escopos
independentes, reconciliação por identidade, recuperação de `sending`, append real em lote e
rollback de group commit. Isto ainda não é G4 do produto: RPC real, SIGKILL da aplicação,
queda de energia, Noise/HyperDHT e escala multicomunidade permanecem conforme `G4-E1` a
`G4-E5` em `docs/sequenciamento-pos-fase-0.md` §20.6. **Fase 4 liberada em código em 2026-08-20:**
`poc/poc-02-g2` (`G2` 9/9 `quick`+`full` Node) e `poc/poc-04-g6` (`G6` 6/6 `quick`+`full` Node)
provam `manifest×view` e `epoch/subId/evSeq` — `G2-E1`/`G6-E1` escala/empacotado continuam sem
medida (`docs/sequenciamento-pos-fase-0.md` §21.5); `G0` e `G10` saíram `APROVADO` empacotados.

**Fase 4 — replicação e rede visível (§29, §14.2/§14.3/§14.5, §6.15, §6.16, §17.6). Gate
G2+G6 → fase 4.** Implementada em código como módulos puros com relógio injetável e swarm
injetável — as regras de §14.2/§14.3 são puras e testáveis sem rede, e o backend real
(`HyperswarmBackend`, `src/l0/swarm/hyperswarm.ts`, sobre a DHT) entra por trás da mesma
fachada; é ele que `app/src/utility/index.ts` liga em produção: `swarm` com escalonador
`allocateConnections`, firewall
`authorizeReplicationChannel`/`firewallShouldRejectConnection` e `getStats`/`degraded`;
`communityClient` com `computeReplicationState`/`lagOf`, `CommunityClient` + `watchdogTick`
(`synced`/`catching-up`/`stalled`/`blocked`/`unauthorized`/`forked`), `markHello`/
`markUnauthorized`/`markForked` e `allocationFor`; `presence` com `PresenceManager`
(`PRESENCE_TTL` 45 s/`TYPING_TTL` 5 s, rate-limit 5 s/2 s, `invisible` não publica,
`subscribeChannel` por interesse, host agrega delta a cada `PRESENCE_TICK_MS` 2 s);
`computeUnreadForChannel` §6.15 (watermark `lastReadSeq`, `pendingMentions` com
`everyone`/cargo). Sem medida até hoje: `G2-E1` escala real
(50 comunidades/5 000 msgs/500 blobs/4 GiB/3 SOs A03), `G6-E1` `full` empacotado
(`MessageChannelMain` nativo, `contextIsolation`/`sandbox`, heap/v8, `SIGKILL`
do `utilityProcess`); `G0`/`G10` saíram `APROVADO` empacotados nos dois alvos, e o release
saiu por decisão do operador (§123) — ver `docs/sequenciamento-pos-fase-0.md` §21.5/§22. Benchmarks
G9/B2/B4 continuam `BENCHMARK REQUIRED` antes de anunciar 340.

**A fase 2 tem o `fold` completo.** O bloqueio normativo que faltava caiu: §27.1 passou a
declarar `RANK_TOP`, `RANK_BOTTOM` e `RANK_GENESIS`, e §6.4.1 ganhou a definição de
`midpoint` e da renormalização — com os valores e o algoritmo de `poc-01-fold`, que é o que
mantém a evidência de G1 válida para este código (`docs/sequenciamento-pos-fase-0.md` §16).

O projector fecha o que falta da fase 2: o log agora tem **interpretação e materialização**,
não só interpretação. §28.4 roda em CI com um corpus determinístico de ≥ 5 000 registros
cobrindo os 38 `kind`s e ≥ 200 inválidos — reprojeção idêntica (hash de dump **e** arquivo
byte a byte, com o relógio do snapshot fixado), convergência entre réplicas independentes e
equivalência de snapshot.

Os seis buracos que o projector levantou (`H-21` a `H-26`) **viraram emenda** em 2026-08-17,
e o código transcreve o normativo em vez de escolher por ele:

| Emenda | O que mudou aqui |
|---|---|
| §8.0 — `FoldResult` declara `kind` e `author` | preenchidos a partir do decode do `Op` (estágio 2), inclusive no caminho de pânico de §8.5 |
| §10.3 — `ds_snapshot.fold_build_id` | a coluna passou a existir no normativo, não só no DDL |
| §10.3.1 — as quatro chaves de `meta` | lista fechada; o `projector` escreve `op_version`, e §4 ganhou `opCodec` na linha dele para isso |
| §8.4 — a população dos três `recount` | `hidden_by_ban` não subtrai; `left_at`/`banned` subtraem |
| §8.5 — `fold.panic{seq, kind}` | `onPanic(seq, kind)`, com `kind` `null` quando a exceção veio antes do decode |
| §10.3/§10.6 — FTS5 idempotente, PK de `communities`, "snapshot inconsistente" | as três eram contradição ou prosa; agora são texto |

O histórico de cada um — o que o código fazia antes e por quê — está em
`docs/sequenciamento-pos-fase-0.md` §18/§20; as emendas e a resolução estão no normativo.

O `fold` é um arquivo por responsabilidade, e cada um cita a seção que implementa:

| Arquivo | Seção |
|---|---|
| `index.ts` | §8.0 e §8.2 — a assinatura e os dezesseis estágios, na ordem, com o número no comentário de cada bloco |
| `state.ts` | §8.1 — o schema, mais o copy-on-write que faz `next` custar O(mudança) e não O(estado) |
| `apply.ts` | §8.3 e §8.4 — estágios 13, 14 e 15, um handler por `kind` |
| `policy.ts` | §9.4 — a matriz de enforcement, transcrita das colunas de §7.4 |
| `targets.ts` | §9.3 — quem é o alvo da hierarquia e que imunidade ele carrega |
| `limits.ts` | §8.6 — limites de campo e normalização, em **code points** |
| `effects.ts` | §8.4 — o tipo `Effect` fechado e os 20 tipos de auditoria de §6.13 |
| `constants.ts` | §27.1, §26.2, §6.4.2, §6.6 — nenhuma é configurável |
| `rank.ts` | §6.4.1 — `midpoint`, renormalização e R-20 |
| `links.ts` | §15.6.1 — extração de links do conteúdo, pura e total (fecha `DR-38`) |

O layout de payload é guardado **na forma textual de §7.4** (`PAYLOAD_LAYOUT`), e tanto os
tipos TypeScript quanto o encode/decode são derivados dele. Não há segunda transcrição a
manter em dia: mudar a linha muda o tipo, e o código que dependia do campo antigo para de
compilar.

Os módulos puros mantêm vetores determinísticos fixos nos testes. Os vetores de identidade
seguem o `OP_VERSION` corrente (3, desde 2026-09-04) e cobrem `sequenceScope`; o harness de G1 continua sendo
evidência histórica do protocolo anterior, não uma fixture de compatibilidade.

## Testes

`npm test` roda a suíte unitária, de projeção e de fronteira. **1 327 testes, 0 falha** (medido em 2026-11-28) em
`core/dist/test/**/*.test.js`. Oito arquivos de teste (`errors`, `payloads`, `fold-policy`,
`fold-limits`, `permissions`, `rank`, `projector-parity` e `integracao`) releem
`docs/backend-v2.md` **em tempo de execução** — entre outras, §20.2, §9.1, §7.4, §8.6, §8.0,
§8.4, §10.3, §10.3.1, §10.4, §6.4.1 e §27.2 — e comparam
campo a campo com o código: uma segunda transcrição que ninguém confere é como as treze
contradições de 2026-08-16 apareceram. É também o que faz uma emenda revertida no documento
quebrar a suíte antes de quebrar o produto.

Novos da fase 4 (mesmo padrão da suíte):

| Teste | O que prova | Seção |
|---|---|---|
| `fase4-replication.test.ts — §14.3 Autorização e firewall` | `authorizeReplicationChannel` membro ativo não banido, `firewallShouldRejectConnection` só quando banido em todas as comuns, pré-membro exceto | §14.3 |
| `fase4-replication.test.ts — §14.2 Escalonador` | reservas 40% ativa ≥8, 40% host `HOST_MAX_PEERS`, round-robin + anti-starvation `BG_ROTATION_MS`, `join`/`leave`/`degraded` | §14.2 |
| `fase4-replication.test.ts — §14.5 Estados + watchdog` | `synced`/`catching-up`/`stalled`/`blocked`/`unauthorized`/`forked`, `lagOf`, `watchdogTick` lag/reason/`unauthorized` | §14.5 |
| `fase4-replication.test.ts — §6.15 Não-lidas` | `unreadCount` filtra autor/deleted/hiddenByBan/`seq>lastReadSeq`, `pendingMentions` com `everyone`/cargo, `firstUnreadSeq` | §6.15 |
| `fase4-replication.test.ts — §6.16/§17.6 Presença/typing` | TTL 45s/5s, invisible não publica, rate-limit 5s/2s, subscrição por interesse, host agrega delta 2s | §17.6 |

Novos da fase 1 (mesmo padrão da suíte):

| Teste | O que prova | Seção |
|---|---|---|
| `fase1-boundary.test.ts — Config & Clock` | `resolveConfig` congelada, `P2P_BUILD_CHANNEL` gateado, `SystemClock`/`FixedClock` | §27.2, §1.5 |
| `fase1-boundary.test.ts — Identity e Keystore` | criação, `handle`, assinatura, persistência, `export`/`import` com Argon2id + XChaCha20, `E_IDENTITY_EXISTS`/`E_BAD_PASSPHRASE` | §5.5, §6.1, A13 |
| `fase1-boundary.test.ts — IPC-M, Deep Links e Lock` | gramática fechada `parseDeepLink`, `AuthTokenStore` de uso único, `ProcessLock` exclusivo | §3.5, §10.8, §15.3 |
| `fase1-boundary.test.ts — IPC-R` | `hello` com `epoch`, `sub`/`ev`/`evAck`/`evStale`, janela 256, classes `open`/`standard`/`main-confirmed`, `epoch` errado descartado, `dev` gateado em `prod` | §15.1, §15.3, A14 |
| `fase1-wipe-resumption.test.ts` | `identity.wipe` retomável: crash em `view-deleted`, `wipe_state` gravado antes da etapa, retomada até `done`, `LOCK` por último | §18.6, §10.8 |

O fuzzer de totalidade (§8.5) roda a cada `npm test` com 4 000 entradas por modo e é
determinístico por semente. Para aumentar o volume sem mudar a semente:

```bash
CORE_FUZZ_N=250000 node --test "dist/test/fold-totality.test.js"   # 500 k entradas, ~9 s
```

Ele **não** substitui o de §28.1, que é de 10⁷ entradas e vive em `poc/poc-01-fold` — é a
versão que cabe na suíte unitária e trava a regressão no dia a dia.

Os buracos de spec que a implementação levantou estão registrados em
`docs/sequenciamento-pos-fase-0.md` — §17 (do `fold`), §18 (do `projector`) e §21 (da
fase 1) —, e **todos os treze da fase 2 foram resolvidos** em §19: cada um virou emenda
normativa, e o código transcreve.

Dois deram trabalho de verdade e vale saber que existiram:

- **H-20** — `mod.revokeBan` devolvia as mensagens às listagens e nunca à busca. §8.4 ganhou
  `ftsIndexScope`, que não carrega texto: o projector reindexa do `messages.content` que ele
  materializou, com o predicado que é o complemento exato das três remoções. Custou
  `view_schema_version` 1 → 2; `observed_ops` elevou a versão a 3.
- **A-03** — não era ambiguidade de redação. A invariante de §6.4.1 ("todo `rank` fica
  estritamente entre `RANK_BOTTOM` e `RANK_TOP`") era **falsa**: um cargo criado sem
  `afterRank` nascia abaixo do base e, por R-3 + R-4, não moderava ninguém. Os dois sentinelas
  passaram a ser os limites, e a invariante virou verdade por construção.

### Varredura do domínio puro — 2026-09-04

Doze defeitos do `fold`/`projector` que a suíte não pegava. As regressões estão em
`test/conformidade-dominio-puro.test.ts`, uma por achado, cada uma citando a linha normativa.
Cinco viraram **emenda** em `backend-v2.md` (§6.4.1, §6.9, §8.1, §8.4, §9.3 R-30, §10.3);
o resto era código divergindo de norma que já existia.

O padrão que atravessa quase todos: **o teste antigo afirmava um efeito colateral do defeito**
— a contagem que não mudou, o `interpretedSeq` que a reprojeção também produz, o índice de
busca que nunca esvaziava — em vez da propriedade normativa. Vale ler junto por isso.

| # | Onde | O que estava errado |
|---|---|---|
| 1 | `fold/targets.ts` | `member.setRoles` sobre si mesmo pulava o estágio 12, e R-4 só compara `rank`: quem tinha `manage_roles` se auto-atribuía cargo abaixo do próprio topo e herdava `ban_members`/`manage_community`. **Escalada de privilégio.** Fechado por **R-30**, nova em §9.3 — auto-atribuição não concede o que o autor não tem. Barrar o auto-alvo no estágio 12 era a alternativa literal e foi descartada: congelaria até os cargos do Fundador |
| 2 | `fold/index.ts` | `message.send` procurava o `channelId` do payload em `state.messages` para conferir o `sequenceScope`. Um id de canal nunca está lá: o lookup dava `undefined` e o escopo **nunca era conferido** (§8.2 estágio 6, §7.1) |
| 3 | `fold/index.ts` | R-27(c) só marcava `communityInvalid` quando o desvio vinha da verificação de forma. `authorSeq` repetido (estágio 6) e recusa do estágio 14 deixavam uma comunidade meio construída **sem** a marca — o cliente abria e entrava no swarm dela |
| 4 | `projector/apply.ts`, `l0/view` | `messages_fts` era `content=''` **sem** `contentless_delete=1`, e a remoção ia como `'delete'` com `content` `NULL`. Nessa forma o comando exige os valores originais: ele tirava o `rowid` da lista e **não subtraía termo nenhum**. Texto de mensagem deletada, oculta por ban ou órfã ficava no índice para sempre. `view_schema_version` 6 → **7** |
| 5 | `fold/apply.ts` | `message.edit` emitia `ftsIndex` sem `ftsRemove` antes, e reinserir o mesmo `rowid` **soma** termos: a mensagem continuava sendo achada pelo texto que ela não tem mais |
| 6 | `projector/snapshot.ts` | `loadSnapshot` lia `row.foldBuildId`/`row.interpretedSeq` de um `SELECT` sem `AS`, que devolve `fold_build_id`/`interpreted_seq`. Sempre `undefined` ⇒ **todo** snapshot válido descartado ⇒ §10.6 nunca acelerou boot nenhum |
| 7 | `l0/view/index.ts` | O construtor executa o DDL e não carimbava `view_schema_version` — §10.3.1 manda escrever "na criação". `view.db` novo nascia com `schemaVersionMismatch()`, e quem não passasse pelo `wipe` do boot reprojetava do `seq` 0 sempre. Carimba só quando não há versão: uma antiga precisa sobreviver para o boot ver o bump |
| 8 | `fold/apply.ts` | `mod.revokeBan` levava o alvo a `left` no `DS` e gravava só `banned = 0`. A linha ficava `left_at IS NULL AND banned = 0` — **membro ativo** para §8.4 e §15.6 — enquanto o estágio 8 recusava tudo dele com `E_NOT_MEMBER` |
| 9 | `fold/apply.ts` | `roles.member_count` nunca era recontado em ban/kick/saída: §8.4 diz que `roleMemberCount` conta "os **mesmos** membros" de `memberCount`, e só o segundo tinha gatilho |
| 10 | `fold/apply.ts` | `threads.reply_count` não era recontado ao deletar resposta nem ao orfanar o canal, e `threads.root_deleted` **nunca** virava 1 — §6.8 é explícita ("o `fold` marca `rootDeleted = true`") e `query.threads` filtra por essa coluna |
| 11 | `fold/apply.ts`, `projector/snapshot.ts` | `reaction.set{present:false}` não tirava o emoji de `reactionEmojis`, mas `loadMessagesFromView` rematerializava o campo das reações **vivas**. Duas leituras de R-23 em vigor: nó que herdou snapshot e nó que reprojetou decidiam diferente **sobre o mesmo log**. `MessageMeta.reactions` passou a guardar o reagente (§6.9, §8.1) |
| 12 | `fold/apply.ts`, `projector/snapshot.ts` | A marca de L-5 não tinha efeito que a escrevesse (coluna `display_name_collision` sempre 0) nem entrava no blob do snapshot; e quem saía do conjunto ativo **mantinha** a marca |

Onde os achados 6, 7, 11 e 12 se cruzam vale o registro: enquanto `loadSnapshot` descartava
tudo, os achados 11 e 12 eram **inalcançáveis**. Consertar o boot sem consertar os outros dois
teria transformado um defeito de desempenho numa divergência de interpretação entre réplicas.

### Fase 1 — riscos residuais de §21.3, fechados em código (2026-08-20)

Os quatro riscos de `docs/sequenciamento-pos-fase-0.md` §21.3 foram transcritos do normativo
para código, seguindo `poc/poc-10-identity` e `poc/poc-03-runtime` como evidência (não cópia):

- **Shell Electron empacotado.** `app/src/main/index.ts` (`main` com `requestSingleInstanceLock` + `second-instance` §10.8, `MessageChannelMain` duplo §3.1, probe `--password-store` A13(5)(6) antes do lock, `safeStorage` oráculo, `dialog`, `shell.openPath` allowlist, `setDisplayMediaRequestHandler`), `app/src/utility/index.ts` (`boot`→`wipe-resume`→`identity`→`view`→`ready` §3.3, `draining` com `wal_checkpoint`), `app/src/preload/index.ts` (`contextIsolation/sandbox`, `core-epoch`/`deeplink`). Pendente: pack `electron-builder` nos dois alvos e rerun G0/G10/G6.
- **`ProcessLock` com `flock`.** `core/src/l3/ipcMain/index.ts` `O_RDWR|O_CREAT` + `fs-native-extensions` `tryLock`/`unlock` (`LockFileEx` no Windows), `install_id` persistido, `ftruncate`/`fsync` só com lock, `lock.stolen` — fecha G10 §3.1.2 `EPERM: ftruncate` com `a+`.
  **Corrigido em 2026-09-05:** entre 2026-08-20 e esta data o `flock` **nunca rodou**. O
  módulo é ESM e carregava o addon com um `require()` nu, que nesse escopo lança
  `ReferenceError`; o `catch` engolia, `fsext` ficava `null` e todo `acquire()` caía numa
  comparação de PID — três processos simultâneos adquiriam o mesmo LOCK. O carregador passou
  a ser `createRequire(import.meta.url)`, o ramo de PID saiu (§10.8 emendado: sem `flock` não
  há etapa (2), e a recusa é `E_CORE_LOCK_UNAVAILABLE`), e o teste de exclusividade agora
  dispara processos concorrentes de verdade — o anterior adquiria e liberava um lock só, e
  por isso passava sem `flock` nenhum. Cuidado ao verificar isto à mão: `node -e` define
  `require` no objeto global e dá falso negativo; use um arquivo `.mjs`/`.cjs`.
- **`manifest.secrets` + `wipe_state` em `manifest.db`.** `core/src/l0/manifest/index.ts` `secrets`/`communities`/`member_blobs_core`/`invite_secrets`/`local_*` com `FULL`; `core/src/l0/identity/index.ts` injeta `ManifestDb` e persiste `data_key`/`identity_seed` em `secrets` (fallback arquivo para compatibilidade), `meta.wipe_state`/`identity_public_key`.
  **Corrigido em 2026-09-05:** a etapa `manifest-deleted` de §18.6 apagava o banco **sem
  fechá-lo** (ao contrário de `view-deleted`, que fechava), e `apagarBanco` engolia o erro
  num `catch {}`. Em Linux o `unlink` de arquivo aberto funciona e nada aparecia; em Windows
  o SQLite abre sem `FILE_SHARE_DELETE`, a remoção falha, e o `wipe` **reportava sucesso**
  deixando `communities.core_key` e `invite_secrets.secret` (que não é cifrado) no disco.
  Agora fecha antes, **verifica** que o arquivo sumiu e devolve `E_WIPE_INCOMPLETE{stage}`.
- **`safeStorage` real + probe.** `core/src/l0/keystore/index.ts` `ElectronSafeStorageOracle` + `IpcKeystoreOracle` via IPC-M, `isDegraded` por `isEncryptionAvailable()` (nunca nome do backend); `hasAcceptedInsecure`/`acceptInsecure` para L-2. O probe `gnome-libsecret→kwallet6→kwallet5` é do shell (`app/src/main/index.ts`), que é quem pode relançar.
  **Corrigido em 2026-09-05:** o probe nunca aplicou backend nenhum. Rodava depois de
  `app.whenReady()` (A13(6) mede que o switch só vale antes) e relançava com
  `process.argv.slice(1)` — o argv **original**, sem o `--password-store` que o `appendSwitch`
  acabara de anexar. Persistia a lista de *tentados* em vez do backend *aprovado*, então
  depois de três relaunches o probe ficava desligado para sempre e a instalação caía em
  `insecure-fallback` permanente numa máquina com chaveiro funcionando. Agora o switch viaja
  no argv do relaunch, o aprovado é persistido em `keystore-backend`, e o esgotamento é
  datado.
- **IPC-M com dois canais.** `app/src/main/index.ts` cria `ipcM` (main↔utility) e `ipcRForUtility` (utility↔renderer) e cruza `port2`; `core/src/l0/keystore/index.ts` (`IpcKeystoreOracle`) consome IPC-M.
- **G6 crash/restart.** `core/src/l3/ipcRenderer/index.ts` `IpcClient.handleCoreEpoch` falha pendentes com `E_CORE_RESTARTED` (nunca reenvia — outbox §11.6), descarta `subId`, `onCoreRestart`/`onStale` para `resync`; `app/src/main/index.ts` `utility.on('exit')` `epoch++`, backoff `1s/4s/10s`, `childExits` e limite 3/60s §3.3.
  **Corrigido em 2026-09-05:** o backpressure de §15.1(4)(5) divergia em quatro pontos —
  `evStale` saía no instante em que a janela enchia (o `IPC_STALE_MS` era campo morto),
  `dropped` era `1` fixo, o `evAck` zerava um contador cego em vez de avançar uma marca, e o
  `IpcClient` **não** mandava o `evAck` que a spec obriga no `evStale`, o que deixava a
  assinatura morta pelo resto do epoch. `IPC_SUB_WINDOW`/`IPC_STALE_MS` de §27.2 também eram
  configuração morta: o `IpcServer` nascia sem elas. Além disso, a porta IPC-R não era
  reentregue quando o renderer recarregava.

O pack nos dois alvos fechou por evidência de operador (`docs/sequenciamento-pos-fase-0.md` §123: B1, B2), e G0 e G10 têm artefato `full` em `poc/`; a montagem reproduzível no piso de glibc 2.31 continua inexistente (§123.2 item 3), e o G6 de `poc/poc-04-g6` é Node, não empacotado. `G4-E1` (queda energia sem `fsync` observado) permanece como piso conservador §10.7.1.

## Regras que valem em todo arquivo daqui

- **`errors`, `opCodec`, `permissions`, `idgen` e `fold` são puros** (§4). Se um deles
  precisar de mock de rede, relógio ou banco para ser testado, a fronteira foi violada — é o
  que torna §28.1 e §28.4 possíveis. O `projector` é **L1→L0**: ele faz I/O por contrato
  (§10.5), e os testes dele usam `view.db` e hypercore reais em diretório temporário, com
  relógio injetável — nunca aleatoriedade.
- **O `projector` é o único escritor de `view.db`** (§21.1) e **não decide nada** (§4).
- **O `fold` não lança exceção, não faz I/O, não lê relógio nem configuração** (§4, §8.5).
  Erro é valor de retorno; por isso `error()` de `l1/errors` nunca lança e as regras de §20.1
  sobre `field` e `retryAfterMs` vivem no **tipo**.
- **Nada aqui formata texto de interface** (§3.4.2). O núcleo devolve código e dado
  estruturado; o português é do renderer. Em `errors` isso é explícito: §4 proíbe texto em
  português no módulo.
- `src/l1/errors/codes.ts` é **gerado** de §20.2 e não se edita à mão. O teste de paridade
  relê a tabela do normativo a cada corrida; se a spec mudar, ele quebra antes do resto.

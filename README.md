# Uniduni

O Uniduni reúne mensagens, chamadas de voz e vídeo e compartilhamento de tela em comunidades P2P.
Nesta versão, os membros conseguem conversar mesmo quando a pessoa que criou a comunidade está offline.

A [versão 1.9.1](docs/notas-de-versao/v1.9.1.md) permite distribuir o envio de vídeo entre
espectadores, usar a bandeja do sistema e expandir chamadas nas conversas diretas.

**Se você ainda usa comunidades com host único**, salve o histórico e os arquivos importantes
antes de atualizar. Essas comunidades deixam de aparecer na série 1.9. O grupo precisa atualizar,
criar outra comunidade e gerar novos convites. Leia as [instruções de atualização](docs/notas-de-versao/v1.9.0.md).
As comunidades da 1.9.0 continuam funcionando na 1.9.1.

## Sumário

- [Sobre](#sobre)
- [Funcionalidades principais](#funcionalidades-principais)
- [Instalação / quick start](#instalação--quick-start)
- [Uso](#uso)
- [Documentação](#documentação)
- [Configuração](#configuração)
- [Contribuindo](#contribuindo)
- [Licença](#licença)

## Sobre

Cada participante mantém uma cópia local do histórico. Quem está offline pode ler o que já recebeu
e escrever. Quando os participantes se encontram na rede, trocam os registros que faltam e calculam
a mesma ordem. Uma mensagem pode mudar de lugar até que a maioria dos guardiões confirme aquele
trecho do histórico. O app escolhe os guardiões automaticamente.

Para receber algo novo, é preciso alcançar alguém que tenha os dados. Isso inclui os arquivos
anexados. A descoberta de participantes usa uma DHT. Em uma conexão direta, outros participantes
podem conhecer seu endereço de internet.

O [guia de validação](docs/validacao-sem-host.md) explica como testar esta versão com perfis
descartáveis, quais cenários o laboratório cobre e o que ainda precisa de máquinas diferentes.

## Funcionalidades principais

- Comunidades, canais, convites, cargos e moderação.
- Mensagens com respostas, reações, menções, fixados, anexos e busca.
- Conversas diretas, salas privadas de até dez pessoas, favoritos e notas locais.
- Voz, câmera, [compartilhamento de tela em grupo](docs/recursos-locais-e-voz.md#assistir-e-compartilhar-telas) e karaokê.
- Contas locais e restauração de identidade por backup.

## Instalação / quick start

Para usar o aplicativo, baixe o [Uniduni para Windows ou Linux x64](https://github.com/AngelPolicarpo/uniduni/releases/latest).
O [guia de recursos](docs/recursos-locais-e-voz.md) explica como organizar conversas, configurar
downloads, compartilhar áudio e usar o karaokê.

### Compilar a partir do código

Requer Node.js ≥ 22. O repositório é um monorepo sem workspace raiz — cada pacote
(`core/`, `frontend/`, `app/`) tem seu próprio `package.json`.

```bash
# núcleo, projeção do histórico e rede
cd core
npm install
npm run build
npm test

# renderer de produto (Vite + React) — IPC-R e a mídia WebRTC
cd ../frontend
npm install
npm run build

# shell Electron — carrega frontend/dist e core/dist diretamente em dev
cd ../app
npm install
npm run build
npm run dev
```

## Uso

O Electron abre a interface compilada em `frontend/dist` e inicia o núcleo em um processo separado.
Crie uma identidade, crie uma comunidade e compartilhe o link de convite com a outra pessoa.
Todos os membros devem usar a mesma versão para sincronizar as comunidades.

Para rodar só o núcleo, sem Electron:

```bash
cd core
npm test          # build + suíte unitária/projeção/fronteira
npm run typecheck
```

Para gerar e conferir o pacote local no Linux x64 após compilar os três pacotes, execute a partir da raiz.

```bash
npm --prefix app run dist:linux
npm --prefix app run smoke:pacote-linux
```

O [guia da Microsoft Store](docs/microsoft-store.md) cobre o AppX x64, o primeiro
envio privado e os lançamentos coordenados. As versões 1.9.0 e 1.9.1 têm distribuição independente pelo GitHub.

## Documentação

A especificação normativa vive em [`docs/`](docs/). Quando houver conflito, vale esta ordem de
precedência:

1. [`docs/backend-v2.md`](docs/backend-v2.md) — arquitetura do núcleo.
2. [`docs/adr-v2.md`](docs/adr-v2.md) — decisões arquiteturais.
3. [`docs/plano-de-validacao-experimental-v2.md`](docs/plano-de-validacao-experimental-v2.md) — como cada gate é validado.
4. [`docs/deltas-ux-v2.md`](docs/deltas-ux-v2.md) — os deltas de UX que a v2 exige.
5. [`docs/frontend.md`](docs/frontend.md) — UX e frontend, no que os deltas não tocam.
6. [`docs/resolucao-arquitetural-v2.md`](docs/resolucao-arquitetural-v2.md) — a disposição dos achados das auditorias.

O [plano da comunidade sem host único](docs/plano-comunidade-sem-host-unico.md) registra as
decisões de projeto. A [validação desta versão](docs/validacao-sem-host.md) descreve o que já
está integrado. Partes da especificação e do [histórico do núcleo](core/README.md) ainda
descrevem o protocolo anterior. Consulte também o [backlog](docs/backlog.md).

## Configuração

Variáveis de ambiente lidas pelo núcleo/app (ver `docs/backend-v2.md` §27.2 para a lista
normativa completa):

| Variável | Efeito |
|---|---|
| `P2P_DATA_DIR` | diretório onde o `manifest.db`/`view.db` e as chaves são gravados — só vale com o núcleo fora do Electron: no app, o main a fixa em `userData` |
| `P2P_BUILD_CHANNEL` | `prod` ou `dev` — gateia código de desenvolvimento |
| `P2P_RENDERER_URL` | fora do pacote, troca o `frontend/dist` por uma URL (ex.: servidor do Vite); o app empacotado a ignora |

## Contribuindo

Veja [`CONTRIBUTING.md`](CONTRIBUTING.md) para como rodar o ambiente local, a convenção de
commits e branches, e como abrir PR.

## Licença

[MIT](LICENSE).

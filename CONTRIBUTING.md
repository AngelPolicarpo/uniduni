# Contribuindo

## Ambiente local

Requer Node.js ≥ 22. Não há workspace de monorepo na raiz — instale e rode cada pacote
separadamente. Para compilar o app no Linux, instale também um compilador C++20,
`pkg-config` e os cabeçalhos do PipeWire (`libpipewire-0.3-dev` no Ubuntu,
`libpipewire` no Arch e no CachyOS). O capturador é compilado junto com o app.

```bash
cd core && npm install
cd ../frontend && npm install
cd ../app && npm install
```

## Rodando testes e validação

```bash
# core
cd core
npm run build       # tsc + barreira de camadas (§4)
npm test
npm run typecheck

# frontend
cd ../frontend
npm run build        # inclui o typecheck da árvore inteira
npm run lint
npm test
npm run test:contrato  # compila o core e roda só o teste de contrato

# app
cd ../app
npm run build
npm run typecheck
npm run ensaio -- vida                 # fechamento, cópia de conta, recuperação e disco cheio
npm run test:captura                   # decisão do main sobre captura, sem display
npm run test:store                     # configuração do pacote para a Store
xvfb-run -a npm run smoke:captura      # ao encostar no caminho de captura de tela
npm run ensaio -- voz rede             # voz, câmera, compartilhamento, troca de sala e perda de pacotes
xvfb-run -a npm run smoke:clipboard    # ao encostar no handler de permissão ou em frontend/src/lib/copiar.ts
xvfb-run -a npm run smoke:deeplink     # ao encostar no parse do main, no preload ou em frontend/src/live/deeplink.ts
xvfb-run -a npm run smoke:atualizacao  # ao encostar em app/src/main/atualizacao.ts ou nos canais de update
xvfb-run -a npm run smoke:token        # ao encostar no diálogo de confirmação do main ou no caminho IPC-M
xvfb-run -a npm run smoke:tela         # ao encostar no ciclo de apresentação de frontend/src/live/tela.ts
npm run smoke:portal                   # escolha de tela, janela, som e cancelamento no Wayland
npm run smoke:cofre                    # chaveiro privado do GNOME, inclusive sem display
npm run dist:linux                     # AppImage local, sem publicação
npm run smoke:pacote-linux             # abre o AppImage extraído em um perfil descartável
```

Rode primeiro a validação mais específica da mudança e depois a suíte completa do pacote.
Os [ensaios sem host único](docs/validacao-sem-host.md) usam os três pacotes compilados.
Para rodar os oito cenários no Linux, use `npm --prefix app run ensaio` na raiz.

Não há script de build dos addons nativos: o empacotamento usa os `prebuilds/` dos pacotes,
e o repositório não tem a montagem no piso de glibc 2.31 (`docs/backlog.md`, "Bloqueia
release"). Não assuma compatibilidade com o piso do v1 a partir de um build local.

## Antes de alterar código

1. Localize os conceitos, as relações e os arquivos relevantes.
2. Leia diretamente esses arquivos para confirmar código, decisões e texto normativo.
3. Antes de implementar uma decisão arquitetural, consulte os documentos normativos (ordem
   de precedência no [`README.md`](README.md#documentação)) e o evidence/report do gate relacionado em
   `poc/*/REPORT.md`.
4. Faça a menor alteração coerente com a arquitetura existente. Não introduza abstrações
   novas sem necessidade.

Se a especificação normativa não responder algo, não invente comportamento — registre como
lacuna de especificação.

## Commits e branches

- Mensagens de commit em português. O título descreve o **efeito** da mudança em prosa —
  não use prefixos como `feat:`/`fix:`.
- A branch principal é a `main`. Para alterar o site, trabalhe no repositório
  [uniduni-site](https://github.com/AngelPolicarpo/uniduni-site). O GitHub Pages publica
  a raiz da branch `main` desse repositório.
- Não altere artefatos de gate versionados, migrações ou evidências históricas de validação
  só para fazer um teste passar.

## Abrindo PR

Descreva o efeito da mudança e, se aplicável, a seção normativa (`docs/backend-v2.md`,
`docs/adr-v2.md`, ...) que ela implementa ou que motivou a decisão. PRs que reabrem decisões
já fechadas devem trazer evidência nova ou apontar um conflito real com a especificação
normativa — não um argumento de preferência.

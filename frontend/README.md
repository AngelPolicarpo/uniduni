# `frontend/` — o renderer

Renderer de produto do Uniduni: Vite + React + TypeScript + Tailwind + Zustand. Não é mock —
todo dado de domínio vem do núcleo (`core/`) pela IPC-R, e a mídia P2P (malha de voz, estrela
de tela, câmera e as chamadas de conversa direta) é WebRTC daqui. Quem o carrega é o shell
Electron de `app/`.

## Comandos

```bash
npm run dev            # servidor do Vite; no app, aponte com P2P_RENDERER_URL=http://localhost:5173
npm run build          # checagem de maiúsculas + tsc -b (typecheck da árvore inteira) + vite build
npm run lint           # oxlint
npm test               # Vitest; o teste de contrato importa core/dist, então compile o core antes
npm run test:contrato  # compila o core/ e roda só src/live/__testes__/contrato.test.ts
```

## Onde fica o quê

- `src/ipc/` — cliente da IPC-R (`client.ts`, `api.ts`, `dto.ts`).
- `src/live/` — sincronização com o núcleo (`sincronizacao.ts`, `adaptadores.ts`) e a mídia
  (`voz.ts`, `tela.ts`, `camera.ts`, `dm*.ts`, `sons.ts`).
- `src/store/` — stores Zustand.
- `src/features/`, `src/components/`, `src/routes/` — telas e componentes.
- `src/mocks/dataset.ts` — apesar do nome, sem fixture: o catálogo de permissões, o host do
  link de convite e a normalização do código colado.

A especificação de UX é `docs/frontend.md`, corrigida por `docs/deltas-ux-v2.md`. As regras do
repositório estão no [`CONTRIBUTING.md`](../CONTRIBUTING.md) da raiz.

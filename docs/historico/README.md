# `docs/historico/` — o que se atestou antes da v2

Nada aqui tem precedência (`CLAUDE.md`, "Source of truth"; `backend-v2.md` §0.2) e nada aqui
é contrato. É o registro de como se chegou à v2, e não se atualiza: reescrever uma auditoria
apaga o que ela atestou. A disposição de cada achado está em
[`../resolucao-arquitetural-v2.md`](../resolucao-arquitetural-v2.md).

## Como ler as citações destes arquivos

Até 2026-11-28 estes arquivos moravam em `docs/`, e citam os vizinhos e os documentos vivos
pelo nome, sem pasta, e por número de linha da época:

- `backend.md`, as auditorias e o parecer estão nesta pasta.
- `frontend.md`, `backend-v2.md`, `adr-v2.md`, `deltas-ux-v2.md`,
  `plano-de-validacao-experimental-v2.md`, `resolucao-arquitetural-v2.md`, `backlog.md` e
  `sequenciamento-pos-fase-0.md` estão em [`../`](../).
- Uma citação como `backend.md:1433` aponta para a linha **daquela versão** do arquivo. A
  versão está no git (`git log --follow -- docs/historico/backend.md`).

## Conteúdo

| Arquivo | O que é | O que os documentos vivos citam dele |
|---|---|---|
| [`backend.md`](backend.md) | A especificação v1, substituída integralmente por `../backend-v2.md` | — |
| [`parecer-consolidado-do-architecture-review-board.md`](parecer-consolidado-do-architecture-review-board.md) | O parecer `NOT APPROVED` que motivou a v2 | os blockers B1–B10 (não confundir com os itens do backlog) |
| [`auditoria-adversarial.md`](auditoria-adversarial.md) | Auditoria adversarial da v1 | `F-01`..`F-50` |
| [`auditoria-sistemas-distribuidos.md`](auditoria-sistemas-distribuidos.md) | Auditoria de sistemas distribuídos e confiabilidade da v1 | `DS-01`..`DS-31` |
| [`dry-run-implementacao.md`](dry-run-implementacao.md) | Dry run de implementação da v1 | `DR-01`..`DR-51` |
| [`threat-model-seguranca.md`](threat-model-seguranca.md) | Threat model modelado sobre a v1 | `T-01`..`T-48` |
| [`rastreabilidade-ux-backend.md`](rastreabilidade-ux-backend.md) | Matriz UX ↔ backend da v1, resolvida por `../deltas-ux-v2.md` §2 | `RT-01`..`RT-15` |
| [`relatorio-auditoria-adr.md`](relatorio-auditoria-adr.md) | Auditoria das decisões tecnológicas (ADR-01..ADR-20 da v1) | as seções citadas por `../adr-v2.md` |
| [`auditoria-experimental-de-decisões-arquiteturais.md`](auditoria-experimental-de-decisões-arquiteturais.md) | Que decisões pediam evidência experimental, e de que tipo | — |
| [`sucessao-de-host.md`](sucessao-de-host.md) | A sucessão de host: o que era, o que se mediu e por que saiu em 2026-12-25. É o único destes arquivos que trata da v2 | os números que ela ocupava |

# Sucessão de host (retirada em 2026-12-25)

O único registro da sucessão neste repositório. Ela foi especificada em agosto de 2026,
implementada no núcleo e retirada antes do lançamento do app. Nada aqui é contrato. O código
completo está no git até o commit `704f5fc` (`core/src/l2/succession/`, `poc/poc-12-g12/`), e os
textos da época em `docs/backend-v2.md` §18.8, `docs/adr-v2.md` A23 e `docs/deltas-ux-v2.md` U-18
daquele commit.

## O problema que ela tentava resolver

Uma comunidade é um registro único, escrito só pelo computador do host. Se ele se perde, ninguém
mais escreve (`T-43` do threat model).

## Como funcionava

1. O host escolhia até 5 sucessores, em ordem de prioridade.
2. Cada um recebia, cifrada só para si, a semente da comunidade: a chave que escreve no registro.
3. Depois de 30 dias sem registro novo, o sucessor de maior prioridade podia assumir.
4. Assumir criava **outra comunidade**, com uma prova assinada pela chave da antiga. Cargos,
   categorias, canais, permissões e banimentos iam junto.
5. Pessoas e mensagens não iam. Cada membro precisava entrar de novo por convite, porque ninguém
   assina a entrada de outra pessoa. As mensagens ficavam na comunidade antiga, só para leitura.

## O que se mediu em dezembro de 2026, com o núcleo real

| O que se esperava | O que acontecia |
|---|---|
| A conversa continua enquanto o host está fora | Não. Até alguém assumir, mensagem nova não chega a ninguém e a voz recusa com `E_HOST_UNAVAILABLE` |
| Nada se perde na espera | Mensagem parada há mais de 72 h na fila era descartada |
| Os 30 dias medem a ausência do host | Mediam silêncio no registro. Numa comunidade quieta, dava para assumir com o host ligado |
| Vale a ordem de prioridade | O segundo da lista assumiu antes do primeiro, e depois os dois, criando duas comunidades |
| Os membros são levados para a nova | Ninguém era avisado: a descoberta da comunidade nova nunca foi escrita |
| Dá para usar pelo app | Nenhuma tela chamava os comandos |

## Por que saiu

- **Não resolvia o que as pessoas querem**, que é continuar conversando quando o host cai. Ela só
  agia um mês depois, e entregava uma comunidade nova, vazia de gente e de mensagens.
- **Pedia confiança demais.** O sucessor recebia a chave ao ser escolhido, e tirá-lo da lista não a
  recolhia. Os 30 dias eram uma regra do app, não uma trava: com a chave, um app modificado poderia
  escrever no registro antes e dividi-lo. Ele não conseguiria falsificar mensagem de outra pessoa,
  porque cada uma é assinada pelo autor.
- **Consertar não bastava.** Aviso, prioridade e telas tinham solução; a espera, a entrada de novo e
  a chave entregue faziam parte do desenho.

## O que ficou dela

- **R-28:** banir quem não é membro. Nasceu para levar os banimentos à comunidade nova e vale
  sozinha, como banimento preventivo.
- **`deriveCommunityKeyPairs`:** as chaves da comunidade saem da semente. É o que faz o backup do
  host funcionar.

Os números R-18, L-16, L-23, U-18, A23, G12 e os tipos de registro 43 a 45 não são reaproveitados.

## O que a substitui

Até a proposta nova ser aprovada, nada: vale a limitação L-31 (`../backend-v2.md` §25.8). A
proposta é a comunidade sem host único, em
[`../plano-comunidade-sem-host-unico.md`](../plano-comunidade-sem-host-unico.md).

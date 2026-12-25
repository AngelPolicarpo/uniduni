# Plano: comunidade sem host único

**Proposta de 2026-12-25, à espera de aprovação. Não é normativa.** Enquanto não for aprovada, vale
`backend-v2.md`, com a limitação L-31. Se for, ela vira ADR nova, substitui A01 e revê A06, A12,
A17 e A22. O app não foi lançado: não há migração, e o formato antigo pode ser descartado.

## 1. O objetivo

A comunidade continua funcionando com qualquer pessoa ausente, inclusive quem a criou.

| Situação | Hoje | Com o plano |
|---|---|---|
| Quem criou desliga o computador | Ninguém escreve, entra ou fala por voz | Nada muda para os outros |
| Quem criou perde o computador, sem backup | Comunidade só para leitura, para sempre | Os outros seguem; ele volta como pessoa nova |
| Escrever sem ninguém ligado | Espera na fila e é descartado em 72 h | Fica gravado e chega quando alguém aparecer |
| Só uma pessoa ligada | Lê | Lê e escreve |

O limite que continua: não há servidor. Se ninguém que tem o conteúdo estiver ligado, quem chega
espera.

## 2. A ideia

1. **Cada pessoa grava as próprias mensagens** num registro só dela, assinado por ela, como já é na
   conversa direta (§31).
2. **Os computadores trocam esses registros entre si**, sem passar pelo host.
3. **Todos calculam a mesma ordem**, sem combinar nada.
4. **Alguns membros são guardiões.** Quando a maioria deles viu um trecho, a ordem dele fica
   definitiva. Até lá é provisória, e pode mudar se alguém reaparecer com mensagens antigas.
5. **As regras continuam as mesmas** (`fold`): cargos, permissões e banimentos são interpretados por
   todos, sobre essa ordem.

Um guardião **não** recebe chave de ninguém, não escreve em nome de outro, não lê nada a mais e pode
ser trocado. É essa a diferença para a sucessão.

A base é o **Autobase** (Holepunch, Apache-2.0, 7.28.2), dos mesmos autores do Hypercore que o
Uniduni já usa. A01 o recusou em agosto por falta de medições. A seção 3 tem as primeiras; a fase 0
faz as que decidem.

## 3. O que já foi medido

Ensaio de 2026-12-25 com o Autobase puro, sem as regras do Uniduni, todos no mesmo computador.
**Não** mede internet real, moderação completa nem uso prolongado.

| Pergunta | Resultado |
|---|---|
| A criadora some. A conversa continua? | Sim. Os outros conversam, gente nova entra, a ordem é confirmada; ela volta e os quatro ficam com a mesma ordem |
| Somem 2 dos 3 guardiões? | A conversa continua, gente nova entra e remover alguém funciona. Só a confirmação para |
| Dá para trocar guardiões sem a maioria? | **Não.** Volta a andar quando um deles retorna, e aí a troca vale |
| Banido que escreveu desconectado, antes de saber | As mensagens dele não aparecem para ninguém, e o app dele para de escrever |
| 20 pessoas, 200 mensagens de uma vez | Todos com tudo em 5 s; confirmação completa 7 s depois |
| 50 pessoas, 500 mensagens de uma vez | Todos com tudo em 35 s (50 cópias num só computador); 1,2 s de processador por pessoa |
| Trabalho repetido quando a ordem muda | Cada registro foi interpretado de 2 a 3 vezes nas rajadas |
| Quem chega agora recebe 500 mensagens | 0,13 s |

## 4. Como cada parte fica

| Parte | Hoje | Proposta |
|---|---|---|
| Escrita | Fila até o host aceitar (§11) | Grava na hora no próprio registro. Saem a fila, a reconciliação e o descarte de 72 h |
| Ordem | Posição no registro do host | Calculada por todos; definitiva depois da maioria dos guardiões |
| Banco local | Só avança | A parte confirmada é definitiva; a provisória é refeita quando a ordem muda, como em `dmProjector` |
| Conexões | Membro só procura o host | Membros se conectam entre si, com teto por pessoa. Todos recusam quem foi banido, como A12 já manda |
| Entrada | O host confere o convite | Qualquer membro ligado recebe o pedido; as regras conferem a prova do convite em todos |
| Banimento e cargos | O host ordena | Mesmas regras, sobre a ordem comum. Seção 5 |
| Anexos | Já são gravados por autor (A09) | Igual |
| Voz e câmera | O host autoriza e ajuda a conectar | Cada um confere no registro se o outro é membro e pode falar; a combinação da chamada passa entre os membros, como na conversa direta (§31.15) |
| Tela e karaokê | O host coordena | Coordena quem está há mais tempo na chamada; se sair, passa ao próximo |
| Dono | É o host | É um cargo: só ele encerra a comunidade |

O que se aproveita: regras, permissões, anexos, conversa direta e quase toda a interface. O que se
refaz: escrita, banco local, entrada, conexões e mídia da comunidade.

## 5. Os pontos difíceis

1. **Ações ao mesmo tempo.** Dois administradores se banem, ou um cargo é retirado enquanto é
   usado. A ordem comum dá sempre o mesmo resultado a todos, mas um efeito provisório pode ser
   desfeito. Proposta: na dúvida, vale a ação que restringe, e a tela só mostra como feito o que foi
   confirmado em banimento, cargo e canal apagado.
2. **Sem relógio confiável.** Hoje o host carimba a hora, e dela dependem silenciamento e validade
   de convite. Proposta: hora das regras tirada dos guardiões, para uma pessoa com relógio errado
   não escapar.
3. **Limite de usos do convite.** Duas pessoas podem usar a última vaga ao mesmo tempo. A ordem
   decide, e uma delas pode ser retirada logo depois de entrar.
4. **Maioria dos guardiões perdida de vez.** A conversa segue, mas nada mais é confirmado. O app
   precisa evitar chegar lá: até 5 guardiões, escolhidos entre quem mais aparece, e troca de quem
   sumiu **enquanto ainda há maioria**.
5. **Guardiões combinados entre si.** A maioria poderia atrasar ou reordenar mensagens. Não
   falsifica nem altera nenhuma. É menos poder do que o host tem hoje.
6. **Endereço de rede.** Membros conectados entre si veem o endereço de internet uns dos outros,
   como já acontece em chamada. O app precisa dizer isso ao entrar.
7. **Backup.** Restaurar em dois computadores faz a mesma pessoa escrever em dois lugares. As regras
   de §31.13 para a conversa direta passam a valer aqui.

## 6. As fases

Cada fase só começa com a anterior aprovada, e o app continua funcionando no modelo atual até a 3.

| Fase | O que faz | Está pronta quando |
|---|---|---|
| **0. Protótipo** | `poc/`, com as regras reais (`fold`), 50 pessoas simuladas, rede com falhas | Os critérios da seção 7 passam |
| **1. Especificação** | ADR nova e emendas em `backend-v2.md`: registro, ordem, guardiões, hora, convite, conexões | Você aprova o texto |
| **2. Mensagens** | Escrita, ordem e banco local novos | Testes do núcleo verdes; conversa sem a criadora em dois processos reais |
| **3. Pessoas** | Entrada, saída, cargos, banimento, conexões entre membros, guardiões automáticos | Todos os cenários do protótipo passam no app; o modelo antigo é removido |
| **4. Voz e câmera** | Chamada sem host | Chamada continua com a criadora fora; `smoke:voz` verde |
| **5. Tela e karaokê** | Coordenador da chamada, com troca | Quem coordena sai e a chamada não cai |
| **6. Acabamento** | Textos, avisos, ordem provisória na tela, backup | Teste em dois computadores, pela internet |

## 7. O que o protótipo precisa provar

| # | Critério | Se falhar |
|---|---|---|
| 1 | Mesmo estado final em todos, com ordens de chegada sorteadas, em 1.000 rodadas | Para. É a base de tudo |
| 2 | Nenhuma mensagem gravada se perde, com quedas de energia e de rede | Para |
| 3 | Banido não escreve nem entra; nenhum cargo é obtido por ações simultâneas | Rever as regras do item 5.1 |
| 4 | Com 50 pessoas em uso normal, mensagem na tela dos outros em até 1 s na rede local | Medir o teto e declará-lo |
| 5 | 100 mil mensagens: abrir em até 3 s, e refazer a parte provisória sem travar a tela | Rever o banco local |
| 6 | Guardiões entram e saem sozinhos por 30 dias simulados sem perder a maioria | Rever a escolha |

**Se 1 ou 2 falharem**, sobra a alternativa menor: manter o host e aceitar que os membros troquem
entre si o que já têm, com escrita só quando ele estiver presente.

## 8. O que precisa da sua decisão

1. **Guardiões automáticos ou escolhidos?** Recomendado: automáticos, com quem criou sempre dentro
   enquanto aparecer. Ninguém precisa entender o conceito para usar.
2. **Mostrar que a ordem é provisória?** Recomendado: só quando uma mensagem antiga entrar no meio
   da conversa.
3. **Endereço visível entre membros?** É consequência do plano. Recomendado: aceitar e avisar.
4. **Começar pela fase 0?** Ela não mexe no app.

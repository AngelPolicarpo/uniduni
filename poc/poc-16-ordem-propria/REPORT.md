# POC-16 — relatório: uma peça de ordem nossa no lugar do Autobase

A POC-15 mostrou que a comunidade funciona sem host com o Autobase, ao custo de doze consertos feitos de fora e de
uma trava que ficou sem causa conhecida. Esta POC troca **uma peça só**, a que decide a ordem das mensagens, e repete os
mesmos ensaios. Hypercore (guarda e copia os registros), Hyperswarm (conecta os computadores) e as regras do produto
(`core/src/l1`) continuam os mesmos.

O resultado versionado está em `out/gate/gate.json`, de uma execução só, com o código final, em 2026-12-26. Este
documento é a interpretação dele e **não é normativo**. Nada do app foi alterado.

## 1. O que se perguntou

> Uma peça pequena, feita só para o caso do Uniduni, passa nos ensaios em que o Autobase passa, sem os defeitos dele?

**Sim, nos ensaios feitos.** A bateria completa terminou sem nenhum problema com o código final, e outras 1.560 rodadas inéditas também.

- **Onde ela é melhor:** com 50 pessoas a mensagem aparece em cerca de um terço de segundo no pior caso (com o Autobase, até 2,7 s);
  o grupo se junta mais rápido depois de um ataque; e nenhuma das falhas raras que sobraram na POC-15 apareceu aqui.
- **Onde dá no mesmo:** com 15 pessoas, e para receber mensagens uma a uma.
- **Onde o Autobase é melhor:** abre mais rápido com 100 mil mensagens (17 ms contra 0,2 s), entrega a ordem pronta mais cedo a quem
  chega (68 ms, embora o conteúdo leve 23 s) e tem mediana melhor na enchente de 50 mil registros. E já é usado por
  outras pessoas, o que nenhum ensaio daqui substitui.
- **O que preocupa:** foram 23 defeitos nossos até aqui (seção 4), e os últimos só apareceram com ensaios mais exigentes ou por sorte no
  sorteio. O 22, que deixava alguém com um estado diferente para sempre, passou calado por várias baterias.

Recomendação: seguir com a peça própria no protótipo e no teste pela internet, e só levá-la ao app depois de relida por outra
pessoa. A versão com Autobase fica guardada como plano B. A escolha é de quem dirige o projeto.

## 2. Como funciona

1. **Cada pessoa escreve no próprio registro** (um Hypercore). Cada mensagem diz o que quem escreveu já tinha visto.
2. **A ordem provisória é uma conta**, feita sobre o que chegou: o que alguém já tinha visto vem antes; entre ações
   simultâneas, a de quem tem mais autoridade vem primeiro; o resto fica pela hora. Quem tem as mesmas mensagens chega à mesma
   lista, sem combinar nada.
3. **A ordem confirmada é uma cadeia de cortes.** Um corte diz "até aqui, nesta versão de cada registro", e vale com a
   assinatura da maioria dos guardiões. A votação é o Paxos comum, uma por corte, com os votos repassados por qualquer membro:
   os guardiões não precisam estar juntos.
4. **As regras do produto leem essa ordem**, e é delas que saem quem escreve e quem é guardião.

| | Autobase (POC-15) | Peça própria (POC-16) |
|---|---|---|
| Trocar guardiões | Troca a identidade da ordem inteira e copia blocos entre versões dela | É mais um efeito das regras. Nada é refeito |
| Recomeço | Encurta e refaz a ordem | É um corte especial, assinado por quem ficou |
| Parte provisória | Gravada no disco, em mais de uma etapa | Só na memória. Quem fecha no pior momento reabre no último corte |
| Quem confirma | O registro da pessoa: trocar de registro muda a votação | A pessoa: trocar de registro não muda nada |
| Duas ações ao mesmo tempo | Sorteio | A de quem tem mais autoridade vem antes |
| Código | 9,7 mil linhas do pacote e 2,9 mil nossas | 3,8 mil linhas nossas |

## 3. Comparação

Mesmos ensaios, mesmas quantidades, mesmo computador e um dia de diferença, no máximo.

| | Autobase (POC-15) | Peça própria |
|---|---|---|
| Rodadas sorteadas com o mesmo estado em todos | 1.008, 0 falhas | 1.008, 0 falhas |
| Pior espera até todos ficarem iguais | 3,4 s | 489 ms |
| App morto no meio da escrita | 520 vezes, 14.246 mensagens, 0 perdidas ou repetidas | 483 vezes, 21.528 mensagens, 0 perdidas ou repetidas |
| 50 pessoas, 1 mensagem por segundo: metade / 95% / a pior | 192 ms / 481 ms / 1,1 s | 151 ms / 240 ms / 300 ms |
| 50 pessoas, 2 por segundo: metade / 95% / a pior | 210 ms / 1,1 s / 1,6 s | 141 ms / 240 ms / 299 ms |
| 15 pessoas, 5 por segundo: metade / 95% / a pior | 76 ms / 111 ms / 205 ms | 78 ms / 147 ms / 205 ms |
| 50 pessoas, 5 por segundo: metade / 95% / a pior | 491 ms / 1,9 s / 2,7 s | 119 ms / 241 ms / 320 ms |
| Confirmar tudo depois da última mensagem, 50 pessoas a 1 por segundo | 6,0 s | 26 ms |
| Com 100 mil mensagens: abrir | 17 ms | 211 ms |
| … interpretar tudo do zero | 8,9 s | 7,1 s |
| … receber uma mensagem | 1,6 ms | 1,8 ms |
| … juntar 200 + 200 escritas separadas / maior travada | 248 ms / 51 ms | 201 ms / 20 ms |
| … quem chega fica com tudo pronto | 23,0 s | 17,2 s |
| … memória, com sete computadores num processo só | 6,7 GB | 4,5 GB |
| Cargo dado por quem perdia o poder naquele instante ficou | 9 de 12 vezes | 0 de 12 |

Dois números variam de uma execução para outra na peça própria: confirmar tudo foi de 22 a 836 ms, e o cargo ficou em até 2 de
12 (limite 7 da seção 5). Abrir com 100 mil é mais rápido no Autobase, e receber uma mensagem dá quase no mesmo.

### 3.1 Ataques

Cada rodada sorteia grupo, papéis, conexões e o que cada um escreve no meio da confusão. Ninguém mexe em nada: o grupo tem
de se juntar sozinho, na mesma ordem confirmada, sem mensagem perdida nem repetida.

| Ataque | Autobase (POC-15) | Peça própria |
|---|---|---|
| Duas ou três versões do mesmo registro: rodadas / falhas | 300 / 0 | 300 / 0 |
| … o grupo se junta em (mediana / a pior) | 1,8 s / 7,4 s | 507 ms / 3,6 s |
| Enchente de 50 mil registros: mensagem dos outros aparece em (mediana / a pior) | 64 ms / 1,5 s | 93 ms / 222 ms |
| Enchente de 5 mil mensagens: mensagem dos outros aparece em (mediana / a pior) | 57 ms / 544 ms | 58 ms / 77 ms |
| Enchente de 120 MB: mensagem dos outros aparece em (mediana / a pior) | 54 ms / 253 ms | 55 ms / 160 ms |
| Quem volta com 10 mil mensagens acumuladas alcança em | 6,4 s | 3,6 s |
| Provas, trocas e recomeços falsos, grupos separados, reabrir no meio: rodadas / falhas | 412 / 0 | 412 / 0 |
| O app de todos morre enquanto refaz a cópia: rodadas / falhas | 80 / 1 | 80 / 0 |
| Guardião que atrapalha a votação: rodadas / falhas | não feito | 32 / 0 |
| Guardiões que só se alcançam por outra pessoa: rodadas / falhas | não feito | 12 / 0 |
| Guardião propõe confirmar 120 MB dele: mensagem dos outros aparece em | não feito | 56 ms / 182 ms, 1,1 MB baixados |
| Registros que citam 2.600 pessoas inexistentes: mensagem dos outros aparece em | não feito | 54 ms / 75 ms, 22 registros abertos |
| Lixo no canal entre os computadores: mensagem dos outros aparece em | não feito | 55 ms / 79 ms |

Os cinco últimos ataques da tabela foram inventados aqui e **não foram feitos contra o Autobase**. Não se sabe como ele
se sairia.

### 3.2 Os ensaios que nasceram depois

Três coisas foram acrescentadas por causa dos defeitos achados aqui. Para a comparação ser justa, a versão com Autobase passou por
elas também, sem mudança no código:

| | Autobase (POC-15) | Peça própria |
|---|---|---|
| Ensaio básico com 1.080 rodadas inéditas | 0 falhas | 0 falhas |
| Duas ou três versões do mesmo registro, 480 rodadas inéditas | **2 falhas**: uma mensagem de gente honesta perdida, e um grupo que não voltou a confirmar | 0 falhas |
| Cair, reconectar e escrever na hora, 4 execuções de 25 s | **2 pararam**: em 4.357 reconexões, 2 mensagens não chegaram em 12 s | 0 paradas em 6.127 reconexões |
| A mesma conta em dois computadores, 144 rodadas | **26 falhas**: 4 com mensagem perdida, 23 com repetida, 2 que não assentaram | 0 falhas |

Três ressalvas:

- **A peça própria também falhava em três dos quatro.** Foi consertada depois; a POC-15 está congelada e não foi. Parte dessas falhas
  sairia com o mesmo trabalho.
- No ensaio dos dois computadores, o que falha na POC-15 é o código nosso em volta do Autobase, e não o pacote.
- No de reconexão, a mensagem que não chegou aparece depois, quando todos se ligam. Ela atrasa, não some.

## 4. Defeitos da peça nova, achados e corrigidos

Código novo também erra. Estes apareceram nos ensaios ou na releitura, e estão corrigidos no código que gerou o resultado:

| | O que acontecia |
|---|---|
| 1 | Cortes aplicados em seguida usavam a autoridade antiga de quem tinha acabado de perder o cargo: o grupo se dividia |
| 2 | O resumo de um registro era lido depois de ele já ter andado: provas falsas e investigações à toa |
| 3 | A ordem provisória dependia da ordem de chegada, quando a entrada de alguém tinha sido aceita por quem depois foi banido |
| 4 | Se todos fechassem o app no meio de uma votação, ela nunca terminava: só o nome do corte votado era gravado |
| 5 | Ao reabrir, um computador esquecia quem criou a comunidade e esperava para sempre |
| 6 | A rotina travava lendo um registro recém-trocado que ainda não tinha conteúdo |
| 7 | Mensagem escrita logo depois de trocar de registro recebia um número repetido e **sumia sem aviso** |
| 8 | **Ataque:** quem duplicava o registro mandava uma versão a uma pessoa e outra ao resto. A pessoa trocava a dela sem denunciar, e ficava muda para sempre |
| 9 | **Ataque:** um só guardião com o app modificado abria votações sem parar e **ninguém mais confirmava nada**. Agora cada rodada tem um dono, em rodízio |
| 10 | Guardiões que só se alcançavam por meio de outro membro podiam esperar horas para confirmar, depois de um minuto de silêncio |
| 11 | **Ataque:** um guardião propunha confirmar um pedaço enorme do próprio registro, e todos o baixavam sem pagar o limite: 120 MB no ensaio, agora 1 MB |
| 12 | **Ataque:** um registro citava 2.600 pessoas inexistentes por mensagem, e cada computador abria um arquivo para cada uma. Agora, no máximo 16 de cada vez |
| 13 | **Ataque:** mensagens sem valor no canal entre os computadores ocupavam o processador de todos. Agora o que passa do limite nem é lido |
| 14 | Quem já tinha recebido o corte confirmado, mas estava com a versão errada de um registro, às vezes nunca a trocava: um cronômetro servia a duas perguntas, e uma zerava a da outra |
| 15 | **Mensagem escrita logo ao conectar podia não chegar**, até a pessoa escrever outra. Eram duas causas com o mesmo efeito, uma em quem manda e outra em quem recebe: o aviso da mensagem nova era apagado pela apresentação entre os dois computadores, que trazia o número antigo |
| 16 | **Ataque:** quem duplicava deixava com alguém só o tamanho de uma mensagem, sem o conteúdo. A pessoa esperava por ele para sempre |
| 17 | A conexão caía com um lote de mensagens pela metade, e as que já tinham chegado ficavam presas esperando as outras |
| 18 | A conexão caía depois de chegar o tamanho do registro de alguém e antes do conteúdo. Dali em diante, quem tinha uma cópia mais curta não conseguia completar a daqui, e as mensagens esperavam o autor voltar. Agora, depois de 5 segundos sem nada chegar, fica-se com a cópia mais curta |
| 19 | Com três propostas diferentes para o mesmo corte, feitas a partir de três cópias diferentes do registro de quem trapaceou, ninguém conseguia propor de novo: quem abria a rodada descartava os votos dos guardiões honestos e nunca juntava a maioria. **O grupo parava de confirmar para sempre** |
| 20 | **Mensagem perdida.** A mesma conta em dois computadores: quem perdia a vaga podia parar ainda com o registro antigo em uso, e o que só existia nele nunca era entregue ao outro |
| 21 | **Mensagem perdida.** Também com dois computadores: o que se escrevia num registro novo que ainda não estava confirmado, e que depois perdia a vaga, entrava na ordem e era recusado, mas contava como entregue |
| 22 | **Estado diferente para sempre, com a mesma lista de mensagens.** A conta de um corte era reaproveitada mesmo se a ordem provisória tivesse mudado depois dela. O resto ficava apoiado numa base que já não era a de ninguém |
| 23 | A cadeia de cortes daqui podia ser trocada enquanto era lida para conferir a de um vizinho. Dava um erro passageiro, e, no pior caso, a leitura de uma linha recém-apagada esperava para sempre |

Como apareceram importa tanto quanto a lista:

- **9 a 13:** relendo o código com a pergunta "e se um guardião for o atacante?", depois de as passadas anteriores já
  não mostrarem falha nenhuma.
- **14:** nasceu desses consertos. A bateria seguinte falhou em 19 de 300 rodadas do ataque das duas versões.
- **15 e 16:** o ensaio de volume parou em 2 de 3 execuções, e o ataque falhou em 1 de 300. O 15 só acontece com a máquina
  livre, quando tudo anda mais rápido, e não voltou em quase cem repetições com ela ocupada. Consertada a primeira causa, a bateria
  seguinte mostrou a segunda. As duas foram confirmadas alargando de propósito o instante em que acontecem.
- **17 e 18:** num ensaio escrito por causa do 15, que só cai, reconecta e escreve (`c11`). Falhava em cerca de 1 de cada 3.000
  reconexões: a mensagem só chegava quando o autor voltava. Depois dos consertos, 30 mil reconexões sem falha.
- **19:** nasceu do conserto do item 9, e é o mais grave da lista. Apareceu em 1 de 300 rodadas. Repetindo só aquela
  semente, falhava em 10 de 68; depois do conserto, em 0 de 145. A bateria agora repete as sementes que já falharam, porque
  passar uma vez não prova nada quando o defeito é sorte.
- **20 e 21:** a bateria usava sempre as mesmas 300 rodadas sorteadas. Com 480 inéditas, duas perderam uma mensagem. Um ensaio
  novo (`c12`), só desse caso, falhava em 10 de 144 rodadas. Depois dos consertos, 516 rodadas sem perder nem repetir, 156 delas
  com o app fechando e reabrindo no meio.
- **22:** acontecia em cerca de 1 de cada 20 a 50 rodadas do ensaio mais básico e quase sempre se corrigia sozinho no corte seguinte.
  Por isso as baterias anteriores não viram nada, e só na última deixou marca, em 1 de 1.008. O próprio código agora confere a base a cada
  corte, refaz a conta se ela não bater e registra erro, e qualquer erro registrado reprova o ensaio. Sem o conserto, o
  ensaio passou a acusar 26 de 540 rodadas; com ele, nenhuma.
- **23:** quatro ensaios mostravam os erros internos sem reprovar por eles. Assim que passaram a reprovar, este apareceu em 2 de
  144 rodadas. Repetindo só essas duas, em 27 de 270; depois do conserto, em 0 de 229.

**É provável que haja outros.** Antes de ir para o app, esta peça precisa ser relida por outra pessoa.

## 5. Limites conhecidos

1. **Maioria dos guardiões mal-intencionada.** Pode atrasar, reordenar e criar duas cadeias. Vence a de menor resumo, e ela não
   desfaz o que foi confirmado há mais de sete dias. Não falsifica mensagem de ninguém. Com um guardião que vota duas vezes e
   a rede partida no momento certo, também dá para criar duas cadeias; o grupo volta a uma só quando se reencontra.
2. **Contas falsas em grupo de quatro.** Igual à POC-15: a regra de escolha é a mesma.
3. **Quem criou, sozinho como guardião, pode se recusar a confirmar.** O grupo conversa, sem confirmação, até o recomeço.
4. **Todos os presentes com o registro parado ao mesmo tempo.** Ninguém consegue gravar a troca de ninguém, até aparecer alguém
   com o registro inteiro.
5. **Backup antigo de um guardião.** Ele pode ter votado e não se lembrar. Ao abrir, espera ouvir os outros antes de votar; se
   estiver sozinho com quem também não sabe, resta uma janela pequena.
6. **Relógio atrasado e backup antigo, juntos.** O número de cada mensagem sai do relógio. Só com as duas coisas ao mesmo tempo
   um número pode se repetir, e a mensagem ser recusada.
7. **Um cargo dado por quem estava perdendo o poder ainda pode ficar**, se a maioria dos guardiões confirmou a ação antes
   de a perda chegar a ela. Em 96 repetições, ficou em 7, todas assim. Dentro do mesmo corte, a perda sempre vence.
8. **O limite contra a enchente também vale para gente honesta que não é de confiança**, como na POC-15.

## 6. O que não foi medido

- Internet de verdade. `scripts/internet.ts` está pronto e passou numa rede simulada dentro de um computador só.
- Queda de energia: os ensaios matam o processo, e o que o sistema ainda não levou ao disco sobrevive a isso.
- Windows, voz, câmera, tela, anexos e semanas de uso.
- Uso por outras pessoas. O Autobase já é usado em outros aplicativos; esta peça só rodou aqui.

## 7. Como repetir

```sh
npm install --ignore-scripts
npm run gate                   # tudo (cerca de 24 minutos), grava out/gate/
SO=c2,c4 npm run gate          # só estes, mantendo o resto do resultado gravado
PERFIL=rapido npm run gate     # passada curta
```

Cada ensaio roda sozinho; o uso está nas primeiras linhas de cada arquivo em `scripts/`.

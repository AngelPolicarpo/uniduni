# POC-15 / G15 — relatório

Leitura do que a fase 0 de `docs/plano-comunidade-sem-host-unico.md` mediu e, da 0b, a parte dos ataques.
O resultado versionado está em `out/gate-G15/gate-G15.json`, de uma execução só, com o código final, em
2026-12-26. Este documento é a interpretação do resultado e **não é normativo**.

**Esta versão ficou congelada.** No mesmo dia decidiu-se comparar o Autobase com uma peça de ordem nossa, nos
mesmos ensaios. A comparação está em `poc/poc-16-ordem-propria/REPORT.md`.

## 1. O que se perguntou

> Dá para a comunidade funcionar sem host, com as regras de hoje, sem perder mensagem, sem dividir
> o grupo e sem dar poder a quem não tem?

**Dá, com doze consertos no Autobase, um no Hypercore e um recomeço de guardiões.** Os dois critérios que
parariam o plano (1 e 2) passam. O 3 passa com uma ressalva. O 4 fica no limite. O 5 passa desde que o app
salve o estado e troque o mapa de mensagens. O 6 **não passa** só com a troca automática, e com o
recomeço melhora sem zerar.

> E alguém com o app modificado consegue dividir, travar ou tomar o grupo?

**Dividir, não, nos ataques ensaiados. Tomar a confirmação da ordem, só em grupo de quatro. Travar, só quando
o app do grupo inteiro morre no meio de refazer a cópia: 1 em 80 rodadas, sem conserto.** Ver 3.4. O preço está na seção 4: quase todos os defeitos só apareceram depois de centenas de rodadas sorteadas, e
nada garante que a lista esteja completa.

## 2. O que é do produto e o que é do ensaio

| Peça | De onde vem |
|---|---|
| Regras (`fold`), formato das operações, permissões, erros | **Produto**: `core/src/l1`, copiadas a cada execução por `scripts/prepara-regras.ts` |
| Ordem comum, assinatura da maioria, troca de registros | Autobase 7.28.2 e Hypercore |
| Escolha dos guardiões, hora oficial, entrada, retirada (`src/passo.ts`, `src/guardioes.ts`) | **Ensaio, descartável** |
| Defesas: prova de duas versões, votos, refazer a cópia, recomeço, cota (`src/computador.ts`, `src/prova.ts`, `src/cota.ts`) | **Ensaio, descartável** |
| Rede | Conexões diretas em memória; no critério 2, TCP entre processos reais |

As regras reais entram com três emendas, que a especificação da fase 1 terá de assumir ou recusar:

| Emenda | Por quê |
|---|---|
| **E1** Sem assinatura do host | Não há host. O autor já assina a própria operação |
| **E2** R-2 (hora do autor a mais de 24 h da oficial) não recusa | Apagaria o que foi escrito sem rede |
| **E3** Mapa de mensagens que se copia barato | Só desempenho. Ver o critério 5 |

## 3. O que foi medido

| # | Critério | Medido | Veredito |
|---|---|---|---|
| 1 | Mesmo estado em todos, 1.000 rodadas sorteadas | 1.008 rodadas, 28 mil ações, 5,7 mil cortes de rede: todas iguais. Pior espera para convergir: 3,4 s | **Passa** |
| 2 | Nenhuma mensagem gravada se perde | Quatro processos por TCP, 520 mortes com SIGKILL no meio da escrita, 14,2 mil mensagens gravadas: nenhuma perdida nem repetida, todos iguais, volta em até 0,4 s. Ver a falha isolada em 6.9 | **Passa** para morte do processo. Queda de energia não foi medida |
| 3 | Banido não escreve nem entra; nenhum cargo por ações simultâneas | 12 cenários sem falha. Banido não volta nem com outro computador. Na corrida, todos concordam, mas o cargo dado por quem estava sendo rebaixado ficou em 9 de 12 | **Passa com ressalva** (6.1) |
| 4 | 50 pessoas, mensagem nos outros em até 1 s | A 1 mensagem por segundo: metade em 0,2 s, 95% em 0,5 s, a pior em 1,1 s (entre 0,7 e 1,1 s nas repetições). A 2 por segundo: 95% em 1,1 s, a pior em 1,6 s. Com 15 pessoas a 5 por segundo: a pior em 0,2 s | **No limite** |
| 5 | 100 mil mensagens: abrir em até 3 s, sem travar a tela | O Autobase abre em 0,02 a 0,15 s; interpretar tudo de novo leva 8,9 s. Juntar 200 + 200 mensagens escritas separadas: 0,25 s, com a maior travada de 0,05 s | **Passa se** o estado ficar salvo (5.9) e com E3 |
| 6 | 30 dias sem perder a maioria dos guardiões | Ver 3.1 | **Não passa** sem recomeço |

No critério 4, um processo só faz o papel das 50 pessoas, e o que satura primeiro é ele: por pessoa, o
gasto é de 1% a 4% de um processador. O número de um computador de verdade só sai na fase 2. Com 50
pessoas a 5 por segundo o ensaio já está saturado (a pior em 2,7 s) e não diz nada sobre o desenho.

### 3.1 Guardiões por 30 dias

Simulação da regra de escolha: 2.000 grupos por linha, troca de quem some há 2 dias, recomeço depois de 7.
"Presas" são as comunidades em que, no 30º dia, a maioria dos guardiões tinha sumido de vez: a conversa segue,
mas nada mais é confirmado. "Tomadas" são aquelas em que 20 contas falsas sempre ligadas chegaram, em algum
momento, à maioria dos guardiões. O limite é o das pessoas de confiança (plano, item 5.5).

| Grupo | Quem criou | Presas, sem limite | Presas, com limite | Tomadas, sem limite | Tomadas, com limite | Maior espera por confirmação, com limite (mediana) |
|---|---|---|---|---|---|---|
| 4 amigos | presente | 0,8% | 0,8% | 74% | **25%** | 39 h |
| 4 amigos | some no 5º dia | 6% | 6% | 94% | **27%** | 87 h |
| 12 pessoas | presente | 0,4% | 0,9% | 27% | 0,1% | 38 h |
| 12 pessoas | some no 5º dia | 3,3% | 5,3% | 54% | 0,1% | 69 h |
| 50 pessoas | presente | 0,1% | 1,1% | 1,4% | 0% | 41 h |
| 50 pessoas | some no 5º dia | 1% | **8%** | 5,9% | 0% | 98 h |

O limite tem preço: em grupo grande, em que quem criou sumiu, mais comunidades terminam presas. Sem o
recomeço seria pior: numa versão anterior da simulação, sem ele e sem o limite, 13% dos grupos de quatro e 6% dos
de doze terminavam presos quando quem criou sumia.

As que restam são, em parte, grupos em que os 7 dias ainda não tinham passado no 30º
dia. A espera longa é normal: a maioria dos guardiões precisa ter aberto o app depois da mensagem.
Por isso a tela não pode depender da confirmação para mostrar a conversa.

O recomeço em si foi ensaiado em 3.2.

### 3.2 Recomeço

Dois dos três guardiões somem, os outros escolhem uma lista nova e os antigos voltam. Doze execuções
no resultado versionado, em três casos (um recomeça; dois recomeçam ao mesmo tempo; os antigos
confirmaram algo entre si enquanto isso): em todas a confirmação volta, ninguém perde mensagem e os
cinco terminam na mesma ordem. As arestas estão em 6.3 e 6.4.

### 3.3 O custo do mapa de mensagens, que também é do app de hoje

As regras atuais copiam o mapa inteiro de mensagens a cada registro. No ensaio, com sete
computadores num processo só, receber uma mensagem passou de 1,8 ms no começo para 10,5 ms com 10 mil
no histórico; com o mapa que se copia barato (E3), 1,6 ms, até com 100 mil. Medido avulso no `fold` do núcleo: 0,20 ms
por registro com mil mensagens, 0,51 ms com 5 mil, e segue crescendo.
O núcleo atual usa a mesma cópia, então o custo existe hoje, com ou sem este plano.

### 3.4 Ataques

Quem ataca usa o mesmo programa, sem as travas. Cada rodada sorteia grupo, papéis, conexões e o que cada
um escreve no meio da confusão. Ninguém mexe em nada: o grupo tem de se juntar sozinho, na mesma ordem
confirmada, sem mensagem perdida nem repetida.

| Ataque | Medido |
|---|---|
| **Duas ou três versões do mesmo registro** (`c8`). Em um quarto das rodadas um membro também mente no voto; em um terço não há ataque, só um backup aberto em dois computadores | 300 rodadas, nenhuma falha. O grupo se junta em 1,8 s (mediana); a pior, em 7,4 s |
| **Enchente** (`c9`): 20 mil vistos, 50 mil registros de lixo, 5 mil mensagens de 2 kB, 120 MB em blocos grandes ou dois blocos de 8 MB | O lixo atrasa uma mensagem de outra pessoa em 64 ms (mediana), a pior em 1,5 s; sem o limite, 2,2 s e 6,3 s, e banir quem ataca leva 39 s em vez de 0,1 s. Dos 120 MB, nada é baixado além do primeiro bloco |
| **Gente honesta diante do limite** (`c9-volta`) | Quem volta com 10 mil mensagens alcança em 6,4 s (5,5 s sem o limite). Quem escreveu 1.000 sozinho entrega 800 na hora |
| **Contas falsas** (`c6`, simulação) | Ver 3.1 |
| **Prova ou troca de registro falsas, encurtar o registro, presença falsa** (`c10`) | 100 rodadas, nenhuma falha |
| **Recomeço sozinho, com mentira sobre quem sumiu, dois ao mesmo tempo, grupos separados que voltam, hora parada** (`c10`) | 272 rodadas, nenhuma falha |
| **Fechar e reabrir no meio** (`reabre`) e **SIGKILL no grupo todo enquanto refaz a cópia** (`queda`) | `reabre`: 40 rodadas, nenhuma falha. `queda`: 80 rodadas, **1 travou para sempre** |

O que cada defesa faz está no plano, itens 5.4, 5.5 e 5.8. Quatro regras só se mostraram necessárias nos
ensaios, e a especificação precisa delas:

1. **Quem tem uma terceira versão a prova antes de votar.** Senão o grupo escolhe entre as duas já provadas,
   quem tem a terceira larga a cópia, e ela podia ser a da maioria.
2. **Ninguém larga a cópia sem a promessa de um vizinho que tem a certa**, e quem largou a que acabou valendo volta
   para ela. Sem isso, todos largam ao mesmo tempo e não sobra quem escreva.
3. **O resgate das próprias mensagens só termina com a troca de registro confirmada.** Vê-las na parte
   provisória não basta: a ordem pode se rearrumar com a troca antes delas, e elas somem. Aconteceu em 2
   de 48 rodadas da pior semente; com a regra, em nenhuma de 144.
4. **Uma ponte no recomeço.** Se todas as pessoas de confiança refizeram a cópia, o registro novo delas
   ainda não está confirmado, e o recomeço que o confirmaria exige uma delas. Nesse caso valem os guardiões que
   continuam inteiros; sem nenhum, os membros presentes. Antes disso o grupo parava para sempre.

## 4. Defeitos encontrados no Autobase 7.28.2 e no Hypercore 11.43.2

Todos são corrigidos de fora, sem alterar os pacotes, em `src/conserto.ts` (o AB-3, em `src/no.ts`).

| | Quando acontece | O que causa | Sem o conserto | Com |
|---|---|---|---|---|
| **AB-1** Queda | O processo morre entre as duas gravações de `ApplyState._flush`: a ordem, e a lista do que entrou nela | Registros repetidos na ordem, diferentes em cada computador, até na parte confirmada | 4 de 4 | 0 de 4 |
| **AB-2** Troca de guardiões | `catchup` desiste ("Node must exist for catchup") e `_reboot` ignora a resposta. **Não precisa de queda** | O mesmo | 3 de 192 rodadas divididas; aconteceu 22 vezes | 0 de 192; aconteceu 27 vezes |
| **AB-3** Confirmação parada | Depois de reconexões | Os últimos registros ficam sem confirmar até alguém escrever | 18 de 302 corridas; 5 de 476 rodadas do critério 1 | 0 de 323; 0 de 468 |
| **AB-4** Recomeço à frente do ponto | `finalize` anota até onde aquele computador tinha contado, e não até onde o recomeço vale | Para com "Block is not available" | 11 de 12 | 0 de 12 |
| **AB-5** Recomeço logo depois de uma troca | A lista de guardiões está no começo fixo da ordem, que não pode ser encurtado | O app de todos fecha, de novo a cada abertura | Não medido à parte | Não voltou |
| **AB-6** Provisórios antigos | No recomeço, um registro provisório cai entre o ponto antigo e o novo | A conta de confirmados fica um passo atrás para sempre | 8 falhas, todas com esse registro | 0 de 82 |
| **AB-7** Queda depois da troca | Ao abrir, a lista é comparada com a provisória, e uma troca já feita é refeita | Espera para sempre por blocos que não existem | Ver abaixo | Ver abaixo |
| **AB-8** Queda no meio do recomeço | A lista de chaves de cifra não volta ao ponto do recomeço | A ordem daquele computador ganha outra identidade: ele fica sozinho | Ver abaixo | Ver abaixo |
| **AB-9** Identidade antiga em disco | `finalize` grava a identidade velha com o tamanho novo; o processo morre antes da gravação seguinte | A comunidade não abre mais | Ver abaixo | Ver abaixo |
| **AB-10** Cifra na troca | `_premigrate` usa a lista de chaves anterior, não a que acabou de criar. Exige duas trocas com um fechamento no meio, **sem queda nenhuma** | Na segunda troca, quem reabriu vai para outra ordem | 24 de 24 | 0 de 24 |
| **AB-11** Confirmado além do recomeço | Quem estava fora confirmou, na ordem antiga, mais do que o ponto do recomeço | O Autobase daquele computador para em silêncio ("snapshot not available") | 0 de 24 nesta execução; 6 de 49 numa avulsa | 0 de 24 |
| **AB-12** Assinar a ordem cortada | Um registro próprio é gravado no mesmo passo do recomeço | Espera para sempre por blocos que o recomeço tirou | 4 de 209 | 0 de 129 |
| **HC-3** Fim de registro parado | Ao receber um bloco, o Hypercore só avisa quem o mandou que já consegue atualizá-lo. Se o registro não cresce mais, ninguém refaz a conta | Quem está atrás nunca recebe o fim, e o que depende dele não aparece | 0 de 10 nesta execução; 2 e 8 de 10 em duas anteriores | 0 de 10 nas três |

AB-7, AB-8 e AB-9 só aparecem matando o processo no instante certo; foram consertados um a um com o ensaio
`queda`. Antes deles, 4 de 10 rodadas falhavam; com os doze consertos, 1 de 80 na
execução versionada (semente 500107). Repetindo as três sementes que já tinham falhado, com mais um conserto, 3 de 503
não terminaram, todas da 500104: o app reabre e fica esperando para sempre. **A causa não foi achada.** AB-5, AB-6 e AB-12 também são de
execuções avulsas do mesmo dia; os demais números estão no resultado versionado. No AB-1, a janela
entre as duas gravações foi alargada de propósito (`C2_JANELA`).

**HC-1 e HC-2** não são defeitos, e sim escolhas do Hypercore que não servem aqui: ao ver duas assinaturas em conflito ele
fecha o registro em todo o app, até na maioria, que tem a versão certa; e aceita que o dono de um registro o encurte, o
que apagaria mensagens de todos sem aviso. O primeiro passa a cortar só a troca com quem tem a outra
versão; o segundo é sempre recusado.

O HC-3 foi identificado lendo o código e confirmado pelo efeito do conserto numa semente que falhava. Só
apareceu dentro do protótipo: num ensaio avulso com três computadores e o Hypercore puro, o fim do registro
chegou, tanto nesta versão quanto na 11.35.1, que o app usa hoje. Não há indício de que o app atual tenha o problema.

Não se investigou por que o `catchup` desiste (AB-2) nem por que o "visto" não sai (AB-3); os
consertos não dependem disso. Consequência para o plano: a fase 2 carrega todos, fixa a versão dos
pacotes e mantém estes ensaios como testes de regressão. Vale relatar aos autores.

## 5. O que muda no plano

1. **Gênese num lote só.** Gravada aos poucos, o próprio Autobase escreve no meio e as regras
   recusam a comunidade.
2. **A lista de guardiões nunca pode ficar vazia**, nem por um instante: o Autobase para com erro e
   a pasta se estraga. Só se promove quem já escreveu; o antigo só sai depois que o novo assumiu; a
   quantidade é ímpar.
3. **Hora oficial = a do meio entre as declaradas pelos guardiões**, e nunca anda para trás. Com
   três guardiões, um dez anos adiantado e outro dez atrasado, ela continuou certa.
4. **Cada um só grava o que é seu.** A exceção é o pedido de entrada, assinado por quem entra.
5. **Computadores ligados comparam, de tempos em tempos, até onde conhecem cada registro.** O
   Autobase não anuncia o que já está confirmado, e quem perdeu um trecho não saberia.
6. **Avanço rápido só para quem está chegando.** No dia a dia, se a conexão cai no meio dele, nem
   escrever a pessoa consegue.
7. **Backup antigo: buscar o próprio registro nos outros antes de escrever.** Buscando, nada se
   perde. Escrevendo antes, a mensagem some sem aviso.
8. **Recomeço quando a maioria dos guardiões some de vez.** A regra de escolha, sozinha, não cumpre
   o critério 6. Ver 3.1.
9. **O estado interpretado precisa ficar salvo em disco.** Interpretar tudo de novo ao abrir passa do
   limite de 3 s com 100 mil mensagens.
10. **O julgamento de um recomeço só pode usar o que está na ordem.** Quando dependia do que cada computador
    tinha visto, os vereditos gravados saíam diferentes, e a confirmação parava. O que é local serve para assinar ou
    não, nunca para interpretar.

## 6. Limites conhecidos

1. **Corrida antes da confirmação.** Se alguém perde um cargo e usa o poder dele ao mesmo tempo, a
   ordem sorteada decide se o ato vale. Todos concordam no resultado, e depois de confirmado o
   rebaixamento nada mais passa. A proposta do item 5.1 do plano (na dúvida, vale a ação que
   restringe) **não** foi implementada aqui.
2. **Contas falsas em grupo de quatro.** Há só quatro "primeiros a entrar", e quando dois passam 14 dias
   fora, contas falsas ocupam a vaga. Em 30 dias simulados, isso dá a elas a maioria dos guardiões em cerca de um
   quarto dos grupos. Podem atrasar a confirmação e mexer na ordem e na hora; não falsificam mensagem.
3. **A saída automática de quem ficou sozinho numa ordem exige unanimidade.** Se todos os guardiões
   conectados estão juntos em outra ordem, sem um recomeço que a explique, o computador refaz a cópia em 10 minutos.
   Se estiverem divididos, ele não faz nada, porque não sabe quem está certo.
4. **O recomeço pode mudar a posição do que já estava confirmado.** Se os ausentes ainda formavam
   maioria entre eles, os dois lados confirmaram coisas diferentes. Nenhuma mensagem se perde e
   todos terminam na mesma ordem, mas "definitivo" deixa de ser absoluto nesse caso.
5. **Escrever com backup antigo, antes de buscar o próprio registro, pode prender o app** num laço
   do Autobase que não termina. Os outros não são afetados. O app precisa impedir a escrita até a
   busca acabar.
6. **Hora errada na maioria dos guardiões.** Se a maioria estiver errada para o mesmo lado, a hora
   oficial vai junto. Adiantada, não volta, porque nunca anda para trás. Não foi ensaiado.
7. **O limite contra a enchente também vale para gente honesta que não é de confiança.** Quem escreve 1.000
   mensagens sem conexão tem 800 entregues na volta, e o resto a cerca de 50 por minuto.
8. **Uma trava depois de morrer no pior momento.** Ver o fim da seção 4. É o defeito aberto mais sério desta versão.
9. **Uma falha sem explicação.** Numa rodada anterior, 1 de 4 execuções do AB-1 com conserto falhou, e
   o executor não guardava o motivo. A repetição, 158 execuções e cerca de 6.400 quedas, não a
   trouxe de volta. A leitura do ensaio tinha um defeito que poderia causá-la e foi corrigida, mas a
   leitura antiga também não falhou em 56 repetições: a causa não está provada. O executor agora
   guarda o motivo, e o caso fica aberto para a fase 2.
10. **Falhas achadas depois, em 2026-12-26, com ensaios criados na POC-16.** O código daqui não mudou, e nada disto foi investigado:
   - `c12`, a mesma conta em dois computadores: 26 de 144 rodadas falharam, 4 com mensagem perdida, 23 com repetida e 2 que não
     assentaram;
   - `c8` com 480 sementes nunca usadas: 2 falhas. Na 540476 uma mensagem de gente honesta se perdeu; na 541156 o grupo não voltou a
     confirmar;
   - `c11`, cair, reconectar e escrever na hora: em 4.357 reconexões, 2 mensagens não chegaram em 12 s. Chegaram depois, quando
     todos se ligaram;
   - `c1` com 1.080 sementes nunca usadas: nenhuma falha.

## 7. O que não foi medido

- Internet real: endereços, roteadores e conexões que não abrem. O programa para medir isso está pronto
  (`scripts/internet.ts`, uso na primeira linha) e passou numa rede simulada dentro de um computador só: criar, entrar por
  convite, conversar sem quem criou, voltar, e recusar convite falso. Falta usá-lo em casas diferentes.
- Queda de energia. O critério 2 mata o processo; o que o sistema operacional ainda não levou ao
  disco sobrevive a isso, mas não a um desligamento. O caso "o disco voltou no tempo" foi ensaiado à parte.
- Semanas de uso contínuo, Windows, voz, câmera, tela e anexos.
- Pessoas mal-intencionadas combinadas entre si, com a maioria dos guardiões.
- Ataques que ninguém pensou em ensaiar. Os defeitos da seção 4 apareceram por sorteio, e os últimos só
  depois de centenas de rodadas limpas: mais rodadas podem achar outros.

## 8. Como repetir

```sh
npm install --ignore-scripts
npm run gate                       # tudo (cerca de 40 minutos), grava out/gate-G15/
G15_SO=c2,c4 npm run gate          # só estes, mantendo o resto do resultado gravado
POC15_PERFIL=rapido npm run gate   # cerca de dois minutos, não grava
```

Cada critério roda sozinho; o uso está na primeira linha de cada arquivo em `scripts/`.
`G15_SEM_CONSERTO=1` desliga os consertos de AB-1, AB-2 e AB-4: com a semente 50037 do critério 1
aparece o AB-2; com `C2_JANELA=1` no critério 2, o AB-1. `G15_SEM_EMPURRAO=1` desliga o de AB-3, que aparece
repetindo o cenário `corrida` do critério 3. `G15_SEM_CIFRA=1` (AB-10) e `G15_SEM_MARCA=1` (AB-11) aparecem
em `c10-defesas.ts <pasta> reabre`; `G15_SEM_AVISO=1` (HC-3), na semente 250606 de `c8-duplicado.ts`.

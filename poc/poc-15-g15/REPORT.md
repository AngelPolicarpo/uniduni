# POC-15 / G15 — relatório

Leitura do que a fase 0 de `docs/plano-comunidade-sem-host-unico.md` mediu. O resultado
versionado está em `out/gate-G15/gate-G15.json`. Os critérios 2 e 4 e a prova dos defeitos foram
refeitos depois dos outros, porque a medição deles mudou, não o código medido. Este documento é a
interpretação do resultado e **não é normativo**.

## 1. O que se perguntou

> Dá para a comunidade funcionar sem host, com as regras de hoje, sem perder mensagem, sem dividir
> o grupo e sem dar poder a quem não tem?

**Dá, com quatro consertos no Autobase e um recomeço de guardiões.** Os dois critérios que parariam o
plano (1 e 2) passam. O 3 passa com uma ressalva. O 4 fica no limite. O 5 passa desde que o app
salve o estado e troque o mapa de mensagens. O 6 **não passa** só com a troca automática, e com o
recomeço melhora sem zerar.

## 2. O que é do produto e o que é do ensaio

| Peça | De onde vem |
|---|---|
| Regras (`fold`), formato das operações, permissões, erros | **Produto**: `core/src/l1`, copiadas a cada execução por `scripts/prepara-regras.ts` |
| Ordem comum, assinatura da maioria, troca de registros | Autobase 7.28.2 e Hypercore |
| Escolha dos guardiões, hora oficial, entrada, retirada (`src/passo.ts`, `src/guardioes.ts`) | **Ensaio, descartável** |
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
| 1 | Mesmo estado em todos, 1.000 rodadas sorteadas | 1.008 rodadas, 28 mil ações, 5,7 mil cortes de rede: todas iguais. Pior espera para convergir: 2,9 s | **Passa** |
| 2 | Nenhuma mensagem gravada se perde | Quatro processos por TCP, 522 mortes com SIGKILL no meio da escrita, 13,8 mil mensagens gravadas: nenhuma perdida nem repetida, todos iguais, volta em até 0,4 s. Ver a falha isolada em 6.8 | **Passa** para morte do processo. Queda de energia não foi medida |
| 3 | Banido não escreve nem entra; nenhum cargo por ações simultâneas | 12 cenários sem falha. Banido não volta nem com outro computador. Na corrida, todos concordam, mas o cargo dado por quem estava sendo rebaixado ficou em 8 de 12 | **Passa com ressalva** (6.1) |
| 4 | 50 pessoas, mensagem nos outros em até 1 s | A 1 mensagem por segundo: metade em 0,2 s, 95% em 0,8 s, a pior em 0,9 s (entre 0,7 e 1,1 s nas repetições). A 2 por segundo: 95% em 1,4 s, a pior em 2,3 s. Com 15 pessoas a 5 por segundo: a pior em 0,3 s | **No limite** |
| 5 | 100 mil mensagens: abrir em até 3 s, sem travar a tela | O Autobase abre em 0,01 a 0,3 s; interpretar tudo de novo leva 9 a 10 s. Juntar 200 + 200 mensagens escritas separadas: 0,3 s, com a maior travada de 0,05 s | **Passa se** o estado ficar salvo (5.9) e com E3 |
| 6 | 30 dias sem perder a maioria dos guardiões | Ver 3.1 | **Não passa** sem recomeço |

No critério 4, um processo só faz o papel das 50 pessoas, e o que satura primeiro é ele: por pessoa, o
gasto é de 1% a 4% de um processador. O número de um computador de verdade só sai na fase 2. Com 50
pessoas a 5 por segundo o ensaio já está saturado (a pior em 5 s) e não diz nada sobre o desenho.

### 3.1 Guardiões por 30 dias

Simulação da regra de escolha: 2.000 grupos por linha, troca de quem some há 2 dias. "Presas" são as
comunidades em que, no 30º dia, a maioria dos guardiões tinha sumido de vez: a conversa segue, mas
nada mais é confirmado.

| Grupo | Quem criou | Presas, só com a troca | Presas, com recomeço após 7 dias | Maior espera por confirmação (mediana) |
|---|---|---|---|---|
| 4 amigos | presente | 0,9% | 0,8% | 39 h |
| 4 amigos | some no 5º dia | **13%** | 6% | 87 h |
| 12 pessoas | presente | 0,7% | 0,4% | 28 h |
| 12 pessoas | some no 5º dia | **6,1%** | 3,3% | 47 h |
| 50 pessoas | presente | 0,4% | 0,1% | 25 h |
| 50 pessoas | some no 5º dia | 2,4% | 1% | 27 h |

As que restam com o recomeço são, em parte, grupos em que os 7 dias ainda não tinham passado no 30º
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
computadores num processo só, receber uma mensagem passou de 1,8 ms no começo para 10 ms com 10 mil
no histórico; com o mapa que se copia barato (E3), 1,7 ms. Medido avulso no `fold` do núcleo: 0,20 ms
por registro com mil mensagens, 0,51 ms com 5 mil, e segue crescendo.
O núcleo atual usa a mesma cópia, então o custo existe hoje, com ou sem este plano.

## 4. Defeitos encontrados no Autobase 7.28.2

**AB-1 e AB-2** deixam registros repetidos na ordem, diferentes em cada computador, até na parte
confirmada. O grupo se divide para sempre e nenhum erro aparece. `src/conserto.ts` corrige ambos de
fora, sem alterar o pacote, por um caminho que o Autobase já tem: descartar a parte provisória e
refazê-la do último ponto confirmado.

**AB-3** não divide nem perde nada: os últimos registros ficam sem confirmar, com todos presentes,
até alguém escrever. Em parte dos casos, dois guardiões ainda trocam "vistos" vazios sem parar.
`No.#empurra`, em `src/no.ts`, resolve: o guardião que vê a confirmação parada grava um "visto" por
conta própria, no máximo três por situação.

**AB-4** quebra o recomeço. `finalize` anota como ponto de partida até onde aquele computador já
tinha contado, e não até onde o recomeço vale; quem estava à frente para com "Block is not
available". `src/conserto.ts` anota o ponto certo.

| | Quando acontece | Sem o conserto | Com o conserto |
|---|---|---|---|
| **AB-1** Queda | O processo morre entre as duas gravações de `ApplyState._flush`: a ordem, e a lista do que entrou nela | 4 de 4 divididas | 0 de 4. Avulsas: 0 de 158, com uma falha isolada (6.8) |
| **AB-2** Troca de guardiões | `catchup` desiste ("Node must exist for catchup") e `_reboot` ignora a resposta. **Não precisa de queda** | 4 de 12 divididas, as 4 em que ele ocorreu | 0 de 12. No critério 1 ele ocorreu 65 vezes, sem nenhuma divisão |
| **AB-3** Confirmação parada | Depois de reconexões | 18 de 302 corridas; 5 de 476 rodadas do critério 1 | 0 de 323; 0 de 468 |
| **AB-4** Recomeço | `host.fork` com alguém à frente do ponto escolhido | 10 de 12 quebram | 0 de 12 |

Os números de AB-1, AB-2 e AB-4 estão no resultado versionado; os de AB-3 são de execuções avulsas
do mesmo dia. No AB-1, a janela entre as duas gravações foi alargada de propósito (`C2_JANELA`).

Não se investigou por que o `catchup` desiste (AB-2) nem por que o "visto" não sai (AB-3); os
consertos não dependem disso. Consequência para o plano: a fase 2 carrega os quatro, fixa a versão do
pacote e mantém estes ensaios como testes de regressão. Vale relatar aos autores do Autobase.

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

## 6. Limites conhecidos

1. **Corrida antes da confirmação.** Se alguém perde um cargo e usa o poder dele ao mesmo tempo, a
   ordem sorteada decide se o ato vale. Todos concordam no resultado, e depois de confirmado o
   rebaixamento nada mais passa. A proposta do item 5.1 do plano (na dúvida, vale a ação que
   restringe) **não** foi implementada aqui.
2. **Um membro mal-intencionado pode dividir o grupo.** Com um app modificado, ou com a mesma pasta
   em dois computadores, ele grava duas versões do mesmo registro. Quem recebeu versões diferentes
   fica em lados diferentes, e banir não junta. O Hypercore detecta o conflito. O conserto foi
   ensaiado, inclusive com a minoria escrevendo isolada: isolar quem duplicou; **quem está na maioria
   reabre a comunidade** (o Hypercore fecha o registro em conflito e deixa de entregá-lo); a minoria
   refaz a cópia, entra de novo e reenvia o que era dela. As mensagens reenviadas ganham hora e
   identificação novas. Falta decidir como o app reconhece sozinho de que lado está.
3. **O recomeço ainda tem arestas.** Em 202 execuções avulsas, 5 vezes um dos antigos parou com erro
   ("snapshot not available") na hora de voltar; reabrir a comunidade resolveu as 5. Em outra
   bateria, 3 de cerca de 200 ficaram presos ao escrever, sem erro; reabrir é o conserto esperado,
   mas o caso não se repetiu para prová-lo. Quem recomeçou nunca foi afetado.
4. **O recomeço pode mudar a posição do que já estava confirmado.** Se os ausentes ainda formavam
   maioria entre eles, os dois lados confirmaram coisas diferentes. Nenhuma mensagem se perde e
   todos terminam na mesma ordem, mas "definitivo" deixa de ser absoluto nesse caso.
5. **Escrever com backup antigo, antes de buscar o próprio registro, pode prender o app** num laço
   do Autobase que não termina. Os outros não são afetados. O app precisa impedir a escrita até a
   busca acabar.
6. **Hora errada na maioria dos guardiões.** Se a maioria estiver errada para o mesmo lado, a hora
   oficial vai junto. Adiantada, não volta, porque nunca anda para trás. Não foi ensaiado.
7. **Enchente.** Nada impede um membro de gravar registros sem parar até ser banido. O limite atual
   (R-15) recusa o efeito, mas o registro ocupa espaço em todos.
8. **Uma falha sem explicação.** Numa rodada anterior, 1 de 4 execuções do AB-1 com conserto falhou, e
   o executor não guardava o motivo. A repetição, 158 execuções e cerca de 6.400 quedas, não a
   trouxe de volta. A leitura do ensaio tinha um defeito que poderia causá-la e foi corrigida, mas a
   leitura antiga também não falhou em 56 repetições: a causa não está provada. O executor agora
   guarda o motivo, e o caso fica aberto para a fase 2.

## 7. O que não foi medido

- Internet real: endereços, roteadores e conexões que não abrem. A rede aqui é a do computador.
- Queda de energia. O critério 2 mata o processo; o que o sistema operacional ainda não levou ao
  disco sobrevive a isso, mas não a um desligamento. O caso "o disco voltou no tempo" foi ensaiado à parte.
- Semanas de uso contínuo, Windows, voz, câmera, tela e anexos.
- Pessoas mal-intencionadas combinadas entre si, com a maioria dos guardiões.

## 8. Como repetir

```sh
npm install --ignore-scripts
npm run gate                       # tudo (cerca de 20 minutos), grava out/gate-G15/
G15_SO=c2,c4 npm run gate          # só estes, mantendo o resto do resultado gravado
POC15_PERFIL=rapido npm run gate   # cerca de dois minutos, não grava
```

Cada critério roda sozinho; o uso está na primeira linha de cada arquivo em `scripts/`.
`G15_SEM_CONSERTO=1` desliga os consertos de AB-1, AB-2 e AB-4: com a semente 50037 do critério 1
aparece o AB-2; com `C2_JANELA=1` no critério 2, o AB-1. `G15_SEM_EMPURRAO=1` desliga o de AB-3, que aparece
repetindo o cenário `corrida` do critério 3.

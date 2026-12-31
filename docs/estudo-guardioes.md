# Guardiões do Uniduni em grupos pequenos e grandes

Estudo local de 28/12/2026. A proposta abaixo foi simulada separadamente. O aplicativo e as
regras de confirmação da comunidade continuam iguais.

## O que significam os dois alertas

Os guardiões confirmam até onde vai a ordem comum das mensagens. Por exemplo, uma lista de
cinco precisa de três votos. Um guardião não ganha permissões de moderador. Se faltarem
votos, os membros podem continuar escrevendo, mas o trecho novo fica provisório e pode
mudar quando o grupo receber outros registros.

O [critério 6 original](../core/ensaios/c6-guardioes.ts) simula agendas de presença por
30 dias. Nos dois cenários há 2.000 rodadas, sem moderadores, e o criador deixa de abrir
o app depois de cinco dias. O código conhece as datas de abandono para medir o resultado.
A escolha dos guardiões usa só a presença observada até aquele momento.

### Grupo inicial de quatro com entrada de 20 contas falsas

As 20 contas já conseguiram entrar e ficam conectadas a partir da hora 72. Os 27,3%
medem quantas vezes elas tiveram maioria **em algum momento**. O teste não mede a chance
de conseguir um convite nem indica que alguma conta real tenha sido comprometida.

A [regra atual](../core/src/l1/ordem/guardioes.ts) limita a participação de novatos. Contudo,
quem ocupa uma das quatro posições de confiança por ordem de entrada pode ceder a posição
após 14 dias ausente. O criador conta entre os quatro e conserva sua posição. Se a vaga
passa a uma conta falsa, essa conta deixa de contar como novata. Em uma lista de cinco,
uma conta falsa classificada como confiável e duas nas vagas de novatos já somam três votos.
Elas podem atrasar ou interferir na confirmação. O ensaio mede a composição da lista e
não simula falsificação de autoria.

Foram **546 de 2.000** rodadas. A primeira maioria falsa apareceu após uma troca comum
em 522 rodadas e após um recomeço em 24. Nenhum caso apareceu antes de 14 dias.
É um exemplo do [problema de uma pessoa controlar várias identidades](https://www.microsoft.com/en-us/research/publication/the-sybil-attack/).

### Grupo de 50 sem contas falsas

Os 8% medem o estado **ao fim do 30º dia**. Em 160 de 2.000 rodadas, a maioria dos
guardiões já tinha abandonado o grupo e ainda havia ao menos dois membros reais. O ensaio
considera disponível quem ainda pode voltar, mesmo que esteja offline naquele instante.
Entre essas 160 rodadas, a mediana foi de 25 pessoas restantes. Em 147 faltava apenas
um guardião para completar a maioria.

O grupo pode substituir um guardião ausente enquanto ainda consegue confirmar decisões.
Perdida a maioria, o [recomeço](../core/src/l2/consenso/recomeco.ts) tem condições adicionais,
incluindo tempo de espera e apoio de quem ficou. Alterar a maioria unilateralmente durante
uma separação de rede pode criar dois históricos incompatíveis. A
[documentação do etcd](https://etcd.io/docs/v3.6/op-guide/runtime-reconf-design/) descreve
esse risco geral em outro sistema distribuído.

Prolonguei o calendário dos sobreviventes por 30 dias. Dos 160 grupos, **70** voltaram a
confirmar dentro de sete dias adicionais e **89** dentro de 30 dias adicionais, já incluídos
os 70. Outros 71 não retomaram até o fim da observação. Para contar a recuperação, exigi
uma confirmação comum com maioria ainda presente no grupo. Apenas iniciar um recomeço
não basta. A simulação não permite concluir que a interrupção seja permanente.

## Alternativas

Fixar para sempre as quatro posições iniciais zerou a maioria falsa no primeiro cenário,
mas deixou **385 de 2.000** grupos de 50 sem maioria no segundo. Outra alternativa
permitiu que membros sem aprovação ocupassem vagas de novatos, com uma reserva de pessoas
conhecidas. Ao aprovar uma única conta falsa por engano, a combinação com as vagas de
novatos deu maioria falsa em 1.875 de 2.000 rodadas no grupo pequeno.

A proposta que merece um protótipo tem três partes.

1. **Separar a entrada na comunidade do direito de confirmar.** Uma lista de pessoas
   aprovadas alimenta a rotação automática de guardiões. Nenhuma vaga de confiança passa
   automaticamente ao próximo da fila. A indicação não dá poderes de moderação.
2. **Manter substitutos conhecidos.** O ensaio parte de quatro pessoas aprovadas. Nas
   comunidades maiores, após três dias, o grupo indica até oito outras pessoas conhecidas
   que apareceram em mais dias, com desempate por ordem de entrada. A lista de 12 é uma
   reserva de candidatos. O alvo habitual de guardiões continua sendo no máximo cinco.
3. **Evitar a volta a um único voto.** Depois da formação da lista coletiva, ficam ao
   menos dois guardiões. Se há dois, ambos precisam votar. No recomeço, o modelo exige
   ao menos dois aptos, sete dias desde a última confirmação e presença da maioria dos
   aprovados vistos nos últimos sete dias. Esses critérios são uma aproximação da coleta
   de apoio. A criação inicial pelo fundador continua individual.

### Resultados com os calendários originais

| Medida | Regra atual | Proposta |
|---|---:|---:|
| Maioria falsa em algum momento, 4 pessoas e 20 contas falsas | 546/2.000 (27,3%) | 0/2.000 |
| Sem maioria no dia 30, 4 pessoas e 20 contas falsas | 47/2.000 (2,35%) | 92/2.000 (4,6%) |
| Sem maioria no dia 30, 4 pessoas sem contas falsas | 119/2.000 (5,95%) | 92/2.000 (4,6%) |
| Sem maioria no dia 30, 50 pessoas sem contas falsas | 160/2.000 (8%) | 59/2.000 (2,95%) |

O segundo resultado destaca o custo de excluir votos de contas desconhecidas. No modelo
original, até as contas falsas sempre presentes ajudam a completar a maioria. A simulação
não inclui a recusa deliberada de votar.

### Verificação com outros calendários

Após explorar os prazos, reservei **10.000 outras rodadas por cenário**, de índice 12.000
a 21.999. A tabela compara as mesmas agendas entre as colunas. O prazo se refere à
substituição normal durante o funcionamento do grupo. O prazo de recomeço permanece em
sete dias. Os prazos abaixo são hipóteses de teste.

| Medida | Atual, 48 h | Só mudar o prazo | Proposta completa |
|---|---:|---:|---:|
| Maioria falsa, 4 + 20 contas falsas, prazo de 96 h | 28,82% | 29,59% | **0%** |
| Sem maioria, 4 pessoas, prazo de 96 h | 6,28% | 5,40% | **5,54%** |
| Sem maioria, 12 pessoas, prazo de 24 h | 6,05% | 6,53% | **7,05%** |
| Sem maioria, 50 pessoas, prazo de 24 h | 7,17% | 7,75% | **2,81%** |

Em grupos de 50, a mediana da maior espera por rodada passou de 95 para 27 horas. A média
de entradas na lista de guardiões passou de 5,3 para 14 por mês. Em grupos de 12, o
percentual sem maioria piorou. Mesmo com 96 horas, ficou em 6,19%. Vale medir o custo das
trocas na rede e escolher políticas pela disponibilidade real dos candidatos antes de
adotar um prazo geral.

No grupo de quatro com 20 contas falsas, a proposta também registrou zero maiorias falsas
com uma aprovação indevida. Com **duas** aprovações indevidas adicionais, ocorreram
**575 em 10.000 (5,75%)**. A aprovação de pessoas conhecidas continua essencial. O zero
observado com nenhuma aprovação indevida é consequência de só permitir os aprovados na
lista. O estudo não testa a capacidade humana de reconhecer quem controla cada conta.

## Antes de aplicar ao produto

O ensaio abstrai conexões, mensagens de protocolo, divergências entre relógios e separações
de rede. O [aplicativo real](../core/src/l1/ordem/passo.ts) pode preencher vagas durante
a recuperação em `restantes` e escolher alguém quando todos os guardiões são retirados.
Qualquer mudança precisa cobrir também esses caminhos e as verificações de apoio em todos
os participantes. O prazo normal só permite uma troca se o grupo ainda puder confirmá-la.

Uma implementação precisaria definir quem aprova e revoga candidatos, como criar a
primeira lista e como recuperar o grupo quando sobra apenas uma pessoa aprovada. A pessoa
sozinha pode continuar escrevendo provisoriamente. Dar a ela poder de confirmação sem
acordo prévio colocaria em risco a reconciliação com os demais.

Antes de ativar a regra, testar as transições com processos reais, incluindo dois grupos
separados que se reencontram, um candidato aprovado que sai ou é removido, uma pessoa com
duas cópias da conta e recuperação sem o fundador. A mudança de interpretação exige
revisar a versão das regras e a compatibilidade dos participantes.

## Reproduzir

O [ensaio independente](../core/ensaios/c6-alternativas.ts) usa as funções de seleção do
núcleo. As duas frequências e os dois indicadores de espera reproduziram os valores do
relatório original em oito combinações de controle. O primeiro mês usa a semente
`índice * 7919 + 13`. A extensão usa outro sorteio para preservar as agendas do mês inicial.
Os comandos imprimem JSON e preservam o relatório da bateria.

```bash
cd core
node ensaios/c6-alternativas.ts 4 20 atual
node ensaios/c6-alternativas.ts 50 0 atual
node ensaios/c6-alternativas.ts 50 0 fixos
node ensaios/c6-alternativas.ts 4 20 reserva 2000 0 4 1
node ensaios/c6-alternativas.ts 4 20 indicados 2000 0 4 0 apoio 96
node ensaios/c6-alternativas.ts 50 0 indicados 2000 0 12 0 apoio 24
node ensaios/c6-alternativas.ts 50 0 atual 10000 12000
node ensaios/c6-alternativas.ts 50 0 atual 10000 12000 12 0 simples 24
node ensaios/c6-alternativas.ts 50 0 indicados 10000 12000 12 0 apoio 24
node ensaios/c6-alternativas.ts 4 20 indicados 10000 12000 4 2 apoio 96
```

Os parâmetros são número de pessoas iniciais, contas falsas, estratégia, rodadas, índice
inicial, limite de pessoas aprovadas, aprovações indevidas adicionais, modelo de recomeço
e horas de ausência para troca. Os campos `tomadas` e `semMaioria` são contagens de rodadas.
Para obter as porcentagens, divida por `rodadas` e multiplique por 100.

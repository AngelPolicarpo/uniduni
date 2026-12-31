# Plano: comunidade sem host único

> Esta página registra a proposta e as decisões originais. Para a implementação atual, veja o
> [guia de validação](validacao-sem-host.md).

**Proposta de 2026-12-25, com as decisões da seção 8. Estão feitas a fase 0 e, da 0b, a parte dos ataques
(seção 7). O teste pela internet passa a ser com o próprio app: as etapas estão em
[`construcao-da-versao-sem-host.md`](construcao-da-versao-sem-host.md). Não é normativa.** Até a especificação da fase 1, vale `backend-v2.md`, com a limitação L-31. Se for, ela vira ADR nova, substitui A01 e revê A06, A12,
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

**Em 2026-12-26 foi feita uma alternativa:** uma peça de ordem nossa, pequena, no lugar do Autobase, com
o mesmo Hypercore, o mesmo Hyperswarm e as mesmas regras. Ela passou nos mesmos ensaios. A comparação está na seção
7.1, e a versão do app para teste será feita com a peça própria (seção 8).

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
   desfeito. O protótipo confirmou os dois lados: todos concordam, mas um cargo dado por quem estava
   sendo rebaixado naquele instante às vezes fica (9 de 12 vezes com o Autobase). Na peça própria, a ação de quem
   tem mais autoridade vem antes, e ele só fica se a maioria dos guardiões já o tinha confirmado (0 a 2 de 12). Proposta: na dúvida, vale a ação que restringe,
   e a tela só mostra como feito o que foi confirmado em banimento, cargo e canal apagado.
2. **Sem relógio confiável.** Hoje o host carimba a hora, e dela dependem silenciamento e validade
   de convite. Proposta: a hora do meio entre as declaradas pelos guardiões, que nunca anda para
   trás. No protótipo, com três guardiões, um dez anos adiantado e outro dez atrasado, ela continuou
   certa. Se a maioria errar para o mesmo lado, a hora erra junto: a especificação precisa limitar
   o salto.
3. **Limite de usos do convite.** Duas pessoas podem usar a última vaga ao mesmo tempo. A ordem
   decide, e uma delas pode ser retirada logo depois de entrar.
4. **Maioria dos guardiões perdida de vez.** A conversa segue, mas nada mais é confirmado. O app
   evita chegar lá com até 5 guardiões, escolhidos entre quem mais aparece, e troca de quem sumiu
   **enquanto ainda há maioria**. Em grupo pequeno isso não basta, e entra o **recomeço**: os presentes
   formam uma lista nova. A conversa não para enquanto isso. As regras, como ficaram no protótipo:
   - só depois de 7 dias sem a maioria. Quem refaz a cópia por causa de um ataque não espera, porque
     está presente e assina;
   - precisa da assinatura da maioria dos guardiões que restam ou, se faltarem, das pessoas de
     confiança (item 5) presentes. Uma pessoa sozinha não recomeça por um grupo que está ativo;
   - se a maioria dos guardiões antigos assinar "não sumi", o recomeço perde o efeito, e quem o
     seguiu volta sozinho para a ordem antiga;
   - se dois grupos separados recomeçarem, vence o assinado por mais gente entre quem criou e os
     quatro primeiros a entrar. O outro refaz a cópia sozinho e reenvia o que escreveu.
5. **Guardiões combinados entre si.** A maioria poderia atrasar ou reordenar mensagens e adulterar a
   hora oficial. Não falsifica nem altera mensagem nenhuma. É menos poder do que o host tem hoje. O
   caminho até lá são **contas falsas** sempre ligadas, porque a escolha favorece quem mais aparece.
   Por isso há **pessoas de confiança**: quem criou, quem tem cargo de moderação e os quatro primeiros
   a entrar. Quem não é uma delas pode ser guardião, mas nunca na maioria. Um dos quatro que passa 14 dias
   sem aparecer cede a vez ao próximo. O preço: num grupo de quatro amigos, a vaga de
   quem cede pode ir para uma conta falsa (seção 7).
6. **Endereço de rede.** Membros conectados entre si veem o endereço de internet uns dos outros,
   como já acontece em chamada. O app precisa dizer isso ao entrar.
7. **Backup.** Restaurar em dois computadores faz a mesma pessoa escrever em dois lugares. As regras
   de §31.13 para a conversa direta passam a valer aqui, e o app busca nos outros o próprio registro
   antes de escrever: sem isso, a mensagem nova some sem aviso.
8. **App modificado.** Não dá para impedir, só tornar inútil. Falsificar mensagem alheia, repassá-la
   como própria e voltar depois do banimento já eram recusados. Os dois ataques que faltavam foram
   feitos contra o protótipo e contidos:
   - **Duas versões do mesmo registro**, para dividir o grupo. As duas levam a assinatura de quem
     gravou, e isso é prova que ninguém forja. Quem a recebe repassa. Cada um diz, uma vez só, que
     versão tinha; vale a da maioria dos guardiões que os dois lados reconhecem. Quem está na outra
     refaz a cópia sozinho e reenvia o que era seu, mas só depois que um vizinho com a versão certa
     promete não largar a dele. Isola-se o registro, não a pessoa: um backup restaurado em dois
     computadores gera a mesma prova sem má intenção, e então um dos dois para e entrega ao outro o
     que tinha escrito.
   - **Enchente** de registros. Cada computador aceita de cada pessoa uma folga de 1 MB, que volta a
     64 KB por minuto. O excesso nem é baixado. Não paga o que alguém de confiança já aceitou: senão
     quem volta de viagem levaria horas para alcançar os outros.
9. **Defeitos do Autobase e do Hypercore.** O protótipo achou doze no Autobase e um no Hypercore. Vários
   dividem ou param o grupo sem erro nenhum, quase todos depois de queda, troca de guardiões ou recomeço. Todos
   têm conserto, feito de fora, sem alterar os pacotes, e o app terá de carregá-los. É o maior custo
   deste plano: a cada versão nova dos pacotes, os ensaios têm de passar de novo antes de atualizar.
   Detalhes em `poc/poc-15-g15/REPORT.md`, seção 4.

   Com a peça própria esse custo muda de lugar: não há consertos de fora nem versão nova para acompanhar, mas o
   código é todo nosso. Os ensaios acharam 23 defeitos nela, todos corrigidos, e é provável que haja
   outros. Ela precisa ser relida por outra pessoa antes de ir para o app.

## 6. As fases

**Substituídas em 2026-12-26** pelas etapas de
[`construcao-da-versao-sem-host.md`](construcao-da-versao-sem-host.md): o teste pela internet será feito com o app, e não
antes da especificação. A tabela fica como registro.

Cada fase só começa com a anterior aprovada, e o app continua funcionando no modelo atual até a 3.

| Fase | O que faz | Está pronta quando |
|---|---|---|
| **0. Protótipo** | `poc/`, com as regras reais (`fold`), 50 pessoas simuladas, rede com falhas | Os critérios da seção 7 passam |
| **0b. Ataques e internet** | No protótipo: as defesas dos itens 5.5 e 5.8 contra um app modificado (**feito**); depois, alguns dias em dois ou três computadores de casas diferentes | Cada ataque é tentado e contido; as conexões entre membros abrem pela internet, ou se sabe em que redes não abrem |
| **1. Especificação** | ADR nova e emendas em `backend-v2.md`: registro, ordem, guardiões, hora, convite, conexões | Você aprova o texto |
| **2. Mensagens** | Escrita, ordem e banco local novos | Testes do núcleo verdes; conversa sem a criadora em dois processos reais |
| **3. Pessoas** | Entrada, saída, cargos, banimento, conexões entre membros, guardiões automáticos | Todos os cenários do protótipo passam no app; o modelo antigo é removido |
| **4. Voz e câmera** | Chamada sem host | Chamada continua com a criadora fora; `smoke:voz` verde |
| **5. Tela e karaokê** | Coordenador da chamada, com troca | Quem coordena sai e a chamada não cai |
| **6. Acabamento** | Textos, avisos, ordem provisória na tela, backup | Teste em dois computadores, pela internet |

## 7. O que o protótipo provou

Fase 0 feita em 2026-12-25, em `poc/poc-15-g15`, com as regras reais e tudo num computador só. Números,
defeitos e limites em `REPORT.md`, na mesma pasta.

| # | Critério | Resultado |
|---|---|---|
| 1 | Mesmo estado final em todos, com ordens de chegada sorteadas, em 1.000 rodadas | **Passa** |
| 2 | Nenhuma mensagem gravada se perde, com quedas de energia e de rede | **Passa** matando o processo no meio da escrita, com uma falha isolada sem explicação. Queda de energia não foi medida |
| 3 | Banido não escreve nem entra; nenhum cargo é obtido por ações simultâneas | **Passa com ressalva.** Banido não volta. Cargo dado por quem estava sendo rebaixado no mesmo instante às vezes fica (item 5.1) |
| 4 | Com 50 pessoas em uso normal, mensagem na tela dos outros em até 1 s na rede local | **No limite.** Com 1 mensagem por segundo, 95% em 0,8 s e a pior perto de 1 s; com 2 por segundo, 95% em 1,4 s. Um computador só fez o papel dos 50, então o número real pode ser melhor |
| 5 | 100 mil mensagens: abrir em até 3 s, e refazer a parte provisória sem travar a tela | **Passa se** o app salvar o estado já calculado e trocar o mapa de mensagens |
| 6 | Guardiões entram e saem sozinhos por 30 dias simulados sem perder a maioria | **Não passa** só com a troca automática. Com o recomeço melhora sem zerar (item 5.4) |

Fase 0b, a parte dos ataques, no mesmo protótipo. Cada rodada sorteia o tamanho do grupo, quem ataca,
quem está fora e quando a conexão cai:

| Ataque | Resultado |
|---|---|
| Duas ou três versões do mesmo registro, com gente mentindo sobre a que tinha | 300 rodadas, nenhuma falha. O grupo se junta em 1,8 s (mediana); a pior, em 7,4 s |
| Enchente: 50 mil registros de lixo de uma vez | A mensagem dos outros aparece em 64 ms (mediana), a pior em 1,5 s. Sem o limite: 2,2 s e 6,3 s |
| Quem volta de viagem com 10 mil mensagens acumuladas | Alcança os outros em 6,4 s; sem o limite, em 5,5 s |
| 20 contas falsas sempre ligadas querendo ser a maioria dos guardiões, 30 dias simulados | Conseguem em 0 a 0,1% dos grupos de 12 ou 50 pessoas, e em **25 a 27% dos grupos de quatro**. Sem o limite das pessoas de confiança: 74 a 94% dos grupos de quatro |
| Recomeço sozinho, com mentira, com prova falsa ou dois ao mesmo tempo | 372 rodadas, nenhuma falha |
| App morto no meio de refazer a cópia, com o grupo todo | 80 rodadas, **1 travou para sempre**. A causa não foi achada |

O que as defesas não fazem:

- não apagam o que uma pessoa já recebeu: quem foi banido fica com a cópia que tinha;
- num grupo de quatro, contas falsas ainda chegam à maioria em cerca de um quarto dos casos, porque há poucos
  "primeiros". O que elas ganham é atrasar a confirmação e mexer na ordem e na hora, não falsificar mensagem.
  Dar cargo de moderação a alguém não muda isso num grupo desse tamanho; não deixar entrar desconhecido, sim;
- quem escreve muito sem conexão, e não é pessoa de confiança, tem as primeiras 800 mensagens entregues
  na hora e o resto a cerca de 50 por minuto;
- se o computador de alguém ficar sozinho numa ordem diferente da de todos, por uma falha não prevista, ele
  refaz a própria cópia depois de 10 minutos. Se o grupo estiver dividido ao meio, não: aí ninguém sabe
  quem está certo.

### 7.1 Autobase ou peça própria

Feita em 2026-12-26, em `poc/poc-16-ordem-propria`. Mesmos ensaios, no mesmo computador. Tabela completa, defeitos e
limites em `REPORT.md`, na mesma pasta.

| | Autobase | Peça própria |
|---|---|---|
| Mesmo estado em todos, 1.008 rodadas | Nenhuma falha; a pior espera, 3,4 s | Nenhuma falha; a pior espera, 0,5 s |
| 50 pessoas, 2 mensagens por segundo | 95% em 1,1 s; a pior, 1,6 s | 95% em 0,24 s; a pior, 0,3 s |
| 15 pessoas, 5 mensagens por segundo | 95% em 0,11 s | 95% em 0,15 s |
| 100 mil mensagens | Abre em 17 ms; quem chega leva 23 s | Abre em 0,2 s; quem chega leva 17 s |
| Duas versões do mesmo registro, 300 rodadas | Nenhuma falha; o grupo se junta em 1,8 s | Nenhuma falha; 0,5 s |
| App de todos morto no meio de refazer a cópia, 80 rodadas | 1 travou para sempre, causa não achada | Nenhuma falha |
| A mesma conta em dois computadores, 144 rodadas | 26 falhas: 4 com mensagem perdida e 23 com repetida (código nosso em volta dele) | Nenhuma falha, depois de dois consertos |
| Duas versões do mesmo registro, mais 480 rodadas nunca usadas | 2 falhas: uma mensagem perdida, e um grupo que não voltou a confirmar | Nenhuma falha |
| Cair, reconectar e escrever na hora | Em 4.357 reconexões, 2 mensagens não chegaram em 12 s | Nenhuma em 6.127 |
| Código que passa a ser nosso | 2,9 mil linhas, e 9,7 mil do pacote | 3,8 mil linhas |
| Uso por outras pessoas | Já é usado em outros aplicativos | Só rodou aqui |

O que ela muda no texto da fase 1:

- quem confirma é a pessoa, não o registro dela: trocar de registro não mexe na lista de guardiões;
- a confirmação é uma cadeia de cortes, cada um assinado pela maioria dos guardiões, e o recomeço é um corte
  especial. Ninguém refaz a cópia inteira;
- cada rodada de votação tem um só dono, em rodízio: sem isso, um guardião sozinho impedia toda confirmação;
- um corte proposto só dispensa o limite contra enchente se quem propõe é de confiança; um registro que cita pessoas que ninguém
  conhece abre no máximo 16; e cada vizinho tem um limite de quanto pode falar;
- com dois computadores na mesma conta, só conta como entregue o que a ordem **aceitou**, não o que entrou nela.

O que a fase 1 precisa resolver no texto, além do que já estava aqui:

- a regra "na dúvida, vale a ação que restringe" (item 5.1), que o protótipo não implementou;
- um limite para o salto da hora oficial;
- quando salvar o estado calculado, e o que descartar dele;
- o que a tela mostra enquanto a cópia é refeita, e quando a conta para por estar em dois computadores.

E o que só se mede fora daqui: internet real, queda de energia, Windows e semanas de uso.

## 8. Decisões

Aprovadas em 2026-12-25:

1. **Guardiões automáticos**, com quem criou sempre dentro enquanto aparecer.
2. **Aviso de ordem provisória** só quando uma mensagem antiga entrar no meio da conversa.
3. **Endereço de internet visível entre membros**, com aviso ao entrar.
4. **Recomeço depois de 7 dias** sem a maioria dos guardiões, automático. Menos dias trocariam quem só
   viajou, e na volta algumas mensagens poderiam mudar de posição; mais dias deixariam o grupo mais
   tempo sem confirmar.
5. **Fase 0b antes da especificação**: as defesas contra app modificado e o teste pela internet.

Aprovado em 2026-12-26: construir a peça própria **só no protótipo**, para comparar. Hypercore e
Hyperswarm ficam.

Decidido em 2026-12-26: o teste pela internet é feito com **o próprio Uniduni usando a peça própria**, e não com o programa de
linha de comando. Isso muda a decisão 5: a especificação e a construção vêm antes do teste.

**Em aberto:** a adoção definitiva da peça própria. A recomendação é adotá-la, com duas condições antes de qualquer lançamento:
o teste entre casas e a releitura por outra pessoa. A versão com Autobase fica guardada como plano B.

Falta, para o teste: o app de teste pronto, e dois ou três computadores em casas diferentes.

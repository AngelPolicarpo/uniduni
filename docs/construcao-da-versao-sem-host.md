# Construção: o Uniduni sem host, para testar entre casas

> Este plano de 26/12/2026 registra as etapas propostas antes da integração. A versão em desenvolvimento
> já usa o próprio Uniduni, com mensagens, voz, tela e karaokê. Os roteiros e comandos atuais estão no
> [guia de validação](validacao-sem-host.md).

O plano original descreve como levar a peça de ordem própria
(`poc/poc-16-ordem-propria`) para dentro do app e chegar a um instalador que pessoas possam usar em casas diferentes.
O porquê da mudança, os ataques e as medições estão em
[`plano-comunidade-sem-host-unico.md`](plano-comunidade-sem-host-unico.md).

## 1. Onde se quer chegar

Um **Uniduni Teste**, instalado ao lado do Uniduni atual, em que a comunidade continua com qualquer pessoa ausente,
inclusive quem a criou. Substitui o teste por linha de comando que estava previsto na fase 0b.

| | Teste 1 | Teste 2 |
|---|---|---|
| Mensagens, respostas, reações, fixadas, busca e anexos | Sim | Sim |
| Convite, entrada, saída, cargos, canais, silenciar, expulsar, banir | Sim | Sim |
| Backup e volta em outro computador | Sim | Sim |
| Conversa direta e chamada da conversa direta | Como hoje | Como hoje |
| Voz, câmera, tela e karaokê da comunidade | Botão desligado, com o motivo escrito | Sim |

A `main` não muda até o teste 2 ser aprovado. O trabalho fica no branch `comunidade-sem-host-unico`, e o modelo antigo é
trocado ali, sem os dois conviverem: não há comunidade para migrar.

## 2. O que se aproveita, o que se troca

| Parte | Hoje | O que acontece |
|---|---|---|
| Regras | `l1/fold`, `opCodec`, `permissions` | Ficam. Três emendas, já usadas no protótipo: sai a assinatura do host, sai a recusa por hora distante, e o mapa de mensagens passa a ser um que se copia barato |
| Ordem | `l2/communityHost` (admissão) | Sai. Entra a peça: as contas em `l1/ordem`, a parte que lê disco e rede em `l2/ordem` |
| Escrita | `l2/outbox`, `communityClient/submit` | A fila e a reconciliação saem. A validação antes de enviar fica |
| Banco local | `l1/projector` | Fica a tradução para SQL. Muda quem o alimenta e entra o desfazer (item 3.4) |
| Consultas | `composition/queries`, `unread`, `search` | Ficam, com a marca de leitura ajustada (item 3.5) |
| Entrada | `composition/admission`, `l2/invites` | Fica o protocolo e os limites. Quem responde passa a ser qualquer membro ligado |
| Conexões | `composition/transport` | Refeito: todos se procuram e se atendem. A autorização por pessoa e o corte do banido ficam |
| Estado na tela | `composition/hostStatus` e mais de 30 arquivos do frontend | "Host offline" dá lugar a quantas pessoas estão ligadas |
| Voz, tela e fila | `voiceCoordinator`, `shareStar`, TURN | Ficam quase inteiros (item 3.10) |
| Anexos e conversa direta | `l2/blobs`, `dm*` | Não mudam |

Dos 110 arquivos de teste do núcleo, 27 citam o host e serão revistos um a um. Os demais têm de continuar passando sem edição.

## 3. O que o protótipo não resolvia

Achado ao comparar o protótipo com o código do app. Cada item precisa de texto na especificação.

1. **Versões.** A peça usa Hypercore 11.43.2, e o app, 11.35.1. *Conferido:* os 1.657 testes do núcleo passam com as versões
   novas, e a peça roda no Electron do app.
2. **O conserto do Hypercore não pode valer para o app inteiro.** No protótipo ele silencia o aviso de "duas versões"
   em todo registro, e a conversa direta depende desse aviso. *Conferido:* ligado assim, 7 testes desse aviso não
   passam (5 falham e 2 não terminam). Tem de valer só para os registros de comunidade.
3. **Estado salvo.** O protótipo recalcula tudo ao abrir: 7 s com 100 mil mensagens. O app já salva o estado das regras
   (`ds_snapshot`); passa a salvar junto quem escreve, os guardiões e a hora, sempre num ponto confirmado. Meta: abrir em até 3 s.
4. **O banco local só anda para a frente.** A parte provisória pode mudar de ordem. Cada efeito provisório grava antes a linha
   como estava. Quando a ordem muda, o banco volta até o primeiro ponto diferente e segue dali. Confirmado, a anotação é apagada.
   Se o que mudou já estava confirmado (recomeço com dois lados), aquela comunidade é refeita do zero.
5. **Não lidas e páginas usam a posição da mensagem.** Uma mensagem antiga que entra antes do ponto já lido nasceria como lida,
   sem ninguém ver. Ela é anotada à parte como não lida, e a tela recarrega do ponto que mudou.
6. **A hora oficial para em grupo quieto.** Ela é a do meio entre as últimas declaradas pelos guardiões. *Conferido:* com três
   guardiões e 10 horas de silêncio, ela ficou 10 horas atrasada, e só acertou quando o segundo guardião escreveu. No app isso
   marcaria mensagens normais como "horário errado", porque o limite é de 1 minuto, e esticaria os silenciamentos. Proposta: cada corte leva a hora
   dos guardiões que confirmaram o anterior, e a tela mostra a hora de quem escreveu, sem aviso só porque a mensagem chegou depois.
7. **"Estou aqui" enche o disco.** O programa de internet grava um a cada 10 minutos por pessoa: 50 pessoas ligadas fazem 7.200
   registros por dia sem ninguém conversar. Basta um por pessoa por dia, e só se ela não escreveu nada. Com o item 6, a hora deixa de precisar deles.
8. **Versões diferentes do app dividem o grupo.** Todos calculam a ordem e os guardiões; se as regras diferem, os resultados também.
   Para o teste: quem tem outra versão das regras não troca registros, e a tela pede para atualizar. Para o lançamento, a
   especificação precisa dizer como um grupo passa de uma versão das regras para outra, num ponto confirmado.
9. **"Feito" ganha dois passos.** Toda ação responde na hora, porque é gravada aqui. A mensagem mostra um sinal discreto enquanto não
   chegou a mais ninguém. Banir, mudar cargo e apagar canal mostram "confirmando" até a maioria dos guardiões assinar e, se a
   ordem desfizer a ação, a tela diz.
10. **A chamada não precisa ser refeita.** Quem hospeda já é um conjunto separado (sala, tela, fila e relay). Todo membro passa a tê-lo,
    e coordena quem está há mais tempo na chamada. Se ele sair, o próximo assume; o áudio já vai direto entre as pessoas e não
    precisa cair; só quem passava pelo relay dele reconecta. Os bilhetes de acesso passam a ser assinados por quem coordena.
11. **Nada do teste pode tocar no app de verdade.** Outro nome, outro identificador, outra pasta de dados e outro link de convite;
    outra área de encontro na rede; sem atualização automática, que hoje aponta para as versões publicadas.

## 4. As etapas

Em cada uma, primeiro o código inteiro, depois os testes. Uma etapa só fecha com a coluna da direita cumprida.

| # | Etapa | O que faz | Está pronta quando |
|---|---|---|---|
| 1 | **Especificação** | ADR nova no lugar de A01; emendas em `backend-v2.md` (§4, §7, §8, §10 a §12, §14 a §18) com os itens da seção 3 e os da seção 7 do plano | A pessoa aprova um resumo de uma página |
| 2 | **A peça no núcleo** | Versões novas, `l1/ordem` e `l2/ordem`, emendas nas regras, itens 3.1 a 3.3, 3.6, 3.7 e 3.8 | A bateria da POC-16 passa contra o código do núcleo, não contra a cópia, também com sementes nunca usadas; 100 mil mensagens abrem em até 3 s |
| 3 | **Mensagens** | Escrita, banco com desfazer, não lidas, eventos | Depois de milhares de mudanças de ordem sorteadas, o banco é idêntico ao refeito do zero |
| 4 | **Pessoas e conexões** | Criar, convidar, entrar, sair, moderar; todos se conectam; backup; presença e "digitando" direto entre membros | Processos reais conversam e recebem gente nova sem quem criou; os ataques do protótipo são contidos no núcleo; o código do host saiu |
| 5 | **Tela** | Estados, avisos, sinal de entrega, "confirmando", aviso do endereço de internet ao entrar | Testes do frontend verdes, e o roteiro da seção 5 feito em várias janelas do app real neste computador |
| 6 | **Teste 1** | Instaladores Windows e Linux do Uniduni Teste e um guia de uma página | Usado por alguns dias em 2 ou 3 casas, com o roteiro cumprido |
| 7 | **Chamada** | Item 3.10: voz e câmera, depois tela e karaokê | `smoke:voz` e `smoke:tela` verdes com quem coordena saindo no meio |
| 8 | **Teste 2** | Instaladores novos | Chamada entre casas, com troca de coordenador |

O instalador de Windows só é montado no GitHub (`build.yml`), o que exige enviar o branch para lá. É a única parte da etapa 6 que
sai deste computador, e precisa de autorização na hora.

A releitura da peça por outra pessoa pode começar no fim da etapa 2 e tem de terminar antes de qualquer lançamento.

## 5. O teste entre casas

**Roteiro.** Criar e convidar. Conversar com todos ligados. Quem criou desliga, e os outros conversam e convidam alguém novo.
Escrever sem internet e voltar. Desligar todos e religar em outra ordem. Banir quem está desligado e ligá-lo depois. Restaurar o backup em outro
computador. Deixar ligado de um dia para o outro.

**O que se anota.** Horários, quantas conexões abriram e quanto demoraram, quanto a mensagem levou, mudanças de ordem, confirmações e
erros. Fica no registro local que o app já tem, sem texto de mensagem nem endereço de internet, e só sai dali se a pessoa enviar o arquivo.

**O que decide.**

| Pergunta | Bom | Ruim: o que se faz |
|---|---|---|
| Os computadores se acham e se ligam? | Todos os pares, ou por meio de um terceiro | Anotar as redes em que não abre e decidir sobre relay entre membros |
| Alguma mensagem se perdeu ou repetiu? | Nenhuma | Para tudo: vira ensaio antes de seguir |
| Todos veem a mesma conversa no fim do dia? | Sim, comparando um resumo que o app calcula | Igual |
| As mudanças de ordem incomodam? | Quase ninguém nota | Rever o aviso |

## 6. Riscos

- **A peça tem defeitos que ainda não apareceram.** É quase certo: foram 23 no protótipo. Por isso a bateria passa a rodar contra o
  código do app, e o teste é entre pessoas que sabem que é teste.
- **O desfazer do banco (item 3.4) é código novo**, sem ensaio nenhum até aqui. É a parte com mais chance de surpresa.
- **Redes que não deixam dois computadores se ligarem.** Com um terceiro ligado a conversa passa por ele; com dois, não.
- **Plano B.** Se a peça falhar no teste 1, a versão com Autobase usa as mesmas regras e as mesmas etapas 3 a 6. As conexões e o banco
  se aproveitam, mas a ligação com a peça teria de ser refeita.

## 7. Decisões

Da pessoa, em 2026-12-26: o teste pela internet é feito com o próprio Uniduni, usando a peça própria.

Em aberto:

- se o teste 1 sai sem chamada na comunidade. Recomendado: a peça é testada mais cedo, e um problema de chamada não se confunde com um de ordem;
- a adoção definitiva da peça, depois do teste 1.

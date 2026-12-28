# Backlog

O que está aberto, hoje. Uma linha por item: **nome e ponteiro**. A descrição mora na
referência — repetir aqui seria a segunda cópia a envelhecer.

Não normativo. Atualizado em 2026-12-08: a revisão da conexão entre usuários achou nove
defeitos no caminho de rede, a validação da correção achou mais dois, e todos foram
corrigidos — nenhum tinha item aqui. O texto normativo são as emendas de 2026-12-07 de §12.3,
§12.4, §12.6, §14.3, §16.1, §17.3 e §31.8, e a de 2026-12-08 de §16.1.

- **Convite.** O candidato segurava uma das oito vagas pré-membro do preview até fechar o app;
  oito prévias abandonadas trancavam o convite, a nona via uma tela quebrada (prévia
  `rate-limited`, fora da união de §12.3) e a décima "não foi possível falar com quem
  hospeda". Agora o canal fecha com a prévia, o host fecha canal parado em 120 s, e orçamento
  cheio é `E_RATE_LIMITED` com o prazo, que a tela mostra. O resgate cuja resposta se perdeu
  conclui num segundo resgate, e colar um código já resgatado responde "já está nessa
  comunidade" sem rede, em vez de 24 s até "inalcançável".
- **Conversa direta.** Quem foi bloqueado reabria o canal a cada recusa, num laço na
  velocidade da rede (25 mil eventos em 2 s no rig), enquanto a conexão vivesse.
- **Anexos e log.** Todo core de blobs era servido a toda conexão, antes de qualquer
  autorização, e o ban não tirava o log nem os anexos do mux quando a conexão sobrevivia. Na
  conversa direta, o mesmo: bloquear fechava o canal e deixava os cores replicando, e o que o
  bloqueado escrevia continuava chegando ao disco de quem bloqueou.
- **TURN.** O nonce vencido respondia 401, e o Chromium poda a porta inteira num 401 de
  `Refresh`: toda chamada relayada caía uma vez por hora. Agora é 438.
- **Endereço do par.** Nunca chegava (lido de um campo que o hyperswarm 4 não tem): as metades
  por /24 dos rate limits de §12.6 e §31.18 nunca valeram. Passam a valer — ver a consequência
  na emenda de §12.6 item 4, que é decisão de produto a confirmar.
- **Teto escondido do hyperswarm.** Ver **B46**.
- **IP local recusado pela sessão inteira** (achado na validação desta correção, 2026-12-08).
  O `hyperdht` testa cada IP local com 500 ms de espera e guarda a resposta para sempre; um
  travamento do event loop nesse intervalo (o boot do núcleo) tirava o atalho de rede local
  até o app fechar. Era a falha intermitente do primeiro contato da conversa direta na suíte
  (`dm-desynced`, `dm-dht`), que falhava em 5 de 8 rodadas e agora passa em 4 de 4. Correção
  e limite na emenda de 2026-12-08 de §16.1.
- Vazamentos: as conexões mortas ficavam presas no transporte da conversa direta e no túnel de
  mídia.

Cada correção tem teste com contrafactual (a mutação que a desfaz derruba o teste):
`convite-orcamento`, `anexos-autorizacao`, `revogacao-replicacao`, `hyperswarm-endereco-teto`,
`ip-local-revalidado`, `rpc-prazo`, e casos novos em `dm-rede`, `media-stun-turn`,
`relay-pelo-tunel`, `invites-g3` e no render da prévia de convite.

Atualizado antes em 2026-12-07: **B20**, **B21** e **B22** fecharam, e a seção
*Qualidade* saiu da lista.

**B21** — a fronteira da IPC-R passou a recusar o tipo errado em vez de ignorá-lo. Campo
opcional de tipo errado era descartado em silêncio: `invite.create` com `maxUses: "5"` criava
um convite **sem limite** e respondia sucesso, e a cor de `identity.create` passava crua até o
domínio. Agora a recusa é `E_VALIDATION` com o `field`, antes do domínio; a única exceção é a
normativa, a amostra malformada de `share.report` (§17.5). O teste de contrato ganhou os 32
comandos que faltavam e um envenenamento campo a campo de toda chamada: cada campo chega
intacto ao domínio ou é recusado na fronteira, e o único que se perde é o descarte de §17.5.
`core/test/validacao-fronteira.test.ts` faz o mesmo contra a composição real, onde o efeito se
vê. Falta o aval da emenda de §15.1 regra 8, que ainda manda `E_MALFORMED` onde a fronteira
sempre respondeu `E_VALIDATION`.

**B22** — `smoke:cofre`, novo, roda o código de cofre do main (que saiu de `index.ts` para
`main/cofre.ts` sem mudar comportamento) e o `utilityProcess` real, com um gnome-keyring de
verdade num D-Bus isolado que aparece e some entre boots. Mede a migração de inseguro para
seguro com a mesma identidade, a recusa nomeada quando o chaveiro some — sem apagar nada —, a
volta, o main que não responde e, sem ambiente de desktop (WSL2, SSH), o probe de backend do
ADR A13: a cadeia de candidatos, o esgotamento datado e o backend aprovado reaplicado no boot
seguinte. Com o oráculo que decide pelo nome do backend em vez de `isEncryptionAvailable()`,
ele reprova. Não medido: o Windows, onde o DPAPI não some, e um KWallet de verdade.

**B20** — o frontend ganhou teste de render (jsdom e Testing Library, ligados arquivo a
arquivo). São 61 testes nas superfícies que as fatias declararam "a função tem teste, a tela
não" (§129, §131 a §134): os divisores de não lidas do canal e da conversa direta, o painel de
chamada, o cartão de anexo, o editor e a lista de cargos, as ações de moderação, as abas das
configurações, a prévia e a lista de convites, a saída do host, o deep link de mensagem, o
botão de reconectar e o indicador de digitação. Vinte e cinco mutações nas ligações entre a
regra e o controle, todas pegas. O teste achou um defeito: o host manda a lista de quem digita
igual a todo assinante do canal, inclusive a quem está digitando, e o indicador não tirava a
identidade local — quem escrevia lia o próprio nome no rodapé.

Atualizado antes em 2026-12-07: **B42** fechou, e a medida achou defeitos de
produto, não só uma lacuna de prova. Na comunidade a câmera já funcionava: o `smoke:voz` mede
~170 KB em 3 s chegando, zero ao desligar, de volta ao religar, e as duas pontas ligadas
juntas. Na conversa direta, desligar a câmera ou parar a tela deixava o último quadro
congelado do outro lado: §17.2 prometia que `replaceTrack(null)` produz `mute`, e não produz.
Sem roster, a presença agora vai na direção do m-line, com uma renegociação por liga e
desliga. Isso expôs mais quatro defeitos, corrigidos: a conexão não era `max-bundle` e
coletava candidatos para os quatro m-lines, que estouravam o bucket do `p2p-dm/1` e faziam a
oferta seguinte sumir; uma oferta de renegociação perdida prendia o par para sempre — a
repetição de §17.4 passou a cobri-la, repetindo a mesma oferta e reconhecendo respostas em
dobro; repor a mesma trilha depois de um `rollback` derrubava o renderer do Chromium inteiro
(`Check failed: source == nullptr`), o que acontecia com as duas pontas ligando a câmera
juntas; e uma oferta que chegava enquanto a entrada capturava o microfone se perdia numa
conexão descartada. O `smoke:voz` ganhou a câmera nas duas superfícies, a tela da conversa
direta e as duas pontas ligando e desligando juntas. Não medido: duas máquinas reais e o custo
de várias câmeras na mesma malha. Emendas em §17.2, §17.4 e §31.15.

Atualizado antes em 2026-12-07: **B32** fechou, e a medida achou um defeito de
produto, não só uma lacuna de prova. No Wayland, a tela inteira com som subia **muda**: o main
pedia ao portal tela e janela juntas, o Electron monta nesse caso uma lista só, do tipo
janela, e a fonte voltava `window:` mesmo com a pessoa apontando a tela inteira — o main
concluía "janela" e negava o som. Agora o main pede ao portal só o tipo declarado, e tela ou
janela volta a ser escolhida no seletor do produto; a caixa do sistema continua escolhendo
qual, uma vez só. O seletor lê do portal o que a caixa oferece (`AvailableSourceTypes`) e
desliga, com o motivo escrito, o tipo que ela não tem — pedir esse tipo voltava como
desistência, e o botão não faria nada. O `smoke:portal`, novo, sobe numa sessão isolada o
portal real com sway sem tela, PipeWire e duas telas, e mede: a fonte é a tela apontada, o
som é concedido, a imagem e a trilha de áudio chegam a outra `RTCPeerConnection`, e desistir
na caixa nega com um desfecho só. Com o pedido antigo ele reprova. Não foi medida a captura de
janela pelo portal (o sway 1.11 só oferece telas) nem as caixas do GNOME e do KDE. Emenda em
§17.5.

Atualizado antes em 2026-12-07: **B37** fechou sem teto, por decisão. O canal
continua aceitando várias telas ao mesmo tempo, e o custo de cada uma — download e
decodificação — continua sendo de quem assiste; o que mudou é que agora quem assiste decide.
"Ocultar" deixou de ser exibição local e passou a ser `share.leave`: a máquina sai da
audiência daquela tela e quem apresenta para de enviar a ela. "Mostrar" é `share.join` de
novo, com "Preparando…" até a imagem chegar. Sair por escolha deixou de ser tratado como
revogação — o host mandava "Você não pode mais assistir" a quem só saía —, e sair duas vezes
é `ok`. A tela oculta continua oculta quando o anúncio dela chega de novo. No caminho, o vigia
de vídeo de `live/voz.ts` ganhou o rearme, sem o qual mostrar logo depois de ocultar podia
ficar preso em "Preparando…", e caíram três textos velhos: o cabeçalho de `live/tela.ts`, que
ainda citava a recusa de tela via TURN; o comentário da API que dava o perfil de qualidade ao
espectador; e o "e de ouvir" do quadro oculto, que nunca aparecia para quem assiste. O
`smoke:voz` ganhou o cenário de tela entre dois núcleos reais: ~20 KB em 3 s chegando, 0 B
oculta, de volta ao mostrar. Não foi medido o custo de decodificar várias telas numa máquina
real. Emendas em §15.4, §16.2 e §17.5; U-25 e U-10; `frontend.md` §9 2.4.

Atualizado antes em 2026-12-06: **B52** fechou, e com ele **B51**; **B30** saiu do
v1. O TURN do host passou a ser alcançado pela conexão do swarm que já atravessa NAT e CGNAT:
o renderer pede o relay em `127.0.0.1` ao próprio núcleo, que leva os datagramas cifrados até
quem serve pelo canal de datagramas da mesma conexão. Vale para a comunidade (o host serve) e
para a conversa direta (cada lado serve ao outro). Não existe mais `turn:` em endereço
público, nem `P2P_TURN_ANNOUNCE`, nem socket relayada: o repasse é interno à sessão, e o NAT
de quem serve deixou de importar. O `smoke:relay` mede no Electron, com o Chromium proibido de
tentar o caminho direto, a chamada fechando só por relay nos dois casos. Ele achou quatro
defeitos que estavam latentes porque o relay nunca tinha sido anunciado: o servidor exigia
assinatura na `Send indication` e descartava todas as verificações ICE; o Chromium ignorava
porta relayada abaixo de 1024; a comunidade criada antes do serviço de mídia respondia 401; e
— este afetava toda chamada de conversa direta — o canal `p2p-dm/1` nascido antes do aceite
ficava com o teto de 4 KiB, e a oferta SDP sumia em silêncio. B51 fechou sem código: o relay
não depende mais da família do endereço, e STUN em IPv6 não teria uso. B30 foi para "Fora do
v1": o caso dele é coberto pelo relay do túnel. L-29 foi retirada. Nada disso foi medido em
rede real. Emendas em §17.2, §17.3, §17.4, §17.7, §25.8, §27.2, §29, §31.15 e §31.18;
`adr-v2.md` A17 e A21; U-13.

Atualizado antes em 2026-12-04: **B70** fechou, e a linha estava errada em duas
coisas — o hypercore é o 11.35.1, não o v10, e o fork vale também para a conversa direta.
`forked` passou a ter produtor: o evento `conflict` do hypercore, medido nas duas pontas, com o
core reaberto pelo núcleo, porque o hypercore fecha as sessões e esquece o congelamento ao
reabrir. A marca fica no `manifest`, e a comunidade vira somente leitura com `E_COMMUNITY_FORKED`,
que é retentável: a fila espera a escolha em vez de descartar. A saída é escolher o computador
que fica — "Continuar hospedando aqui" (`community.keepCopy`) num, "Excluir esta cópia" no
outro —, e o membro verifica de novo. Na conversa direta não há o que escolher: a cópia que vale
é a do par, e o computador que divergiu fica só para leitura. `blocked` não é produzido em v1,
porque o critério de §14.5 não diz como se observa, e inventá-lo seria pior. Emendas em §10.2,
§14.5, §15.4, §18.9, §20.2, §31.12 e §31.13; `frontend.md` §9 2.1; U-33.
No mesmo dia fechou um defeito que não estava aqui: a conversa direta em `desynced` nunca saía
do estado, porque a recomposição pelo par (§31.13, §103.1) não tinha implementação nem quem a
chamasse. Agora ela acontece no contato, medida no hypercore do núcleo, e a faixa deixou de
afirmar uma perda que pode não ter havido. Emenda em §31.13.

Atualizado antes em 2026-12-02: **B15** fechou, e a linha estava velha — não era o
mock que inventava os estados, eram dados que o núcleo já entregava e a tela lia errado ou não
lia. O host em outra versão aparecia como offline com o compositor aberto, e o núcleo aceitava a
escrita depois do `hello` incompatível para ela morrer na fila como `client-outdated`; agora a
recusa vem na hora, com faixa e texto próprios, e sair continua possível. Toda abertura dizia
"Reconectando…"; agora diz "Conectando a…". A mensagem oculta por ban sumia só para quem modera,
porque a tela escondia pela lista de `query.bans`: o membro comum via tudo, e a citação, os
fixados, os links e os arquivos vazavam para todos. Agora a ocultação é regra das consultas,
para todo mundo, com a raiz de thread com resposta à mostra marcada "Mensagem oculta", e o ban e
a revogação releem a tela. `clockSkewed` era descartado; agora a linha mostra a chegada ao host
com a marca "horário de chegada", num texto que não culpa o relógio — a mensagem que esperou na
fila também acende. `query.community` não trazia `description`, `createdAt`, `iconEmoji` nem
`memberCount`: a descrição salva voltava vazia ao formulário e encerrar pedia "undefined pessoas
perdem". Configurações ganhou o editor de ícone que §10 3.1b já mandava ter. `forked` segue no
**B70**. Emendas em §6.7, §15.6, §15.6.1, §16.3 e §18.2; `frontend.md` §4 e §9 2.1; U-29.

Atualizado antes em 2026-12-01: **B65** fechou — o disco cheio, não o B65 de §106 (o
delta de UX da conversa direta, fechado em setembro), que dividia o número. Com o volume cheio de
verdade (tmpfs) contra o núcleo compilado, o RocksDB sob o `hypercore` **guarda** o erro de espaço
e recusa toda escrita seguinte mesmo depois que o espaço volta: o host que encheu o disco uma vez
recusava a comunidade inteira até alguém reiniciar o app, a réplica do membro parava sem aviso, e
a tela dizia "enviando" para sempre. Só reabrir o core solta; o SQLite volta sozinho. Agora a
falha é classificada — `E_STORAGE_FULL` só quando faltou espaço (o erro diz, ou o volume está
abaixo da folga de `P2P_STORAGE_RESUME_FREE_BYTES`), `E_INTERNAL` no resto —, o núcleo entra em
`storage: 'full'` com faixa no shell, e quando a folga aparece além do que havia na falha ele
pede o reinício limpo de §15.2, fora da cota, e o núcleo novo reabre os cores. "Tentar agora"
confere na hora. Medido de ponta a ponta no mesmo disco: cheio, faixa, espaço de volta, um
reinício em 5 s, a fila entregue uma vez e em ordem. Consertados no caminho: `outbox.changed`
estava declarado e ninguém o emitia; o `blob.stage` não conferia se o arquivo cabia e deixava no
core os blocos de um stage interrompido, sem ninguém que os achasse; e a retomada "do
`bytesWritten`" de §13.5 nunca existiu — o texto agora diz o que o código faz. A seção *A
observar* ficou vazia e saiu. Emendas em §11.4, §13.2, §13.5, §13.8, §15.2–§15.6, §19.1, §22.4,
§27.2 e §27.4; `frontend.md` §9 2.1 e §12. Antes dele, **B18** fechou, e a linha estava velha. O que §61.4
deixou "a observar" — o override de reação que valia até o fim da sessão — tinha saído em
`cd450b2`; o que sobrava era a escrita **em voo no instante do reinício**. O núcleo grava a op na
fila antes de responder, e o renderer tratava o `E_CORE_RESTARTED` como recusa: a reação sumia
com "Não foi possível reagir", era entregue depois, e todo mundo a via menos quem reagiu (o chip
não voltava, porque o aceite chegava para um alvo esquecido); no envio, a bolha "falhou" e
"Tentar novamente" sem `opId` mandava uma segunda mensagem. Reproduzido na store real com o erro
que o cliente IPC produz. Agora a escrita fica **em aberto**, com o otimismo de pé, até a fila do
núcleo novo dizer pelo `clientRef`: na fila (pendente), aceita, ou nunca entrou — só aí é falha.
Para "aceita" ser distinguível de "nunca entrou", a reconciliação passou a lembrar o aceite em
`local_outbox_accepted`, na mesma transação, e `query.outbox` o devolve em `accepted`. `E_TIMEOUT`
segue a mesma regra. Consertados no caminho: a conversa direta dizia "A mensagem não foi escrita"
e as escritas de estrutura diziam "Tente de novo" nesses dois códigos, quando a ação podia ter
acontecido; e o apagar descartado que só a fila contava deixava a mensagem escondida para sempre.
O L1 não mudou: não há reprojeção. Emendas em §11.2, §11.6, §15.2, §15.6 e §27.4; `frontend.md`
§9 2.1. Antes dele, **B48** fechou, e era maior do que a linha dizia. A
reprodução com host e dois membros reais sobre DHT local — host morto com `kill -9` no meio de
uma chamada em modo fila, nada em voo, e de volta pelo mesmo disco — mostrou que não era a fila:
os membros perdiam a sessão de voz **sem evento nenhum**, em qualquer modo de fala. Nada chegava
na queda nem na volta, `query.voiceQueue` repetia de quem era a vez, e toda ação depois da volta
era respondida `E_SESSION_GONE` e engolida pelo núcleo; a chamada ficava de pé na tela, muda. A
§17.4 contava com "o primeiro método que volta `E_HOST_UNAVAILABLE`", que não vem para quem só
espera a vez, e com a revogação, que um host recém-reiniciado nunca fez. Agora a sessão do membro
morre com o canal de §16.1, com `voice.failed{host-unavailable}`, e o `E_SESSION_GONE` sobre sessão
não revogada também é perda anunciada. A chamada não acaba: entra em "Reconectando à chamada…" e
volta sozinha quando o host volta — decisão do operador, a mesma de B43, que fecha o ponto que B43
deixou aberto. Quem tinha lugar na fila e voltou sem ele lê por quê; a fila continua efêmera.
Consertados no caminho: um `E_SESSION_GONE` da sessão de **tela** (assistir uma transmissão que
acabou de acabar) ou de `voiceMute` (alvo que saiu) zerava a sessão de voz do membro em silêncio;
sair com o host mudo anunciava perda; a renovação podia trocar de sessão sem avisar; e o
instantâneo de conexão não dizia "zero" para canal de voz sem chamada nem "fila vazia" para canal
em modo fila, então quem voltava de uma queda via a sala e a fila de antes. Teste novo com o host
num processo filho morto de verdade (`core/test/voz-host-reinicia.test.ts`). O L1 não mudou: não
há reprojeção. Emendas em §15.5, §16.3, §16.4, §17.2, §17.4 e §17.6; `frontend.md` §9 2.3.
No mesmo dia, **B82** fechou. A configuração operacional de §27.2
passou a existir de ponta a ponta. As variáveis da tabela moram num registro só, que o shell
resolve uma vez no boot — ambiente, depois `<userData>/config.json`, depois o default —, e cada
valor chega ao módulo que o aplica. Valor fora da faixa é ajustado ao limite mais próximo; valor
ilegível usa o default (antes, `abc` virava `NaN` e seguia adiante); cada caso vira
`config.invalid` no log e um aviso na aba Rede, com a chave, de onde veio, o pedido e o usado. As
chaves de rede e o canal de build nunca vêm do arquivo. O teste que §27.3 declarava obrigatório
existe e confere a tabela contra o registro nos dois sentidos — foi a falta dele que deixou três
variáveis serem lidas e jogadas fora (`P2P_BLOB_CACHE_MAX_BYTES`, `P2P_STAGING_TICKET_TTL_MS`,
`P2P_STAGING_ORPHAN_MS`) e a maior parte da tabela sem leitor. Saíram da tabela três linhas que
configuravam o que não existe (`P2P_DHT_PERSIST`, `P2P_OPEN_CONCURRENCY`, `P2P_TESTNET`); o prazo
de drenagem passou a caber nos 8 s do main; e as três variáveis do escalonador ficam declaradas
sem efeito até o B46. Consertados no caminho, porque a tabela apontava para eles e nada os fazia:
o alarme de relógio do host de §11.4 (fecha `DS-29`) — a comunidade continua aceitando, e a
interface de quem hospeda diz o atraso e o que fazer —; o aviso de armazenamento da conversa
direta de §31.18, que oferece esquecer ou bloquear; e a ordem do boot de §19.2, que agora abre a
comunidade ativa primeiro. O L1 não mudou: não há reprojeção. Emendas em §3.3, §11.4, §15.5,
§15.6, §19.2, §24.2, §25.5, §27.1 a §27.4 (nova), §31.16.3 e §31.18; `frontend.md` §9 2.1 e
§10 3.1; `deltas-ux-v2.md` U-33; `resolucao-arquitetural-v2.md` (`DS-29`); `CLAUDE.md`.
No mesmo dia, **B38** fechou. Cada canal de voz pode ter um limite de
participantes escolhido por quem administra — vazio é sem limite, e a tela não sugere número,
porque a capacidade da malha não foi medida. O host aplica o limite **só na entrada**: quem está
dentro renova normalmente, baixar o limite não tira ninguém (a sala fica "12/10" até esvaziar),
o recusado continua na chamada em que estava, e quem tem `manage_channels` passa. A recusa é
`E_CHANNEL_FULL`. Sem versão nova de protocolo: o campo entrou no fim do payload, como §7.2
regra 1 sempre permitiu — e a regra nunca tinha sido exercida. O leitor **falhava** quando o
payload acabava antes de um opcional, e todo canal já criado viraria registro ilegível na
reprojeção; agora o campo é declarado extensão e lido como ausente, só ele, e o `fold` nunca
recusa por causa dele (R-31), para que um binário anterior e o novo decidam igual sobre o mesmo
log. Consertados no caminho: a barra lateral recebia do host só as cinco primeiras pessoas da
sala e descartava a contagem, então uma sala de oito mostrava cinco — agora termina em "e mais
N"; e toda recusa do host na entrada da voz aparecia como "Não foi possível ligar o microfone",
porque o erro de IPC tem `name` e a tela o tratava como falha de captura. Muda o L1 (codec,
`fold`, view), então a próxima atualização reprojeta — a mesma do B72 e do L-18. Emendas em
§6.6, §7.2 regra 1, §7.4, §8.6, R-31, §10.3, §15.4, §15.6, §17.4 e §20.2; `frontend.md` §8
(item de lista), §9 (exceções da voz) e §10 3.4; `CLAUDE.md`.
No mesmo dia, **B29** e **B81** fecharam juntos, porque eram a mesma
tela. **B29**: a configuração do STUN de terceiro ganhou endereço. A aba Rede tem uma chave que
liga ou desliga o servidor do default (`settings.setThirdPartyStun`, guardada no aparelho) com o
aviso de §17.2 ao lado — que até aqui só existia no console do renderer, e com uma frase que
§99.13 tinha tornado falsa. A chave não escolhe servidor, então não reabre a `T-22`; escolher
continua sendo do ambiente, que vence a chave e a trava. A lista passou a ser lida a cada uso:
a chave vale a partir da próxima chamada, sem reiniciar, e desligada nenhum caminho do núcleo
contata o terceiro — inclusive a sonda do diagnóstico, que antes seguiria consultando. **B81**:
o indicador de U-21 existe, lido de `query.preferences`; o tópico `config.nonDefault` saiu de
§16.3, porque o conjunto é fixo no boot e o renderer conecta depois — um evento ali não teria
quem ouvisse. No app, a raiz de dados é sempre o `userData` do Electron e quem a move é
`--user-data-dir`, que o main agora informa ao núcleo. A investigação achou a aba inteira em
mock: o diagnóstico nascia "NAT moderado" com 12 peers e o botão sorteava um número entre 8 e
19, sem perguntar ao núcleo, embora `diag.run` existisse e o mapeamento de §15.4 o apontasse.
Passou a medir. E o desligamento por ambiente nunca tinha funcionado no app: o
`utilityProcess` do Electron descarta variável vazia, então `P2P_STUN_SERVERS=""` chegava ao
núcleo como "não definida" e ligava o default. O main passou a entregá-la de forma que
atravessa, e o novo `smoke:rede` mede o caminho com o ambiente cru como mutação. Entraram também os dois textos que a spec manda para a mesma aba e faltavam:
U-26 (sem descoberta em rede local) e U-27 (Invisível não esconde o computador da rede), este
também nos dois seletores de presença. Emendas em §6.15, §15.4, §15.6, §16.3, §17.2, §25.5,
§27.2 e no mapeamento de stores; U-21; `frontend.md` §8 1.4 e §10 3.1.
No mesmo dia, as duas superfícies da aba Rede que a spec mandava e nenhuma linha do backlog
listava ganharam código. **U-22** (§25.6): a reconciliação detectava o ACK que o log desmente,
mas só somava num contador em memória, e apagava o `acked_seq` que o provava no mesmo passo.
Agora grava cada op desmentida em `local_ack_mismatch`, e a aba diz, por comunidade, quantas
**continuam** fora do histórico — a que o reenvio fez aparecer sai da conta, e a que a réplica
ainda não alcançou não entra. **L-18** (§24.5): o `fold` produzia `E_BAD_SIGNATURE` e
`E_BAD_HOST_SIGNATURE` e ninguém olhava. O projetor passa a contar os dois em
`meta.fold_alarm` na transação do lote — exato na retomada, recontado na reprojeção — e a
avisar depois do commit, com `warn` de `seq` e `kind`; a aba mostra a contagem, e nada
desconecta. O projetor é L1, então a próxima atualização reprojeta, o que também preenche a
contagem de quem já tem histórico. Emendas em §6.15, §10.2, §10.3.1, §15.6, §24.5, §25.6, U-22
e `frontend.md` §10 3.1. A seção de relay voluntário (U-13), a última da aba sem código,
continua dependendo do **B30**.

Atualizado antes em 2026-11-30: **B75** fechou, e com ele a parte "tombstone" do
**B15**. A mensagem de canal apagada passa a ser uma **linha marcada** — "Mensagem apagada", o
texto da conversa direta — para todo mundo, quem apagou inclusive, antes e depois de reabrir o
app. Antes ela sumia para quem apagou e aparecia para os outros com a nota de U-20 escrita como
conteúdo, com a barra de ações inteira, que o `fold` recusa (editar abria o editor com a nota
dentro). Consertado junto, porque era a mesma linha: a citação de resposta passa a vir do
`replyTo` projetado, e por isso cita "Mensagem apagada" e cita também a mensagem fora do trecho
carregado, que antes não citava nada; a aba Arquivos deixa de listar o anexo de mensagem
apagada; e a thread de raiz apagada troca o composer, cujo envio era sempre recusado (R-8), por
um aviso. Apagar a própria mensagem passou a pedir confirmação: a dispensa de §15 vinha de uma
reversibilidade que só existia no mock (A26). O modal, o mesmo para a própria e a de outro
autor, finalmente diz a nota de U-20 — ele ainda dizia o texto que U-20 substituiu. Emendas em
U-20, `backend-v2.md` §15.6.1 e `frontend.md` §9 2.1, §9 2.2 (regras 2 e 3) e §15.
No mesmo dia, **B72** fechou, e a pergunta dele partia de uma premissa errada: as listas de
`community.partialInterpretation` não precisavam de tabela, porque o snapshot de §10.6 guarda o
`DecisionState` inteiro menos as mensagens. Elas entraram no estado e no snapshot, e o projetor
emite o evento por lote. A investigação achou a regra 5 de §7.2 sem produtor também nos outros
dois lados — a escrita não era bloqueada e nenhuma tela dizia "atualize" —, e os dois foram
ligados: a ponte de submissão recusa com `E_VERSION_UNSUPPORTED` (menos a saída), e o canal
ganhou faixa e aviso, com a thread e o menu da mensagem acompanhando — antes eles só sabiam do
cargo, e ofereciam escrita também em comunidade encerrada ou de que a pessoa foi removida. Decidir a exceção da saída levou a um defeito maior, medido com dois
núcleos reais: **sair de uma comunidade nunca chegava aos outros**, nem com o host online. A
comunidade fechava no mesmo passo que enfileirava o `member.leave`, e a op ficava na fila para
sempre. Consertar isso expôs mais dois: o `member.join` do convite consome o `authorSeq` 1 fora
da ponte, e a primeira op seguinte no escopo da comunidade — a saída, a primeira troca de perfil
— saía com o mesmo número e sumia como duplicata (§7.1 item 2 mandava reconciliar com o log, e
ninguém reconciliava); e o host, ao recusar quem acabou de sair, disparava o caminho de remoção
de §18.4, que devolveria a comunidade ao rail como "acesso revogado". Agora a saída fica
pendente, com a comunidade aberta em segundo plano, até ser entregue — inclusive depois de
reiniciar —; a reserva de `authorSeq` fica acima do log; e o boot tira da fila o que uma versão
anterior selou, que de outro modo deixaria o aplicativo recém-atualizado somente-leitura. Muda o
L1 (estado e snapshot), então a próxima atualização reprojeta. Emendas em §7.1, §7.2 regra 5,
§8.1, §10.2, §11.1, §15.5, §16.3 e L-22, em U-29 e em `frontend.md` §9 2.1.
Ainda no mesmo dia, **B66** e **B79** fecharam. **B66**: a RD-11 não era verificável no `fold`
(nada declara no fio a chave do core de blobs do par), e o dano que ela nomeia era maior do que
parecia: baixar um anexo de conversa entrava no tópico da DHT da chave apontada, e um par podia
fazer o clique em "baixar" entregar o IP de quem baixa a um terceiro que vigiasse aquela chave.
Fechou no transporte, sem versão nova: numa conversa o core de blobs não é anunciado nem
procurado na DHT, e os bytes andam só pelas conexões já abertas — a do par serve todo core
conhecido. A RD-11 ficou na forma verificável (o primeiro anexo de cada lado vincula a chave), e
um teste com dois núcleos reais prova que o anexo chega sem DHT. Declarar a chave no `dm.hello`
foi descartado: exigiria `DM_VERSION = 2` e só protegeria conversas novas. **B79** não era
defeito: verificado por teste, um `ack` legítimo nunca acende `ackAhead` com os dois logs — pela
causalidade de §31.6, o que ele reconhece vem antes na ordem canônica —, e comparar com o
comprimento físico do core faria duas réplicas divergirem. A marca só acende, legitimamente,
enquanto o reconhecido não replicou, e a reinterpretação de §31.13 a apaga. Ficaram a emenda de
§31.6, quatro testes que fixam a semântica e a frase da marca, que acusava o autor também nesse
caso. Emendas em RD-11, §31.14, §31.6 e na marca de ordem provisória de `deltas-ux-v2.md`.
E **B77** fechou, e a linha dele estava errada: dizia que §133 e §135 tinham consertado a
interface. O que se copiava era `https://p2p.app/m/<code>` — o `code`, o JSON
`[communityId, channelId, messageId]` legível; `p2p.app`, o domínio de exemplo que ninguém do
projeto possui; e a rota `/m/:code`, inalcançável no `MemoryRouter`. Inerte no app, e uma
prévia de link num app de mensagens entregava os ids a um servidor alheio. O deep link de §3.5
já funcionava de ponta a ponta; faltava a UI ter o MSGREF, e agora o núcleo o dá em todo
`MessageDto` (`ref`). Os dois botões copiam `comunidadep2p://m/<ref>`; o do canal acha a
primeira não lida por `firstUnreadSeq`, não pela posição na página. Saíram as rotas
`/invite/:code` e `/m/:code`, que nada alcançava, com o código que só servia a elas. Emendas
em §3.5, §15.6.1 e `frontend.md` (premissa 10, §4, §8 1.1.1, §9 2.1).

Atualizado antes em 2026-11-28 (auditoria da documentação, sem fatia no
sequenciamento): **B71** e **B76** saíram, porque já estavam fechados no código — o
"digitando…" de canal liga as três pontas desde `ee1bcc4` (§134), e a conversa direta
responde, edita, apaga e reage desde `9d69a78`. **B80** entrou em 2026-09-10, com a 1.0.1.
A mesma auditoria corrigiu três divergências entre `backend-v2.md` e o código e abriu duas
lacunas. Corrigidas: o `foldBuildId` era a constante `'comunidade-app'` em toda versão, então
nenhum snapshot era descartado numa atualização, contra §10.6 — passou a ser o hash do L1
compilado (`core/src/composition/foldBuildId.ts`); o bootstrap da DHT era lido de
`P2P_DHT_BOOTSTRAP`, que §27.2 chama de `P2P_BOOTSTRAP`; e os botões de desenvolvimento do
shell (`P2P_RENDERER_URL`, `P2P_PICK_FILE`, `P2P_CORE_DIST`) valiam no app empacotado e
agora valem só fora dele (§27.2, emenda de 2026-11-28). Abertas: **B81** (fechado em 2026-12-01) e **B82**, abaixo.
No mesmo dia, **B67** fechou por emenda, sem código: §31.7.1 e §31.7.2 passam a listar o que o
`dmFold` já usava — `loCoreKey`/`hiCoreKey` no `DmContext` (RD-1), `tsWindow`/`tsWindowBase` no
`SideState` (RD-5) e `clockSkewed` no `DmFoldResult`. Os comentários do L1 que chamam esses
campos de "acréscimo ao schema" ficaram como estão: mudar um byte do L1 compilado muda o
`foldBuildId` e custa a todo usuário uma reprojeção na atualização seguinte.
Também no mesmo dia, **B44** e **B49** fecharam por emenda de §15.5: `voice.meshChanged` e
`voice.deviceError` saíram da tabela de eventos. Nenhum dos dois tinha o que produzir — o
primeiro era o aviso do fallback UDX de v1 (ADR-07, revogado por A18), e a falha de
dispositivo já era local por §17.2. O renderer perdeu o assinante morto e a faixa
`erroDeDispositivo`, que nunca acendia; `E_DEVICE_BLOCKED` fica em §20.2 como vocabulário.
E **B80** fechou: `frontend.md` §12 ganhou "Falhas do próprio app" — as quatro telas que
substituem o conteúdo abaixo da `TitleBar` (conectando, núcleo que não respondeu, sem núcleo
e a tela quebrada). Escrever a última achou um defeito: a malha, a captura e o áudio não fazem
parte das telas, então uma exceção de render no meio de uma chamada deixava o microfone aberto
sem controle nenhum na janela. A tela de falha passou a dizer o que segue ligado e a oferecer
mudo e saída pelos caminhos dos painéis; "Tentar de novo" virou "Tentar novamente", e
recarregar ganhou a frase de custo que §15.2 exige.
**B69** fechou sem tocar no `fold`: §8.4.1 já dizia que mensagem de canal apagado sai das
listagens, e as leituras é que não obedeciam. Medido antes da correção, apagar um canal com
não-lidas deixava a thread dele no indicador global, o agregado de `query.communities` e o
contador da thread presos num número que ninguém consegue zerar, e o link de uma mensagem dele
respondendo `ok` para um canal que não existe. As consultas e a recontagem de §6.15 passaram a
excluir `orphaned`, o link responde `deleted`, e §6.8, §8.4.1 e §15.6 dizem isso. Sem mudança
no L1, não há reprojeção; instalações com o número errado se corrigem na recontagem seguinte.
**B78** fechou, e era maior do que a transição que o descrevia. Esquecer uma conversa direta
estava quebrado em três pontos: quem foi esquecido e escrevia de novo era recusado em silêncio
(esquecer funcionava como bloqueio); reabrir deixava a conversa em `left`, escrevendo no disco
sem entregar nem projetar; e as marcas de §31.19 regra 1 eram gravadas e nunca lidas — retomar
do índice 0 traria o esquecido de volta, ou travaria o projetor no primeiro bloco apagado.
Agora o esquecimento grava um **ponto de corte** (a parte escalar do estado, sem mensagem
nenhuma) e a retomada parte dele: reabrir devolve o estado derivado, e o par que escreve de
novo chega como **pedido**; a replicação pede só a partir da marca, e o canal de antes do
esquecimento é fechado. Emendas em §31.9 (regras 8 e 9), §31.19 (regras 1 e 2) e L-25, e o
texto de esquecer diz que esquecer não é bloquear. Muda o L1 (o projetor aceita começar do
corte), então a próxima atualização reprojeta.

Atualizado antes em 2026-09-09 (§136). **§136** implementou o **retorno sonoro** do
produto a partir dos seis arquivos entregues pelo operador: entrar e sair de canal de voz,
alguém entrando e saindo da chamada, notificação de mensagem e a chamada de conversa direta
tocando em laço. **Nada ficou em aberto**: o comportamento é normativo, e as duas emendas de
2026-09-09 o escrevem — `frontend.md` §10 **3.1a** (o catálogo fechado de seis sons e as oito
regras, inclusive as de silêncio) e `backend-v2.md` **§15.4** (`settings.setNotifications`
governa badge **e** som; não há interruptor nem volume de aviso separados, e o som sai pelo
dispositivo e volume de saída de 3.1, como o áudio dos pares desde B47). O v1 ganhou som e a
premissa 7 de `frontend.md` §0 foi emendada junto; a notificação nativa do SO continua fora,
agora por §25.4 regra 7. Medido no Electron real, com a `webPreferences` do produto sobre
`file://`.

Atualizado antes em 2026-09-08 (`29f1022`, sem fatia no sequenciamento — o §135 de lá é a
Fase 7). Foi a auditoria e correção do
núcleo de Mensagens Diretas (DM — fase 4 de 12). Quatro defeitos corrigidos: (1) condição de
corrida na gênese de DM (`#genese` atômica dentro do `#serializado` com factory lazy `(from) => ...`
para impedir geração de `dm.hello` duplicado com `authorSeq = 1`); (2) alinhamento do código de erro
de `replyToId` inexistente para `E_NOT_FOUND` e de alvo tombstonado para `E_MESSAGE_DELETED` (§31.7.4,
emenda 2026-09-05); (3) `dm.activate` agora executa `catchUp()` do projetor ao focar na conversa,
processando blocos acumulados em background; e (4) higiene criptográfica em `dmRuntime.close()`
com zeramento do buffer de `contentKey` retido. Duas lacunas de especificação registradas: **B78**
(transição de máquina de estados para retomar conversa em estado `left`, fechado em 2026-11-28) e **B79** (semântica de
`ackAhead` relativo à dobra vs comprimento total do log, fechado em 2026-11-30).

Atualizado antes em 2026-09-06 (§134). **§134** foi a verificação de um relatório
consolidado de bugs do renderer e da integração com o núcleo — 19 achados e 4 lacunas de
especificação. **Todos procedem**, e a varredura achou dois que o relatório não tinha: o
"digitando…" estava morto nas **duas** pontas (`typingChannelId` de §16.2 não tinha produtor
em lugar nenhum do produto) e `query.structure` resolvia `readOnly` com "algum cargo na
lista" enquanto R-22 diz "**todos**" — o núcleo silenciava na tela quem o `fold` deixa
escrever. O crítico era a recuperação de crash de §15.2: o main avisa o epoch novo **antes**
de existir porta nova (o backoff de §3.3 chega a 10 s), o cliente reassinava na porta do
processo morto e o `hello` seguinte, com o epoch que ele já tinha, não disparava nada — todas
as assinaturas ficavam perdidas pelo resto da vida da janela, com a tela desenhando estado
congelado e nenhum erro em lugar nenhum. Seis emendas normativas: **§11.6 r. 4** (`query.outbox`
é o desfecho de quem perdeu o evento; ausência na fila é aceite), **§15.1 r. 5** (a detecção
de perda por `evSeq` é do renderer), **§15.2** (a ordem entre o aviso e a porta é normativa, e
o passo 4 tem duas metades), **§15.4** (`channel.typing`, o comando que faltava), **§15.5**
(presença e digitando são exceção declarada à regra 5) e **§15.6** (`ChannelDto` leva o
booleano resolvido **e** a lista de cargos). A tela de falha de núcleo ganhou "Tentar
novamente", que refaz o aperto de mão em vez da recarga — que por §15.2 é a operação mais
cara do produto.
Atualizado antes em 2026-09-06 (§133). **§133** respondeu a uma pergunta do
operador — por que copiar o convite não funciona — e achou três defeitos empilhados no mesmo
botão. **Todo botão de copiar do produto estava quebrado**: `navigator.clipboard.writeText`
pede `clipboard-sanitized-write` ao Chromium e o handler de permissão do main concedia só
`media`, então a promessa rejeitava com `NotAllowedError` — link de convite, link do canal,
link da mensagem e chave pública, desde que o handler existe. Medido em harness próprio, com
a lista de permissões como única variável. Três dos quatro chamadores descartavam a promessa
com `void` e mostravam "copiado" logo depois, então a interface afirmava um sucesso que nunca
houve; o único que tratava a recusa era o link do canal, e por isso era o único lugar onde o
defeito aparecia. Por baixo disso, a linha de convite violava **U-04**: o adaptador fazia
`code: i.code ?? i.invitePublicKey` e punha a chave pública de 64 hex no campo do código —
em fonte monoespaçada, com botão de copiar ao lado — quando o núcleo já dizia por
`codeAvailable` que o código não estava disponível. E o que se copiava, `p2p.app/invite/…`,
não é rota de protocolo nem casa a gramática de `codeOrLink`: passou a ser
`comunidadep2p://join/<CODE16>`, a única forma que o sistema operacional abre e que o campo
de 0.3 também aceita. Duas emendas: **§25.4 regra 7** (a lista de permissões de janela é
fechada e escrita, a leitura da área de transferência continua recusada, e quem chama uma
API que pede permissão trata a recusa) e **`frontend.md` 3.1b** (as três regras da lista de
convites). A decisão de permissão saiu de `main/index.ts` para módulo próprio e ganhou
`smoke:clipboard`, com o cenário anterior embutido como mutação. **B77 continua aberto** (fechado em 2026-11-30) — o
link de mensagem agora copia, mas ainda produz um formato que §3.5 não abre, e ali o
conserto não é do renderer.
Atualizado antes em 2026-09-06 (§132). **§132** foi a verificação do relatório
consolidado de auditoria do **frontend e da integração com o núcleo** (união de dois
relatórios, 13 achados). **Treze confirmados**, nenhum refutado — mas dois com o alcance
exagerado: o `split(/\s+/)[0]` que o achado 2 descreve não existe mais no código
(a truncagem por espaço é história), e o achado 11 diz que o convite pendente "só é limpo ao
clicar em Cancelar" quando o que ele de fato sobrevivia era o fechamento da **janela** — o
cancelamento sempre limpou. As **quatro** lacunas de especificação eram reais e fecharam por
emenda.

O tema é um só: **o caminho existia e ninguém o percorria.** `assinarDeepLinks` estava
escrita e nenhum arquivo em produção a chamava, então todo `comunidadep2p://…` com o app
aberto era descartado em silêncio; o ramo de `unreachable` na prévia de convite estava
escrito e era inalcançável, porque a composição recusava em vez de devolver o desfecho; o
`HostExitListener` tinha sido movido para a raiz e continuava **dentro** do guarda de
conexão, que não renderiza os filhos enquanto o núcleo sobe. Treze defeitos corrigidos.
Cinco emendas normativas em `backend-v2.md`: **§3.5** (qual superfície do renderer consome
cada rota de deep link — a tabela que faltava), **§8.7** (advisório é o veredito, não a
unidade: o contador da UI conta code points ou grafemas, nunca UTF-16, e mede o texto
normalizado), **§12.3** (o desfecho 6 é resposta de `inviteResolve`, não recusa dele — e
continua sendo recusa em `redeem`), **§16.1** (o prazo de 30 s é do request, não da pessoa:
sair da espera é sempre possível, e sair não cancela o comando) e **§18.7** (o que cada
campo de `host.exitImpact` conta — `inCallCount` são **pessoas**, deduplicadas, sem o
próprio host —, mais a regra de que leitura ausente não vale zero). O `smoke:deeplink`
ganhou a parte que faltava: preload e bundle reais, o main enviando o link e a pergunta que
importa — mudou alguma coisa do outro lado? Verificado por mutação. **B13 fechou** — ele pedia
exatamente o desfecho `unreachable` no lugar de `E_TIMEOUT`, e a emenda de §12.3 o entrega
dentro do teto: as três rodadas de descoberta somam 24 s, então o núcleo responde antes dos
30 s do IPC-R. Abriu **B77** (fechado em 2026-11-30).
Atualizado antes em 2026-09-06 (§131). **§131** foi a verificação do relatório de
auditoria de **cargos, permissões e moderação** pela interface. Dos 14
achados, **treze confirmados** e **um refutado** — o de exigir confirmação em "Revogar
banimento" e "Remover timeout": `frontend.md` §15 lista as ações que pedem modal, e isenta
nominalmente "remover timeout" como destrutiva **reversível dentro da própria sessão**;
revogar banimento é da mesma família e também não está na lista fechada. Das três lacunas de
especificação, **duas** eram reais (o roster sem os cargos do membro; nenhum caminho para
quem tem `ban_members`/`timeout_members` e não tem `view_audit_log`) e uma era leitura errada
(§6.13 congela rótulo na `ModerationEntry`, que é história; `bans`/`timeouts` são estado
corrente e respondem `UserRef` vivo por decisão declarada) — as três fecharam por emenda.

O tema é um só: **a tela oferecia o que o `fold` já recusa**. Editar o cargo Fundador,
mexer em cargo acima do seu, marcar no cargo base as permissões que R-11 proíbe, conceder
permissão que o autor não tem, mover o cargo base, remover cargo de quem é imune — tudo
clicável, tudo recusado no envio. Treze defeitos corrigidos. Três emendas normativas em
`backend-v2.md`: **§20.3 regras 8 e 9** (a UI não oferece o que hierarquia ou anti-escalada
já recusam, e a pré-checagem é affordance, nunca autorização), **§15.6** (o roster carrega
`roleIds` com todos os cargos ativos do membro; `query.timeouts` ganha o carve-out de
`timeout_members`, simétrico ao de `ban_members` em `query.bans`; e o esclarecimento sobre
rótulo vivo) e **§9.1** (a nota de que `view_audit_log` não é a única porta de leitura de
`bans`/`timeouts`). Quatro em `frontend.md`: 3.1b (a seção de identidade da comunidade é de
`manage_community`), 3.2 (o que o editor de cargos não oferece, item a item), 3.3 (a aba e
cada sub-aba pela permissão da sua consulta; o botão da linha pela de escrita) e §14 (o
"Carregar mais" do log paga o lote seguinte **na fonte**, não revela linhas de um array já
carregado), mais 1.3 (o botão direito no painel de membros abre o menu de contexto que §6
sempre previu "em membro") e D12 (a nota de `L-7` é obrigatória no modal de ban). Um defeito
a mais, encontrado ao verificar o primeiro achado: o roster era lido em um lote de 100 e
parava ali — acima disso, quem ficasse de fora aparecia sem cargo nenhum para os seletores,
que é a mesma cegueira do achado principal por outro caminho. Nenhum item desta lista fechou
nem abriu por causa dela.
Atualizado antes em 2026-09-06 (§130). **§130** foi a verificação do relatório de
auditoria da **mídia de comunidade** pela interface: voz, câmera, tela, Modo
Música e gravação local. Dos 16 achados, treze confirmados, dois com o mecanismo certo e o
alcance exagerado e **um refutado** (o empilhamento de ganho em `mixagem.ts` — o Web Audio
ignora conexões repetidas entre os mesmos extremos). As **seis** lacunas de especificação eram
reais e fecharam por emenda. Treze defeitos corrigidos, e o tema é um só: **esquecer a
referência não fecha o dispositivo** — sair da chamada compartilhando tela deixava o SO
capturando com o áudio do sistema junto, e trocar de canal deixava a luz da câmera acesa
transmitindo para ninguém. Sete emendas normativas: §17.2 (o ciclo de vida da captura local,
em cinco regras; e a troca ao vivo de câmera, simétrica à do microfone), §6.16 (quem escreve
`sharing` no roster — o host, pelo `shareStar`; e `speaking` é sobre o que SAI, não sobre o que
o microfone capta), §17.4 L-12 (o conselho tem um caminho, e ele é `voice.muteParticipant`),
§17.5 (apresentar e parar são serializados entre si; e a fonte de sistema é reaproveitada na
remontagem do grafo). Nenhum item desta lista fechou nem abriu por causa dela.
Atualizado antes em 2026-09-05 (§129). **§129** foi a verificação do relatório de
auditoria da **interface** da conversa direta (`aa1af58` foi o do núcleo dela): dos
14 achados, doze confirmados, um refutado e um com o mecanismo certo e a causa errada. As
**duas** lacunas de especificação eram reais e fecharam por emenda. Doze defeitos corrigidos —
o mais grave sendo bloquear ou esquecer no meio de uma chamada, que deixava a captura acesa no
renderer **e** o escopo do TURN registrado no núcleo, encaminhando a mídia de quem se acabou
de bloquear. Cinco emendas normativas: §31.16.1 (`dm.block` e `dm.forget` implicam
`dm.callLeave`), §31.16.3 (a marca de leitura sai nas queries, e o `AttachmentDto` da DM é o
de §15.6.1 **inteiro**), §15.6.1 (a correlação com `blob.progress` é o `blobIdHex`), §3.5
regra 3 (posicionar inclui navegar) e U-33 (o painel de chamada que sobrevive à navegação, a
fonte do divisor de "Novas mensagens" e a conversa em foco que não acumula não lidas).
**B14 fechou** — a correlação já existia e só não estava escrita. Abriu **B76**, abaixo. A
lista tinha **dois** `B66`; o de *A observar* virou **B75** (fechado em 2026-11-30). **§128** foi a verificação do relatório de
auditoria do shell Electron (main, preload, `utilityProcess`, ponte do renderer): dos 14
achados, sete confirmados como escritos, quatro com o mecanismo certo e a consequência
exagerada, três refutados; das três lacunas de especificação, **uma** era real. Onze defeitos
corrigidos — o mais grave sendo a rede parada **antes** do dreno, que tornava a barreira de
§18.7 impossível de cumprir, e o mais perigoso o loopback do sistema concedido a uma janela
escolhida no portal do Wayland. Cinco emendas normativas: §18.7 (a rede sai depois do dreno),
§17.5 (sob seletor do sistema, o tipo que vale é o **concedido**; e `window` sem `sourceId` é
recusa), §3.3 (`blocked` é terminal, o respawn não atropela o quit, e o encerramento por sinal
externo drena sem passar por U-06), §3.5(2) (o deep link vai ao **renderer**; o caminho pela
IPC-M não tinha consumidor) e §13.6 (o `mode` de `shell.open`, e a allowlist conferida nas duas
fronteiras) — mais a emenda de A13(6) em `adr-v2.md`, que passa a nomear a etapa (2) de §10.8.
**B19 fechou** (a porta IPC-R **é** reentregue na recarga desde §92, e §15.2 agora declara o
mecanismo e o custo). **B73 e B74 nasceram e fecharam na mesma fatia**, por decisão do
operador: §15.3 vence §13.6 sobre `archive` (abrir compactado é permitido, atrás da caixa
nativa — bloquear não removia o risco, mudava-o para "Mostrar na pasta" + duplo clique, que
não tem confirmação nenhuma), e a UI passou a saber o que oferecer por um campo novo do
núcleo (`revealMode`) em vez de uma terceira cópia da tabela de extensões. **`aa1af58`** (sem fatia no sequenciamento) foi a verificação do relatório de
auditoria da conversa direta (`auditoria.md`): oito achados confirmados e
corrigidos — um crítico (escritas concorrentes duplicavam `authorSeq` e invalidavam o próprio
lado para sempre), dois altos, três médios e dois baixos — e sete emendas normativas: §31.10
(o caminho de escrita é serializado por conversa), §31.7.4 (`dm.react{present:false}` nunca é
recusada, **em qualquer alvo**, e o alvo inexistente é `E_NOT_FOUND`), §6.9 (o tombstone apaga
`attachments`/`dm_attachments`, e é o que faz §13.7 regra 2 ser verdade), §31.9 regra 7
(`pending-out` vira `accepted` quando o `dm.hello` do par chega), §31.13 (o handshake que não
fecha **emite**, com `reason:'handshake'`; a validação de 32 bytes do `coreKey` é simétrica),
§31.7.2 (`unknownKinds`/`unknownVersions` no `DmState`) e §31.16.2 (`hasIncoming` e
`dm.partialInterpretation` são do `dmProjector`, por lote). Abriu **B72** (fechado em 2026-11-30). As duas
lacunas de especificação do relatório fecharam por emenda; a terceira já era **B66** (fechado em 2026-11-30).
**`074201f`** (sem fatia no sequenciamento) foi a verificação do relatório de
fase 3 (replicação e presença): sete defeitos corrigidos e quatro emendas
normativas — §14.3 (a recusa de (1) é dita, e (4) cede sob o orçamento de §12.6), §14.5 (o
host é `synced` sem `hello`, os três motivos de `stalled`, e quem decide a causa de
`partial`), §17.6 (`invisible` não publica typing) e §18.4 (o segundo gatilho ganhou
produtor). Fechou `RT-11`, que não tinha produtor nenhum. Abriu **B70** e **B71**, que já fecharam.
**§125** foi a fase 2 do mapeamento de busca
por bugs (fronteira de processo e gestão de segredo): onze defeitos corrigidos e quatro
emendas normativas — §10.8 (sem `flock` não há etapa (2)), §15.3 (o diálogo nomeia a ação e o
token liga-se ao alvo), §15.1(5) (o descarte consome `evSeq`) e §18.6 + §3.2 L-2 (fechar antes
de apagar; modo do cofre persistido, com upgrade automático e downgrade recusado). Dois
códigos entraram no catálogo de §20.2: `E_KEYSTORE_MODE_CHANGED` e `E_CORE_LOCK_UNAVAILABLE`.
Nenhum item desta lista fechou nem abriu por causa dela. **§124** foi a fase 1 (domínio puro
do núcleo): doze defeitos corrigidos, cinco emendas normativas e uma pergunta de produto nova
— **B69**, que fechou em 2026-11-28. **§123 fechou B1, B2 e B4** por evidência
de operador — build empacotada para Windows e Linux, exercitada com outros usuários — e as
fases 3, 7, 8 e 10 passaram a `validada`. O que essa evidência **não** prova (`tc/netem`,
CGNAT real, e a garantia reproduzível do piso de glibc) está escrito em §123.2; os vereditos
dos gates em `poc/` continuam `parcial` e não foram tocados.

A conversa direta é a fase 11 de §29, e ela **fechou** (B54..B62 e B65, em §100..§109);
§110..§115 foram superfície e texto normativo sobre contrato já existente, e fecharam também
**B39**, **B41** e **B68**. As linhas de tudo isso **saíram desta lista** — é a regra abaixo
—, e o histórico está em `sequenciamento-pos-fase-0.md`.

**Como manter.** Item fechado sai daqui e o fechamento é registrado na fatia do
`sequenciamento-pos-fase-0.md` que o fechou. As tabelas "Pendências" até §69 ficam como
histórico; da §72 em diante a lista viva é esta e as fatias não a repetem.

## Como esta lista é dividida

O critério é **o que falta para dar o próximo passo**, não a dificuldade nem o tamanho.

- **Só o operador humano** — o próximo passo exige algo que não está neste repositório nem
  nesta máquina: uma decisão de produto, texto normativo novo, uma credencial, uma máquina
  de outro sistema operacional, uma rede real.
- **O agente pode fazer** — o próximo passo é código, teste ou configuração que já dá para
  escrever **e verificar** aqui.

Duas consequências do critério, e as duas importam na hora de reclassificar:

**Um item atravessa a linha quando o bloqueio muda.** Vários são "o humano decide, o agente
implementa". Enquanto a decisão não existe, o item fica do lado humano — quem está esperando
é quem manda —, e a coluna *O que só o humano tem* diz o que destrava. Depois da decisão ele
muda de lado, e isso é manutenção normal desta lista, não exceção.

**O lado depende da máquina, então confira antes de mover.** O exemplo canônico é o B1 que
fechou em §123: ele ficava do lado do agente porque o Docker desta máquina responde e o piso
de glibc podia ser montado aqui; num ambiente sem Docker o mesmo item seria humano.
Classificar por suposição sobre o ambiente é como esta divisão apodrece.

## Só o operador humano

### Bloqueia release

| # | Item | O que só o humano tem | Referência |
|---|---|---|---|
| B3 | `.exe` sem assinatura de código — SmartScreen alerta | O certificado: compra, identidade jurídica e custódia da chave privada. Nada disso se resolve em repositório | §71.3 |

### Decisão de produto ou texto normativo

Um item vem para cá quando a **spec não responde**: não é implementação parada, e escrever
comportamento sem decisão seria inventá-lo, que é o que `CLAUDE.md` proíbe.

| # | Item | O que só o humano tem | Referência |
|---|---|---|---|
| B91 | **Lista de threads do canal.** O botão "Threads" do cabeçalho do canal ficou inerte desde a primeira versão porque a spec não diz o que a lista mostra (ordem, não lidas, threads arquivadas, filtro). Saiu do cabeçalho em 2026-12-10 (§15: o que não funciona não aparece); as threads continuam abertas pela mensagem-raiz (§9, 2.2) | O conteúdo e a ordem da lista, e se ela é painel direito (como fixados) ou aba | `frontend.md` §9 2.1 cabeçalho, registro em `frontend.md:1734` |
| B92 | **O teto de pedidos recebidos não chega à tela.** Com `P2P_DM_PENDING_MAX` pedidos em `pending-in`, o núcleo recusa o `dm.hello` novo com `E_LIMIT_EXCEEDED` do lado de quem recebe (`service.ts`, §31.9 regra 4), e nenhum evento de §31.16.2 nem campo de `query.dmConversations` diz isso à UI. `deltas-ux-v2.md` U-33 exige que a seção de pedidos o mostre. A faixa que havia acendia com outro teto (o de conversas, §31.18) e saiu em 2026-12-10 | A forma do sinal: um evento novo em §31.16.2 (com ou sem a chave recusada, que é dado de quem não aceitei) ou um campo no resultado da consulta, e se ele zera ao abrir vaga | `deltas-ux-v2.md` U-33 (emenda de 2026-12-10, "Os dois tetos"), `backend-v2.md` §31.9 regra 4 |
| B93 | **Arrastar ou colar arquivo no composer não anexa.** O caminho do anexo só nasce no diálogo do sistema aberto pelo main, que emite o ticket ao núcleo (ADR A15, `backend-v2.md` §13.2); o renderer nunca vê nem envia caminho. Um arquivo solto ou colado chega ao renderer como `File` — sem caminho, ou com caminho que só o preload obtém (`webUtils.getPathForFile`) —, e a imagem colada nem tem arquivo. Hoje soltar arquivo na janela não faz nada | Se o preload pode pedir ao main um ticket para o arquivo solto (e como isso preserva a garantia de A15 contra renderer comprometido), e um `blob.stage` de bytes para a imagem colada | ADR A15, `frontend.md` §9 2.1 (emenda de 2026-12-10, item 5) |
| B98 | **Comunidade sem host único.** Com o host fora, a comunidade para (L-31), e a sucessão saiu em 2026-12-25. O plano está escrito, e o protótipo (fase 0) foi feito no mesmo dia: a ideia funciona, com ressalvas. As defesas contra app modificado estão feitas e ensaiadas. **2026-12-26:** uma peça de ordem nossa, no lugar do Autobase, passou nos mesmos ensaios e é a recomendada (seção 7.1 do plano) | Aprovar a especificação; dois ou três computadores em casas diferentes, por alguns dias, para testar o app com a peça própria; alguém que a releia antes de qualquer lançamento | `construcao-da-versao-sem-host.md`, `plano-comunidade-sem-host-unico.md`, `poc/poc-15-g15/REPORT.md`, `poc/poc-16-ordem-propria/REPORT.md`, `backend-v2.md` §18.8 |

### Máquina, rede ou sessão que não existe aqui

| # | Item | O que só o humano tem | Referência |
|---|---|---|---|
| B17 | Host de longa duração deixou de receber conexões (3h22 no smoke; voltou ao reiniciar). §97 eliminou os acumuladores concretos encontrados (`#observados` sem poda, `unsub` IPC-R que matava assinatura viva) e ligou os knobs `P2P_TURN_*` ignorados — o sintoma continua exigindo a observação de longa duração | Duas máquinas na DHT pública por horas. Não é observação que caiba num teste desta máquina | §63.4, §97.4 |
| B90 | **Foto de perfil e cores livres — verificação em duas máquinas.** Implementado em 2026-12-08 (U-36, `backend-v2.md` §6.4.2): cor livre de avatar e de cargo e foto de perfil no log, por extensão de layout, com testes de fio, `fold`, núcleo e tela. Falta o ponta a ponta manual: duas instalações numa comunidade e numa conversa direta, trocar foto, cor livre e cor de cargo, conferir nos dois lados, desligar o dono da foto e ver que ela continua aparecendo. E ver como binário anterior (1.3.0) desenha a cor curada mais próxima. O resumo da conta (§3.6, `account.identity`) não leva a foto: a lista de contas mostra só a cor. **2026-12-24:** a imagem da comunidade (U-37) segue o mesmo caminho e entra na mesma conferência: trocar e remover com um membro na outra ponta, e ver o binário 1.7.0 continuar nas iniciais | Duas máquinas (ou duas contas em máquinas distintas) numa rede real, e um binário 1.3.0 ao lado | `backend-v2.md` §6.4.2, `deltas-ux-v2.md` U-36 |

## O agente pode fazer

### Bloqueia release

**Vazio.** B1 e B2 fecharam em §123, por decisão do operador sobre a build que rodou nos
dois alvos com usuários reais. **O repositório continua sem `build/Dockerfile` e
`build/build-addons.sh`** (o filtro de prebuilds fora da matriz existe desde `ecb7ae3`, em
`app/electron-builder.json`) — a
garantia reproduzível do piso de glibc 2.31 (A16) não existe aqui, e §123.2 item 3 registra
por quê isso foi aceito. Se aparecer usuário numa distribuição mais antiga, o item volta com
o mesmo texto.

### Caminho do produto, em ordem

| # | Item | Referência |
|---|---|---|
| B97 | **`category.delete` com `moveChannelsTo` inverte os canais no destino.** O `fold` move cada canal sem dica, então eles vão para o topo da categoria de destino em ordem inversa. Corrigir muda o desfecho de um `kind` existente e precisa da regra de §7.4 para isso; achado em 2026-12-11 | `core/src/l1/fold/apply.ts` (`category.delete`), `backend-v2.md` §7.4 |

O B83 (várias contas no mesmo computador, e as telas de backup e restauração de U-01) fechou
no código em 2026-12-08, §137; a verificação à mão no app real fica com o operador (§137.5).

**B76** fechou no código em `9d69a78`: `DmMessageRow` ganhou a barra de ações (responder,
editar, apagar, reagir) e o composer envia o `replyToId`.

A fase 11 (a conversa direta, §31) fechou em §100..§109, e o que veio depois — §110..§115 —
foi trabalho de superfície e de texto normativo sobre contrato já existente, sem abrir fase
nova. **B76** era o que sobrou dela na tela; foi §129 que o encontrou.

O que a conversa direta ainda deve **não é código de fase**: **B66** e **B67**, os dois de texto
normativo, fecharam (B67 por emenda em 2026-11-28, B66 em 2026-11-30). A medida em
rede real que a mídia de DM acrescentou saiu da lista com **B4** em §123 — o caminho relayado
da chamada de DM continua sem sair de loopback, e isso está declarado em §123.2 em vez de aqui. **B63** (navegação e
mudo por conversa) fechou em §121; **B64** (deep link de pessoa) fechou em §118.

O histórico de como se chegou aqui está em `sequenciamento-pos-fase-0.md` §100..§123, que é
onde ele deve estar: esta lista diz o **estado**, e o sequenciamento diz o **caminho**.

### Bloqueado por medida

Nem humano nem agente: é implementável aqui, e a **justificativa** é hipótese que ninguém
mediu. Implementar antes da medida é pagar o custo sem saber se há ganho.

| # | Item | O que destrava | Referência |
|---|---|---|---|
| B46 | **Teto de conexões do host.** O escalonador de §14.2 (`allocateForCommunities`) é código sem chamador, e o `maxPeers` que o backend de hyperswarm aceita era omitido — e omitido não era "sem teto": o hyperswarm aplicava 64 conexões de saída **divididas** pelo número de pares explícitos (cada conversa direta conta, mesmo offline), e um membro com quatro conversas parava em 16 e não alcançava mais o host de uma comunidade nova. Desde 2026-12-08 o backend passa `Infinity`: sem teto de verdade, que é o estado que esta linha já descrevia, até a medida decidir o número. As três variáveis dele (`P2P_SWARM_MAX_CONNECTIONS`, `P2P_HOST_MAX_PEERS`, `P2P_BG_ROTATION_MS`) já são lidas e chegam ao swarm desde o B82, declaradas sem efeito até aqui — conexões sem teto num host de longa duração é o candidato estrutural de B17. O número é política de capacidade sem medida nenhuma | A medida em máquina real (quantas conexões o host sustenta com o gasto de memória/CPU medido); depois dela, o valor e onde a política mora | §97.4, §14.2, `poc/poc-03-runtime/REPORT.md` |
| B9 | Residência `light` efetiva no projector. Exige um `MessageLookup` injetado no `fold` — que hoje não existe — e mexe na assinatura do módulo mais puro e mais testado do sistema, com o teste de determinismo de §28.4 no caminho | A medida de G9. §8.1 estima 24 MiB por 200 mil mensagens e marca "a medir em G9"; nada mais no caminho depende disto | §8.1, §57.3 |


## Fora do v1

Nem uma coisa nem outra: ninguém executa enquanto o escopo não voltar a se abrir.

| # | Item | Referência |
|---|---|---|
| B24 | Árvore de multicast — especificada e adiada | `adr-v2.md` A20, `backend-v2.md` §17.8 |
| B94 | **Canal privado de verdade.** "Ver canal" não existe porque o log é um só e sem cifra (`T-44`); um canal privado precisa de núcleo e chave próprios, distribuídos só a quem pode ler, como a DM e o compartilhamento de tela. Pedido em 2026-12-11, fora desta entrega por decisão do operador | `adr-v2.md` A32, `backend-v2.md` §9.6 |
| B95 | **Sobrescrita de permissão por pessoa.** A terceira etapa do cálculo do Discord (a do membro, depois das de cargo). Fora desta entrega por decisão do operador (2026-12-11) | `adr-v2.md` A32, `backend-v2.md` §9.6 |
| B30 | Relay voluntário como caminho de mídia. A parte de protocolo existe (kinds 60/61, consentimento, `relay.*`); o caso que ele cobriria, o host que não serve a quem precisa, é coberto pelo relay do túnel (B52, fechado em 2026-12-06). Sobra tirar carga do upload de quem hospeda, que é capacidade | `backend-v2.md` §17.7 (emenda de 2026-12-06), `adr-v2.md` A21, U-13 |

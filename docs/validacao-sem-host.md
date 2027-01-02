# Validação do Uniduni sem host único

O objetivo é que os participantes continuem conversando quando quem criou a comunidade fecha o app.
Esta versão já reúne mensagens, arquivos, chamadas e compartilhamento no mesmo produto.

## Salas privadas e contatos

As versões `1.9.0` e `1.9.1` usam a versão 2 das regras de ordenação. Uma comunidade
precisa dos participantes na mesma versão dessas regras para sincronizar os registros.
O limite de dez pessoas vale para a sala inteira, mesmo com vários convites. O
primeiro participante ocupa uma vaga. A transferência de liderança troca a
autoridade de moderação e a permissão de emitir convites em uma única operação.

Com núcleo, app e interface compilados, execute `npm --prefix app run ensaio -- contatos`.
O ensaio usa três perfis descartáveis do Electron em redes simuladas. Ele verifica
entrada por convite, anexo sem legenda, reação, chamada recebida fora da sala,
dispensa individual do toque, áudio nos dois sentidos e restrições independentes.
Também cobre transferência, expulsão, arrastar para uma categoria, favorito,
destaque e a entrega nos dois sentidos depois de bloquear, esquecer e desbloquear.
Os testes em `core/test/fold-rules.test.ts` verificam a recusa da 11ª pessoa e
a liberação da vaga ao sair. Os testes em `core/test/pessoas/conversas.test.ts`
cobrem a recuperação de bloqueios deixados por versões antigas após reiniciar.

## Como a comunidade funciona

Cada participante escreve em um registro próprio. Ao se reconectarem, os membros trocam os trechos que
faltam. O núcleo calcula uma ordem comum e atualiza a cópia local da comunidade. A leitura e a escrita
local continuam possíveis enquanto faltam confirmações. Algo que ainda existe em uma só máquina
pode ser perdido se ela desaparecer antes de enviar sua cópia.

O grupo escolhe automaticamente os guardiões. A maioria deles confirma trechos do histórico.
Em um grupo pequeno pode haver apenas um guardião. Sem a maioria, o histórico novo fica provisório.
Se a ausência se prolongar, as regras preveem um recomeço após sete dias. Uma ação provisória pode
mudar de posição ou perder efeito, por exemplo, se uma mudança de permissão passar a valer antes dela.

**Convites em grupos pequenos.** Quem tem um link válido pode entrar sem aprovação manual.
Se várias contas falsas entrarem, elas podem chegar à maioria dos guardiões e atrasar confirmações.
Para convidar uma pessoa, selecione **1 uso** e mande o link em particular. A primeira pessoa
a entrar consome o convite. Revogar um link impede entradas futuras por ele. Se alguém
indesejado já entrou, confira a lista de membros e use as ações de moderação.

| O que verificar | Onde procurar |
|---|---|
| Ordem, troca de guardiões e regras de confirmação | `core/src/l1/ordem` e `core/src/l2/consenso` |
| Permissões, estado e reconstrução do banco local | `core/src/l1/fold`, `permissions` e `projector` |
| Escrita, descoberta e troca de registros | `core/src/l2/escrita`, `core/src/l0/swarm` e `core/src/composition` |
| Leitura e mensagens atrasadas | `core/src/composition/unread.ts`, `frontend/src/live` e `frontend/src/features/mensagens` |
| Arquivos já baixados e cópia da conta | `core/src/l2/blobs`, `core/test/cache-de-anexos.test.ts` e `core/test/pessoas/copia.test.ts` |
| Voz, vídeo, compartilhamento e karaokê | `core/src/l2/sala`, `core/src/l2/viva`, `frontend/src/live` e `app/scripts/ensaio-*.mjs` |

As 39 suítes e os três auxiliares retirados do núcleo estão preservados no commit `0993b83`.
Eles dependiam de serviços da versão com host único. A correspondência com os casos antigos é
parcial. Para investigar uma regressão, comece pelo comportamento que ainda se espera do produto.

| Comportamento | Testes em `core/test/pessoas/` | Verificação complementar |
|---|---|---|
| Entrar enquanto o criador está offline, esgotar ou revogar um convite | `entrar.test.ts`, `vida.test.ts` | Roteiro `comunidade` e critério 3 da ordem |
| Recuperar envios depois de uma queda e evitar duplicatas | `mensagens.test.ts`, `vida.test.ts` | Critérios 2 e 11, roteiro `vida` |
| Conciliar históricos de cópias da conta | `copia.test.ts` | Critérios 8 e 12 |
| Obter um anexo com o remetente offline e retomar downloads | `arquivos.test.ts`, `copia.test.ts` | `core/test/cache-de-anexos.test.ts` e roteiro `vida` |
| Revogar acesso, sair e retornar com outro convite | `moderar.test.ts`, `sair.test.ts` | Roteiro `comunidade` |
| Manter voz, tela e fila com mudança de participantes | `voz.test.ts` | Roteiros `voz`, `rede` e `karaoke` |

Ao alterar as regras, reveja `VERSAO_DAS_REGRAS` e o teste `core/test/l1/ordem/versao.test.ts`.
Se a mesma entrada passar a produzir outro resultado, os participantes precisam distinguir as versões.

## Preparar e testar os três pacotes

Execute os comandos na raiz do projeto após instalar as dependências de cada pacote conforme o
[guia de contribuição](../CONTRIBUTING.md). Os ensaios em TypeScript usam a execução direta pelo
Node. O ambiente de validação local usa Node 26.15.1 no Linux x64. Os testes de rede precisam
criar processos e abrir conexões locais. Os ensaios usam diretórios temporários com espaço para
várias contas, bancos e cópias do app.

```bash
npm --prefix core run typecheck
npm --prefix core test
npm --prefix frontend run build
npm --prefix frontend run lint
npm --prefix frontend test
npm --prefix app run build
npm --prefix app run typecheck
npm --prefix app run test:captura
npm --prefix app run test:janela
npm --prefix app run test:store
```

O teste do núcleo recompila o projeto e verifica as dependências entre camadas.
Recompile os pacotes alterados antes de executar o laboratório ou gerar o AppImage.

## Ensaios no app

O laboratório usa espaços de rede, montagem e processos do Linux, com `unshare`, `ip`, `tc`, `nft`,
`mount` e `umount`. Ele abre instâncias do Electron com perfis descartáveis e uma rede local de
descoberta. Cada casa simulada tem seu próprio roteador. O microfone, a câmera e as escolhas de
tela são controlados pelo roteiro. O ensaio de rede usa um sinal de fala sintética reproduzível.

```bash
npm --prefix app run ensaio
npm --prefix app run ensaio -- rede vida
```

O primeiro comando executa os nove roteiros, dois de cada vez. O segundo repete apenas dois.

| Roteiro | Verificações |
|---|---|
| `comunidade` | Convites, mensagens, edição, reações, arquivos, busca e moderação |
| `contatos` | Salas privadas, liderança, chamadas, categorias, favoritos, bloqueio e desbloqueio |
| `direta` | Pedidos, prévia limitada, mensagens atrasadas, imagem colada com legenda, anexos, chamadas, queda do núcleo e bloqueio |
| `voz` | Entrada simultânea, retorno à comunidade da chamada a partir de uma conversa direta ou de outra comunidade, rascunho e leitura ao recolher, áudio, câmera, tela sob demanda, saída e troca de sala |
| `distribuicao` | [Upload de tela](distribuicao-de-tela.md), reprodução, colaboração voluntária, sigilo e retorno ao envio direto |
| `karaoke` | Fila, uso do microfone, fim da vez, moderação e saída de quem conduz |
| `recursos` | Notas locais, Ctrl+V, anexos sem legenda, mídia na conversa, cópias e visibilidade, reverb, privacidade e moderação por arraste |
| `vida` | Reabertura, uso em repouso, quedas de processo, disco cheio, backup e cópia offline com anexo |
| `rede` | Roteadores, perda de pacotes, atraso, mudança de rede e disputa por banda entre voz, câmera e tela |

Se um roteiro falhar, confira a pasta de registros e capturas indicada no fim da saída.
`LAB_PASTA` define onde criá-la. `LAB_GUARDA=1` preserva também os perfis de teste.
Esses diretórios podem conter dados das identidades descartáveis.

O ensaio de voz sob perda mede a proporção de amostras reconstruídas pelo receptor nas duas direções,
durante 15 segundos. Ausência de áudio reprova. Com 5% de perda de pacotes e 60 ms de atraso o
limite é 6% de amostras reconstruídas. Com 12% de perda o limite é 12%. Ouvir pessoas reais
continua necessário para avaliar inteligibilidade, eco e ruídos dos equipamentos.

### Integração com o sistema

Além dos oito roteiros, o app contém testes específicos para a integração com o desktop.
Execute os que precisam de janelas em um display de teste. Em especial, `smoke:clipboard`
escreve na área de transferência do display em que roda.

| Comando a partir de `app/` | Ambiente e finalidade |
|---|---|
| `npm run smoke:cofre` | Linux com `gnome-keyring-daemon` e D-Bus. Verifica a criação, a migração e a reabertura com o chaveiro indisponível e depois restaurado. Usa um barramento privado. |
| `npm run smoke:portal` | Linux com Sway, WLR, XDG Desktop Portal, PipeWire, WirePlumber e `pipewire-pulse` para áudio. O teste aponta a segunda tela, verifica o vídeo recebido, escolhe uma janela e cancela outro pedido. |
| `npm run smoke:captura`, `npm run smoke:tela` | Uma sessão X11 com gerenciador de janelas permite enumerar e selecionar uma janela. O segundo teste interrompe e reinicia a transmissão. |
| `npm run smoke:contas`, `npm run smoke:token`, `npm run smoke:deeplink` | Testam a troca de conta, as confirmações e a abertura de links pelo processo principal. |
| `npm run smoke:clipboard`, `npm run smoke:rede`, `npm run smoke:atualizacao` | Testam as permissões da área de transferência, a configuração de rede e os eventos do atualizador. |

Confira se algum cenário ficou sem medição, mesmo quando o comando termina com sucesso.
No teste do portal, a tela de origem permanece parada até o sistema conceder a captura. Um canto da
imagem então começa a mudar para que o compositor virtual produza quadros. A verificação do som
conta as trilhas concedidas. Ela não mede a qualidade sonora de um equipamento físico.

## Ordenação, reconstrução e desempenho

Na pasta `core`, execute cada comando separadamente.

```bash
cd core
PERFIL=rapido node ensaios/run-all.ts
node ensaios/run-all.ts
BANCO=1 G15_AVISO_MS=200 node ensaios/c1-determinismo.ts "$(mktemp -d)/rodadas" 821641 100 400
node ensaios/abertura.ts 100000
```

- O perfil rápido imprime um resumo e preserva o último relatório completo.
- A execução completa grava `core/ensaios/out/gate/gate.json`. Confira o código de saída, a data
  e as listas `problemas` e `alertas`. Os alertas destacam os piores resultados da simulação
  com a regra atual sem moderadores. Uma rodada pode seguir a regra e ainda terminar sem
  guardiões suficientes. Confira os números de cada critério antes de comparar o desempenho.
  Ela cobre divergências, quedas de processo, permissões, volume, guardiões, abuso, reconexão e
  cópias concorrentes da mesma conta.
- O terceiro comando repete cem sequências a partir da semente 821641 com projeção em SQLite.
  Ele compara cada banco com a reconstrução do histórico. Use sempre uma pasta nova e descartável.
  O roteiro limpa o diretório recebido no início de cada execução.
- O último mede desde a reabertura do núcleo local até a leitura da página final, com meta de
  três segundos para 100 mil mensagens. Também confere uma busca pela primeira mensagem e
  o envio de outra. O tempo de partida do Electron e a sincronização pela internet ficam fora dessa medição.

## Conferir o pacote Linux

```bash
npm --prefix app run dist:linux
npm --prefix app run smoke:pacote-linux
```

O pacote sai em `app/release`. O teste extrai o AppImage e executa o `AppRun` sem o gancho do
laboratório. Ele cria uma identidade temporária, aceita o aviso de ausência de cofre nesse perfil,
cria uma comunidade, escreve, fecha e confere a mensagem depois de reabrir. A montagem via FUSE,
a associação de links pelo desktop e o chaveiro de uma sessão real precisam de verificação separada.

## Como verificar o foco e o áudio

Os roteiros `comunidade` e `direta` conferem o foco da caixa de texto. Em `comunidade`,
o ensaio tira o foco, digita a primeira letra pelo teclado e envia pelo botão. Também
escreve na thread sem clicar no campo antes.

Em `voz` e `direta`, o laboratório mede o nível da tela no vídeo de quem recebe. Compara
o envio a 50% com o envio original e verifica reforço local a 200%, silêncio e retorno a
100%, sem alterar os controles das vozes. Em `voz` e `karaoke`, identifica o tom de 660 Hz
na outra ponta e verifica três amostras em cada nível. O sinal vem de um gerador de teste.
Para conferir também o que o Linux entrega na captura, rode `npm --prefix app run smoke:portal`.
O roteiro confere o estado do cancelamento de eco, da supressão de ruído e do ganho automático.
Com `pipewire-pulse`, `pactl` e `paplay`, ele injeta um tom de 1 kHz em uma saída virtual
do servidor de teste. No Modo Música e na tela inteira, verifica se o ganho automático
está desligado e compara o nível capturado com o recebido por WebRTC. A referência
na origem é 0,0884 RMS.

Para testar com duas máquinas, abra a mesma revisão nos dois lados e use fones. Comece em
100% com o volume geral baixo. Ajuste o som enviado e depois o controle local do espectador.
Confirme que desligar a música devolve o microfone ao estado anterior e que, ao parar o
compartilhamento, o indicador de captura do sistema desaparece.

## Anexos e colagem em 29/12/2026

Na compilação `1.8.0-anexos`, a interface e o núcleo passaram em 2.492 e 1.247 testes,
respectivamente. A interface cobre o canal, a thread e a conversa direta. Inclui a remoção
da miniatura, o cancelamento enquanto a imagem é preparada, a recusa de imagens inválidas
e grandes, a colagem de células e a permissão de anexar. O teste do núcleo compara os bytes
da imagem recebida com os da original.

Para testar entre perfis temporários, use `npm --prefix app run ensaio -- recursos direta comunidade`.
O roteiro `recursos` copia uma imagem para a área de transferência isolada do Chromium e usa
`Ctrl+V` com e sem o cursor no campo. Depois de receber a imagem, o outro perfil abre a prévia
e baixa um PDF enviado pelo clipe sem legenda. O roteiro `direta` testa a colagem com legenda.

O AppImage abriu em um perfil descartável, enviou uma imagem sem legenda e voltou a exibi-la
depois de reiniciar. Para repetir, use
`npm --prefix app run smoke:pacote-linux -- release/anexos/Uniduni-1.8.0-anexos-linux-x86_64.AppImage`.

Os três roteiros passaram na mesma execução. Os pacotes estão em `app/release/anexos`.
Nessa pasta, execute `sha256sum -c SHA256SUMS` para conferir as cópias. O portátil Windows x64
passou na verificação dos arquivos e contém o mesmo `app.asar` instalado no Linux. Esta versão
do portátil não foi assinada nem executada em Windows nativo.

## Recursos locais, mídia e voz em 29/12/2026

O [guia de uso](recursos-locais-e-voz.md) descreve as opções e os limites da compilação
`1.8.0-recursos`. Para repetir apenas o roteiro novo, use `npm --prefix app run ensaio -- recursos`.

O teste abre dois perfis, grava e edita uma nota, navega para outra tela e reabre a nota.
O primeiro perfil envia um PNG sem legenda. O segundo precisa clicar para visualizar, configura
o recebimento automático de vídeos e confere se um WebM chega com controles e em pausa.
O teste também oculta o histórico, verifica a chegada de uma nova mensagem e confere a marca
de preservação de um anexo após reabrir as configurações.

Na chamada, o perfil com permissão para compartilhar alterna entre os três destinos do reverb.
O teste verifica o menu da fundadora com a outra pessoa em silêncio, arrasta essa pessoa entre
salas e confere o microfone fechado no destino. Por fim, desconecta da voz com confirmação.
O ensaio do núcleo em `core/test/pessoas/voz.test.ts` também tenta reativar o microfone pela
interface de comandos e exige a recusa.

| Verificação da compilação `1.8.0-recursos` | Resultado |
|---|---|
| Núcleo | 1.246 testes aprovados, incluindo permissões nas duas pontas, integridade da prévia e retenção por tipo e por item. |
| Interface | 2.475 testes aprovados em 221 arquivos. Compilação e análise estática aprovadas. |
| Laboratório | Os sete roteiros passaram na mesma execução, incluindo os ensaios de rede, reinício e troca de conta. |
| Pacote Linux | O AppImage criou uma conta temporária e recuperou a mensagem e a nota fixada após reiniciar. |
| Portátil Windows x64 | Integridade dos arquivos verificada. No Wine, o portátil abriu a janela, carregou os sete módulos nativos e executou uma consulta SQLite em memória. O ensaio em Windows nativo continua pendente. |

Os pacotes locais estão em `app/release/recursos`. Para conferir os arquivos, rode
`sha256sum -c SHA256SUMS` nessa pasta. O núcleo e a interface em `app.asar` são idênticos
nos dois pacotes. Os módulos nativos são específicos de cada sistema.

## Resultados locais de 28/12/2026

Uniduni 1.8.0 para Linux x64, com as mudanças locais posteriores ao commit `0993b83`.
O código do núcleo e da interface foi compilado antes do empacotamento.

| Verificação | Resultado |
|---|---|
| Núcleo | 1.243 testes aprovados, nenhuma omissão ou cancelamento. Verificação de tipos e de camadas aprovada. |
| Interface | 2.453 testes aprovados em 219 arquivos. Compilação e análise estática aprovadas. |
| Electron | Compilação, verificação de tipos e testes de captura e da loja aprovados. |
| Laboratório | Os seis roteiros passaram na mesma execução. O de vida inclui a mudança do computador usado para escrever, a cópia da conta e a abertura de um anexo sem acesso à pasta original. |
| Integração no Linux | Passaram as oito verificações em X11 virtual, o portal em Wayland com duas telas virtuais e o chaveiro privado do GNOME. |
| Reconstrução em SQLite | Nas 100 sequências iniciadas na semente 821641, foram 2.669 ações e 61.651 reinterpretações. Nenhuma divergência detectada. |
| Histórico com 100 mil mensagens | O núcleo reabriu a conta e leu a última página em 880 ms, dentro da meta de 3 s. A busca encontrou a primeira mensagem e um novo envio ficou visível em 76 ms. |
| AppImage extraído | Criação de conta e comunidade, envio de mensagem, saída, reabertura e leitura aprovados. |

O SHA-256 de `Uniduni-1.8.0-linux-x86_64.AppImage` nesta execução foi
`ad87b2669a6c3ab952aee6a1a8fd1af889e4b5e0dd28e660776823fd21e72cc5`.

### Recursos e chamadas

Em repouso, as duas instâncias do laboratório usaram 138 e 146 MB de memória, 2% e 0% de um
processador e 0,3 KB/s de rede por instância. São amostras locais, sujeitas à carga da máquina.
Com fala sintética, a fração de áudio que cada receptor precisou reconstruir ficou dentro dos
limites do ensaio.

| Rede simulada | Primeiro receptor | Segundo receptor | Limite por receptor |
|---|---:|---:|---:|
| Perda de 5% e atraso de 60 ms | 0,9% | 0,7% | 6% |
| Perda de 12% | 2,8% | 3,4% | 12% |
| Atraso de 300 ms | 0,0% | 0,0% | 4% |

### Ordem e continuidade

A execução completa dos 12 critérios terminou com a lista de falhas vazia e dois alertas de
simulação. O relatório local está em `core/ensaios/out/gate/gate.json`. Cada medição abaixo
corresponde a um ensaio diferente.

| Ensaio | Resultado |
|---|---|
| Ordem comum | 1.008 rodadas, 26.875 ações e 628.407 reinterpretações sem divergência detectada. |
| Quedas de processo | 337 interrupções e 33.287 gravações verificadas, sem perda ou repetição observada. |
| Duas versões de um registro | 300 rodadas e 72 repetições de casos que já tinham falhado. |
| Contas falsas e recomeço | 536 rodadas em 16 cenários de protocolo. |
| Mesma conta em dois computadores | 144 rodadas com 220 reaberturas. As 9.418 mensagens aceitas chegaram sem perda ou repetição nos demais participantes. |

**Limites da escolha automática de guardiões.** O critério 6 simula 30 dias de presença e
abandono, com 2.000 rodadas por combinação. Os dois alertas abaixo correspondem aos piores
resultados da regra atual sem moderadores. Nesses cenários, o criador deixa o grupo após cinco
dias. As porcentagens dependem dos perfis simulados e não estimam a frequência em uso real.

- No grupo inicial de quatro pessoas que admitiu 20 contas falsas sempre conectadas, essas
  contas chegaram à maioria dos guardiões em **27,3%** das rodadas. Isso permite interferir
  na confirmação da ordem. Um convite de um uso limita quantas contas entram pelo mesmo link.
- No grupo de 50 pessoas sem contas falsas, **8%** das rodadas terminaram sem maioria de
  guardiões ativos, embora restassem pelo menos duas pessoas. Nesse estado ainda é possível
  escrever, mas as novas ações ficam provisórias.

O [estudo dos dois alertas](estudo-guardioes.md) acompanha os grupos por mais 30 dias simulados,
compara alternativas para escolher substitutos e explica por que os resultados variam com o
tamanho do grupo. As alternativas foram avaliadas em um ensaio separado.

### Regressões observadas

- Com a conta aberta em duas máquinas, a primeira troca de computador podia ser confirmada e
  substituída antes de a cópia conferir o resultado. Ela então pedia a escrita de volta sozinha.
  O teste reproduziu o defeito antes da correção e passou dez vezes seguidas depois. O cenário
  também passou no Electron.
- Em uma execução, o teste de remoção de membro offline atingiu o prazo de 15 segundos enquanto
  aguardava a confirmação da entrada. O teste passou nas cinco repetições isoladas e na bateria
  completa seguinte, com o mesmo prazo. A causa dessa demora ficou em aberto.

## Teste entre casas e sistemas

Use máquinas com a mesma versão, perfis novos e dados descartáveis. Para preservar perfis existentes,
use usuários de teste do sistema operacional. Combine um horário com três pessoas em pelo menos
duas redes independentes, incluindo Windows e Linux quando os pacotes estiverem disponíveis.

1. Ana cria a comunidade e convida Bia e Caio. Confirmem que os três leem a mesma mensagem
   e conseguem baixar um arquivo. Guardem uma cópia local antes de desligar a máquina da Ana.
2. Ana fecha o app. Bia e Caio trocam mensagens, respondem, reagem, enviam um novo arquivo
   e fazem uma chamada. Verifiquem o áudio nas duas direções, a câmera e duas apresentações
   de tela seguidas, incluindo a escolha de uma única janela.
3. Desconectem uma pessoa e escrevam nos dois lados. Ao reconectar, confiram ordem, mensagens
   atrasadas e contagem de não lidas. Quando Ana voltar, confiram a busca e os arquivos nos três perfis.
4. Testem convites revogados, bloqueio e remoção de permissão. Verifiquem o resultado depois da
   sincronização. Fechem e reabram cada app. Repitam a chamada após trocar de rede.
5. Restaurem um backup de teste em um perfil novo, com a instalação de origem fechada.
   Confiram a identidade e o que volta ao conectar aos outros participantes. O backup de identidade
   não substitui uma cópia dos arquivos da conta.

Registrem versão, sistema, tipo de conexão, horário, etapas e resultado. Antes de compartilhar
registros, retirem dados pessoais, links de convite, endereços de rede e conteúdo de conversas.

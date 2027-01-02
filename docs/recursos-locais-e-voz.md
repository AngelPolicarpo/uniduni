# Recursos do Uniduni para Linux e Windows

Antes de atualizar uma instalação com comunidades hospedadas por um único computador,
leia as [instruções sobre o novo formato](notas-de-versao/v1.9.0.md).

## Janela e bandeja do sistema

Clique na **seta para baixo** ao lado de minimizar
para enviar o Uniduni à bandeja. As chamadas continuam, inclusive o microfone,
a câmera e a sua transmissão se estiverem ligados. Em **Só enquanto assisto**,
o Uniduni suspende o repasse de telas de outras pessoas enquanto estiver oculto.

Para voltar, clique no ícone da bandeja, escolha **Abrir Uniduni** no menu
do ícone ou use o atalho do aplicativo. Para encerrar, escolha **Sair do Uniduni**.
Se a bandeja estiver indisponível, o app oferece a opção de minimizar.

Por padrão, o **X** encerra o aplicativo. Para mudar isso neste computador,
ative **Configurações → Aparência → Janela → Manter na bandeja ao fechar**.
O botão de minimizar continua funcionando normalmente.

No Windows, com o encaixe de janelas ativado, use **Win + ←** ou **Win + →**
para posicionar o Uniduni em uma das metades da tela. A barra usa os
[controles nativos do Windows](https://www.electronjs.org/docs/latest/tutorial/custom-title-bar).
O tamanho mínimo de 420 × 300 permite acomodar a janela em
[zonas de encaixe menores](https://learn.microsoft.com/en-us/windows/apps/desktop/modernize/ui/apply-snap-layout-menu).

## Conversas e favoritos

No alto da barra lateral, o primeiro ícone abre **Conversas**. O segundo, uma estrela,
mostra apenas os **Favoritos**. Clique com o botão direito no contato ou abra **⋯** para
favoritar, remover dos favoritos, fixar ou escolher **Destaque**. A faixa do favorito
acompanha a cor do perfil com 90% de opacidade. Uma cor personalizada também funciona
para quem está fora dos favoritos. **Usar padrão** remove a cor personalizada.

Em **Conversas → + → Nova categoria**, dê um nome ao grupo. Arraste contatos ou
use **Mover para categoria** no menu. Cada categoria aceita uma sala e vários
contatos. Os nomes das categorias ficam em ordem alfabética. A sala fixada vem
primeiro, seguida dos contatos fixados em ordem alfabética. As demais conversas
seguem a última mensagem ou chamada atendida. Excluir uma categoria devolve os
itens à lista geral. Essa organização fica salva por conta no dispositivo.

O ícone de bloqueio ao lado do título **Conversas** abre **Contatos bloqueados**.
É possível desbloquear ali ou no menu da conversa. **Esquecer conversa** apaga a
cópia local das mensagens e dos arquivos. Se você bloqueou a pessoa, o bloqueio
continua valendo, inclusive depois de reiniciar. O bloqueio se aplica ao contato
direto. As salas e comunidades em comum têm moderação própria.

Para voltar à chamada a partir de uma conversa direta ou de outra comunidade,
clique no nome do canal de voz acima do seu perfil. Em uma janela estreita,
use a barra inferior. O Uniduni abre a comunidade da chamada e destaca o canal
de voz na lista, junto aos participantes.

Clique em **Recolher chamada** para retomar o chat anterior com o rascunho
intacto. Se preferir, escolha outro canal ou conversa. As mensagens recebidas
enquanto a chamada cobre o chat ficam como não lidas.

## Salas privadas

Use a versão **1.9.1** em todos os computadores para aproveitar a distribuição de tela.

1. Em **Conversas → + → Criar sala privada**, digite um nome, copie o link e
   abra a sala. Cada sala comporta **10 pessoas**, incluindo quem criou.
   Quem tiver o convite válido poderá entrar e ler o histórico da sala.
2. Quem recebe escolhe **Conversas → + → Entrar com convite** e cola o link ou
   código. A prévia informa o nome da sala, a ocupação e quem fez o convite.
3. O botão **Ligar** avisa quem está online e disponível. **Parar de tocar**
   dispensa o aviso só para você. Enquanto a chamada estiver ativa, use **Entrar**
   no cabeçalho. A sala permanece disponível para texto, imagens, vídeos e arquivos.
4. Em **Participantes da sala**, a liderança pode copiar ou revogar o convite,
   restringir separadamente microfone e mensagens, expulsar uma pessoa ou transferir
   a liderança. Devolver a permissão de falar deixa a abertura do microfone a cargo
   do participante. A transferência invalida os convites da liderança anterior.

## Assistir e compartilhar telas

Nas chamadas de grupo, clique em **Assistir** ao lado do nome de quem transmite.
Cada tela tem seu próprio botão. **Ocultar vídeo** interrompe o recebimento da
imagem e do som daquela tela. **Mostrar vídeo** volta a pedi-los. A voz continua
disponível. Nas chamadas individuais, o compartilhamento segue direto.

Clique no contador de espectadores sobre a sua transmissão para consultar o
upload da chamada, a banda disponível para o vídeo e como a imagem chega a cada
pessoa. Se faltar banda, o app reduz primeiro o vídeo. Quando só houver espaço
para o áudio, o vídeo pode pausar e voltar automaticamente.

Em **Configurações → Rede → Vídeo nas chamadas em grupo**, escolha a prioridade e
o limite de upload. O limite orienta o conjunto de câmera, tela e retransmissão.
O áudio tem prioridade e pode ultrapassá-lo.

**Ajudar a distribuir telas** vem em **Só enquanto assisto**. Enquanto o vídeo
estiver visível, o Uniduni pode usar parte do seu upload para repassá-lo a até
duas pessoas da chamada. Ocultar o vídeo interrompe a ajuda. A escolha fica
salva por conta neste computador. Atualizar preserva as escolhas já salvas.

Use **Limite para retransmitir** para definir quanto upload a ajuda pode usar.
Em rede móvel ou com franquia, prefira **Poupar conexão** e selecione
**Desativado** em **Ajudar a distribuir telas**. Para ajudar sem abrir a
transmissão, escolha **Na chamada, mesmo sem assistir**. Nesse caso, seu
computador repassa dados cifrados sem receber a chave para ver a imagem nem
o som da tela. Você pode mudar de opção durante a chamada.

Com pelo menos três espectadores compatíveis e um voluntário com banda, o
aplicativo pode distribuir a tela. Se o voluntário sair, os espectadores voltam
ao envio direto ou mudam de rota. Pode haver alguns segundos de interrupção.
[Como testar e interpretar as medições](distribuicao-de-tela.md).

## Som do computador sem retorno

O **Modo Música** e o compartilhamento de **Tela inteira** com áudio excluem as vozes,
os sons de outras transmissões e os avisos reproduzidos pelo Uniduni. No Linux, use
PipeWire e reproduza o aplicativo na saída padrão do sistema. Ao fechar o aplicativo,
o áudio da chamada continua local e a captura aguarda o próximo som externo.

O Windows 11 usa o isolamento de áudio do sistema. No Windows 10 e em sistemas sem
captura isolada, a tela continua disponível sem áudio e o Modo Música fica indisponível.
O microfone continua sob seu controle. Se usar alto-falantes, ele ainda pode captar
o som ambiente.

## Reverb e microfone

Na chamada, clique na **seta ao lado da nota musical** para ajustar o volume antes ou
durante a transmissão. Para usar **Reverb**, ligue o efeito, escolha **Voz**, **Música**
ou **Voz e música** e ajuste a intensidade. O reverb começa desligado. A escolha fica
salva na conta. Esc fecha o painel.

Clique na **nota musical** para transmitir o som do computador. Clique de novo para
parar. O microfone permanece como você o deixou no perfil. Para transmitir só a música,
silencie o microfone ao lado do seu nome. Para cantar junto, ative-o ali. Silenciar o
microfone interrompe também as reflexões da voz. A fila do karaokê e a moderação
continuam valendo para a voz e a música.

O botão do microfone tem um som para silenciar e outro para reativar. No botão do fone,
o som desce ao **Ensurdecer** e sobe ao **Reativar áudio**. Só você ouve essas confirmações,
com o volume e a saída escolhidos em **Dispositivos**. Enquanto o fone estiver desligado,
as vozes, o áudio das telas e os avisos de entrada e saída da chamada ficam em silêncio.

## Karaokê

Em um canal de voz com **Fila (karaokê)**, clique em **Entrar na fila** no cabeçalho. Se o
palco estiver livre e a fila estiver em andamento, sua vez começa na hora.
Você controla o microfone junto ao perfil. O aro mostra o tempo restante e avança
no sentido horário. **Passar a vez** libera o palco sem sair da chamada.

- Cada vez começa com o **Modo Música** desligado. Se tiver permissão para
  compartilhar a tela, clique na nota musical durante sua vez para transmitir o
  áudio do computador. A captura termina quando você sai do palco. O volume
  e o reverb ficam salvos e você pode ajustá-los pela seta enquanto espera.
- Abra **Fila** para ver a ordem e o tempo estimado de espera. **Voltar ao fim da
  fila** é opcional e vale enquanto houver mais alguém esperando e as inscrições
  estiverem abertas. **Sair da fila** cancela a participação.
- Clique nos avatares do cabeçalho para ver os participantes. Abra o **Chat do
  karaokê** para conversar durante a chamada. As mensagens novas aparecem logo
  acima do campo de escrita. Se você rolar para cima, pode continuar lendo
  enquanto chegam outras mensagens. O aplicativo mantém as últimas 80
  mensagens em memória e descarta o histórico local e o rascunho quando você sai.
  Quem entra depois recebe só as novas mensagens. O chat e as reações dependem
  de participantes com versões compatíveis e das permissões do canal.
- As reações são silenciosas. Clique no olho riscado para ocultá-las só para você.
  **Esc** fecha o painel aberto.

Quem modera a voz pode arrastar os nomes na fila ou abrir o menu **…** para subir,
descer, dar a vez ou tirar alguém da fila. **+1 min** acrescenta tempo à apresentação.
O botão ao lado pula a vez.

**Pausar fila** congela o relógio e o aro de quem está no palco. A voz e a música
continuam como estavam. **Retomar fila** continua a mesma vez com o tempo que faltava.
Se a pessoa sair ou passar a vez durante a pausa, o palco fica livre até a retomada.
**Fechar inscrições** bloqueia novas entradas e preserva a ordem da fila.

## Mover, silenciar e desconectar da voz

Na lista de canais, arraste a pessoa para outro canal de voz. Também é possível soltá-la em
**Silenciar** ou **Desconectar**. Clique com o botão direito no nome e escolha **Gerenciar na voz**.
Pelo teclado, use Shift+F10 na linha do participante. Desconectar pede confirmação e a
pessoa pode voltar ao canal.

A moderação respeita a hierarquia e a permissão **Silenciar outros**. Para mover, você
precisa poder entrar e moderar nos dois canais. A pessoa precisa ter acesso ao destino.
O aplicativo dela também confere essas condições. Use a versão atual nas duas pontas.

A troca interrompe a transmissão, a câmera e o Modo Música. A pessoa entra com o microfone
fechado. Só ela pode voltar a abri-lo, inclusive se quem a moderou for o fundador.

## Anexos e imagens coladas

No canal de texto, na thread ou na conversa direta, clique no clipe e escolha um arquivo.
Quando aparecer **pronto para enviar**, pressione **Enter** ou clique em **Enviar mensagem**.
A legenda é opcional para todos os tipos de anexo. Se ficar em branco, o Uniduni usa “Imagem”,
“Vídeo”, “Áudio”, “Documento” ou “Arquivo”. Escrever uma legenda ajuda na busca depois.

Para enviar uma captura de tela, copie a imagem e pressione **Ctrl+V** no campo da conversa.
Confira a miniatura, acrescente uma legenda se quiser e confirme o envio. O **X** remove a
imagem do rascunho e mantém o texto. Cole uma imagem por vez, de até 32 MiB, em PNG, JPEG,
GIF, WebP ou AVIF. Para imagens maiores, outros formatos ou quando o aplicativo de origem
copiar só um link, salve o arquivo e use o clipe.

## Receber imagens e vídeos

A imagem abre ampliada com um clique. O vídeo tem controles próprios e aguarda o comando
de reprodução.

Em **Configurações → Armazenamento**, defina o tamanho máximo por arquivo. O valor inicial
é de 10 MB para imagens e 50 MB para vídeos. Para receber um arquivo maior, ajuste o limite.
A configuração aceita números inteiros de 1 a 10.240 MB.

- Com **Baixar automaticamente** desligado, use **Ver imagem** ou **Ver vídeo**.
- Ao ligar essa opção para um tipo, a mídia compatível começa a baixar quando aparece na tela.
  Um pedido de conversa ainda sem resposta continua exigindo um clique.
- A prévia interna aceita arquivos de até 128 MB. Os formatos previstos são PNG, JPEG, GIF,
  WebP, AVIF, WebM, MP4, M4V e MOV. A reprodução depende do codec do vídeo. Para outros
  formatos e arquivos maiores dentro do limite escolhido, use a pasta do download.

## Gerenciar recursos

Em **Configurações → Armazenamento → Gerenciar recursos**, escolha **Exibir** e **Preservar**
separadamente. Expanda **Gerenciar por item** para buscar um anexo local, avatar, ícone,
canal, conversa ou mensagem. A regra de um item tem prioridade sobre a da conversa e a do tipo.
A seta circular restaura a regra herdada.

| Recurso | O que acontece quando você oculta | O que acontece quando você preserva |
|---|---|---|
| Imagens, vídeos e outros arquivos | A conversa oferece mostrar o anexo manualmente. | O download fica protegido da limpeza por limite do cache enquanto a mensagem existir e o acesso continuar válido. |
| Avatares e ícones | O app exibe o visual padrão. | O app guarda uma cópia das imagens carregadas. |
| Histórico | As mensagens anteriores ficam ocultas na conversa. As novas continuam aparecendo. | O app guarda cópias locais dos textos carregados e dos nomes dos anexos. |

Ocultar é uma preferência de exibição. O histórico compartilhado continua existindo e a busca
pode encontrar as mensagens. Para guardar também o conteúdo de um anexo, baixe o arquivo
e preserve-o. Abrir páginas mais antigas permite preservar o conteúdo que elas carregarem.

As cópias de mensagens e avatares podem permanecer mesmo se o original for apagado.
Desmarcar **Preservar** remove as cópias locais correspondentes, respeitando as exceções
individuais. As escolhas e cópias pertencem à conta neste dispositivo.

## Notas

Abra **Conversas → Notas**. Pressione Enter para salvar e Shift+Enter para pular uma linha.
Use a busca no topo ou os botões da nota para fixar, editar ou excluir. As notas ficam no
armazenamento local deste perfil. Elas não são enviadas aos contatos nem sincronizadas
entre dispositivos. Remover a conta deste computador também remove as notas locais.

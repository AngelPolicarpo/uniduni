# Distribuição de tela nas chamadas em grupo

A distribuição de tela está disponível a partir da versão 1.9.1. Veja [como assistir e configurar a colaboração](recursos-locais-e-voz.md#assistir-e-compartilhar-telas).

## Como a imagem chega

O anúncio de uma tela deixa a escolha com cada participante. **Assistir** pede ao núcleo
para entrar na audiência. **Ocultar vídeo** sai da audiência. Quem apresenta continua
sendo a única origem da imagem. Não há servidor de mídia ou anfitrião fixo.

O padrão é **Só enquanto assisto**. A oferta de upload
espera a tela ficar ativa e visível. A atualização mantém as preferências salvas,
inclusive **Desativado**. Ajudar sem assistir exige a escolha **Na chamada, mesmo sem assistir**.

- A voz, o Modo Música e o áudio da tela continuam diretos, inclusive no karaokê.
  Ao ensurdecer, o cliente corta o som localmente e avisa os demais. Eles então suspendem
  o envio de voz e música para esse destino. A moderação e a fila continuam valendo.
- Cada ligação negocia um canal de dados `tela/2` separado do chat do karaokê.
  Uma ponta sem esse canal continua com o vídeo RTP direto. O modo cooperativo depende
  de suporte dos participantes à codificação, à decodificação e aos canais de dados.
- O modo cooperativo considera a audiência confirmada pelo núcleo, a visibilidade das
  telas, as ofertas voluntárias, a latência, as perdas e a fila de envio. Com menos de
  três espectadores elegíveis ou sem voluntários, a imagem segue direta. A permissão
  preexistente de ajudar a conectar chamadas não autoriza retransmitir telas.
- Cada voluntário pode distribuir **uma tela a até duas pessoas da chamada**.
  Quem já assiste tem preferência. Quem transmite a própria tela ou usa o Modo Música
  não oferece sua conexão. Um único intermediário limita a dependência entre participantes.
- A origem usa um codificador VP9 para as cópias cooperativas, até 1080p e 30 fps.
  O voluntário repassa os quadros recebidos. A cópia direta de cada espectador só é
  suspensa ao confirmar a entrega de um quadro decodificado à trilha de reprodução.
- O apresentador cifra e assina cada quadro uma vez por plano de distribuição.
  A chave de leitura vai pelo canal direto com cada espectador do plano.
  Um voluntário que não assiste recebe apenas a chave pública de verificação.
  As chaves são renovadas ao mudar o plano.
  A aplicação usa AES-GCM e Ed25519 via Web Crypto. O teste verifica a integridade,
  a sequência de entrega e a separação da chave de leitura. Não houve auditoria externa.
- A renovação das ofertas e confirmações permite detectar um vídeo congelado mesmo
  quando a conexão continua aberta. A origem tenta outra rota ou retoma a imagem direta.
  Pode haver uma breve pausa durante a troca. A chamada continua independente do vídeo.

## O que o limite controla

O orçamento inclui câmera, tela e colaboração. A medição soma os bytes de saída
dos transportes WebRTC. A aplicação reserva uma margem de 12% e espaço para o áudio
antes de distribuir o restante. A conexão de um único espectador pode ter um teto
mais baixo. A câmera oculta pode parar por destino, uma miniatura recebe até
150 kbps e uma tela recolhida recebe até 120 kbps. O áudio continua prioritário.
Os limites são metas de envio. Cabeçalhos, retransmissões, o próprio áudio e picos
curtos podem elevar o tráfego observado.

| Preferência automática | Início | Máximo | Colaboração |
|---|---:|---:|---:|
| Poupar conexão | 3 Mbps | 5 Mbps | 1,5 Mbps |
| Equilibrada | 6 Mbps | 10 Mbps | 3 Mbps |
| Maior qualidade | 9 Mbps | 20 Mbps | 5,5 Mbps |

Os limites personalizados aceitam inteiros de 1 a 100 Mbps. A colaboração usa apenas
o que couber no orçamento total. Se faltar banda até para a imagem, o app avisa,
preserva o áudio e volta a tentar sem exigir novo clique.

## Reproduzir no Linux

Após [compilar o projeto e preparar o laboratório](validacao-sem-host.md#ensaios-no-app),
execute os roteiros na raiz do repositório.

```bash
npm --prefix app run ensaio -- distribuicao
LAB_MOVIMENTO=1 npm --prefix app run ensaio -- distribuicao
LAB_GRUPO=10 LAB_MOVIMENTO=1 npm --prefix app run ensaio -- distribuicao
npm --prefix app run ensaio -- voz rede karaoke direta
node app/scripts/simular-distribuicao.mjs
```

O laboratório abre clientes Electron com identidades descartáveis em redes isoladas.
O ensaio de voz abre a tela com as preferências iniciais e verifica a interrupção
e a retomada da colaboração ao ocultar e mostrar o vídeo. Para comparar as taxas,
o ensaio de distribuição desativa a ajuda antes de medir o envio direto.
Com cinco clientes, três assistem e um quarto pode se oferecer sem assistir.
O roteiro mede a saída da origem durante cinco segundos em cada modo, verifica
que a imagem continua em movimento e mede o som da tela. Depois desativa a ajuda,
troca de voluntário e encerra o aplicativo de quem ajudava. Com dez clientes, nove
assistem. O teste reduz a qualidade da rede de um dos três voluntários e confere
a recuperação. Também coloca a origem em 1 Mbps e volta ao automático.

A carga de vídeo é uma tela sintética de 1280 × 720 com um contador. A variável
`LAB_MOVIMENTO=1` acrescenta texto em rolagem. O computador de teste é compartilhado
por todos os clientes. As medições de resolução e de quadros por segundo são de um
espectador. O movimento é conferido em cada um. As taxas incluem áudio e tráfego de
controle WebRTC, sem incluir o restante do tráfego da máquina.

## Resultados no laboratório

Medições da prévia `1.9.1-rede.1` no Linux x64, com texto em rolagem, som da tela
e voz. Cada linha corresponde a uma execução com os mesmos participantes nos
dois modos. O primeiro caso tinha cinco clientes, o segundo tinha dez.

| Espectadores | Voluntários assistindo | Upload direto da origem | Com colaboração | Redução | Reprodução observada, direta → cooperativa |
|---:|---:|---:|---:|---:|---|
| 3 | 1 | 4,070 Mbps | 1,538 Mbps | 62,2% | 180p a 30 fps → 720p a 27 fps |
| 9 | 3 | 5,115 Mbps | 2,478 Mbps | 51,6% | 135p a 15 fps → 540p a 15 fps |

A contagem desconta os quadros descartados pelo reprodutor. A resolução do
envio direto também sofre com a carga de vários clientes no mesmo computador.
O teste mede o custo na origem e a reprodução resultante em cada modo. Ele não
isola a topologia da escolha do codec, da adaptação do WebRTC ou da carga local.
Com três espectadores, a colaboradora enviou 2,29 Mbps pelo canal de dados.
Parte do tráfego muda de conexão. O consumo da sala inteira pode até aumentar.

Com nove espectadores, a conexão da origem tinha 10 Mbps e 15 ms de atraso por
sentido. Ao limitar uma das colaboradoras a 3 Mbps, com 190 ms por sentido e 5%
de perda, os outros dois voluntários continuaram ativos. Os nove reproduziram
vídeo depois da troca. Em seguida o limite escolhido na origem passou a 1 Mbps.
O vídeo pausou, o áudio continuou e o upload medido foi de 910 kbps. O teste
confirmou a retomada de todos em 1,73 s depois de voltar ao automático.

## Simulação de capacidade

`simular-distribuicao.mjs` executa mil sorteios para cada tamanho de sala com a
semente 20261231. Todos exceto a origem assistem. O modelo usa vídeo de 600 kbps,
uma reserva por ouvinte de 48 kbps para a voz e 64 kbps para o som da tela e o
limite de 10 Mbps na origem. Cada espectador tem a mesma chance de dispor de
1, 3, 5, 10 ou 25 Mbps e 55% de probabilidade de oferecer ajuda. Perda acima de
3% ou latência de ida e volta acima de 300 ms exclui a oferta. Cada acesso tem
10% de chance de perder 8% dos pacotes e 5% de chance de apresentar latência de 350 ms.

Na alternativa experimental, duas árvores distribuem metades de 300 kbps que
precisariam chegar juntas. A primeira consome parte da cota de cada voluntário.
A segunda usa somente o saldo. Para estimar a exposição a interrupções, cada
participante tem 10% de chance de cair depois de formado o plano. Conta-se cada
espectador ainda conectado que perde pelo menos uma parte antes da recomposição.

| Pessoas | Cópias diretas | Cópias na origem com uma árvore | Com duas árvores | Espectadores afetados, uma / duas | Uma árvore cabe em 10 Mbps |
|---:|---:|---:|---:|---:|---:|
| 5 | 4 | 2,20 | 2,20 | 0,16 / 0,18 | 100% |
| 10 | 9 | 3,77 | 3,63 | 0,48 / 0,54 | 100% |
| 20 | 19 | 7,73 | 7,73 | 0,99 / 1,03 | 95,9% |
| 50 | 49 | 22,30 | 22,30 | 2,48 / 2,62 | 0% |
| 100 | 99 | 61,86 | 61,86 | 3,24 / 3,24 | 0% |

São médias de cópias equivalentes e contagens de pessoas. A última coluna é a
fração dos planos em que a origem comporta as cópias na taxa escolhida, antes de
quedas. A simulação de capacidade ignora o tráfego de transição, a codificação,
o custo de manter as conexões e a reprodução. Uma sala pode precisar reduzir a
qualidade ou a audiência mesmo quando essa conta fecha. A chamada ainda mantém
ligações entre cada par de participantes. Para o karaokê, a reserva do cantor
com música é de 96 kbps por ouvinte, ou 1,824 Mbps para 19 ouvintes.

O produto usa uma árvore com até um intermediário por caminho. No modelo, dividir
a imagem em duas partes pouco reduziu a carga da origem e ampliou a exposição a
interrupções. Apenas as configurações de cinco e dez clientes foram ensaiadas
com o vídeo real do aplicativo em redes virtuais.

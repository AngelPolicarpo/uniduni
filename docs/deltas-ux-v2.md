# Deltas de UX/UI exigidos pela arquitetura v2

> **Papel deste documento.** A arquitetura v2 (`backend-v2.md`) mantém quase toda a
> experiência descrita em `docs/frontend.md`, mas exige mudanças de produto em pontos
> específicos. Este documento é a **lista completa e fechada** dessas mudanças, e a
> resolução dos 117 comportamentos da matriz de rastreabilidade.
>
> **Precedência.** Onde este documento e `docs/frontend.md` discordarem, **este vence**.
> `docs/frontend.md` continua válido em tudo que não está aqui.
>
> **Comparação com v1.** A §25 de `docs/historico/backend.md` (v1) listava 12 deltas. A auditoria de
> rastreabilidade mostrou que sobravam 21 divergências das classes `CONTRADICTORY` e
> `MISSING` sem delta correspondente. Este documento tem **30 deltas** e cobre todas. Os
deltas acrescentados depois, por emenda, seguem numerados (até **U-37**, de 2026-12-24).
>
> **Regra de completude:** toda limitação declarada em `backend-v2.md` §25.8 (L-1 a L-30)
> tem uma superfície de UI obrigatória. Um delta que some daqui sem que a limitação
> correspondente saia de §25.8 é regressão.

---

## 1. Deltas, por classe

### 1.1 Mudanças de escopo de produto (alteram o que o produto faz)

---

**U-01 — Backup e restauração de identidade passam a existir**

| | |
|---|---|
| **Onde** | `frontend.md` premissa 3; §10 (3.1 Configurações de conta) |
| **Hoje** | "Identidade é local a um dispositivo. Sem backup/export/import de chave." |
| **Muda para** | Existe **exportar identidade** (arquivo cifrado por frase secreta) e **importar identidade** (só em instalação sem identidade). Multi-dispositivo continua fora do v1. |
| **Por quê** | `T-43`: sem isso, perder a máquina é perder permanentemente toda comunidade hospedada. O ARB classificou como limitação de produto **não aceita**. `adr-v2.md` A24. |
| **Telas novas** | 3.1 → Identidade: "Fazer backup da identidade" (com aviso de que a frase secreta não tem recuperação) e, na Camada 0, uma terceira porta de entrada em 0.1: "Restaurar identidade a partir de um backup". |
| **Texto obrigatório** | "Se você perder este arquivo **e** a frase secreta, a identidade não pode ser recuperada. Não existe conta, não existe servidor, não existe 'esqueci minha senha'." E: "Usar a mesma identidade em dois computadores ao mesmo tempo, hospedando a mesma comunidade, corrompe a comunidade." **Redação de 2026-12-24:** “Sem o arquivo e a frase secreta, não há como recuperar a identidade. Não existe “esqueci minha senha”.” A segunda frase não muda. |

**Emenda de 2026-12-08 (U-35, `backend-v2.md` §5.5) — implementado.** As duas telas existem:
"Fazer backup da identidade" em 3.1 → Minha conta, com a frase, a confirmação dela e um mínimo
de 8 code points (regra de interface, só na exportação); e a terceira porta da 0.1,
"Restaurar a partir de um backup". Restaurar acontece sempre numa conta vazia, e "só em
instalação sem identidade" passa a ser "só em conta sem identidade". A identidade que já é de
outra conta deste computador é recusada, com o texto "Esta identidade já está neste
computador, em outra conta. Use Trocar de conta." A frase da zona de perigo de 3.1 que dizia
"não há recuperação" deixa de valer onde contradiz o backup.

**Emenda de 2026-12-22 — o backup diz o que está nele.** A seção mostra quando foi o último e
quantas comunidades criadas ou recebidas depois dele ficaram de fora (`frontend.md` §10, 3.1): um
arquivo antigo dava a impressão de proteger tudo. Os dois textos obrigatórios continuam na tela
que faz o arquivo, onde a frase secreta é escolhida.

---

**U-02 — Um único eixo otimista: só mensagem é otimista**

| | |
|---|---|
| **Onde** | `frontend.md` §9 (2.1), §17 (microinterações), §12 (estados transversais) |
| **Hoje** | A Camada 2 inteira é otimista: reagir, fixar, editar e criar thread respondem na hora. |
| **Muda para** | **Otimista, com fila durável:** `enviar`, `editar`, `deletar`, `fixar`, `reagir`, `criar thread`. Estes vão para a fila e mostram estado de entrega. **Confirma-depois-desenha:** tudo de estrutura, cargo, moderação, comunidade e convite. Estes exigem host online, mostram estado de carregamento no controle acionado, e **não** enfileiram. |
| **Por quê** | `F-15`: em v1, reagir/editar/fixar/thread eram RPCs síncronos de 30 s contra uma UI otimista, **sem rollback especificado**. Ou tudo tem fila, ou nada é otimista. `adr-v2.md` A25. |
| **Consequência visível** | O chip de reação passa a ter o mesmo ciclo de entrega da mensagem (pendente → entregue → falhou), em vez de "saltar" e talvez sumir. Com host offline, os botões de estrutura ficam desabilitados com tooltip — o que a spec já faz para canais (`frontend.md:791`) e agora vale para cargos, categorias e moderação. |

---

**U-03 — O preview de convite tem seis desfechos, não quatro**

| | |
|---|---|
| **Onde** | `frontend.md` 0.3; §2 (`InvitePreview`); `frontend/src/domain/types.ts:236-240` |
| **Hoje** | `ok`, `invalid`, `banned`, `already-member`. |
| **Muda para** | Acrescenta `unreachable` (host offline) e `ended` (comunidade encerrada), com telas distintas de `invalid`. |
| **Por quê** | `RT-01`: um convite **perfeitamente válido** era acusado de inválido quando o host estava offline. É o oposto do princípio 3. |
| **Texto obrigatório** | `unreachable`: "Não foi possível falar com quem hospeda esta comunidade agora. O convite pode estar bom — tente de novo mais tarde." Com botão "Tentar novamente". `ended`: "Esta comunidade foi encerrada." **Redação de 2026-12-24:** “… O convite pode estar bom: tente de novo mais tarde.”, com o botão “Tentar de novo”. |

---

**U-04 — A lista de convites não mostra o código de convites de terceiros**

| | |
|---|---|
| **Onde** | `frontend.md` 3.1b (lista de convites ativos) |
| **Hoje** | A tabela mostra o código de todos os convites ativos, com "copiar link". |
| **Muda para** | Mostra o código **apenas** dos convites criados nesta instalação. Nos demais, a coluna exibe "Código não disponível neste computador" e a ação de copiar fica indisponível; todo o resto (quem criou, usos, expiração, revogar) continua. |
| **Por quê** | `F-21`: o segredo do convite nunca entra no log — se entrasse, qualquer membro poderia emitir convite em nome de outro. Não há solução criptográfica para o contrário. `adr-v2.md` A08. |
| **Texto obrigatório** | "Só quem criou um convite consegue ver o código dele. Isso é o que impede alguém de emitir convites em nome de outra pessoa." **Redação de 2026-12-24:** “Só quem criou um convite vê o código dele. Isso impede que alguém emita convites em nome de outra pessoa.” |

---

**U-05 — Convite: entropia, formato e ausência de aprovação manual**

| | |
|---|---|
| **Onde** | `frontend.md` §2 (dataset), 0.3, 3.1b, §13 |
| **Hoje** | Código de 6 caracteres (`X7K2QM`); o formulário valida só "inteiro ≥ 1" no limite de usos. |
| **Muda para** | Código de **16 caracteres** em 4 grupos (`X7K2-QM9F-RT4B-N8ZP`), alfabeto Crockford Base32. O formulário valida inline `maxUses` 1..10000 e expiração entre 1 minuto e 365 dias. O texto declara que **não há aprovação manual**: a mitigação de link vazado é revogar. |
| **Por quê** | 6 caracteres (~30 bits) é força bruta viável contra um tópico anunciado em DHT. `RT-12` para os limites. |
| **Emenda de 2026-12-22** | A frase é “Não há aprovação manual: quem tem o link entra direto. Se um link vazar, revogue o convite.” **Redação de 2026-12-24:** “Quem tem o link entra direto, sem aprovação. Se ele vazar, revogue o convite.” Fica só no diálogo de criar, por onde todo convite passa, inclusive o de “Convidar pessoas” no rail; na seção ela se repetia. |

---

**U-06 — "Avisar quem está online" ao sair como host deixa de existir**

| | |
|---|---|
| **Onde** | `frontend.md` §10 (3.5, aviso de saída do host) |
| **Hoje** | O modal oferece postar uma "mensagem de sistema" no canal padrão de cada comunidade afetada. |
| **Muda para** | A opção é removida. O modal passa a mostrar, além de quantas pessoas caem, **quantas operações ainda não replicaram**, e o app aguarda a barreira de replicação (até 5 s) antes de fechar. |
| **Por quê** | `F-43`: a mensagem era appendada e o host desligava em seguida — quase certamente antes de ela replicar, então ninguém a receberia. `RT-13`: "mensagem de sistema" não existe no modelo de domínio, e inventar um tipo só para isso é pior do que remover. `backend-v2.md` §18.7. |
| **Texto novo** | "Fechar agora desconecta 12 pessoas. 3 operações ainda estão sendo enviadas para outros dispositivos — aguarde alguns segundos para não perdê-las." |
| **Emenda de 2026-12-22** | O título conta as pessoas (“Fechar o app desconecta 12 pessoas”), o cartão da comunidade conta as mudanças que ainda estão só neste computador, e a nota diz o que se perde: quem fecha agora só as entrega quando abrir o Uniduni de novo. Só havendo isso, o título é “3 mudanças ainda estão só neste computador”. A leitura que não voltou é dita como dúvida, nunca como zero. |
| **Emenda de 2026-12-23** | O prazo de 10 s do main vale só até a pergunta aparecer. Com ela na tela quem decide é a pessoa, e um novo pedido de fechar relê o impacto. Enquanto a leitura não volta, o botão de fechar mostra que está conferindo, e outro clique nele não fecha o aplicativo. Insistir pelo sistema (Alt+F4) antes de a pergunta aparecer continua fechando: é a saída de quem está com o núcleo travado. |

---

**U-07 — O log de auditoria é confidencialidade local, não segredo**

| | |
|---|---|
| **Onde** | `frontend.md` §10 (3.3), permissão `ver log de auditoria` |
| **Muda para** | A tela passa a declarar que a permissão controla **o que a interface mostra**, e que o dado replicado está no dispositivo de todo membro. |
| **Por quê** | `T-44`, `DR-25`: com replicação integral, `view_audit_log` não pode ser segredo criptográfico. Fingir o contrário é a desonestidade que o princípio 3 proíbe. |
| **Texto obrigatório** | "Esta permissão controla quem vê o log nesta interface. Como cada membro guarda uma cópia da comunidade, ela não é um segredo técnico." **Emenda de 2026-12-22:** é o texto do editor de cargo, onde a permissão é dada. No alto do log, onde não se está dando permissão nenhuma, a frase é “Só quem tem a permissão “Ver log de auditoria” vê esta lista. Como cada membro guarda uma cópia da comunidade, ela não é um segredo técnico.” **Redação de 2026-12-24:** no editor, “Controla quem vê o log nesta interface. Não é um segredo técnico: cada membro guarda uma cópia da comunidade.”; no alto do log, “Esta lista só aparece para quem pode ver o log, mas os dados estão na cópia de cada membro.” |

---

**U-08 — "Silenciar nesta chamada" é conselho; "remover da chamada" é enforcement**

| | |
|---|---|
| **Onde** | `frontend.md` §8 (1.4, popover de perfil), §9 (2.3) |
| **Hoje** | "Silenciar nesta chamada" aparece como ação de moderação com `voice_mute_others`. |
| **Muda para** | Duas ações distintas e visualmente distintas: **"Silenciar nesta chamada"** (cooperativa, reversível, com o aviso de que depende do cliente do outro) e **"Remover da chamada"** (efetiva: o host revoga o ticket de mídia e a conexão cai). |
| **Por quê** | `T-40`: quem controla o microfone é quem o possui. `adr-v2.md` A22 dá o mecanismo efetivo. |
| **Texto obrigatório** | Ao silenciar: "Isso pede ao aplicativo da pessoa para silenciar. Para interromper de fato, use 'Remover da chamada'." |

---

**U-09 — Compartilhamento de tela é estrela, sem árvore no v1**

| | |
|---|---|
| **Onde** | `frontend.md` §9 (2.4), §18 (edge cases) |
| **Hoje** | Estrela até 5, árvore acima disso, até 200 espectadores. |
| **Muda para** | **Estrela WebRTC. Não há árvore no v1.** Quem está na chamada pode assistir; o painel do apresentador mostra **quantos** assistem. |
| **Por quê** | `adr-v2.md` A19/A20: a árvore depende de forwarding opaco cifrado, handshake de aresta, ACK de atribuição e reparo — nada disso especificado nem medido em v1. O desenho está fechado em `backend-v2.md` §17.8 e bloqueado por POC-09. |
| **Ganho colateral** | Como a estrela é WebRTC direto, **o atraso de 1–2 s da árvore some**, e o delta 3 de v1 deixa de ser necessário. Quando a árvore entrar, o delta volta (U-14). |
| **Revisto em 2026-08-26 (§90)** | A redação anterior fixava "até 8 espectadores", com o 9º recebendo um estado nomeado e o teto exibido no painel. O teto saiu: era número de política, não consequência da estrela, e o que limita de verdade é o upload de quem apresenta — grandeza que a degradação medida de §17.5 já trata. Somem com ele o estado "A transmissão está no limite de 8 espectadores" e o denominador do contador. |

---

**U-25 — Os controles da transmissão são de quem transmite; o espectador só oculta o vídeo**

| | |
|---|---|
| **Onde** | `frontend.md` §9 (2.4) "Ações"; `frontend.md` observação "Qualidade é de quem assiste"; `backend-v2.md` §17.5 |
| **Hoje** | O seletor de qualidade aparece para **os dois papéis**, com a justificativa de que "ajustar a própria recepção não afeta ninguém". |
| **Muda para** | **Apresentador:** resolução, taxa de quadros e perfil de qualidade — presets e personalizado. **Espectador:** um controle só, "Ocultar vídeo"/"Mostrar vídeo", que ~~para a exibição **local**~~ **desde 2026-12-07 (B37) para de receber** aquela tela: ocultar é `share.leave`, mostrar é `share.join` de novo (`backend-v2.md` §17.5, emenda "quem assiste decide o que recebe"). |
| **Por quê** | A justificativa antiga é falsa em estrela. Não existe "própria recepção" para ajustar: o perfil de §17.5 é aplicado no `RTCRtpSender` **do apresentador**, então o pedido do espectador gasta o upload de outra pessoa — oito espectadores em `high` já são 20 Mbps de subida numa máquina que não tinha como recusar, e desde §90 não há teto que limite esse número. É também quem apresenta que vê o que está capturando e sabe se o caso pede texto legível ou movimento fluido. |
| **O que não muda** | A **degradação automática por perda** continua sendo do sistema, por espectador e só para baixo (§17.5): é ela que protege quem assiste numa conexão ruim, e ela nunca precisou de comando. |
| **Telas** | 2.4 ganha o popover "Transmissão" (só para quem apresenta) com os três grupos; o espectador ganha o botão de olho e, com o vídeo oculto, o lugar do vídeo diz ~~"Vídeo oculto — {apresentador} continua transmitindo, só você deixou de ver"~~ **Redação de 2026-12-07:** "Vídeo oculto — {apresentador} continua transmitindo — você deixou de receber esta tela". O botão de olho ganha a dica "Para de receber esta tela e economiza sua conexão. Quem transmite deixa de contar você"; oculto, "Volta a receber esta tela". **Redação de 2026-12-24:** as dicas são “Você para de receber esta tela e economiza conexão” e “Voltar a receber esta tela”. |
| **Texto obrigatório** | ~~Ocultar **não** pode ser descrito como "pausar a transmissão" nem "sair da transmissão": as duas coisas afetariam outra pessoa, e esta não afeta.~~ **Redação de 2026-12-07 (B37):** ocultar **não** pode ser descrito como "pausar" nem "encerrar a transmissão", porque ela continua para os outros. Deve dizer que esta máquina deixou de **receber**. |

---

**U-10 — ~~Compartilhamentos simultâneos no mesmo canal saem do escopo~~ — REVOGADA em 2026-08-26**

| | |
|---|---|
| **Onde** | `frontend.md` §18, edge case 4 |
| **Status** | **Revogada.** O canal aceita **várias transmissões ao mesmo tempo**, uma por apresentador. A UX original de §18 (grade de tiles grandes) volta a valer. |
| **Por que foi revogada** | O "por quê" original não era engenharia: `RT-06` era uma **contradição entre documentos** — a UX pedia várias, o backend de v1 fixava `0..1`, o mock não implementava nenhuma — e a resolução escolheu o que já estava escrito. Não havia restrição por baixo: em estrela, a trilha de tela **pega carona na conexão de voz que já existe** entre cada par, então um segundo apresentador não abre malha nova; e o upload não compõe, porque cada apresentador serve a própria estrela da própria máquina. |
| **O que ficou** | `E_ALREADY_SHARING` recusa a **segunda sessão da mesma pessoa** no mesmo canal — não é regra de protocolo, é o renderer: a captura de tela de uma instalação é uma só. |
| **Custo declarado** | Download e decodificação multiplicam por transmissão simultânea, no lado de quem assiste. É limite de máquina, não de protocolo, e não tem teto declarado — ~~registrado como pendência em vez de inventar um número~~ **desde 2026-12-07 (B37) continua sem teto, por decisão:** quem assiste controla o próprio custo ocultando a tela que não quer receber (U-25, `backend-v2.md` §17.5). |

---

**U-11 — Estados de sistema que não tinham tela**

| | |
|---|---|
| **Onde** | `frontend.md` §12 (estados transversais), §5.4 (paletas semânticas) |
| **Faltam** | (a) reprojeção longa com barra de progresso; (b) núcleo reiniciando após crash; (c) cliente desatualizado (somente-leitura numa comunidade); (d) swarm degradado (sem bootstrap/pares) — **diferente** de host offline; (e) replicação atrasada/parada; (f) comunidade encerrada em modo histórico; (g) comunidade em fork. |
| **Muda para** | Sete estados nomeados, com token de cor próprio. `swarm-degraded` e `client-outdated` **não** podem reusar o token de `host-offline`: são causas diferentes com ações diferentes. |
| **Por quê** | `F-17`, `DS-11`, `RT-11`, e as 8 capacidades de backend sem UX da matriz §4.4. |

---

**U-12 — Espectador de tela é participante do canal de voz**

| | |
|---|---|
| **Onde** | `frontend.md` §2 (dataset de referência), fixture `TELA-04` |
| **Hoje** | A fixture tem 7 espectadores num canal de voz com 3 participantes, e `frontend.md:1459` afirma "espectador ≠ participante". |
| **Muda para** | **Espectador é participante.** Não existe audiência fora da chamada. A fixture precisa ter espectadores ⊆ participantes. |
| **Por quê** | `F-18`: a contradição estava entre a UX, o backend e o código, e nenhum dos três cedia. v2 fecha do lado do backend e a fixture segue. |

---

**U-13 — Consentimento de relay voluntário é uma superfície nova**

| | |
|---|---|
| **Onde** | `frontend.md` §10 (3.1 → Rede) |
| **Muda para** | Nova seção "Ajudar outros a se conectarem", com: explicação do que é relay, o que o voluntário **vê** (volume e temporização — não conteúdo) e o que ele **não vê**; cota de banda; botão para ativar/desativar; e um indicador de quanto foi retransmitido. |
| **Por quê** | Usar o upload de alguém para tráfego que **não é** da chamada dela exige pedir. `adr-v2.md` A21, L-14. |
| **Texto obrigatório** | "Quem retransmite não consegue ler nada do que passa: áudio e vídeo são cifrados entre as duas pontas. Mas consegue ver **com quem** você fala, **quando** e **quanto**." |
| **Status** | **Fora do v1** junto com `backend-v2.md` §17.7 (emenda de 2026-12-06). A tela não existe e não entra no v1 |

---

**U-14 — Atraso da árvore (só quando a árvore entrar)**

| | |
|---|---|
| **Onde** | `frontend.md` §9 (2.4) |
| **Muda para** | Quando a árvore for habilitada (pós-POC-09), a interface precisa admitir que espectadores em nível ≥ 2 ficam **1–2 s atrás**, somando por nível. É broadcast, não chamada. |
| **Status** | **Não se aplica ao v1** (U-09). Registrado para não se perder. |

---

**U-15 — Ban oculta mensagens de forma reversível**

| | |
|---|---|
| **Onde** | `frontend.md` §10 (3.3), fluxo D12 |
| **Hoje** | O texto sugere remoção permanente das mensagens do banido. |
| **Muda para** | Revogar o ban **reexibe** as mensagens. O modal de confirmação diz isso. |
| **Por quê** | `backend-v2.md` §18.2. |

---

**U-16 — Ser expulso ou banido tem uma tela**

| | |
|---|---|
| **Onde** | `frontend.md` §12; novo estado na Camada 1 |
| **Hoje** | Não existe. O app do alvo simplesmente pararia de funcionar naquela comunidade. |
| **Muda para** | Ao observar o próprio ban/kick, a comunidade entra em **modo histórico somente leitura**, com um cabeçalho nomeado dizendo o que aconteceu, quem fez e o motivo (quando houver), e por quanto tempo a cópia local será mantida (7 dias) com opção de apagar agora. |
| **Emenda de 2026-12-22** | O botão é “Excluir cópia”, aqui e em U-17, e a confirmação diz o que sai deste computador. A faixa só é vermelha para quem foi banido ou removido: comunidade encerrada ou deixada não é acidente. |
| **Emenda de 2026-12-23** | O cabeçalho diz “Seu acesso a Clube fechado foi encerrado por banimento” ou “por expulsão” e, embaixo, “Decisão de Rui Santos. Motivo: Mensagens repetidas.” A mensagem que não saiu, a recusa e a chamada usam a mesma frase, com “esta comunidade” no lugar do nome. O texto não supõe o gênero de quem lê. |
| **Por quê** | `F-35`, `DR-35`: o ciclo de vida do dado no cliente do alvo não existia. `backend-v2.md` §18.4. |

---

**U-17 — Comunidade encerrada tem aparência definida**

| | |
|---|---|
| **Onde** | `frontend.md` §10 (3.1b) e rail |
| **Hoje** | A UX especifica **encerrar**, mas não como a comunidade encerrada aparece depois. |
| **Muda para** | Permanece no rail, em modo histórico legível, com ícone esmaecido e cabeçalho "Esta comunidade foi encerrada em <data>". Sem composer, sem ações de escrita. Opção de removê-la do rail. |

---

**U-18 — Sucessão de host é uma tela nova, com limitação declarada**

| | |
|---|---|
| **Onde** | `frontend.md` §10 (3.1b, novo bloco) |
| **Muda para** | Três superfícies: (a) o host designa até 5 sucessores em ordem de prioridade; (b) o sucessor, após 30 dias de inatividade do host, recebe a oferta de assumir; (c) depois de assumir, uma lista de **reentradas pendentes** — quem da comunidade original ainda não entrou na continuação —, com o convite a distribuir e o estado de cada pessoa. |
| **Texto obrigatório** | "Assumir cria uma continuação da comunidade: canais, cargos e moderação são preservados. **As pessoas precisam entrar de novo** — cada uma entra com a própria chave, por convite, e recebe os cargos que tinha. **O histórico de mensagens permanece na comunidade original** e continua acessível para quem já o tem." |
| **Por quê** | `T-43` na parte de continuidade. `adr-v2.md` A23 e a emenda de 2026-08-22 (`ACHADO-G12-01`), L-15, L-23, `backend-v2.md` §18.8.1. |

---

**U-19 — Editar não apaga o conteúdo anterior**

| | |
|---|---|
| **Onde** | `frontend.md` §9 (2.1, editar mensagem) |
| **Muda para** | A interface não promete que a versão anterior desaparece. O conteúdo antigo fica no log e é recuperável por quem inspecionar a cópia da comunidade. |

---

**U-20 — Deletar não apaga os bytes**

| | |
|---|---|
| **Onde** | `frontend.md` §9 (2.1); D12 |
| **Hoje** | "Removida para todo mundo. Não pode ser desfeito." |
| **Muda para** | Mesma nota de honestidade que a exclusão de canal já tem: some da interface de todo mundo ao sincronizar; os bytes continuam no registro da comunidade. |
| **Emenda de 2026-11-30 (B75)** | O que some é o **conteúdo**, não a linha. A mensagem apagada continua no lugar dela para todo mundo — quem apagou inclusive, antes e depois de reabrir o app — marcada "Mensagem apagada" (`frontend.md` §9 2.1). A nota de honestidade mora no **modal de confirmação**, e vale também para a própria mensagem: apagar não se desfaz (A26), e a dispensa de confirmação de `frontend.md` §15 partia de uma reversibilidade que só existia no mock. Antes desta emenda a nota estava escrita como conteúdo da linha apagada, e o modal ainda dizia o texto que U-20 substituiu. |

---

**U-21 — Configuração de rede não padrão é visível**

| | |
|---|---|
| **Onde** | `frontend.md` §10 (3.1 → Rede) |
| **Muda para** | Quando `P2P_BOOTSTRAP`, `P2P_STUN_SERVERS` ou `P2P_DATA_DIR` estiverem fora do default, a tela exibe um indicador permanente: "Configuração de rede não padrão ativa", listando quais. |
| **Por quê** | `T-22`: configuração sem integridade permite eclipse do DHT e vazamento de IP. Se não dá para impedir, tem que ficar visível. |
| **Emenda de 2026-12-01 (B81)** | Implementado. Cada chave aparece pelo que ela é e pelo nome com que se desfaz; a raiz de dados aparece como `--user-data-dir`, que é o que a move no app empacotado (`backend-v2.md` §25.5, emenda de 2026-12-01). "Fora do default" é o valor efetivo, não a variável definida. A chave de STUN de terceiro da mesma aba (§17.2, B29) não acende o indicador: ela está desenhada ao lado dele. Fonte: `query.preferences` → `network.nonDefault` — o tópico `config.nonDefault` saiu de §16.3. |

---

**U-22 — Divergência entre confirmação e histórico é visível**

| | |
|---|---|
| **Onde** | `frontend.md` §10 (3.1 → Rede) |
| **Muda para** | Se o host confirmar operações que não aparecem no histórico replicado, a tela mostra: "Quem hospeda confirmou N operações suas que não aparecem no histórico da comunidade." |
| **Por quê** | `backend-v2.md` §25.6 — é a única detecção possível de censura por omissão, e escondê-la contradiz o princípio 3. |
| **Emenda de 2026-12-01** | Implementado. Como 3.1 é da conta e não de uma comunidade, a frase vem sob o nome da comunidade, com o número concordando ("1 operação sua que não aparece"), seguida do que o app já fez e do que não pode fazer: "O app volta a enviá-las" (no singular, "enviá-la") e "Confirmar sem registrar é como a omissão aparece: dá para perceber, não para impedir." N conta só as operações que **continuam** fora do histórico (`backend-v2.md` §25.6, emenda de 2026-12-01). Divide o bloco com o alarme de assinatura de §24.5 (L-18), que não tinha superfície desenhada. |

---

**U-23 — Auto-save vira salvamento explícito**

| | |
|---|---|
| **Onde** | `frontend.md` §13 (formulários), 3.1b, 3.2, 3.4 |
| **Hoje** | Auto-save com debounce de 800 ms nos formulários de comunidade, canal e cargo, com toast "Alterações salvas". |
| **Muda para** | Botão **"Salvar alterações"** com estado sujo, desabilitado quando não há mudança, e estado de carregamento durante o envio. Desabilitado com tooltip quando o host está offline. |
| **Por quê** | `F-12`: auto-save de 800 ms contra uma operação síncrona, num log append-only, com rate limit de 20/60 s, produz uma operação por tecla e queima o limite. Não é ajuste de debounce: é incompatibilidade de modelo. |

---

**U-24 — Preferências passam a ser lidas do backend**

| | |
|---|---|
| **Onde** | `frontend.md` §10 (3.1 → Dispositivos, Notificações), rail |
| **Hoje** | As telas escrevem preferências e o mock as guarda no renderer. |
| **Muda para** | Ao abrir 3.1, os valores vêm de `query.preferences`. O rail lê `notificationLevel` para decidir traço e badge. |
| **Por quê** | `RT-02`: escrita sem leitura — quatro superfícies exibiam dado sem fonte. |

---

**U-25 — A migração para Electron é trabalho reconhecido**

| | |
|---|---|
| **Onde** | `frontend.md` premissa 1; §4 (navegação) |
| **Hoje** | Premissa 1 diz que o mock é web e que shell de desktop "aparece só como nota de compatibilidade futura". A spec de v1 dizia que substituir fixtures "não toca componente nenhum". |
| **Muda para** | A plataforma-alvo do v1 é **Electron empacotado**, na matriz fechada de A16. A migração inclui: shell, `MemoryRouter`, CSP sem `unsafe-inline` e sem host externo, `contextIsolation`/`sandbox`, empacotamento, assinatura e deep links. Isso **é** trabalho de frontend, e precisa estar no plano. |
| **Por quê** | `DR-02`. |

---

**U-26 — Não há descoberta LAN**

| | |
|---|---|
| **Onde** | `frontend.md` §10 (3.1 → Rede), §12 |
| **Muda para** | Declarar que dois dispositivos na mesma rede, sem internet, **não** se encontram. O produto depende do DHT. **Emenda de 2026-12-22:** a frase é “O Uniduni encontra as outras pessoas pela internet. Dois computadores na mesma rede local, sem acesso à internet, não se encontram.” **Redação de 2026-12-24:** “Dois computadores na mesma rede local, sem acesso à internet, não se encontram.” |

---

**U-27 — "Invisível" é invisibilidade na interface, não anonimato de rede**

| | |
|---|---|
| **Onde** | `frontend.md` §8 (1.4, seletor de presença), §10 (3.1 → Rede) |
| **Hoje** | "Invisível" é apresentado como equivalente a estar offline para os outros. |
| **Muda para** | Continua verdadeiro **na interface**: quem está invisível não publica presença e aparece como offline. Mas o endereço continua sendo anunciado no DHT e é observável por quem participa dos mesmos tópicos. |
| **Por quê** | `T-24` / `L-20`. Prometer anonimato de rede que a arquitetura não entrega contradiz o princípio 3. |
| **Texto obrigatório** | "Invisível esconde você da lista de membros. Ele **não** esconde que este computador está conectado à comunidade — isso é visível para quem participa da mesma rede de distribuição." **Redação de 2026-12-24:** “Invisível esconde você da lista de membros, mas não esconde que este computador está conectado à comunidade: isso é visível para quem participa da mesma rede de distribuição.” |

---

**U-28 — O que está em claro no disco**

| | |
|---|---|
| **Onde** | `frontend.md` §10 (3.1, nova seção "Privacidade") |
| **Hoje** | A UX não fala do assunto. |
| **Muda para** | Uma seção curta declarando que **só a chave privada e as sementes são cifradas em repouso**: mensagens, nomes, anexos e a cópia da comunidade ficam em claro no disco. |
| **Por quê** | `T-36` / `L-21`. Cifrar o banco inteiro exigiria uma senha mestra, que reintroduz "esqueci minha senha" num produto sem servidor — a decisão é **não** cifrar e **dizer**. |
| **Texto obrigatório** | "As comunidades ficam salvas neste computador sem criptografia adicional. Quem tiver acesso a este usuário do sistema consegue ler o histórico. Sua chave de identidade, essa sim, fica protegida pelo cofre do sistema operacional." **Emenda de 2026-12-22 (L-2):** sem o cofre do sistema a última frase é falsa, e o parágrafo inteiro dá lugar a “Sua identidade está sem a proteção do cofre do sistema.” e “As comunidades e a sua chave privada ficam legíveis neste computador: quem tiver acesso a este usuário do sistema consegue ler o histórico e se passar por você. Ative o GNOME Keyring ou o KWallet, e o Uniduni passa a guardar a chave nele na próxima vez que abrir.” O indicador permanente que `backend-v2.md` §3.2 pede é um escudo cortado no pé do rail, em toda tela da conta. **Redação de 2026-12-24:** “As comunidades ficam salvas neste computador sem criptografia adicional: quem tiver acesso a este usuário do sistema consegue ler o histórico. Sua chave privada fica protegida pelo cofre do sistema.” Sem o cofre: “Sua identidade está sem a proteção do cofre do sistema” e “Quem tiver acesso a este usuário do sistema consegue ler o histórico, copiar sua chave privada e se passar por você. Ative o GNOME Keyring ou o KWallet, e o Uniduni passa a guardar a chave nele na próxima vez que abrir.” |

---

**U-29 — Sair da comunidade com o host offline sai localmente, mas os outros podem não saber**

| | |
|---|---|
| **Onde** | `frontend.md` §10 (3.1b, sair da comunidade); §15 (confirmações) |
| **Hoje** | A confirmação de saída não distingue host online de offline. |
| **Muda para** | A saída tem efeito local imediato nos dois casos. Com o host offline, a confirmação avisa que o aviso de saída só chega aos outros quando o host voltar. |
| **Por quê** | `L-22`: `member.leave` é a única op de não-mensagem que enfileira, porque o efeito local não depende do host. Se o host nunca voltar, os demais continuam vendo a pessoa no roster. |
| **Texto obrigatório** | (host offline) "Você vai sair agora neste computador. Como quem hospeda está offline, as outras pessoas só vão ver sua saída quando ela voltar." **Redação de 2026-12-24:** “Você sai agora neste computador. As outras pessoas só vão ver sua saída quando quem hospeda voltar a ficar online.” |
| **Emenda de 2026-11-30 (B72)** | O texto passa a ser verdade: a saída é entregue quando o host volta (`backend-v2.md` §11.1, emenda de 2026-11-30) — antes ela nunca saía da fila, nem com o host online. E ganha o segundo caso de L-22, que tem precedência sobre o de host offline: (aplicativo desatualizado para a comunidade, §7.2 regra 5) "Você vai sair agora neste computador. Como este aplicativo está desatualizado para esta comunidade, as outras pessoas só vão ver sua saída depois que você atualizar e abrir o aplicativo de novo." |
| **Emenda de 2026-12-02 (B15)** | O terceiro caso de L-22: o host está conectado, mas em outra versão (`backend-v2.md` §16.3, emenda de 2026-12-02). A saída também fica pendente, e dizer "quem hospeda está offline" seria falso. O estado `incompatible` só sai com o processo seguinte, por isso a frase pede para abrir o aplicativo de novo. (host em outra versão) "Você vai sair agora neste computador. Como este aplicativo e o de quem hospeda usam versões diferentes, as outras pessoas só vão ver sua saída quando as duas ficarem iguais e você abrir o aplicativo de novo." A precedência é: aplicativo desatualizado, host em outra versão, host offline. |

---

**U-30 — O seletor de emoji vira o ponto de aplicação de "uma reação = um emoji"**

| | |
|---|---|
| **Onde** | `frontend.md` §9 2.1 (reações) e §6 (composer); `backend-v2.md` §8.6 (`Reaction.emoji`, `Community.iconEmoji`) |
| **Hoje** | O seletor "não tem spec própria", e §9 2.1 só o descreve como "curado, sem dependência nova nem busca — mesma postura das 7 cores de cargo (§5.4)". O catálogo nunca foi enumerado. A garantia de que uma reação é **um** emoji vinha do `fold`, que recusava tudo que não fosse exatamente **1 grafema**. |
| **Muda para** | O catálogo curado passa a ser **normativo e enumerado**, e é a **única** origem de `emoji` que a interface submete em `reaction.set` e em `community.create`/`community.update` (`iconEmoji`). Não há campo livre, não há busca, não há catálogo completo do sistema — a mesma postura das 7 cores de cargo. |
| **Por quê** | `RISCO-01`: contar grafema dentro do `fold` tornava a interpretação do log função da versão de ICU do runtime, o que §1.5 proíbe. §8.6 passou a contar **code points**, e com isso o `fold` deixou de julgar "emoji-ness": ele aplica tetos determinísticos (1–8 code points, ≤ 32 bytes) e aceitaria `ab` como reação. A garantia migrou para a UI — e garantia sem ponto de aplicação declarado não é garantia. |
| **Emenda de 2026-12-22** | O seletor tem um campo de busca pelo nome em português, sobre estas mesmas 24 entradas. "Não há busca" valia para um catálogo do sistema, que continua não existindo. |
| **Catálogo (v1)** | 👍 ❤️ 😂 🎉 🚀 👀 🔥 ✅ 🙏 💡 😅 😮 😢 🤔 👏 💯 🐛 🛠️ 📌 ⚡ 🥳 🤝 ☕ 🌙 — 24 entradas distintas. Medido: máximo de **2 code points** e **7 bytes** por entrada (`❤️` e `🛠️` carregam `U+FE0F`), todas dentro do limite de §8.6. |
| **Renderização** | O chip renderiza **o que está no log**, não o que está no catálogo. Outra réplica pode ter appendado qualquer string dentro do limite de §8.6, o `fold` a aceita, e esconder estado aceito criaria divergência entre o que a réplica sabe e o que ela mostra. A UI não substitui, não trunca o valor e não quebra o layout: o chip tem largura máxima e o excedente é elidido visualmente. |
| **Não é constante de protocolo** | O catálogo **não** entra em §27.1. Ele não decide se uma op tem efeito — quem decide são os tetos de §8.6 —, então acrescentar ou remover emoji é decisão de produto, sem bump de `opVersion` e sem plano de compatibilidade. Duas instalações com catálogos diferentes interoperam: cada uma oferece o seu e ambas renderizam o do log. |

---

**U-31 — macOS sai da matriz de plataforma, e isso é dito**

| | |
|---|---|
| **Onde** | `frontend.md` §10 (3.1, "Sobre"); página/tela de download ou primeira execução; `adr-v2.md` A16 |
| **Hoje** | A UX supõe a matriz de quatro alvos de A16 (Windows x64, macOS arm64, macOS x64, Linux x64) e não fala de plataforma em lugar nenhum. |
| **Muda para** | O v1 roda em **Windows x64 e Linux x64 (glibc ≥ 2.31)**. macOS, Alpine/musl e ARM Linux ficam **fora de suporte**, declarado onde alguém possa tentar instalar. Como não sobrou alvo arm64, **não existe build para Apple Silicon nem para Linux ARM** — e não existe build "não suportado, use por sua conta": não existe build. |
| **Por quê** | A16, 2026-08-16: decisão de escopo, não resultado de gate. Sem máquina Apple não há como produzir nem manter a evidência que G0 exige — build empacotado, assinado, notarizado, 100 cold starts, crash e restart. Anunciar um alvo que ninguém consegue testar é exatamente o que a matriz fechada existe para impedir. |
| **Texto obrigatório** | "Este aplicativo roda em Windows e Linux. Não há versão para Mac." — sem "ainda", sem "em breve" e sem lista de espera, enquanto não houver máquina para sustentar o alvo. |
| **O que não muda** | Nada do produto. macOS nunca teve comportamento próprio na UX: não há tela, atalho ou fluxo que sumam com a remoção. O que sai é a promessa de plataforma. |

---
---

**U-32 — A fila de karaokê e o Modo Música entram no §9, 2.3 (emenda de 2026-08-28)**

| | |
|---|---|
| **Onde** | `frontend.md` §9 2.3 (canal de voz) e 2.3.1 (painel da chamada); `backend-v2.md` §16.4 (fila) e §17.5 (Modo Música, emenda) |
| **Hoje** | O §9, 2.3 descreve a barra de controles como "mudo, ensurdecer, câmera, compartilhar tela, sair, atalho de configuração de dispositivo" — a fila de karaokê do modo fila (§6.6 `speechMode = 1`) e a captura de áudio do sistema não existiam na tela. |
| **Muda para** | **Barra de controles (2.3)** ganha dois botões de 24px no mesmo corpo circular dos vizinhos: **Modo Música** (`Music`, e `AudioLines` quando tocando — a troca de ícone é a pista de §5.4, cor nunca é pista única) e **Gravação local** (`Circle` → `Square` enquanto grava). **Painel da fila**, só em canal `speechMode = 1`, como faixa `border-t` abaixo da barra de controles, na anatomia de painel de 2.3.1 (`border-subtle`, padding 12px): rótulo `caption` caixa-alta "Fila (karaokê)"; pill de estado "fila fechada" no tom de aviso lavado a 15% (construção do `Badge`, semelhança do `StatusBanner`); ações de lista como botões de ícone com **44px de alvo no Mobile e 32px onde há ponteiro** (o precedente do botão de sair de 2.3.1), sempre com `Tooltip` — coroa (dar a vez), relógio (+1 min), skip (pular), user-minus (tirar da fila); o card do palco em `surface-elevated` com contagem em `tabular-nums`. **Painel do Modo Música**, só enquanto ativo (ou com erro a mostrar): volume no `Slider` de §6 e a preferência de microfone mudo no `Checkbox` de §6 — nenhum input nativo estilizado à mão. |
| **Por quê** | O primeiro pouso da fila inventou CSS que o projeto já tinha resolvido: botão com `hover:brightness` à mão, `input[range]` com `accent-*`, checkbox cru, e alvos de toque de 32px num painel que o Mobile usa. Além de divergir visualmente, violava duas regras escritas — §5.4 (a música tocando mudava só de cor) e a convenção de 44px/32px do shell. A refatoração não muda comportamento nenhum: os mesmos comandos de §16.4, os mesmos estados, só a superfície. |
| **Regra de esconder × inativo** | "Entrar na fila" **some** quando a fila está fechada — a pill diz o porquê; botão visível e morto seria decorativa (§15, mesmo argumento do botão de tela de 2.3.1). As ações de moderação (coroa, relógio, skip, remover) **não renderizam** para quem não tem `voice_mute_others` — §15 manda esconder, nunca desabilitar por permissão. |
| **O que não muda** | A barra de controles continua 24px/`size-11` circular; mudo e ensurdecer continuam na barra de usuário; o painel recolhido (2.3.1) ganha o botão "Música" na linha 2 com a mesma regra de ícone trocado da câmera e da tela, e nada mais. |

---

**U-33 — A conversa direta é uma superfície nova inteira (§31)**

| | |
|---|---|
| **Onde** | `frontend.md` §3 (destino novo na Camada 2), §8 1.1 (rail e barra de usuário), §9 2.1 (a conversa reusa a anatomia do canal de texto), §10 3.1 (política de contato e notificação); `backend-v2.md` §31 inteira, com §31.9, §31.11, §31.13, §31.16 e §31.19 como fonte |
| **Hoje** | Não existe. Toda a UX de `frontend.md` é **por comunidade**: o rail lista comunidades, o canal pertence a uma, a permissão vem de um cargo e a moderação tem um host. Numa conversa direta não há nenhuma das quatro coisas, e nenhuma tela atual sobrevive sem tradução. |
| **Muda para** | Uma **lista de conversas** e uma **conversa**, nas duas colunas que o shell já tem: a lista ocupa o slot da lista de canais (240px) e a conversa o slot de conteúdo. A linha de conversa mostra avatar, nome de exibição **e o `handle` de §6.1 sempre junto** (§31.16.3 não tem `collision`: numa dupla não há conjunto em que colidir, e a mitigação (a) de **L-5** vale aqui mais forte, porque para falar com alguém é preciso já ter a chave dele), o trecho da última mensagem, a hora e o contador de não-lidas de §31.11. A conversa reusa a anatomia de 2.1 — grupo de mensagens por autor, divisor de "Novas mensagens", composer, responder, editar, deletar, reagir — e **perde** o que é da comunidade: sem thread, sem menção, sem cargo, sem fixar, sem moderação, sem link de canal. |
| **Os cinco estados de conversa (§31.9)** | `pending-out`, `pending-in`, `accepted`, `blocked` e `left` são estado **local**, e os cinco têm aparência distinta. `pending-out` — a conversa existe e o composer funciona (escrever é sempre possível, §31.10), com uma faixa dizendo que o outro ainda não aceitou e que **por isso nada aparece como entregue** (regra 1: aceitar é o que cria o core do outro lado, logo não existe `ack` dele). `pending-in` — não é conversa ainda, é **pedido** (abaixo). `accepted` — a conversa plena. `blocked` — modo histórico legível, sem composer, com a ação de desbloquear; a lista o mostra com o ícone esmaecido, como a comunidade encerrada de **U-17**. `left` — some da lista; o que sobrevive no disco é a linha mínima de §31.19, e o texto de esquecer já disse isso. **Emenda de 2026-11-28 (B78):** `left` não é final. Se a pessoa escrever de novo, a conversa volta como **pedido** (§31.9 regra 9), com só o que veio depois do esquecimento; se eu a reabrir, volta ao estado derivado (regra 8), também sem o esquecido. |
| **O pedido não aceito** | `pending-in` entra numa seção própria no topo da lista, com contador — e **não** como uma conversa comum, porque aceitar é um ato (§31.9 regra 1) e o desenho não pode fazer o aceite acontecer por engano ao abrir. O pedido mostra quem é (nome, `handle`, avatar) e quantos registros do par já chegaram (`pendingRecords`), com três ações: **aceitar**, **bloquear** e **esquecer**. O teto de §31.9 regra 4 tem superfície: cheio, os pedidos novos são recusados com `E_LIMIT_EXCEEDED`, e a lista diz isso na própria seção — **não há descarte silencioso do mais antigo**, então um teto atingido que não aparecesse na tela seria pedido perdido sem ninguém saber. |
| **Rótulos de entrega, e o que eles não podem dizer** | A tabela de §31.11 é fechada: `written`, `delivered`, `undelivered`, `deleted`. Só as **próprias** mensagens levam rótulo. `undelivered` aparece como "não entregue" **com o tempo desde a escrita** e **nada mais** — a UI é proibida de afirmar a causa (**L-26**), e a proibição não é estética: `undelivered` é literalmente indistinguível entre o par offline e o par que bloqueou (§31.9 regra 2, **L-28**). Escrever "ele está offline" seria inventar o fato que o protocolo recusa dar. Pela mesma razão `delivered` **não** pode ser rotulado "lido": o `ack` só avança quando o par **escreve**, e atesta que os registros chegaram, não que alguém os leu (§31.11). |
| **Marca de ordem provisória (L-27)** | Mensagem com `ackAhead` leva uma marca discreta na própria mensagem e a faixa afetada leva um rótulo de **ordem provisória**, com o texto explicando que a posição foi declarada pelo autor e não confirmada pela ordem causal. Marcado, nunca corrigido e nunca escondido: não há terceiro a enganar numa dupla, e recusar o registro daria a um contador quebrado o poder de parar a conversa (§31.6). `clockSkewed` usa a mesma gramática de marca, com o texto do relógio. **Emenda de 2026-11-30 (B79):** a marca também acende, legitimamente, enquanto as mensagens que o autor diz ter visto ainda não chegaram aqui, e some quando elas chegam (`backend-v2.md` §31.6). O texto não atribui a posição ao autor: "Quem escreveu diz ter visto mensagens que ainda não chegaram aqui. A posição é provisória até elas chegarem — ou fica assim, se elas não existirem." |
| **Recarga obrigatória por `dm.reordered`** | É o único evento de §31.16.2 que a UI **não pode** tratar como "reconsultar se quiser": a história mudou de ordem a partir de `fromOrdSum` (§31.13, inserção retroativa), e a lista renderizada deixou de ser a corrente. A recarga daquela faixa é obrigatória, e o desenho precisa aguentá-la sem salto de rolagem — a âncora é a mensagem que estava sob o cursor, como no divisor de não-lidas de 2.1. |
| **Estados de sincronização** | Os sete de §31.13 (`synced`, `catching-up`, `stalled`, `peer-offline`, `unauthorized`, `forked`, `desynced`) entram no cabeçalho da conversa na gramática dos estados transversais de `frontend.md` §3 — faixa, não modal, porque a conversa continua legível em todos eles. Dois deles têm consequência que a faixa precisa nomear: `desynced` **impede escrever** (`E_DM_FORKED`) e espera o próximo contato com o par (§31.13, §103.1), e `forked` para de appendar e oferece exportar e escolher o ramo (§18.9), sem merge automático. `unauthorized` usa exatamente o mesmo texto que `peer-offline` — distingui-los na tela desfaria **L-28** por um caminho lateral. **Emenda de 2026-12-02 (B70):** `forked` não oferece exportar nem escolher ramo — a cópia que vale é a do par, e a conversa fica só para leitura no computador que divergiu (`backend-v2.md` §31.13). |
| **Texto obrigatório — esquecer conversa (L-25)** | **Redação de 2026-12-22**, em três parágrafos: “Isto apaga as mensagens desta conversa deste computador e não pode ser desfeito.”; “Esquecer não é bloquear: se esta pessoa escrever de novo, a conversa volta como pedido, sem as mensagens apagadas.”; “Uma marca mínima da conversa permanece no disco: sem ela, escrever de novo para esta pessoa corromperia a cópia que ela tem. Apagar tudo só é possível apagando a identidade.” **Recusar um pedido** é o mesmo comando e tem texto próprio: “O pedido sai da sua lista e as mensagens que chegaram com ele são apagadas deste computador. A pessoa não é avisada.”; “Recusar não é bloquear: se esta pessoa escrever de novo, o pedido volta, sem as mensagens apagadas.”; “Uma marca mínima do pedido permanece no disco: sem ela, uma conversa futura com esta pessoa corromperia a cópia que ela tem.” Junto vão o rascunho, o anexo escolhido e o trecho citado, que moram só na tela (2026-12-23). Redação anterior: "Isto apaga as mensagens desta conversa desta máquina e não pode ser desfeito. Uma marca mínima da conversa **permanece no disco** — sem ela, escrever de novo para esta pessoa corromperia a cópia que ela tem. Apagar tudo só é possível apagando a identidade. Esquecer não é bloquear: se esta pessoa escrever de novo, a conversa volta como pedido, sem as mensagens apagadas." (a última frase é da emenda de 2026-11-28, B78 — até ela, esquecer recusava o par em silêncio, como um bloqueio que ninguém pediu) `dm.forget` está na classe `main-confirmed` de §15.3, então o modal é obrigatório de qualquer forma; o que **U-33** fixa é que ele nomeia a consequência exata, na regra de §15. **Redação de 2026-12-24:** esquecer: “As mensagens desta conversa são apagadas deste computador. Não pode ser desfeito.”, o segundo parágrafo sem mudança, e “… corromperia a cópia que ela tem. Só apagar a identidade apaga tudo.”; recusar: “O pedido e as mensagens dele são apagados deste computador. A pessoa não é avisada.”, “Recusar não é bloquear: se ela escrever de novo, o pedido volta.” e a marca mínima sem mudança. |
| **Texto obrigatório — bloquear (L-28)** | "A outra pessoa **não é avisada**. Para ela, você fica igual a alguém desligado." Sem eufemismo e sem promessa de invisibilidade: o bloqueio é silencioso porque avisar transformaria o bloqueio num sinal para escalar (§31.9 regra 2), e quem bloqueia precisa saber que o silêncio é o mecanismo, não um efeito colateral. |
| **Voz numa conversa direta (L-29)** | A chamada de dois usa o painel de chamada de 2.3.1 sem roster, sem fila e sem ocupação — numa dupla o roster é a própria conversa (§31.15). Quando ela falha, o desfecho é `conn-failed` **com o diagnóstico de rede de §99** e **sem oferecer relay**: não há relay voluntário numa DM, porque ele pressupõe um terceiro que não existe. O texto diz que a chamada precisa de pelo menos um dos dois alcançável, e o que **não** pode aparecer é o caminho de recuperação que §17.7 oferece na comunidade — oferecer o que não existe é pior do que declarar a falha. **Emenda de 2026-12-10:** a L-29 foi retirada em 2026-12-06 (`backend-v2.md` §25.8): cada lado serve o relay ao outro pelo `p2p-dm/1` (§17.3, §31.15), e a frase sobre "pelo menos um dos dois alcançável" e "não há terceiro" passou a ser falsa. A faixa de falha mostra só o diagnóstico de §99; a regra de não oferecer o caminho de §17.7 continua, porque o relay do túnel é automático e o voluntário está fora do v1. |
| **Política de contato (§31.9 regra 5)** | `dmContactPolicy` entra em 3.1 como escolha de duas opções, default "qualquer pessoa", **com o custo escrito junto**: em "só quem tem comunidade em comum", ninguém de fora consegue falar com você pela primeira vez. É a única defesa real contra Sybil num sistema em que identidade é gratuita (**L-8**), e é local — não muda o protocolo e não é visível para ninguém. |
| **Perfil é por conversa** | `dm.setProfile` (§31.16.1) escreve `displayName`/`avatarColor` **naquela conversa**, não globalmente: não há perfil de comunidade a herdar. O ponto de edição fica no cabeçalho da conversa, e o piso de §31.7.5 (2–32 code points) é validação de formulário na regra de §13, inline — um nome vazio faz o registro ser recusado pelo `dmFold` e o lado inteiro virar `invalid`, o que na tela seria uma conversa que nasce morta em silêncio. |
| **O que não existe, e a ausência é o contrato** | Não há **"enviando"**, **"falhou"**, **"na fila"** nem **"tentar de novo"**. `dm.send` é síncrono e a mensagem é final assim que escrita (§31.10): não há outbox, e os cinco estados de outbox de §31.11 não são declarados porque não podem ocorrer. O cliente de IPC-R reflete isso — não existem `dmRetry` nem `dmCancelQueued` (§105) —, e o composer não pode inventar um estado intermediário que o núcleo não tem. Também não há **confirmação de leitura** (§31.5), **menção**, **thread**, **fixar**, **busca global na DM** (§31.16.3 não a declara) nem qualquer ação de moderação. |
| **Regra de esconder × inativo** | "Aceitar" e "bloquear" existem **só** em `pending-in`; "desbloquear" **só** em `blocked`. Nada de botão visível e morto — é a regra de §15, e o precedente é o de U-32. A exceção é o composer em `desynced`/`forked`: ele **fica visível e desabilitado**, com a faixa dizendo o porquê, porque aqui o estado é temporário e sumir com o composer faria a conversa parecer somente-leitura por natureza. **Emenda de 2026-12-02 (B70):** em `forked` o estado não é temporário neste computador; o composer continua visível e desabilitado porque a faixa diz onde a conversa segue. |
| **Aviso de armazenamento (`backend-v2.md` §31.18, emenda de 2026-12-01, B82)** | Acima de `P2P_DM_STORAGE_WARN_BYTES` (1 GiB no default), uma faixa no topo da conversa: "Esta conversa com X já ocupa N neste computador, e o app não apaga nada sozinho. Esquecer a conversa libera esse espaço; bloquear faz parar de receber o que chega." Ao lado, **"Esquecer conversa"** e **"Bloquear"** — cada um só quando o estado da conversa o permite (a regra de esconder × inativo abaixo), e cada um abre o mesmo modal do menu, com o texto obrigatório de L-25 ou L-28. O que se mede é o que esquecer libera: o texto das mensagens e os anexos baixados. Nada é truncado sem a pessoa escolher. **Redação de 2026-12-24:** “… e o Uniduni não apaga nada sozinho. Esquecer a conversa libera o espaço, e bloquear impede que mais mensagens cheguem.” |
| **O que não muda** | O design system inteiro (§5), a biblioteca de componentes (§6), a anatomia da mensagem e do composer de 2.1, o painel de chamada de 2.3.1, os alvos de 44px/32px e a regra de cor nunca ser pista única (§5.4). U-33 não pede componente novo — pede um destino novo montado com o que já existe. |
| **Em aberto, e declarado** | **Onde a DM mora na navegação** e **como a notificação dela é configurada** são **B63**, e não se derivam de §31: a primeira é escolha de arquitetura de informação e a segunda esbarra em `settings.setNotifications` ser por comunidade, que uma DM não tem. As duas propostas estão escritas em B63. **Emenda de 2026-09-09:** as duas foram decididas e esta linha ficou para trás — `backend-v2.md` §31.16 (emenda de 2026-09-04) ratificou a conversa como entrada no topo do rail (a) e a configurou com o flag global mais o **mudo por conversa** (b), e `frontend.md` §10 3.1a (2026-09-09) estendeu os dois ao retorno sonoro. Não há nível por conversa, e a ausência é decidida: uma conversa não é uma comunidade. O resto de U-33 nunca dependeu delas. `lag` e as listas de `partialInterpretation` chegam à UI como `0` e vazias enquanto a fonte não existir (§105.7) — a superfície **não anuncia** número que ninguém mediu. |
| **Por quê** | §31.24 declara **L-25 a L-29**, e as cinco linhas da coluna "Superfície de UI obrigatória" daquela tabela são requisito normativo, não escolha de produto: sem elas, cinco limitações reais do sistema ficariam invisíveis para quem as sofre. O resto é derivação do contrato de §31.16 — 14 comandos, 12 eventos e 5 queries que já existem (§105) e que nenhuma tela consumia. |

**Emenda de 2026-09-05 — a chamada de DM precisa de superfície fora da conversa.** A linha
"Voz numa conversa direta (L-29)" acima diz que a chamada usa o painel de 2.3.1, e 2.3.1 é
justamente **a superfície que sobrevive à navegação** (§11 C11: "a chamada pode ser de uma
comunidade que nem está aberta, e este painel é o que diz isso"). Na DM isso não estava
escrito, e o produto tirava a conclusão contrária: atender e desligar existiam **só** no
cabeçalho da conversa, sob a guarda de ser a conversa aberta. Uma chamada que chegasse com o
app noutra conversa — ou numa comunidade — não tinha superfície nenhuma: não dava para
atender, não dava para recusar, e "voz é uma só" (§15.4) ainda impedia iniciar outra, com um
erro sobre uma chamada que ninguém via.

O que a emenda fixa: **a chamada de DM ocupa o mesmo slot do painel de chamada** — acima da
barra de usuário, com a largura dela — sempre que houver chamada, nos três estados que a têm
(`recebendo`, `chamando`, `na-chamada`). Ele **some** quando a conversa da chamada é a que
está na tela, onde o cabeçalho já oferece isso e mais (mudo, câmera, tela e o palco): repetir
o mesmo par de botões 8px acima é o argumento que já tirou mudo e ensurdecer do painel da
comunidade. Atender **leva para a conversa**, porque a imagem e o mudo moram lá; uma chamada
atendida sem eles é a metade que ninguém pediu.

O que ele **não** traz continua sendo a tabela de remoções de §31.15: sem roster, sem
ocupação, sem fila, sem revogação — e sem relay (**L-29**), aqui como no cabeçalho. Os rótulos
não afirmam nada sobre o outro lado: "Chamando…" é fato local, não "está tocando lá".

**Emenda de 2026-09-05 — de onde sai o divisor de "Novas mensagens".** A linha "Muda para"
exige o divisor, e ele não era derivável: §31.16.3 dava `unread.count` (**quantas**) e não o
watermark (**onde**). `query.dmMessages` e `query.dmConversation` passam a devolver
`lastReadOrdSum` e `lastReadAuthorKey` (§31.16.3, emenda da mesma data). Duas regras de tela
acompanham: o corte é **congelado na abertura** — abrir marca como lida logo em seguida, e um
divisor que seguisse o watermark sumiria no mesmo quadro em que apareceu — e a comparação usa
o `ordKey` **inteiro** de §31.6, senão o divisor discorda do selo no empate de `ordSum`.

**Emenda de 2026-09-05 — a conversa em foco não acumula não lidas.** A contagem de §31.12 é
por watermark e não sabe o que está na tela: sem remarcar ao receber, a conversa aberta ganhava
selo sobre si mesma. O renderer remarca ao chegar lote com `hasIncoming` (§31.16.2) na conversa
em foco — e **só** com ele: um lote só meu não tem o que dar por lido.

**Emenda de 2026-09-09 — navegação mobile de DM e atendimento sem chamada órfã.** O shell
mobile opera com alternância de colunas (`mobilePane: "channels"` e `mobilePane: "content"`,
`frontend.md` §3). Ao selecionar uma conversa na lista de DMs (`DmList`) ou pelo modal de
abertura de nova conversa (`DmNovaConversaModal`), o estado de navegação é obrigado a avançar
o painel para `"content"`. Sem isso, o conteúdo da conversa permanecia oculto em telas
móveis (`hidden tablet:flex`). Da mesma forma, ao acionar "Atender" no painel recolhido de
chamada (`DmCallPanel`), a ação deve obrigatoriamente avançar `mobilePane: "content"` em
conjunto com a abertura da conversa: como o painel recolhido se oculta quando a chamada
corresponde à conversa aberta, mantê-la no painel `"channels"` orfanava o usuário da tela,
deixando-o em chamada ativa sem controles de mudo, vídeo ou encerramento.

**Emenda de 2026-09-09 — resiliência do painel de chamada fora do cache local.** Caso uma
chamada direta seja recebida ou iniciada antes de a respectiva conversa ser carregada no
cache local da UI (`conversa === undefined`), o painel de chamada (`DmCallPanel`) **não pode
se ocultar** nem travar. Ele renderiza em modo de contingência, expondo unicamente a ação
de encerramento/recusa com o identificador do par derivado da chave pública crua. Nenhuma
chamada pode existir sem superfície de terminação acessível na UI.

**Emenda de 2026-09-09 — completude da anatomia de mensagens de DM (§9 2.1).** A conversa
direta reusa a anatomia completa de mensagens de comunidade (§9 2.1): responder, editar,
apagar e reagir são ações obrigatórias em toda mensagem válida (não-tombstone). Responder
vincula `replyTo` ao composer com citação prévia e ação de cancelamento; editar oferece
edição inline exclusiva para mensagens de autoria própria; apagar grava tombstone causal;
e reagir despacha alternância de reações com consolidação de contadores. No `DmComposer`, o
envio é estritamente bloqueado enquanto houver anexo em processamento/upload (`anexando`),
eliminando o envio acidental de mensagens desprovidas do anexo esperado.

**Emenda de 2026-09-09 — edição de perfil por conversa e validação pré-core (§31.7.5, §13).**
O modal de perfil por conversa (`dm.setProfile`) acessível pelo cabeçalho da DM valida
obrigatoriamente o tamanho do nome de exibição no intervalo de 2 a 32 code points Unicode
antes do despacho do comando. Enviar nome vazio ou fora dos limites resultaria em rejeição no
`dmFold` do core e estado `invalid`, corrompendo a conversa em silêncio.

**Emenda de 2026-09-09 — chamada concorrente sob a regra "voz é uma só" (§15.4, §20.3).**
O botão "Chamar" no cabeçalho da DM fica suprimido se o usuário já estiver em qualquer
chamada ativa. Se uma chamada de DM for recebida com sessão de voz já em andamento, o sistema
recusa a nova chamada e emite notificação informativa em toast avisando sobre a chamada
descartada do par.

**Emenda de 2026-09-09 — ações de admissão em pedidos abertos diretamente (`pending-in`).**
Se uma conversa em estado `pending-in` for acessada diretamente (via inserção de chave pública
ou busca), a visualização da conversa exibe faixa superior com os botões "Aceitar" e
"Bloquear" (§31.9 regra 1), garantindo que a admissão nunca ocorra por engano e que as
ações normativas estejam disponíveis em qualquer rota de acesso à conversa.

**Emenda de 2026-09-13 — a chamada recebida ganha cartão próprio.** Até aqui a chamada que
chega tinha o toque em laço de `frontend.md` §10 3.1a e duas superfícies pequenas: uma linha no
painel acima da barra de usuário (emenda de 2026-09-05) e o botão "Atender" no cabeçalho da
conversa. Nenhuma dizia **quem** com o peso do momento, e a primeira some no Mobile com o
conteúdo em foco (§16) — o aparelho tocava sem nada na tela para atender. Fica decidido:

| | |
|---|---|
| **O quê** | Um cartão flutuante (`DmChamadaRecebida`) enquanto a chamada estiver em `recebendo`, em **qualquer** destino e breakpoint: avatar G do par com anel e halo em `accent`, "Chamada recebida" em `text-caption`, o nome em `text-heading-2`, o `handle` embaixo (L-5) e dois botões de 44px — **Recusar** (destrutivo) e **Atender** (primário). Topo da janela, centrado, 340px no Tablet/Desktop e largura total menos 16px de cada lado no Mobile. |
| **Uma superfície, não três** | Em `recebendo` o painel acima da barra de usuário **não aparece** e o cabeçalho da conversa não repete "Atender" nem a faixa "Chamada recebida" — o argumento que tirou mudo e ensurdecer do painel da comunidade (§9, 2.3.1). O painel volta em `chamando` e `na-chamada`, como antes. |
| **Não modal, salvo quando precisa** | O cartão não escurece a tela e não tira o foco de quem está escrevendo. A exceção é medida: com um modal de §6 aberto, o `<dialog>` modal torna inerte tudo o que não é ele, inclusive o que estiver acima no top layer (Chrome 151). Nesse caso o cartão sobe como modal por cima, com fundo transparente e foco no próprio cartão — nunca num botão, para um Enter que vinha do formulário não recusar a chamada. `Esc` não recusa. |
| **Contingência** | Sem a conversa no espelho (emenda de 2026-09-09), o cartão mostra "Conversa direta" com o telefone no lugar do avatar e só **Recusar**: não há para onde levar a chamada, e nenhuma chamada fica sem superfície de terminação. |
| **Motion** | Entrada `call-in` (180ms, desce 8px, `ease-out`) e halo `call-ring` em loop de ~1.2s (§5.9). O halo é decorativo: com `prefers-reduced-motion` ele some, e o anel estático e o texto continuam dizendo o estado. |
| **O que não muda** | O catálogo de sons de 3.1a, a regra de não afirmar nada sobre o outro lado ("Chamada recebida" é fato local), "atender leva para a conversa" (emenda de 2026-09-05) e o avanço de `mobilePane` (emenda de 2026-09-09). |

**Emenda de 2026-09-13 — o nome do contato, deste aparelho.** Quem conversa com alguém
precisa poder chamá-lo pelo nome que conhece — "Mãe" em vez do nome que a pessoa escolheu.
Não é o apelido de `frontend.md` §8 1.4 (premissa 11: auto-atribuído, viaja no log) nem o
`dm.setProfile` de "Perfil é por conversa" acima (o **meu** nome, que o par vê). É o nome que
**eu** dou ao par, e a diferença decide o desenho:

| | |
|---|---|
| **Natureza** | Preferência local deste aparelho, na mesma store e com a mesma disciplina do mudo por conversa de B63(b): não replica, não avisa ninguém, **nenhum comando, evento ou tabela nova** — o núcleo não o conhece. A chave é o `conversationId`, que já inclui a identidade local (§31.2): uma identidade nova nesta máquina não herda os nomes da anterior. Esquecer a conversa apaga o nome com ela (L-25). |
| **Onde se edita** | "Renomear contato" no menu "⋯" do cabeçalho da conversa ("Mudar o nome do contato" quando já há um). Existe em `accepted`, `pending-out` e `blocked`; **não** em `pending-in` — pedido ainda não é contato (§31.9 regra 1). **Redação de 2026-12-24:** o item é sempre “Renomear contato”, haja nome ou não. |
| **O formulário** | Modal de 440px. Antes do campo, **quem** está sendo renomeado: avatar, o nome que a pessoa usa e o `handle`. Campo "Nome do contato" com a regra de §13 do apelido de 1.4 — opcional, até 32 code points, contador, espaços colapsados, e **vazio remove** em vez de errar. Hint: "Só você vê este nome, e só neste aparelho. A pessoa não é avisada." "Usar o nome da pessoa" desfaz, e só aparece quando há o que desfazer (§15). **Redação de 2026-12-24:** o campo é “Nome” (o título do diálogo já diz de quê), e o hint fala em “neste computador”. |
| **Onde aparece** | Em todo lugar que nomeia o par: lista de conversas e pedidos, cabeçalho, autor e citação das mensagens **dele**, "digitando…", faixas, composer, confirmações de bloquear e esquecer, tiles de vídeo, painel da chamada e o cartão de chamada recebida. As **minhas** mensagens nunca passam por ele. |
| **L-5 continua valendo** | O `handle` segue ao lado do nome, sempre, e o nome que a pessoa escolheu fica a um passar de cursor ("Nome que a pessoa usa: …"). Renomear é dar nome, não esconder quem a pessoa diz ser — e o nome que eu mesmo dei é o único que o par não consegue forjar. |

**Emenda de 2026-12-10 — quem é a pessoa do outro lado.** A conversa direta só sabia dizer o
nome que o par escolheu, e às vezes nem isso: o pedido que eu mandei e ainda não foi aceito
aparecia como os 8 primeiros caracteres da chave (§31.16.3), e o pedido recebido chegava com o
`handle` no lugar do nome — a composição não entregava o perfil ao `dm.hello` de gênese
(`backend-v2.md` §31.5, emenda de 2026-12-10, corrigido). O nome do contato da emenda acima só
era achado por quem abria o "⋯" do cabeçalho.

| | |
|---|---|
| **Em comum** | `query.sharedCommunities` (`backend-v2.md` §31.16.3, emenda de 2026-12-10): as comunidades abertas nesta conta em que a pessoa é membro ativo, pelo mesmo predicado da política de contato (§31.9 regra 5). Uma consulta para a lista inteira, refeita em `members.changed`, `community.changed`, `community.joined`/`left` e a cada recarga da lista de conversas. "Nenhuma comunidade em comum" só aparece **depois** da resposta. |
| **Cabeçalho** | Sob o nome e o `handle`, a linha "Em comum: A · B (+N)" (duas comunidades e o resto em número) ou "Nenhuma comunidade em comum". O nome é um botão que abre o cartão da pessoa. |
| **Cartão da pessoa** | `Popover` de §6 ancorado no nome (bottom sheet no Mobile): avatar; o nome mostrado; "Nome do contato · só você vê" quando ele existe; "Nome que a pessoa usa: …" quando o mostrado é outro; o `handle`; as comunidades em comum, cada uma com o nome e o apelido que a pessoa usa nela; a chave pública inteira com "Copiar" (**L-24**, como U-34); e "Dar um nome a este contato" / "Mudar o nome do contato", nos estados em que renomear existe, abrindo o modal da emenda acima. **Redação de 2026-12-24:** o botão é “Renomear contato” nos dois casos. |
| **Nome sem nome** | Quando o que veio do par não é um nome — o prefixo da chave, ou o `handle` de uma gênese anterior a esta emenda —, toda superfície da conversa (lista, pedido, cabeçalho, cartão, modal de renomear, chamada recebida) nomeia a pessoa pelo nome que ela usa na **primeira** comunidade em comum (ordem do rail). Nunca passa por cima do nome do contato nem de um nome escolhido na conversa; o `handle` segue ao lado (L-5) e o passar de cursor diz de onde o nome veio ("Nome que a pessoa usa em <comunidade>"). |
| **Menu da linha** | Botão direito, long-press e Shift+F10 numa linha de conversa (não de pedido) abrem, no ponto do gesto, **o mesmo menu** do "⋯" do cabeçalho. "Onde se edita", acima, ganha dois lugares: este menu e o cartão. |
| **O pedido** | O cartão do pedido mostra "Em comum: …" ou "Nenhuma comunidade em comum", e "N mensagens esperando" no lugar de "N registros recebidos" (`pendingRecords` conta mensagens projetadas). Clicar nele **lê**: a conversa abre com a barra Aceitar/Bloquear, e nada nesse caminho aceita (§31.9 regra 1; a seção própria e o aceite só pelo botão continuam). "Recusar" — que é `dm.forget` — tem confirmação própria, "Recusar o pedido de X?", e o texto continua nomeando a marca mínima que fica (**L-25**). |
| **Fora da conversa** | `frontend.md` §8 1.4 (emenda de 2026-12-10): o popover de perfil de membro ganha a linha "Nas suas conversas: <nome>" quando há nome de contato para aquela chave. Em nenhum outro lugar da comunidade o nome do contato aparece. |
| **Meu nome na conversa** | "Editar meu perfil nesta conversa" nasce com o nome que eu uso **nesta** conversa, e não com o da identidade — quem já tinha trocado via o nome voltar ao abrir o modal. |

**Emenda de 2026-12-10 — a conversa a partir da comunidade.** A única porta de entrada da
conversa direta era colar os 64 caracteres da chave em "Nova conversa" (**L-24**). Numa
comunidade a chave já está na tela — `Member.identityId` **é** a identidade, e `dm.open` deriva
a conversa dela (§31.2 regra 1) —, e nenhuma superfície de pessoa oferecia falar com ela.

| | |
|---|---|
| **Onde** | No menu de contexto de membro (`frontend.md` §6, 1.3), logo depois de "Ver perfil" — o que o leva ao painel de membros, à linha de participante de voz, ao tile da chamada e ao autor da mensagem (botão direito no avatar ou no nome; o corpo da mensagem continua com o menu da mensagem) —, e como botão no popover de perfil (1.4). Nunca para a própria pessoa (§31.2 regra 5). |
| **O rótulo segue o estado** | Sem conversa: "Enviar pedido de conversa". `left`: "Voltar a conversar". `pending-out`: "Ver pedido enviado", com "Aguardando resposta". `pending-in`: "Ver pedido recebido". `blocked`: "Ver conversa bloqueada". `accepted`: "Enviar mensagem". Os quatro últimos só levam à conversa. |
| **Pedir confirma** | "Enviar pedido de conversa" e "Voltar a conversar" abrem uma confirmação com a pessoa (avatar, nome que ela usa na comunidade, `handle`) e o que acontece: "<nome> vai receber um pedido e decide se aceita. Até lá, o que você escrever aparece como não entregue." Em `left`, o texto diz os dois desfechos possíveis, porque `dm.open` **retoma** a conversa e o estado de volta é derivado no núcleo (aceita, se já tinha sido, ou se o pedido esquecido era dela; pedido meu, no resto). Leva o texto de entrega de quem abre e, com a política restrita, a nota de §31.9 regra 5 sobre a política **desta** conta. Não é modal de perigo: `pending-out` é local e esquecer o desfaz. Só depois de `dm.open` responder a tela vai para as conversas; falhou, ela fica onde estava, com o motivo. |
| **Nunca aceita por aqui** | `dm.open` sobre `pending-in` **aceita** (§31.9 regra 1). Este caminho nunca o chama nesse estado, nem quando um pedido da pessoa chega com a confirmação aberta: ao confirmar, a ação é relida e só leva ao pedido. |
| **"Aguardando" visível** | A linha `pending-out` da lista troca o trecho da última mensagem por um relógio e "Pedido pendente" (§5.4: nunca só cor), com "Pedido enviado · aguardando resposta" na dica da linha — a frase inteira não cabe nos 240px ao lado da hora; a faixa da conversa continua; o menu e o popover dizem "Ver pedido enviado · Aguardando resposta". Nenhum texto diz "recusado": recusa, bloqueio e ausência são indistinguíveis (**L-28**). |
| **Os dois tetos** | O `E_LIMIT_EXCEEDED` que `dm.open` e `dm.accept` devolvem é o de `P2P_DM_MAX_CONVERSATIONS` (§31.18), e vira o aviso "Você chegou ao limite de conversas desta conta. Esqueça uma para começar ou aceitar outra." Ele acendia a faixa de "fila de pedidos cheia", que é o teto de **pedidos recebidos** (§31.9 regra 4) — recusado do lado de quem recebe, sem chegar a comando nenhum. A faixa saiu; a superfície daquele teto, que **O pedido não aceito** exige, espera o sinal do núcleo (**B92**). |

**Emenda de 2026-09-09 — ciclo de vida e teardown estrito de hardware de mídia WebRTC (§17.2, §17.4, §17.5, §10 3.1).**
1. **Serialização e cancelamento em `CameraDaChamada` (§17.2, §17.4):** As operações de `ligar` e `desligar` câmera são serializadas por fila assíncrona interna e versionadas por número de geração (`#geracao`). Se um encerramento de chamada (`leave`), troca de canal (`join`) ou desligamento local ocorrer enquanto a captura aguarda a inicialização do dispositivo físico ou permissão do SO, a trilha de hardware concedida posteriormente é imediatamente cancelada (`track.stop()`) sem anexação à malha e sem deixar o LED de hardware aceso.
2. **Ciclo de vida de sub-recursos na alternância de canais (`useVoiceStore.join`):** Ao transitar diretamente entre salas de voz sem desconexão prévia, estados de sessão como Modo Música (`musicaAtiva`, `musicaErro`) e fila de fala (`fila`, `motivoDaFila`) são obrigatoriamente reiniciados para evitar persistência de estado fantasma na nova sala.
3. **Liberação obrigatória de Push-to-Talk (PTT) em perda de foco (§10 3.1):** O atalho de transmissão de voz por Push-to-Talk registra ouvinte de `window.blur` para forçar imediatamente `aplicarPTT(false)` ao perder o foco da janela (Alt+Tab, clique fora, notificação nativa), impedindo que o microfone permaneça aberto inadvertidamente.
4. **Higienização de seleção de tela (`ShareSourceModal`):** A alternância entre abas de captura ("screen" ↔ "window") purga imediatamente fontes e seleção anterior, prevenindo o envio de `sourceId` incompatível com o tipo requisitado ao processo principal do Electron.
5. **Re-aquisição automática de microfone padrão do SO em hot-unplug:** Ao desconectar o microfone ativo operando sob a escolha `"default"`, o evento `devicechange` tenta automaticamente re-adquirir o novo dispositivo padrão do SO quando a chamada estiver em `somente-escuta` com erro de microfone ativo.
6. **Consistência de Roster sob Mute (§17.5 item 5):** Participantes marcados como `muted: true` no roster recebido têm obrigatoriamente `speaking: false`, impedindo renderização conflitante do anel animado de voz sobre participante silenciado.

**Emenda de 2026-09-09 — RBAC, moderação, destruição de identidade e integridade de configuração (Fase 10 / §8.6, §15.3, §18.6, U-02, U-15).**
1. **Destruição criptográfica no logout (`AccountIdentityTab` / §18.6, L-25):** "Sair desta identidade" agora invoca obrigatoriamente o comando IPC `api.identityWipe()` (`identity.wipe`, com diálogo nativo de confirmação) antes de purgar o estado em memória, garantindo a destruição do banco SQLite local e da chave privada Ed25519 em disco.
2. **Contagem e limites em code points nos formulários de configuração (§8.6, §13):** O componente `TextArea` passa a suportar a propriedade `limiteCp` com clamp por escalares Unicode (`cortarCodePoints`). Formulários de criação de comunidade (`CreateCommunityModal`), identidade de comunidade (`CommunityIdentitySection`), nome de cargo (`RoleEditor`) e motivo de moderação (`ModerationDialog`) foram migrados para validação e contagem estrita em code points, eliminando falso `E_VALIDATION` em emojis e evitando truncagem no meio de pares substitutos UTF-16.
3. **Modo chamada no painel de membros (`MembersPanel` / §8 1.4):** O painel de membros agora computa os participantes da chamada ativa na comunidade corrente (`inCallParticipantIds`) e repassa a propriedade `inCall` tanto para o `MemberContextMenu` quanto para o `ProfilePopover`, restaurando as ações "Silenciar nesta chamada" e o controle individual de volume.
4. **Resiliência a cargos desconhecidos no Roster (`MembersPanel` / R-3):** Membros cujos cargos ainda não foram sincronizados ou que possuam referências residuais a cargos removidos deixam de ser descartados silenciosamente e passam a ser agrupados sob o cargo base (`cargoBase`) da comunidade, permanecendo visíveis e pesquisáveis.
5. **Reconciliação de abas privilegiadas (`CommunitySettings` / §15):** A aba ativa em configurações de comunidade é reconciliada dinamicamente contra a lista de abas autorizadas (`activeTab`), revertendo instantaneamente para `"general"` caso o usuário perca permissões administrativas (`manage_roles`, moderação) no meio da sessão.
6. **Confirmação antes de sucesso e patch condicional de permissões (`RoleEditor` / §21.1, U-23):** O salvamento de alterações de cargo só descarta o rascunho e exibe toast de sucesso após a conclusão bem-sucedida da sincronização (`sincronizarComunidade`). O payload de `role.update` agora envia o campo `permissions` apenas se tiver havido alteração real de permissões, prevenindo *lost-update* concorrente.
7. **Tratamento de host offline e erro traduzido em moderação (U-02, U-15, §12):** Os botões de revogação de ban e remoção de timeout em `ModerationTab` e de confirmação em `ModerationDialog` são desabilitados com o tooltip `OFFLINE_HINT` quando `semHost` for verdadeiro. Mensagens de erro de revogação/remoção utilizam `motivoDaRecusa` em vez de expor códigos de fio `E_*`. O diálogo de banimento inclui a declaração explícita de que a revogação restaura a visualização das mensagens ocultadas (U-15).

**Emenda de 2026-09-09 — Onboarding, convites, deep links e guarda de saída do host (Fase 11 / §3.5, §12, §15.4, §15.6, §18.7, U-02, U-03, U-04, U-05, U-06).**
1. **Normalização Crockford no Main (`app/src/main/deeplink.ts` / §3.5, §15.4):** Expressão regular `RE_JOIN` e parser do protocolo `comunidadep2p://join/<CODE16>` tornados case-insensitive (`/i`) com normalização `.toUpperCase()` do código extraído, alinhando com a especificação Crockford Base32 e aceitando links em caixa baixa enviados por SO ou navegador antes do descarte do main.
2. **Resiliência e usabilidade do Overlay de Convites (`JoinCommunityOverlay` / §12.3, §16.1, U-03):**
   - Cancelamento permitido durante resolução pendente: `PreviewSkeleton` recebe e renderiza botão "Cancelar", evitando bloqueio de navegação do usuário em rede lenta ou host inacessível.
   - Suporte a tecla `Escape` em visualização em tela cheia (`FullscreenInvite`).
   - Mapeamento de recusas de transporte IPC (`E_HOST_UNAVAILABLE`, `E_TIMEOUT`) para o estado amigável `unreachable` com opção de retentativa, em vez de expor banner cru de erro `E_*`.
   - Botão "Voltar e corrigir" em recusa de código malformado (`E_MALFORMED`), permitindo retificar erro de digitação sem perder o texto digitado nem fechar o modal.
3. **União completa de 6 desfechos de convite no modelo de domínio (`frontend/src/domain/types.ts` / U-03, §12.3):** Adicionados os estados `ended` e `unreachable` à definição de `InvitePreview`, alinhando os tipos do domínio com `ipc/dto.ts` e `backend-v2.md §12.3`.
4. **Governança de convites sob host offline e prevenção de concorrência (`CommunityInvitesSection`, `CommunitySettings` / U-02, U-05):**
   - Propagação de `semHost` para `CommunityInvitesSection` a partir de `CommunitySettings`.
   - Desabilitação das ações "Criar novo convite" e "Revogar" quando `semHost` for verdadeiro, com tooltip `OFFLINE_HINT` ("só muda com o host conectado") (U-02).
   - Bloqueio de cliques concorrentes via referências síncronas `criandoConviteRef` e `revogandoRef`.
   - Inclusão do aviso normativo obrigatório U-05: *"Não há aprovação manual: a mitigação de link vazado é revogar."* na listagem e no modal de criação. **Redação de 2026-12-24:** só no modal de criação, com a frase de U-05 acima.
5. **Resolução de links internos contra cold-start (`MessageLinkResolver` / §4, §15.6):** Aguarda o término da fase de inicialização/conexão da sessão (`inicial`/`conectando`) e sincronização do espelho local antes de declarar um link interno `/m/:code` bloqueado ou inexistente, evitando descarte prematuro e irreversível do link durante o boot.
6. **Robustez do cálculo de impacto de saída do host (`hostExit.ts`, `HostExitGuard` / §18.7, U-06):** Em `montarImpacto`, caso o núcleo (`api.hostExitImpact()`) relate atividade (pares online, chamadas em andamento ou operações pendentes de replicação) em comunidades que ainda não constem na lista local (por exemplo, após limpeza ou descompasso do store), o impacto é preservado com modelo de fallback, impedindo auto-confirmação silenciosa e perda de dados.

**Emenda de 2026-09-09 — Transporte IPC-R, poda no espelho e consistência de UI (Fase 12 / §15.1, §15.2, §15.6, §31.16, U-02, U-33).**
1. **Poda autoritativa de canais, categorias e cargos no espelho (`sincronizarComunidade` / §15.6, H1):**
   - A sincronização de comunidade deixa de ser estritamente aditiva: canais e categorias excluídos de `query.structure` são podados dos mapas `store.remote.channels` e `categories`.
   - Cargos removidos de `query.roles` são podados de `store.remote.roles`.
   - Se o canal ativo corrente da comunidade foi excluído, `activeChannelByCommunity` faz fallback imediato para o primeiro canal de texto restante, impedindo que a área central fique presa renderizando um canal fantasma inexistente.
2. **Superfície visual de reconexão do núcleo (`Sincronizador.tsx` / §15.2 passo 4e, §6):**
   - Ao transicionar para `estado = "reconectando"` após aviso de queda do núcleo (`core-epoch`), o componente `Sincronizador` exibe um `StatusBanner tone="reconnecting"` full-width no topo da casca do aplicativo (*"Reconectando ao núcleo local…"*) enquanto preserva os dados em leitura, preenchendo o requisito normativo sem bloquear a interface.
3. **Reconciliação e resync de Direct Messages pós-crash (`dm.ts`, `sincronizacao.ts` / §15.2 passo 4d, §31.16):**
   - O módulo de DMs passa a integrar o despachante de resync (`resyncDm` registrado em `registrarResync`): após reinício de epoch, reemite `dm.activate` para reativar o projetor no novo processo do núcleo (§31.16.1), recarrega detalhes e histórico de mensagens da conversa aberta, re-sincroniza a lista de conversas e preferências, e purga temporizadores residuais de digitação. Em eventos `evStale` sobre tópicos `dm.*`, reconsulta as mensagens ativas ou conversas conforme o tópico afetado.
4. **Detecção de descontinuidade em `evSeq` na estreia de assinatura (`client.ts` / §15.1 regra 5b):**
   - O despachante IPC confere saltos de sequência em todos os eventos recebidos, inclusive no primeiro frame pós-subscrição (`ultimoSeq === 0`). Caso o primeiro evento chegue com `evSeq > 1` (descarte por contrapressão no núcleo antes do primeiro ack), o cliente despacha `onResync` com `dropped = evSeq - 1`, eliminando o ponto cego de entrega inicial.
5. **Resiliência a sobrecarga de respawn com retentativa transitória (`sincronizacao.ts` / §15.2):**
   - As queries críticas de resync (`sincronizarComunidades` e `sincronizarMensagens`) incorporam retentativa única breve (600 ms) em caso de falha por timeout, prevenindo espelho defasado quando o núcleo substituto estiver saturado de I/O durante o boot.
6. **Política conservadora de host padrão (`connectionStore.ts` / §6, recusas.ts:48-53):**
   - `useHostStatus` assume `"offline"` como valor padrão para comunidades não carregadas ou com telemetria indefinida, evitando abertura indevida de gates de UI dependentes de host conectado.
7. **Higiene e proteção contra corridas (`Modal.tsx`, `client.ts`, `adaptadores.ts`):**
   - `Modal.requestClose` inclui guarda `closingRef` e cancelamento de timers concorrentes, prevenindo execução duplicada de `onClose`.
   - `client.waitForHello` limpa temporizadores ativos antes de sobrescrever resolvers de promessa.
   - Remoção de parâmetro morto e spread inerte em adaptadores (`comunidade()`, `mensagem()`).

---

**U-34 — A chave pública de identidade é um endereço, e a UI precisa deixar entregá-lo (§31.8, L-24)**

| | |
|---|---|
| **Onde** | `frontend.md` §10, 3.1 (Configurações → Minha conta); `backend-v2.md` §31.8, §31.16.1 `dm.open`, §25.8 **L-24**, §31.25 |
| **Hoje** | `frontend.md` 3.1 diz "identificador local e **chave truncada** em somente-leitura", e é o que o produto faz: `@k3f9-2mqa · a1b2c3d4…f9e2`, sem copiar. Não há outro lugar no programa que mostre a chave. |
| **Por que isso deixou de servir** | Em v1 a chave era só um identificador a exibir. Com §31 ela virou **endereço**: por **L-24** a chave pública **é** o nó na DHT, `dm.open` recebe um hex64 cru (§31.16.1), e §31.25 registra que "o único caminho para abrir uma conversa é colar 64 caracteres hex". Isso pressupõe que o outro lado consiga **fornecer** os 64 caracteres, e truncada ela não é fornecível. §31.8 fecha a porta de saída: não há diretório, não há busca e o rendezvous por segredo compartilhado foi recusado porque não funciona no primeiro contato. Sem entregar a chave, ninguém consegue abrir a primeira conversa com você. |
| **Muda para** | A chave pública aparece **inteira**, em fonte monoespaçada, com ação de **copiar** — a mesma afordância do link de convite de 3.2, e pelo mesmo motivo: é um endereço que existe para ser passado adiante. Continua **somente-leitura** (não há o que editar numa chave derivada). O `handle` de §6.1 continua ao lado: ele é o que se reconhece, ela é o que se cola, e a mitigação (a) de **L-5** vale nos dois sentidos. |
| **A distinção que a tela é obrigada a fazer** | O texto de 3.1 hoje diz, sob a chave: *"Esta chave existe só neste dispositivo. Ninguém, em lugar nenhum, tem uma cópia dela."* Isso é verdade da chave **privada** e falso da **pública** — a pública está, por construção, na DHT e no log de toda comunidade de que você participa. Colada sob a pública, a frase lê como "não compartilhe", que é o oposto do que §31.8 exige. As duas passam a ser nomeadas separadamente: a **pública** é o endereço, e entregá-la é o uso normal; a **privada** é a que nunca sai do dispositivo, e a zona de perigo já diz o que acontece quando ela some. |
| **O que a UI não pode dizer** | Que copiar a chave pública tem risco de segurança — não tem, e um aviso ali faria a pessoa não entregar o único endereço que ela tem. E não pode oferecer nenhuma forma de exportar, exibir ou copiar a chave **privada**: §3.2 item 5 e §15.4 não dão superfície para isso, e `identity.export` (U-01) é backup cifrado, não exibição. |
| **O que não muda** | O restante de 3.1 — nome editável, "Gerar outra cor", presença e a zona de perigo com "Sair desta identidade" sob confirmação. Nenhum componente novo: `TextField` somente-leitura e o botão de copiar já existem. |
| **Por quê** | `frontend.md` 3.1 e §31.8 se contradizem, e a precedência resolve (`backend-v2.md` 1 > `deltas-ux-v2.md` 4 > `frontend.md` 5). Mas a contradição precisa estar **escrita**, e não resolvida em silêncio no código: **L-24** é uma limitação declarada em §25.8, e a regra de completude deste documento manda toda limitação de §25.8 ter superfície de UI obrigatória. A de L-24 era "não há descoberta: você precisa da chave" — e ela não estava coberta dos dois lados. U-33 cobriu o lado de quem **cola**; este cobre o lado de quem **entrega**. |

**Emenda de 2026-12-23:** sob a chave, “Este é o seu endereço. Passe a quem quiser que converse com você: não existe busca de pessoas.” O identificador curto fica no cartão da pessoa, no topo da aba, e não se repete ao lado da chave. **Redação de 2026-12-24:** “É o seu endereço. Passe a quem quiser conversar com você: não há busca de pessoas.”

**Nota de 2026-12-08 (U-35):** a zona de perigo citada em "O que não muda" passa a ser
"Remover esta conta deste computador"; o resto desta linha continua valendo.

---

**U-35 — Várias contas no mesmo computador (emenda de 2026-12-08; `backend-v2.md` §3.6, A31, L-30)**

| | |
|---|---|
| **Onde** | `frontend.md` premissa 3 e "Fora de escopo"; Camada 0 e tela 0.1; barra de usuário (1.1) e popover de perfil; §10, 3.1 (Configurações → Minha conta) |
| **Hoje** | Uma identidade por instalação. A saída de 3.1, "Sair desta identidade", é `identity.wipe`: apaga tudo, e era a única forma de ter outra conta. |
| **Muda para** | **"Contas neste computador"**, no topo de 3.1 → Minha conta: a lista das contas (cor, nome, `handle`, marca da conta aberta), "Trocar" em cada conta que não está aberta e "Adicionar conta". A barra de usuário e o popover de perfil ganham a entrada **"Trocar de conta"**, que abre essa seção — sem ícone novo na barra. **Adicionar** abre a 0.1 numa conta vazia, com três portas: criar, restaurar a partir de um backup (U-01) e "Voltar para <conta>". **Trocar** passa pelo modal de saída de U-06 quando a conta aberta hospeda alguma comunidade, com o título e o botão da troca; enquanto o núcleo da outra conta abre, a tela de conexão diz "Abrindo a conta de <nome>…". **Remover** substitui "Sair desta identidade" na zona de perigo: "Remover esta conta deste computador", com o impacto do que ela hospeda e um atalho para o backup antes. |
| **Preferências** | São **da máquina** e valem em todas as contas: dispositivos de entrada e saída, volumes, processamento de voz, sensibilidade, push-to-talk, mudo, ensurdecer e as do Modo Música. São **da conta**: notificações (globais, por comunidade e por conversa), o nome local e o silêncio de cada conversa direta, as decisões de repasse por comunidade e todo o estado de navegação e de leitura. A chave do STUN de terceiro (§17.2) é da conta, e a conta nova **herda** a da conta aberta quando foi adicionada: quem a desligou por privacidade não a encontra ligada. |
| **Texto obrigatório** | Na seção de contas, o da L-30: "Só uma conta fica aberta por vez. As outras ficam offline: as comunidades que elas hospedam ficam sem host, as mensagens diretas para elas não são entregues enquanto estiverem fechadas, e o prazo de sucessão das comunidades delas continua correndo." E: "As contas deste computador usam o mesmo endereço de rede: quem conhece as duas chaves pode perceber que são do mesmo computador." Na remoção de uma conta que hospeda: "As N comunidades que esta conta hospeda deixam de existir para todos, a não ser que alguém assuma por sucessão ou que você restaure um backup." **Redação de 2026-12-24:** a seção diz “Só uma fica aberta por vez, e as outras ficam offline.”, e o recolhido “O que acontece com as contas fechadas” diz “As comunidades que elas hospedam ficam sem host, e o prazo de sucessão continua correndo. As mensagens diretas para elas só chegam com a conta aberta.” O do endereço de rede não muda. Na remoção, “… a não ser que alguém assuma a hospedagem ou que você restaure um backup.” |
| **O que a UI não pode fazer** | Mostrar contagem de não lidas, menção ou notificação de conta que não está aberta — ela está offline e não há dado (§3.6). Sugerir que contas são anônimas entre si ou compartimentos de privacidade. Remover uma conta que não está aberta (§3.6). |
| **Por quê** | A31: a mesma pessoa pode querer mais de uma identidade — L-8 já aceitava isso —, e a única forma de ter outra era destruir a primeira. |

---

**U-36 — Foto de perfil e cores livres (emenda de 2026-12-08; `backend-v2.md` §6.4.2)**

| | |
|---|---|
| **Onde** | §6 (Avatar, seletor de cor); §10, 3.1 (Minha conta e Aparência) e 3.2 (editor de cargo); todo lugar que desenha avatar ou pinta nome por cargo |
| **Hoje** | O avatar é iniciais sobre uma das 8 cores curadas, trocadas por "Gerar outra cor"; o cargo escolhe uma de 7 cores; o destaque do app é o violeta fixo. "Sem upload de imagem" e "nunca color-picker livre" estavam escritos. |
| **Muda para** | **Minha conta:** o seletor de cor de §6 ("Cor do avatar": as 8 curadas e a personalizada, que só sai em "Usar esta cor") e "Escolher foto"/"Trocar foto"/"Remover foto". A foto abre um modal: escolher a imagem (PNG, JPEG, WebP ou GIF), arrastar para enquadrar, "Aproximar", e "Salvar" — ela sai como WebP quadrado de até 16 KB. **Editor de cargo:** o mesmo seletor (as 7 curadas e a personalizada), aplicando no rascunho e salvando com o resto. **Aparência:** "Cor de destaque", local. **Avatar:** com foto, a foto em todo lugar onde a pessoa aparece — comunidade e conversa direta —, e as iniciais enquanto ela não chega; com cor livre, o fundo nela e a tinta escolhida por contraste. |
| **Texto obrigatório** | No modal: "A foto aparece para quem está nas suas comunidades e conversas, mesmo com você offline. Ela é reduzida a 192 px e até 16 KB." No editor de cargo, com a cor personalizada escura: "Pouco contraste com o fundo escuro: nas conversas, o nome de quem tem este cargo aparece clareado para continuar legível." **Redação de 2026-12-24:** sem “Ela é reduzida a 192 px e até 16 KB.”: a redução é automática e não pede nada de quem escolhe. No cargo: “Pouco contraste com o fundo escuro. Nas conversas, o nome aparece clareado para continuar legível.” |
| **O que a UI não pode fazer** | Prometer que a foto some de quem já a viu: ela vai no log e fica no histórico de quem replicou (a mesma natureza de L-7). Recusar cor por contraste — o seletor avisa, e o nome é clareado na tela. Mandar a foto em tempo real enquanto se enquadra: nada sai antes de "Salvar". |
| **Por quê** | Pedido de produto. A foto vai no log (e não no core de blobs) porque o host nunca recebe bytes de blob (§13.1): pelo core de blobs ela sumiria com o dono offline. A cor livre viaja ao lado da curada mais próxima, que é o que um binário anterior desenha. |

---

**U-37 — Imagem da comunidade (emenda de 2026-12-24; `backend-v2.md` §6.4.2)**

| | |
|---|---|
| **Onde** | 0.4 (criar comunidade); §10, 3.1b (identidade da comunidade); rail e todo lugar que desenha o ícone da comunidade |
| **Hoje** | O ícone é iniciais sobre uma das 8 cores curadas (ou o emoji, se o log tiver um). |
| **Muda para** | No seletor de ícone, "Escolher imagem"/"Trocar imagem"/"Remover imagem", com o modal de enquadramento da foto de perfil (U-36), aqui "Imagem da comunidade", prévia quadrada de cantos arredondados e "Usar" no botão. Em 0.4 a imagem vai com a criação; em 3.1b ela é mais um campo do rascunho (U-23): só vale no "Salvar alterações", e "Descartar" a desfaz. A imagem vale no lugar das iniciais e do emoji, que ficam enquanto ela não chega. A cor continua escolhível, porque é o que aparece sem a imagem. |
| **Texto obrigatório** | No modal: "A imagem aparece para todos os membros, mesmo com o host offline. Ela é reduzida a 192 px e até 16 KB." No seletor, com imagem: "Quem recebe um convite vê as iniciais e a cor até entrar." **Redação de 2026-12-24:** sem a frase da redução, como em U-36. |
| **O que a UI não pode fazer** | Mostrar a imagem na prévia de convite de quem ainda não entrou: ela não cabe no canal pré-membro (`backend-v2.md` §12.6). Na de quem já está na comunidade, ela vem da cópia local. |
| **Por quê** | Pedido de produto. O caminho é o da foto de perfil, pela mesma razão: no log, ela chega a todos sem depender de quem a escolheu estar online. |


**Emenda de 2026-12-10 a U-33 — a mensagem da conversa direta tem a anatomia inteira do canal.** "Responder, editar, apagar e reagir são ações obrigatórias em toda mensagem válida", e a linha as tinha só no hover: a barra era `display:none` fora dele, e pelo teclado nenhuma existia. Fica: a barra aparece também no foco (§19.4); botão direito e long-press abrem o menu da mensagem no ponto (Responder, Adicionar reação, Copiar texto e, nas próprias, Editar e Apagar), como no canal; **apagar pede confirmação**, com o texto do canal e a nota de A26 ("Os bytes continuam no registro da conversa"), porque o tombstone não se desfaz; o rótulo de edição é "(editado)", o de §6; e o avatar e o nome do par abrem o cartão da pessoa, o mesmo do cabeçalho.

**Emenda de 2026-12-22 a U-35 — a seção de contas muda de lugar.** Em Minha conta vêm primeiro a identidade, o backup e as conversas diretas; as contas vêm depois, com “Cada conta tem a própria identidade e as próprias comunidades. Só uma fica aberta por vez, e as outras ficam offline.” à vista, e os dois textos obrigatórios em “O que acontece com as contas fechadas”. Quem abre a aba procura a própria identidade, e quem quer trocar de conta entra por "Trocar de conta", que leva direto à seção. **Redação de 2026-12-24:** à vista fica só “Só uma fica aberta por vez, e as outras ficam offline.”

**Emenda de 2026-12-22 a U-33 — a lista, o pedido, a chamada e o que falta.**

- **Lista.** O identificador fica na linha abaixo do nome (L-5), e o nome cortado aparece inteiro no tooltip. A data é curta: hoje, a hora; ontem, “ontem”; antes disso, o dia. A última conversa aberta volta aberta. O botão das conversas no rail conta as mensagens não lidas das que têm som, mais uma por pedido, e o nome dele separa as duas coisas; com as notificações desligadas não há número, e só um pedido deixa o traço (B63(b)).
- **Pedido.** Aberto, mostra Aceitar, Recusar e Bloquear no lugar da caixa de escrever e não tem o menu “⋯”; o cartão da lista não repete os botões enquanto ele está aberto. Quem pede vê “Enviar pedido” no botão da primeira mensagem.
- **Chamada.** Na conversa aberta ela tem barra própria sob o cabeçalho: o estado (“Chamando…”, “Conectando…”, “Em chamada”, “Sem conexão”), microfone, câmera, tela e “Desligar”. “Sem conexão” só aparece com o diagnóstico de §99; tentativa que caiu é “Conectando…”. No cabeçalho ficam a pessoa, “Ligar” (era “Chamar”) e o menu.
- **Histórico.** A lista abre na página mais nova e pede as anteriores ao rolar, com a falha dita e “Tentar de novo”. Editar, apagar ou receber entrega de uma mensagem antiga muda a linha dela, a citação e o trecho na lista de conversas.
- **O que não chega sozinho.** Com registro de uma versão mais nova (§31.4), a caixa fica visível e desligada, e a faixa diz “Parte desta conversa foi escrita numa versão mais nova do Uniduni e não aparece aqui. Atualize o Uniduni para ver tudo e voltar a escrever.” Um lado inválido (§31.7.4) é dito pelo nome de quem é (2026-12-23): do par, as mensagens novas dele não aparecem mais aqui; o meu, a conversa não aceita mais as minhas, e a caixa fecha (“Não dá mais para escrever nesta conversa.”), porque o núcleo aceitaria a escrita e ninguém a leria. **Redação de 2026-12-24:** nos motivos da caixa desligada, sem ponto final (“Não dá mais para escrever nesta conversa”).
- **Política de contato.** É um grupo de duas opções, com o custo da segunda ao lado: “Ninguém de fora consegue falar com você pela primeira vez; só você pode abrir a conversa.” **Redação de 2026-12-24:** “Com as outras pessoas, só você pode começar a conversa.”

**Emenda de 2026-12-23 a U-33 — a citação e a dica da linha.** Clicar na citação leva à mensagem citada, como no canal, trazendo até dez páginas do histórico; além disso, “A mensagem é antiga demais para abrir direto. Role para cima até chegar nela.” Enquanto procura, a linha mostra que está indo; pedir outra citação ou sair da conversa desiste. Se uma página falhar: “Não foi possível ir até a mensagem. Tente de novo.” A citação e a prévia da lista saem sem os sinais do markdown. A linha da lista, o pedido, o cabeçalho e o painel da chamada têm uma dica só, no mouse e no foco do teclado: o nome inteiro, quando cortado; “Nome que a pessoa usa: X” ou “Nome que a pessoa usa em Y”, quando o da tela não é o que ela escolheu na conversa; e, no pedido enviado, “Pedido enviado · aguardando resposta”. O arquivo sai com texto, como no canal (`backend-v2.md` §31.7.5): sozinho, os dois lados recusavam o registro, e ele sumia sem aviso.

**Emenda de 2026-12-11 a U-33 e U-35 — onde mora a política de contato, e a chamada na troca de conta.** A política de contato ("Conversas diretas") continua em 3.1, mas na aba Minha conta, junto da chave pública de que ela trata, e não em Notificações; o texto diz "desta conta", porque cada conta é um diretório de dados inteiro (U-35). E **trocar ou adicionar conta com uma chamada em curso pergunta antes**: o impacto de U-35 contava só a chamada da comunidade que eu hospedo, e a de comunidade alheia ou de conversa direta caía sem aviso. Sem outro impacto, o modal diz "Você está na chamada de {canal}. A outra conta abre fora dela, e esta sai da chamada agora.", com "Sair e trocar" (ou "Sair e adicionar conta"); com impacto de host, vale o modal de U-35.

**U-37 — A mesma pessoa em toda tela (emenda de 2026-12-10; `backend-v2.md` §6.1, L-5)**

| | |
|---|---|
| **Onde** | Todo lugar da comunidade que escreve o nome de alguém: mensagem, painel de membros, popover de perfil (§8 1.3, 1.4), autocomplete de menção (§9 2.1.1), chamada (tile, barra, linha de participante, palco, fila, chips), busca, fixados, digitação, resposta, convites, editor de cargo e moderação (§10 3.3) |
| **Hoje** | **L-5 (b) não aparecia:** o núcleo marca `collision` desde §57 e o adaptador do renderer a descartava, então o aviso que §6.1 torna obrigatório nunca foi desenhado. **L-5 (a) faltava** no log de moderação, na lista de banidos e na prévia de convite. O apelido valia na mensagem e na lista de membros e era ignorado na chamada, na busca, na digitação e nos fixados: a mesma pessoa tinha dois nomes conforme a tela. O autocomplete separava duas "Ana" só pelo cargo. |
| **O nome** | Em toda superfície da comunidade, o **rótulo** é o apelido, senão o nome de exibição (§8 1.4). A ordem das listas (painel, autocomplete) é a do rótulo, com o `handle` desempatando — a mesma de `query.members`. |
| **O aviso de nome repetido (L-5 b)** | Membro com `collision` leva, ao lado do nome, um ícone de pessoas e o `handle` na cor `feedback-warning`, com "Outro membro desta comunidade usa este mesmo nome. O identificador ao lado diz quem é quem." no título e no texto de leitor de tela. Aparece na mensagem, no painel, na chamada, na busca, nos fixados e na linha de participante. O popover de perfil diz a frase por extenso, numa caixa, com o `handle` da pessoa. Não bloqueia nada, como §6.1 manda. |
| **O `handle` junto do nome (L-5 a)** | No log de moderação, quem agiu e o alvo pessoa levam o `handle` entre parênteses ("Ana Torres (@k3f9-2mqa) baniu Diego (@x8f2-1abc)"); o do alvo é derivado de `targetKey` pela conta de §6.1, porque o fio não o traz. Banidos e timeouts levam o `handle` ao lado do nome. A prévia de convite diz "Convite de Ana @k3f9-2mqa". O modal de moderação mostra o alvo com o `handle` antes do texto. Na busca, o resultado de membro, e no filtro de autor, cada pessoa com o `handle`. O autocomplete de menção diz "Cargo · @handle" na segunda linha. |
| **Painel de membros (§8 1.3)** | `query.members` devolve cada membro, online ou não, e o painel os punha no grupo do cargo. Os offline vão para "Offline — N" no fim, **recolhido por padrão**, que abre num clique e abre sozinho durante a busca. "Carregando" é o skeleton de §8 1.3, enquanto o roster da comunidade não chegou. |
| **Paridade na chamada** | O perfil aberto pelo autor de uma mensagem leva as ações de chamada (volume, silenciar, fixar) quando os dois estão nela, como o da grade e o do painel. O tile da chamada deixa de se anunciar como botão de alternar (`aria-pressed`): o clique abre o perfil, e "fixado como principal" vai no rótulo. |
| **O que não muda** | Nada é bloqueado por nome repetido. O nome do contato da conversa direta continua fora da comunidade (U-33, emenda de 2026-12-10). "Ensurdecer nesta chamada" continua inexistente: ensurdecer é estado de quem ouve, e o equivalente é o volume em 0 (`frontend.md`, registro da Parte 8 — Voz). |

---

## 2. Resolução das divergências da matriz de rastreabilidade

A matriz classificou 117 comportamentos: 38 `COMPLETE`, 50 `PARTIAL`, 16 `MISSING`, 12
`CONTRADICTORY`, 1 `UNCLEAR`. Abaixo, a resolução de **todos** os não-`COMPLETE`.

### 2.1 `CONTRADICTORY` (12) — todas resolvidas

| # | Divergência | Resolução |
|---|---|---|
| I-6 | `handle`: três derivações incompatíveis | **Fechado no backend**: `@` + 8 caracteres Crockford-Base32 da chave pública, em 2 grupos (`@k3f9-2mqa`). O mock deixa de derivar do nome; o dataset muda (`@ana` → o handle real da chave da fixture) |
| C-1 | Preview com 6 desfechos × 4 na UX | **U-03** |
| C-2 | Preview `banned` inalcançável pelo firewall | **Resolvido no backend**: canal de admissão separado, sem firewall de banidos (`backend-v2.md` §12.3, §14.3) |
| C-7 | Código de 6 × 16 caracteres | **U-05** |
| K-3, E-2, P-4 | Auto-save × op síncrona × rate limit | **U-23** |
| M-3 | Mensagem pendente assenta ao ser entregue | **Mantido e explicitado**: a bolha é ancorada em `authorTs` enquanto pendente e assenta na posição de `seq` ao ser confirmada. A UI precisa animar a transição, não teleportar |
| M-5 | Reagir otimista sem rollback | **U-02** |
| M-17 | Carimbo: `hostTs` × hora local × mock com um só campo | **Fechado**: `MessageDto` traz `authorTs`, `hostTs` e `clockSkewed`. A UI exibe `authorTs`; com `clockSkewed`, exibe `hostTs` com o aviso. `types.ts` ganha os três campos |
| V-13 | Qualidade de tela inerte | **Resolvido pela estrela** (U-09): em WebRTC direto, o bitrate é por espectador e o comando funciona. **Emenda de 2026-08-26 (U-25):** funciona, e o comando é **de quem apresenta** — o `maxBitrate` mora no `RTCRtpSender` dele, então quem pedia o perfil não era quem pagava por ele |
| V-19 | Múltiplos compartilhamentos | ~~**U-10**~~ → **suportados** desde 2026-08-26; U-10 foi revogada e o requisito de §18 volta a valer |

### 2.2 `MISSING` (16) — resolução

| # | Feature | Resolução |
|---|---|---|
| 1 | Código de convite de terceiros | **Cortada** — U-04 |
| 2 | Rail respeitando "Notificações: Nada" | **Implementada** — `query.preferences` (U-24) |
| 3, 4 | "Copiar link do canal/mensagem" → `/m/:code` | **Implementada com propriedade corrigida**: `query.resolveMessageLink` com quatro desfechos (`ok`, `not-member`, `not-synced`, `deleted`). **A promessa de privacidade cai**: o link contém ids e quem o recebe aprende que aqueles ids existem. A UX precisa parar de afirmar o contrário |
| 5 | Participantes inline do canal de voz | **Implementada** — `voice.occupancyChanged` + `query.structure.voice{count, first[]}` |
| 6 | Quem reagiu (tooltip) | **Implementada** — `query.reactors` |
| 7 | Badge de não-lidas da thread | **Implementada** — `local_thread_read_state` + `query.thread.unread` |
| 8 | Aba Links | **Implementada** — tabela `message_links` com regra de extração fechada (só `http`/`https`, ≤ 8 por mensagem, sem unfurl) |
| 9 | Anel de fala ativa | **Implementada** — `speaking` produzido por VAD no renderer, propagado em `voiceState` e no roster |
| 10 | Anti-escalada de permissão e posição | **Nova na UX**: 3.2 precisa explicar as **três** regras (permissão, posição e cargo base), e desabilitar o que o autor não pode conceder |
| 11 | Atraso de 1–2 s em árvore | **Não se aplica ao v1** — U-09/U-14 |
| 12 | Consentimento de relay voluntário | ~~**Implementada** — U-13~~ **Fora do v1** (2026-12-06) — U-13. A linha dizia "implementada" para uma tela que nunca existiu |
| 13 | Sem descoberta LAN | **U-26** |
| 14 | Distinguir rate limit de host offline | **Implementada** — `E_RATE_LIMITED` com `retryAfterMs` tem estado visual próprio (`backend-v2.md` §20.3 regra 4) |
| 15 | "Testar microfone" com medidor real | **Resolvida por fronteira**: a medição é **100 % do renderer** (é o dono da captura). `backend-v2.md` §3.4 declara a exceção explicitamente, então deixa de ser ambiguidade |
| 16 | Anexo corrompido | **Implementada** — evento `attachment.corrupt{cause}` com estado nomeado no card |

### 2.3 `PARTIAL` (50) — o elo que faltava

A matriz observou que 20 das 50 perdiam o **mesmo** elo: contrato de leitura, projeção ou
evento de invalidação. v2 fecha os três de uma vez:

| Elo que faltava | Como v2 fecha |
|---|---|
| Schema das queries | `backend-v2.md` §15.6 — **todas** as queries com schema de resposta e mapeamento para `types.ts` |
| Evento de convite | `invites.changed` |
| Evento de auditoria | `auditLog.changed` |
| `clientRef` no aceite | `message.accepted{opId, clientRef, messageId, seq}` |
| Enum de `hostStatus` | 9 valores fechados, com estado inicial `unknown` |
| Enum de estado de blob | 8 valores fechados, com retomada após crash |
| Reconciliação da outbox | §11.6 — e `query.outbox` devolve `preview` para a UI redesenhar a fila ao reabrir |
| `partial` na busca | 4 causas, devolvidas em `partialReason` |
| Contagem de menções em `markRead` | A resposta declara os dois contadores |
| `replyTo` de mensagem deletada | `{excerpt:null, deleted:true}` — comportamento definido |
| Ciclo de vida do expulso/banido | §18.4 + U-16 |
| Volume por participante | `local_participant_volume` + `settings.setParticipantVolume` |
| Escopo do painel de saúde da árvore | `share.health` **só ao apresentador**, declarado |
| Rótulo do autor no log de auditoria | `byLabel` congelado, como o do alvo |
| Permissão de leitura no log | `query.auditLog` recusa sem `view_audit_log` (+ U-07 sobre o que isso significa) |
| `manage_community` × `create_invite` | Fechado: `create_invite` cria e revoga **o próprio**; `manage_community` revoga **qualquer um** |
| Erro de permissão de câmera do SO | `E_DEVICE_BLOCKED` como vocabulário, nomeado localmente pelo renderer (`backend-v2.md` §17.2); `voice.deviceError` saiu de §15.5 em 2026-11-28 (B44, B49) |
| Ordenação de cargos | `rank` fracionário; `role.move` devolve `{rank}` |

### 2.4 `UNCLEAR` (1)

| # | Item | Resolução |
|---|---|---|
| V-10 | "Áudio tem prioridade sobre vídeo em rede fraca" | **Decidido**: é comportamento do WebRTC, configurado no renderer via `RTCRtpSender.setParameters({priority})` — áudio em `high`, vídeo em `low`, tela em `medium`. Não há regra de backend; a UX pode manter a promessa porque agora existe o mecanismo |

---

## 3. Mudanças obrigatórias no dataset de referência e nas fixtures

`RT-14` mostrou que o dataset de `frontend.md` §2 — usado por 206 checagens de verificação —
não é produzível pelo modelo real. Correções obrigatórias:

| # | Fixture | Hoje | Precisa virar |
|---|---|---|---|
| 1 | `handle` da Ana | `@ana` (derivado do nome) | `@` + 8 chars Crockford da chave pública da fixture, em 2 grupos |
| 2 | Identificador na lista de banidos | `Usuário#4471` | Nome de exibição + `handle` real |
| 3 | Código de convite | `X7K2QM` (6 chars) | 16 chars em 4 grupos |
| 4 | `InvitePreview` | 4 estados | 6 estados |
| 5 | `MessageDeliveryState` | sem `dropped` | 5 estados: `queued`, `sending`, `awaiting`, `failed`, `dropped` |
| 6 | `Message.timestamp` | um campo | `authorTs`, `hostTs`, `clockSkewed` |
| 7 | Espectadores de tela | 7 espectadores num canal com 3 participantes | Espectadores ⊆ participantes (sem teto desde §90) |
| 8 | `Reaction.userIds` | lista inline | Passa a vir de `query.reactors` sob demanda |
| 9 | `Role.position` | inteiro | `rank` string |
| 10 | `Channel.voiceParticipantIds` | lista completa | `{count, first[≤5]}` |
| 11 | `ModerationAction.tipo` | 10 tipos (spec) / 11 (código) | **20 tipos**, enum único de `backend-v2.md` §6.13 |

**Critério de aceite:** o dataset precisa ser produzível **por ops reais** passando pelo
`fold`. Se uma fixture não for produzível, ela está errada — não o backend. O produtor era
`dev.seedDataset`; com a remoção de `dev.*` em 2026-08-28 (§15.3) o critério passa a valer
sobre as fixtures de `core/test`, que já constroem estado por ops assinadas. O critério não
mudou de conteúdo — mudou de quem o executa.

---

## 4. Mapeamento `types.ts` ↔ contratos de leitura

| Tipo do frontend | Contrato v2 | Mudança |
|---|---|---|
| `Identity` | `query.identity` | `handle` derivado da chave |
| `Community` | `query.communities` / `query.community` | `+ hostStatus`, `+ replication`, `+ partialInterpretation`, `+ notificationLevel`, `+ successorKeys` |
| `Category` | `query.structure` | `position` → `rank` |
| `Channel` | `query.structure` | `position` → `rank`; `voiceParticipantIds` → `voice{count, first[]}` |
| `Role` | `query.roles` | `position` → `rank` |
| `Member` | `query.members` / `query.member` | `+ handle`, `+ collision`, `+ can*` |
| `Message` | `MessageDto` | `timestamp` → `authorTs`/`hostTs`/`clockSkewed`; `content` pode ser `null`; `+ mentionsMe`; `replyTo` estruturado |
| `Thread` | `query.thread` | `+ unread` |
| `Reaction` | `ReactionDto` + `query.reactors` | `userIds` sai do payload principal |
| `Attachment` | `AttachmentDto` | `+ blobsCoreKey`, `+ state` (enum de 8) |
| `Invite` | `query.invites` | `code` opcional; `+ codeAvailable`, `+ label` |
| `ModerationAction` | `query.auditLog` | enum de 19; `+ byLabel` |
| `ConnectionHealth` | `query.hostStatus` + `community.replication` | `hostStatus` com 9 valores; `+ replication` |
| `InvitePreview` | §12.3 | 6 desfechos |
| `MessageDeliveryState` | `query.outbox` | 5 estados |

---

## 5. Custo estimado da mudança no frontend implementado

Registrado porque a matriz apontou que "o custo de reverter não está estimado em documento
nenhum" — e porque é informação necessária para a decisão de produto.

| Área | Impacto | Natureza |
|---|---|---|
| Migração web → Electron | **Alto** | Shell, roteamento, CSP, empacotamento (U-25). Não é "zero toque" |
| Formulários com auto-save → salvamento explícito | **Médio** | 3.1b, 3.2, 3.4 — muda o padrão de interação, não os componentes |
| Eixo otimista de reação/edição/pin/thread | **Médio** | `messageStore` ganha o mesmo ciclo de entrega que `send` já tem |
| `handle`, código de convite, timestamp, `rank` | **Médio** | Toca `types.ts`, fixtures e ~206 checagens de verificação |
| Telas novas (backup, sucessão, removido, relay, estados de sistema) | **Alto** | 7 superfícies novas |
| Queries de leitura substituindo fixtures | **Baixo por tela, alto no total** | É o trabalho já previsto; agora com schema, então é mecânico |
| Cortes (código de terceiros, múltiplos shares, aviso de saída, árvore) | **Negativo** (remove trabalho) | — |

---

## 6. O que **não** muda

Para deixar explícito o que a arquitetura preservou:

Arquitetura de informação em 4 camadas · navegação e rotas (exceto a adição da restauração
de identidade e, por U-35, a volta à conta anterior na 0.1) · design system inteiro (superfícies, cor, tipografia, espaçamento, motion) ·
biblioteca de componentes · canal de texto, thread, busca, painel de membros, perfil ·
CRUD de canais e categorias · gestão de cargos (exceto o modelo de ordenação) ·
moderação (exceto os textos de honestidade) · voz e câmera em mesh · barra de chamada
persistente e continuidade entre canais · fila offline durável e seus estados · modo
cache com host offline · consentimento de repasse · diagnóstico de rede · princípios de
produto, incluindo o princípio 3, que é justamente o que obriga metade dos deltas acima.

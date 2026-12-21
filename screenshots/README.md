# Uniduni · Mapa da interface

Abra a [galeria local](index.html) para comparar as versões, ampliar uma tela ou consultar os PNGs. O seletor percorre 14 cenários. Mantenha as pastas [antes](antes/) e [depois](depois/) ao lado do HTML.

| Cenário | Original | Revisado |
|---|---|---|
| Criar identidade | [Antes](antes/01-identidade.png) | [Depois](depois/01-identidade.png) |
| Identidade em 800 × 600 | [Antes](antes/02-janela-minima.png) | [Depois](depois/02-janela-minima.png) |
| Restaurar backup | [Antes](antes/03-restaurar.png) | [Depois](depois/03-restaurar.png) |
| Primeira comunidade | [Antes](antes/04-inicio.png) | [Depois](depois/04-inicio.png) |
| Criar comunidade | [Antes](antes/05-criar.png) | [Depois](depois/05-criar.png) |
| Entrar com convite | [Antes](antes/06-convite.png) | [Depois](depois/06-convite.png) |
| Canal com membros | [Antes](antes/07-canal.png) | [Depois](depois/07-canal.png) |
| Canal em 800 × 600 | [Antes](antes/08-canal-compacto.png) | [Depois](depois/08-canal-compacto.png) |
| Busca | [Antes](antes/09-busca.png) | [Depois](depois/09-busca.png) |
| Notificações da conta | [Antes](antes/10-conta.png) | [Depois](depois/10-conta.png) |
| Configurações da comunidade | [Antes](antes/11-comunidade.png) | [Depois](depois/11-comunidade.png) |
| Chamada de voz | [Antes](antes/12-voz.png) | [Depois](depois/12-voz.png) |
| Lista de conversas | [Antes](antes/13-conversa.png) | [Depois](depois/13-conversa.png) |
| Mensagem direta | [Antes](antes/14-direta.png) | [Depois](depois/14-direta.png) |

## Onde cada fluxo começa

O [aplicativo](../frontend/src/App.tsx) mantém a barra de janela, os avisos e a sessão. A [rota inicial](../frontend/src/routes/RootRoute.tsx) resolve a identidade. Após a entrada, o [shell](../frontend/src/components/shell/AppShell.tsx) troca de destino sem recarregar a janela. A conversa direta substitui a lista de canais e o conteúdo central. A grade de voz se sobrepõe ao canal, preservando o contexto da conversa.

| Área | Caminhos e estados | Implementação em frontend/src |
|---|---|---|
| Inicialização | Conexão local, falha, reconexão, abertura de conta e execução fora do Electron | [Sincronizador](../frontend/src/live/Sincronizador.tsx) |
| Identidade e contas | Nome, prévia e cor, restauração, aviso sobre cofre de chaves, retorno e troca de conta | [Onboarding](../frontend/src/features/onboarding/), [contas](../frontend/src/features/contas/) |
| Comunidades | Primeiro acesso ou botão +, criar e hospedar, colar convite, abrir link, consultar prévia, confirmar ou tratar recusa | [Início](../frontend/src/features/hub/), [criação](../frontend/src/features/communities/), [convites](../frontend/src/features/invites/) |
| Navegação | Conversas, comunidades, categorias, canais, menções, presença, mudo e áudio. A engrenagem inferior abre a conta e a superior abre a comunidade | [Coluna esquerda](../frontend/src/components/shell/ShellLeftColumn.tsx) |
| Texto | Histórico, não lidas, resposta, menção, Markdown, anexo, reação, edição, exclusão, fixação, envio pendente, falha e somente leitura | [Canal](../frontend/src/features/channel/) |
| Painéis e perfis | Membros por cargo, pesquisa de membro, perfil e ações de moderação. Thread e acervo de fixados, arquivos e links dividem o painel direito | [Painel direito](../frontend/src/components/shell/ShellRightPanel.tsx), [membros](../frontend/src/features/members/) |
| Busca | Botão lateral ou Ctrl+K para comunidade, lupa para o canal. Filtros de autor, canal, data e tipo, resultados parciais e recentes | [Busca](../frontend/src/features/search/) |
| Voz e vídeo | Entrada, grade, câmera, pessoa em destaque, controles de áudio, gravação, música, fila, compartilhamento, transmissão, recolher e sair | [Chamada](../frontend/src/features/voice/) |
| Conversas diretas | Pedido, aceite, conversa com anexos, entrega, perfil, chamada recebida, vídeo, bloqueio e encerramento | [Conversas](../frontend/src/features/dm/) |
| Conta | Minha conta, foto, backup, dispositivos, aparência, notificações, rede, versão e atualizações | [Conta](../frontend/src/features/settings/AccountSettings.tsx) |
| Administração | Identidade, convites, cargos, permissões, moderação, organização de canais e categorias, saída e encerramento | [Comunidade](../frontend/src/features/settings/CommunitySettings.tsx), [canais](../frontend/src/features/channels/), [moderação](../frontend/src/features/moderation/) |
| Continuidade e falhas | Host ausente, histórico, cópias divergentes, impacto ao fechar, disco cheio, atualização, recuperação de erro e links externos | [Host](../frontend/src/features/host/), [janela](../frontend/src/components/shell/), [sessão e links](../frontend/src/live/) |

## Critérios visuais

- A [paleta](../frontend/src/styles/tokens.css) preserva o tema escuro e o destaque local da conta. Os textos secundários ficaram mais claros. A cor de uma pessoa vem do catálogo do protocolo, inclusive nas conversas diretas.
- A marca aparece na barra da janela e na entrada. A [ilustração da serra](../frontend/src/assets/serra.svg) fica nas telas de entrada e primeira comunidade, deixando a leitura de mensagens livre de ilustrações.
- [Campos e controles](../frontend/src/components/ui/) compartilham foco, tamanhos e estados. A paleta de criação distingue a escolha com uma marca de seleção, além da cor. A lista de membros mantém os símbolos de presença.
- Em janelas de 800 × 600, a tela de identidade mantém os caminhos de criação e restauração acessíveis. A partir de 1280 px, o painel direito ocupa uma coluna própria. A grade de voz sem vídeo divide a altura disponível entre as fileiras.

## Como interpretar as capturas

Capturas do frontend React no Chromium com Playwright, em português, com movimento reduzido e escala de 100%. Os pares 02 e 08 usam 800 × 600. Os demais usam 1366 × 820. As duas versões usam os mesmos dados fictícios de identidade, comunidade, mensagens e chamada, carregados nas stores em uma sessão isolada de navegador. O aplicativo mantém a integração normal com o núcleo.

O mapa inclui fluxos identificados no código. As imagens cobrem os 14 cenários da tabela. Permissões do sistema, captura de janelas, áudio e vídeo reais, sincronização entre máquinas e falhas de rede exigem validação no Electron com os respectivos dispositivos.

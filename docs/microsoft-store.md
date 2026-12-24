# Uniduni na Microsoft Store

O canal da loja distribui um AppX x64 em português do Brasil. O instalador, o
portable e o AppImage continuam no GitHub. A loja assina o pacote aceito para
distribuição. O arquivo gerado pelo projeto é para o Partner Center e não tem
assinatura para instalação direta.

## Primeiro envio

1. Use o fluxo **Pacote da Microsoft Store** em **Actions → Run workflow** para
   gerar o artefato `microsoft-store-x64` sem tag, release ou envio externo.
   Extraia o ZIP e use o arquivo `.appx`. Também é possível compilar no Windows
   com os comandos abaixo.
2. No Partner Center, abra **Uniduni → Iniciar envio**. Confira a identidade
   abaixo. Escolha **PC**, preço gratuito e, para o piloto, **público privado**
   com as contas Microsoft pessoais dos testadores. Use identidades novas de
   teste no Uniduni. A passagem de público privado para público geral pode
   exigir nova certificação. A volta para privado fica indisponível.
3. Em **Pacotes**, envie o AppX. Preencha propriedades, política de privacidade,
   classificação indicativa IARC e listagem em português do Brasil. Informe as
   interações entre usuários e as funções de voz, vídeo, chat e anexos. Confira
   as opções de backup do Windows para os dados locais antes de aceitá-las.
4. Nas opções do envio, selecione **não publicar até que eu escolha Publicar agora**.
   Revise o público, a versão e as notas antes de enviar para certificação. O
   padrão da loja pode publicar logo após a aprovação.
5. Após aprovação, selecione **Publicar agora** somente para o público escolhido.
   Teste a instalação a partir da loja. O piloto privado não exige publicar uma
   nova versão no GitHub.

A [primeira submissão](https://learn.microsoft.com/en-us/windows/uwp/monetize/create-and-manage-submissions-using-windows-store-services)
é manual. Consulte [visibilidade](https://learn.microsoft.com/en-us/windows/apps/publish/publish-your-app/msix/visibility-options)
e [retenção da publicação](https://learn.microsoft.com/en-us/windows/apps/publish/publish-your-app/msix/manage-submission-options).

| Campo do Partner Center | Valor |
|---|---|
| Package/Identity/Name | `Uniduni.Uniduni` |
| Package/Identity/Publisher | `CN=943B6F63-03A2-4237-8F64-F998A300A823` |
| Package/Properties/PublisherDisplayName | `Uniduni` |
| Família do pacote | `Uniduni.Uniduni_165dgh3yjwq5m` |

### Textos sugeridos para revisão

**Descrição curta**

Crie comunidades com chat, voz, vídeo e compartilhamento de tela. Cada comunidade é hospedada no computador de quem a criou.

**Descrição para a loja**

No Uniduni, seu grupo conversa diretamente entre computadores. Crie uma identidade
local, organize canais por assunto e convide pessoas. Você pode compartilhar
arquivos, fazer chamadas e mostrar sua tela. Quem administra a comunidade define
cargos e permissões.

Você precisa de internet para encontrar outros participantes. Mantenha o computador
que hospeda a comunidade ligado e conectado para que os membros possam publicar.
O Uniduni guarda dados neste dispositivo e compartilha informações com outros
participantes pela rede. Faça uma cópia de segurança da identidade e guarde a
frase secreta antes de desinstalar.

**Justificativa de runFullTrust**

O Uniduni é um aplicativo desktop Win32 baseado em Electron. O processo principal
inicia um processo auxiliar para a rede P2P e os bancos de dados locais. O aplicativo
usa módulos nativos, conexões UDP, áudio, câmera e compartilhamento de tela.
Funciona com as permissões normais do usuário, sem exigir elevação para administrador.

**Notas para a equipe de certificação**

1. A interface está em português do Brasil. Não é necessário login externo.
   Preencha **Nome de exibição**, escolha **Criar identidade** e depois
   **Criar uma comunidade**. Envie uma mensagem no canal de texto.
2. Para testar a rede, use dois PCs conectados à internet. No primeiro, use
   **Convidar pessoas** e crie um convite. Mantenha o aplicativo aberto.
   No segundo, crie outra identidade e use **Entrar com convite**.
3. Abra o canal de voz nos dois PCs. Para testar câmera, áudio e tela, permita
   o acesso aos dispositivos e selecione a fonte de captura. Redes que bloqueiam
   UDP podem interromper a comunicação.

### Antes de pedir certificação

- Publicar uma política de privacidade e informar a URL. Descrever os dados
  locais, a replicação, exposição de IP, DHT, STUN, anexos, voz e captura de tela.
- Disponibilizar as diretrizes de conduta no aplicativo e na web. Validar como
  tratar denúncias e desabilitar conteúdo em uma rede com histórico replicado.
  O banimento local e a exclusão lógica têm limites. A configuração de
  empacotamento não resolve esses pontos das [políticas 10.5 e 11.12](https://learn.microsoft.com/en-us/windows/apps/publish/store-policies-and-code-of-conduct).
- Revisar capturas da versão real sem dados pessoais e testar o pacote no
  Windows 11, inclusive com o Windows App Certification Kit.

## Dados e atualizações

A edição da Store usa um perfil próprio em `Uniduni-Store` sob a pasta de dados
do usuário. A virtualização do Windows pode mudar a localização física. O
perfil antigo não é importado automaticamente. Uma instalação pela Store pode
começar vazia mesmo quando há contas na edição do GitHub.

**Não hospede a mesma comunidade com a mesma identidade nas duas instalações.**
Isso pode dividir o histórico (§5.5, L-4). O backup da identidade não é uma
cópia integral das mensagens, anexos e bancos. Preserve a instalação antiga e
seus dados até validar a migração. Desinstalar ou redefinir o AppX pode remover
seus dados privados. Para o piloto, use uma comunidade descartável.

Valide duas versões consecutivas pelo mesmo canal. Confira a identidade e o
histórico depois de atualizar. Em **Sobre**, a edição da Store deve indicar a
Microsoft Store, sem baixar o instalador do GitHub. Teste também os convites
`uniduni://`, e um antigo `comunidadep2p://`, com o aplicativo aberto e fechado e confira qual instalação
o Windows associa ao protocolo se as duas coexistirem.

## Compilar no Windows

Na raiz, em PowerShell, com Node 22 e Python 3.11 ou mais recente instalado
como `python`, execute os comandos em sequência e interrompa em caso de erro.

```powershell
Set-Location frontend
npm ci
npm run build
Set-Location ../core
npm ci --ignore-scripts
npm run build
Set-Location ../app
npm ci --ignore-scripts
npm run build
npm run test:store
npm run dist:store
Set-Location ..
python .github/scripts/conferir-appx.py
```

O resultado fica em `app/release/store/Uniduni-<versão>-store-x64.appx`. O
manifesto usa a versão de `app/package.json` com quarto componente zero. Para
uma nova versão, incremente a versão do produto antes de criar a tag. Não
reutilize uma tag já publicada. O comando `dist:win` mantém os formatos antigos.

## Lançamentos coordenados

1. Uma tag nova `vX.Y.Z` dispara `release.yml`. O fluxo deixa os dois EXEs, o
   AppImage, o blockmap e os manifestos no rascunho do GitHub. O AppX do mesmo
   commit fica em um artefato separado do Actions.
2. Por padrão, envie esse AppX manualmente no Partner Center com retenção da
   publicação. A automação opcional abaixo só se aplica a atualizações.
3. Confirme a aprovação, versão e audiência no Partner Center. Libere a versão
   na Store e confira se já está disponível para o público esperado.
4. Em **Actions → Liberar versão do GitHub → Run workflow**, escolha a branch
   `main`, informe a tag e marque a confirmação. O fluxo exige o rascunho
   completo e uma execução bem-sucedida da mesma tag e commit. A confirmação
   da liberação na Store é humana. O fluxo não consulta o catálogo público.
5. Se a Store recusar a versão, deixe o GitHub em rascunho. Corrija o problema
   e prepare nova versão quando necessário. Não presuma que todos atualizam
   juntos. Teste a compatibilidade entre o host e os membros da versão anterior.

### Envio opcional de atualizações para certificação

Depois da primeira publicação, associe uma aplicação Microsoft Entra autorizada
ao Partner Center conforme a [API de submissões](https://learn.microsoft.com/en-us/windows/uwp/monetize/manage-app-submissions).
No GitHub, configure o ambiente `microsoft-store`, restrinja-o aos responsáveis
pelas versões e guarde nele os segredos `STORE_TENANT_ID`, `STORE_CLIENT_ID`
e `STORE_CLIENT_SECRET`. Configure a variável `STORE_PRODUCT_ID` com o **ID da
Store** da tela de identidade. Não use o SID ou o nome de família.

Só depois defina a variável **do repositório** `STORE_ENVIAR_ATUALIZACOES=true`.
O fluxo verifica a família e a versão anterior, exige um único pacote x64,
preserva as configurações da submissão anterior e pede publicação manual.
Use o fluxo manual se houver mudanças de público, classificação, metadados
ou permissões. Se já houver rascunho, o script para sem apagá-lo. Confira
o estado no portal em caso de erro. Não edite pela interface uma submissão
em andamento criada pela API. Se precisar reenviar manualmente, desative a
automação e resolva o envio pendente antes de repetir a etapa que falhou.

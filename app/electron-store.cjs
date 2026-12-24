// Só o Partner Center recebe este pacote. NSIS, portable e AppImage usam a configuração original.
const base = require('./electron-builder.json');

module.exports = {
  ...base,
  publish: null,
  directories: { output: 'release/store', buildResources: 'store' },
  extraMetadata: {
    description: 'Comunidades com mensagens, voz, vídeo e compartilhamento de tela entre computadores.',
  },
  win: { target: [{ target: 'appx', arch: ['x64'] }], signExecutable: false },
  appx: {
    identityName: 'Uniduni.Uniduni',
    publisher: 'CN=943B6F63-03A2-4237-8F64-F998A300A823',
    publisherDisplayName: 'Uniduni',
    applicationId: 'Uniduni',
    displayName: 'Uniduni',
    languages: ['pt-BR'],
    capabilities: ['runFullTrust', 'internetClientServer', 'privateNetworkClientServer', 'microphone', 'webcam'],
    backgroundColor: 'transparent',
    setBuildNumber: false, // A Store reserva o quarto componente da versão.
    electronUpdaterAware: false,
    artifactName: 'Uniduni-${version}-store-${arch}.${ext}',
  },
};

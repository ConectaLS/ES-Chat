<div align="center">
<img width="1200" height="475" alt="GHBanner" src="https://github.com/user-attachments/assets/0aa67016-6eaf-458a-adb2-6e31a0763ed6" />
</div>

# ES-Chat

Aplicativo de chat em tempo real com interface estilo WhatsApp.

## Run Locally

**Prerequisites:** Node.js

1. Install dependencies:
   `npm install`
2. Run the app:
   `npm run dev`

> Nesta máquina a porta 3000 é ocupada pelo proxy `nghttpx`, que encaminha para a
> porta 80. Para subir atrás dele use:
> `PORT=80 HOST=127.0.0.1 npm run dev`

## Deploy (systemd)

O servidor e o tunnel do Cloudflare rodam como serviços do sistema, iniciados
automaticamente no boot:

```bash
sudo systemctl status eschat eschat-tunnel   # status
sudo journalctl -u eschat -f                # logs do servidor
sudo journalctl -u eschat-tunnel -f         # logs do tunnel
sudo systemctl restart eschat               # reinicia (recompila o frontend)
```

- `eschat.service` — compila o frontend (`npm run build`) e sobe o `server.ts`
  em modo produção (`NODE_ENV=production`, porta 80, só IPv4)
- `eschat-tunnel.service` — `cloudflared tunnel run eschat`, apontando para
  `http://127.0.0.1:80` (`/root/.cloudflared/config.yml`)

Os units ficam em `/etc/systemd/system/`.

### Saúde e monitoramento

- `GET /api/health` — sonda pública mínima: `{ ok, version, uptimeSeconds }`
  (sem token; serve para monitor externo/cron).
- `GET /api/admin/health` — métricas completas para admin: sockets WS,
  mensagens recebidas/enviadas, latência média/pior de fan-out, erros HTTP,
  bloqueios 429, memória, tamanho do `chat.db`/WAL, último backup e APK.
  Contadores em memória, zerados a cada restart. Visíveis em
  **Painel administrativo → Saúde** (atualiza a cada 15 s).

## App Android (InstantBR)

O app nativo é um shell Capacitor (WebView) que carrega o site ao vivo em
`https://eschat.projetols.site` — correções publicadas no site chegam aos
clientes sem republicar o APK.

```bash
npm run apk              # build + sync + gradle (release e debug)
# APKs: dist-android/InstantBR-<versão>.apk e InstantBR-<versão>-debug.apk
```

A versão do APK tem duas fontes que precisam andar juntas ao publicar um build:

1. `package.json` → `version` (usada pelo servidor em `/api/app/info` e pelo
   `scripts/build-apk.sh` no nome do arquivo);
2. `android/app/build.gradle` → `versionName` (mesma string) e `versionCode`
   (sempre **incrementar** para o Android aceitar a instalação por cima).

Com isso, o app instalado (via `@capacitor/app`) compara a própria versão com
a publicada e mostra a faixa **“Atualize o InstantBR”** quando há build novo.

Manualmente, o mesmo fluxo é:

```bash
npm run build && npx cap sync android
cd android && JAVA_HOME=/usr/lib/jvm/java-17-openjdk-amd64 \
  ANDROID_HOME=/opt/android-sdk ./gradlew assembleRelease
# android/app/build/outputs/apk/release/app-release.apk
```

- Pacote: `br.projetols.instantbr` · nome: **InstantBR** · minSdk 22 / target 34
- Recursos: `scripts/make-brand-assets.py` gera `assets/icon.png` e
  `assets/splash.png`; `npx capacitor-assets generate android` regenera os
  mipmaps (requer Node ≥ 20.9 por causa do `sharp` — `/opt/node22/bin`)
- Assinatura: `android/keystore.properties` + `android/keystore/` (não
  versionados; sem eles o Gradle gera APK de debug)
- Permissões no `AndroidManifest.xml`: internet, câmera, áudio, localização,
  mídia e notificações (`POST_NOTIFICATIONS`)
- Notificações: no app usa-se `@capacitor/local-notifications`
  (`src/nativeNotifications.ts`); no navegador, `src/notifications.ts`

### Tema, idioma e presença

- **Aparência** (`Meu Perfil → Aparência e idioma`): tema claro/escuro,
  4 acentos (esmeralda, azul, violeta, rosa), tamanho de fonte (P/M/G),
  densidade (confortável/compacta) e idioma (PT/EN/ES).
- As preferências ficam em `localStorage` e na conta:
  `GET/PUT /api/user/preferences` (whitelist de chaves/valores; o `/api/me`
  devolve `preferences`). Ao logar em outro dispositivo, a conta hidrata a UI.
- O APK antigo continua lendo `chat_theme`; o app novo usa `chat_appearance`.
- **Presença**: `user_status` agora leva `isOnline` e `lastSeen` sempre
  explícitos e mascarados por `hide_online`/`hide_last_seen`, entregue apenas a
  quem compartilha contato ou conversa. Mudar a privacidade reemite o evento.
- “Visto por último” é relativo: Hoje/Ontem, data curta no mesmo ano e data
  completa antes disso, no fuso de São Paulo e no idioma da interface.

## Recursos

- Mensagens com texto, foto, vídeo, áudio e localização
- Status com imagem, vídeo e texto (expira em 24h)
- Chamadas com sinalização básica (convite/aceitar/recusar)
- Suporte desktop e mobile
- Grupos: criar, renomear, adicionar/remover participantes, transferir
  administração e sair (administração redistribuída automaticamente)
- Notificações do navegador com som, badge de não lidas na aba e
  silenciamento por conversa

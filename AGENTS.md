# ES-Chat — instruções do projeto

Chat em tempo real (React + Vite no front, Express + WebSocket + SQLite no back),
com app Android "InstantBR" (Capacitor) e deploy via systemd + túnel do Cloudflare.

## Comandos essenciais

```bash
npm run lint          # tsc --noEmit (sempre rode após editar TS)
npm run build         # build de produção em dist/
npm run fmt           # formata com Prettier (estilo definido em .prettierrc)
npm run fmt:check     # só verifica formatação
npm run test:all      # lint + unit + testes de API + testes de WebSocket
npm run test:unit     # vitest run (testes unitários em src/*.test.ts)
npm run test:api      # scripts/tests/api.mjs (precisa do servidor de pé)
npm run test:ws       # scripts/tests/ws.mjs (precisa do servidor de pé)
npm run apk           # build do APK InstantBR (release + debug)
```

- Servidor local: `PORT=80 HOST=127.0.0.1 npm run dev` (a porta 3000 está
  ocupada pelo `nghttpx`). Em produção, use os serviços do systemd (abaixo).
- Após mudanças no front, o `eschat.service` já recompila no restart; para ver
  no site sem reiniciar, rode `npm run build` (ele serve `dist/`).

## Arquitetura

- `server.ts` (~1700 linhas) — Express + `ws` + `better-sqlite3` (`chat.db`):
  REST em `/api/*`, autenticação JWT (`requireAuth`), WebSocket em `/ws`.
  Migrações são `CREATE TABLE IF NOT EXISTS` executadas na subida.
- `src/App.tsx` (~5200 linhas) — aplicação React inteira: lista de chats,
  janela de conversa, modal de grupo, chamadas (WebRTC), status.
- `src/notifications.ts` — notificações no navegador (Web Notifications + som).
- `src/nativeNotifications.ts` — mesmo fluxo no app Android (Capacitor).
- `android/` — projeto Capacitor; `deploy/` — units do systemd versionados.

## Convenções

- TypeScript estrito o suficiente: rode `npm run lint` antes de commitar.
- Código e comentários em português (exceto nomes de identificadores).
- Prettier obrigatório (`npm run fmt`); não reformatar manualmente.
- Nunca commitar: `.env`, `android/keystore/`, `*.keystore`, `dist-android/`.
- `chat.db` **é** versionado (dados de demonstração); sidecars `-wal`/`-shm` não.
- Eventos WebSocket: um evento `group_updated`/`group_deleted` é entregue à
  união dos participantes antes e depois da mutação (quem saiu também recebe).

## Verificação antes de entregar

1. `npm run lint`
2. `npm run build`
3. Com o servidor de pé: `npm run test:all`
4. Serviços de produção: `systemctl is-active eschat eschat-tunnel` e
   `curl -s -o /dev/null -w "%{http_code}" https://eschat.projetols.site/`

## Deploy

- `systemctl restart eschat` (recompila o front e reinicia o servidor)
- `systemctl restart eschat-tunnel`
- Units e detalhes: `deploy/README.md`

---
name: Deploy e Saúde
description: Verifique/ publique mudanças em produção (systemd, túnel Cloudflare, site eschat.projetols.site) e diagnostique quando o site cai. Use para deploy, restart, logs ou investigar indisponibilidade.
---

# Deploy e verificação de saúde

## Stack de produção

| Peça | Como roda | O que faz |
|---|---|---|
| `eschat.service` | systemd, enabled | `npm run build` (ExecStartPre) → `server.ts` em produção na porta 80, só IPv4 |
| `eschat-tunnel.service` | systemd, enabled | `cloudflared tunnel run eschat` → ingress `http://127.0.0.1:80` |
| `nghttpx` | pré-existente | ocupa 127.0.0.1:3000 e proxy para :80 — **não** suba o servidor na 3000 |

Units versionadas em `deploy/` (instalação: `deploy/README.md`). Config do
túnel: `/root/.cloudflared/config.yml` (precisa apontar para `127.0.0.1`, não
`localhost`, senão resolve `::1` e dá connection refused).

## Publicar mudança

```bash
npm run lint && npm run build          # ou simplesmente:
sudo systemctl restart eschat          # já recompila o front (ExecStartPre)
curl -s -o /dev/null -w "%{http_code}\n" https://eschat.projetols.site/   # 200
```

## Diagnóstico de queda

```bash
systemctl is-active eschat eschat-tunnel    # ambos devem ser "active"
journalctl -u eschat -n 50 --no-pager       # erro do servidor/build
journalctl -u eschat-tunnel -n 50 --no-pager  # erros de origin no túnel
ss -tlnp | grep :80                         # servidor preso/sem porta
curl -s -o /dev/null -w "%{http_code}\n" http://127.0.0.1:80/  # local primeiro
```

Leia os logs em cascata: local falha → problema do serviço; local OK mas
site falha → problema do túnel/DNS. Erro `dial tcp [::1]:80` no túnel = ingress
apontando para `localhost` em vez de `127.0.0.1`.

## Pós-deploy

- `npm run test:all` ou `BASE_URL=https://eschat.projetols.site npm run test:api`
- Confirme `systemctl is-enabled eschat eschat-tunnel` (sobem no boot).

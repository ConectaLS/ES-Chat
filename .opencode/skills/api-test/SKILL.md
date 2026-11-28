---
name: Testes de API
description: Rode os testes end-to-end da API REST do ES-Chat (login, chats, grupos, permissões, uploads) e diagnostique falhas. Use quando for alterar server.ts ou validar uma mudança no backend.
---

# Testes de API do ES-Chat

Suíte E2E contra o servidor real (não usa mocks). Criam usuários e grupos
temporários e os removem ao final.

## Como rodar

```bash
# 1. servidor de pé (porta 80)
PORT=80 HOST=127.0.0.1 npm run dev     # ou: systemctl start eschat

# 2. suíte
npm run test:api            # local
BASE_URL=https://eschat.projetols.site npm run test:api   # contra produção
```

Arquivo: `scripts/tests/api.mjs` (24 verificações; exit code ≠ 0 em falha).

## Cobertura

- registro/login de usuários, JWT, 401 sem token
- lista de chats, envio/leitura de mensagens
- grupos: criar, listar membros, adicionar, remover, sair, renomear,
  transferir administração, exclusão do último membro
- permissões: 403 para não-admin, 409 para conflito, 403 para grupo alheio

## Diagnóstico de falha

1. Confirme o alvo: `BASE_URL` (default `http://127.0.0.1:80`).
2. Veja o log do servidor: `journalctl -u eschat -f` — erro de SQL/migração
   aparece lá, não na suíte.
3. Falha 401/403 em teste que antes passava: confira `requireAuth` e a coluna
   `chat_members.is_admin` (migração roda na subida do servidor).
4. Usuários órfãos de teste anteriores podem atrapalhar: a suíte usa sufixo
   aleatório; se sobraram, remova-os de `users`, `chat_members`,
   `message_reads`, `reactions`, `statuses`, `status_views`, `messages`.

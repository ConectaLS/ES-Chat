---
name: Eventos WebSocket
description: Referência dos eventos WS do ES-Chat (mensagens, presença, grupos, chamadas) para adicionar ou corrigir eventos em tempo real. Use ao mexer com socket, tempo real, presença ou chamadas.
---

# Eventos WebSocket (`/ws`)

Conexão: `ws://.../ws` (produção: `wss://eschat.projetols.site/ws`). O cliente
envia o token na autenticação; token inválido → `auth_error` ("Sessão inválida").

## Cliente → servidor (ação)

`user_online`, `user_typing`, `message_read`… e os eventos de chamada:
`start_call`, `accept_call`, `ice_candidate`, `media_state`, `end_call`.

## Servidor → cliente (transmitido)

| Tipo | Payload | Notas |
|---|---|---|
| `chat_message` | mensagem completa | entrega a todos os participantes |
| `user_typing` / `messages_delivered` / `messages_read` | chatId, usuário | estados |
| `add_reaction` / `remove_reaction` | chatId, msgId, emoji | reações |
| `delete_message` / `clear_chat` / `delete_chat` | chatId | moderação/apagar |
| `user_status` / `new_user` / `new_status` / `status_deleted` | usuário/status | presença e status |
| `new_group` | chatId, membros | convite/grupo criado |
| **`group_updated`** | chatId + membros/admin | **união antes+depois** da mutação |
| **`group_deleted`** | chatId | último membro saiu |
| `start_call` / `accept_call` / `ice_candidate` / `media_state` / `end_call` | SDP/ICE | WebRTC |
| `auth_error` | erro | sessão inválida |

## Regra importante (grupos)

Ao alterar um grupo (remover/sair/renomear/transferir admin), transmita
`group_updated` para a **união dos participantes antes e depois** da mutação —
assim quem acabou de ser removido também recebe o evento e limpa a conversa.
Mesma lógica para `group_deleted`.

## Checklist ao adicionar um evento

1. Emita no `server.ts` com `broadcast(JSON.stringify({type, payload}))`.
2. Trate no handler de `src/App.tsx` (`message.type === "..."`).
3. Adicione o tipo em `src/types.ts` se o payload for tipado.
4. Cubra em `scripts/tests/ws.mjs` (a suíte abre um WS real).
5. `npm run lint && npm run test:ws`.

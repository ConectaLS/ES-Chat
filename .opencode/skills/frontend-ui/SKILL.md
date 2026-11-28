---
name: Frontend UI
description: Orientação para editar a interface (src/App.tsx, ChatList, ChatWindow, modais, tema claro/escuro). Use ao mexer em componentes, layout, estados de UI ou interações de conversa/grupos.
---

# Frontend do ES-Chat

## Onde está o quê

- `src/App.tsx` (~5200 linhas) — toda a aplicação em um arquivo:
  - `ChatList` — barra lateral: busca, status, sino global de notificações
  - `ChatWindow` — cabeçalho, mensagens, composer, modal "Dados do grupo"
  - `Login`/telas de autenticação
  - handlers do WebSocket (busca `message.type === "..."`)
- `src/types.ts` — tipos compartilhados (`Chat`, `Message`, `GroupMember`)
- `src/notifications.ts` / `src/nativeNotifications.ts` — notificações
- `src/index.css` — tema (Tailwind + variáveis), modo escuro

## Padrões que o código já segue (mantenha-os)

- Estado global via `useState` + refs de espelho (`chatsRef`,
  `activeChatIdRef`, `notifPrefsRef`) para callbacks de socket não
  ficarem obsoletos — **sincronize a ref** em `useEffect` ao adicionar estado.
- Acesso à API pelo helper `apiFetch` (injeta o JWT); nunca `fetch` cru.
- Componentes de UI: `lucide-react` (ícones) + `motion/react` (animações) +
  `cn()` de `src/lib/utils.ts` para classes condicionais.
- Datas: `date-fns` com locale `ptBR` e `toZonedTime` (fuso correto).

## Checklist ao mexer na UI

1. `npm run lint` (tipos)
2. `npm run build` (Vite quebra se faltar import)
3. Confira responsividade: existem classes mobile (`md:`, `lg:`) e estado
   `isSidebarOpen` para a gaveta no celular.
4. Tema: teste com o botão de sol/lua — cores são via CSS vars, não hex fixo.

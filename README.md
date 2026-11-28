<div align="center">
<img width="1200" height="475" alt="GHBanner" src="https://github.com/user-attachments/assets/0aa67016-6eaf-458a-adb2-6e31a0763ed6" />
</div>

# ES-Chat

Aplicativo de chat em tempo real com interface estilo WhatsApp.

## Run Locally

**Prerequisites:**  Node.js


1. Install dependencies:
   `npm install`
2. Run the app:
   `npm run dev`

> Nesta máquina a porta 3000 é ocupada pelo proxy `nghttpx`, que encaminha para a
> porta 80. Para subir atrás dele use:
> `PORT=80 HOST=127.0.0.1 npm run dev`

## Recursos
- Mensagens com texto, foto, vídeo, áudio e localização
- Status com imagem, vídeo e texto (expira em 24h)
- Chamadas com sinalização básica (convite/aceitar/recusar)
- Suporte desktop e mobile
- Grupos: criar, renomear, adicionar/remover participantes, transferir
  administração e sair (administração redistribuída automaticamente)
- Notificações do navegador com som, badge de não lidas na aba e
  silenciamento por conversa

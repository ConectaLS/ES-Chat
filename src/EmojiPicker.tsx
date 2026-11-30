import Picker, { Theme } from "emoji-picker-react";

// Wrapper carregado sob demanda (React.lazy no App): o emoji picker é grande e
// só é necessário quando o usuário abre o seletor (Fase 14 — performance).
export default function EmojiPicker({ onEmoji }: { onEmoji: (emoji: string) => void }) {
  return (
    <Picker
      width="100%"
      height="100%"
      theme={Theme.LIGHT}
      onEmojiClick={(emoji) => onEmoji(emoji.emoji)}
    />
  );
}

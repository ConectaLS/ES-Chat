export interface Message {
  id: number;
  sender: string;
  content: string;
  timestamp: string;
  chatId: string;
  type?: 'text' | 'image' | 'audio' | 'location' | 'video';
  mediaUrl?: string;
  status?: 'sent' | 'delivered' | 'read';
  readTimestamp?: string;
  isDeleted?: boolean;
  error?: string;
  reactions?: { emoji: string; user: string }[];
  replyTo?: {
    id: number;
    sender: string;
    content: string;
    type?: 'text' | 'image' | 'audio' | 'location' | 'video';
  };
}

export interface Chat {
  id: string;
  name: string;
  last_message: string;
  last_timestamp: string;
  avatar?: string;
  isOnline?: boolean;
  lastSeen?: string;
  unreadCount?: number;
}

export type WSMessage = 
  | { type: 'chat_message'; payload: Message }
  | { type: 'user_typing'; payload: { userId: string; chatId: string; isTyping: boolean } }
  | { type: 'messages_delivered'; payload: { chatId: string; userId: string; messageId?: number } }
  | { type: 'messages_read'; payload: { chatId: string; userId: string; readTimestamp?: string } }
  | { type: 'user_online'; payload: { userId: string } }
  | { type: 'user_status'; payload: { userId: string; isOnline: boolean; lastSeen?: string } }
  | { type: 'delete_message'; payload: { messageId: number; chatId: string } }
  | { type: 'new_user'; payload: any };

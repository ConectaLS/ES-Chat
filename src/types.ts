export interface Message {
  id: number;
  sender: string;
  content: string;
  timestamp: string;
  chatId: string;
  type?: "text" | "image" | "audio" | "location" | "video" | "poll" | "file";
  mediaUrl?: string;
  status?: "sent" | "delivered" | "read";
  readTimestamp?: string;
  isDeleted?: boolean;
  editedAt?: string;
  pinned?: boolean;
  /** Mensagem efêmera: apagada pelo servidor quando este instante passa. */
  expiresAt?: string;
  /** Enquete: total de votos por opção (índice em `choice`). */
  votes?: { choice: number; count: number }[];
  /** Enquete: opção escolhida pelo usuário atual. */
  myVote?: number;
  /** Autor original quando a mensagem foi encaminhada. */
  forwardedFrom?: string;
  error?: string;
  reactions?: { emoji: string; user: string }[];
  replyTo?: {
    id: number;
    sender: string;
    content: string;
    type?: "text" | "image" | "audio" | "location" | "video" | "poll" | "file";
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
  type?: "dm" | "group";
  /** Groups only: how many people are in the group. */
  memberCount?: number;
  /** Groups only: whether the current user administers the group. */
  isAdmin?: boolean;
  /** Groups only: description ("sobre") of the group. */
  about?: string;
  /** Groups only: when true, only admins may send messages. */
  adminsOnlySend?: boolean;
  /** Groups only: code used by the invite link /?join=... */
  inviteCode?: string;
}

export interface GroupMember {
  username: string;
  isAdmin: boolean;
  avatar?: string | null;
  isOnline?: boolean;
  lastSeen?: string | null;
}

export type WSMessage =
  | { type: "chat_message"; payload: Message }
  | { type: "user_typing"; payload: { userId: string; chatId: string; isTyping: boolean } }
  | { type: "messages_delivered"; payload: { chatId: string; userId: string; messageId?: number } }
  | { type: "messages_read"; payload: { chatId: string; userId: string; readTimestamp?: string } }
  | { type: "user_online"; payload: { userId: string } }
  | { type: "user_status"; payload: { userId: string; isOnline: boolean; lastSeen?: string } }
  | {
      type: "delete_message";
      payload: { messageId: number; chatId: string; lastMessage?: string };
    }
  | {
      type: "edit_message";
      payload: { messageId: number; chatId: string; content: string };
    }
  | {
      type: "message_edited";
      payload: { messageId: number; chatId: string; content: string; editedAt: string };
    }
  | { type: "pin_message"; payload: { messageId: number; chatId: string; pinned: boolean } }
  | { type: "message_pinned"; payload: { messageId: number; chatId: string; pinned: boolean } }
  | {
      type: "message_mentioned";
      payload: { chatId: string; messageId: number; by: string; all?: boolean };
    }
  | {
      type: "group_updated";
      payload: {
        chatId: string;
        name?: string;
        about?: string;
        avatar?: string;
        adminsOnlySend?: boolean;
        members?: GroupMember[];
        memberCount?: number;
      };
    }
  | { type: "group_deleted"; payload: { chatId: string } }
  | { type: "new_user"; payload: any }
  | { type: "contact_registered"; payload: { username: string; avatar?: string } }
  | { type: "auth_error"; payload: { error: string } }
  | { type: "new_group"; payload: any }
  | { type: "new_status"; payload: any }
  | { type: "status_deleted"; payload: { id: number } }
  | {
      type: "add_reaction";
      payload: { messageId: number; chatId: string; emoji: string; userId: string };
    }
  | {
      type: "remove_reaction";
      payload: { messageId: number; chatId: string; emoji: string; userId: string };
    }
  | { type: "clear_chat"; payload: { chatId: string } }
  | { type: "delete_chat"; payload: { chatId: string } }
  | {
      type: "poll_updated";
      payload: {
        messageId: number;
        chatId: string;
        votes: { choice: number; count: number }[];
        votedBy: string;
        choice: number;
      };
    }
  | { type: "start_call"; payload: any }
  | { type: "accept_call"; payload: any }
  | { type: "ice_candidate"; payload: any }
  | { type: "media_state"; payload: any }
  | { type: "end_call"; payload: any };

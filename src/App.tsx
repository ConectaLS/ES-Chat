import React, { useState, useEffect, useRef, useMemo } from "react";
import {
  Search,
  MoreVertical,
  MessageSquare,
  MessageSquarePlus,
  Phone,
  Video,
  Paperclip,
  Smile,
  Mic,
  Send,
  ArrowLeft,
  User,
  Plus,
  Image as ImageIcon,
  Check,
  CheckCheck,
  X,
  LogOut,
  MapPin,
  Trash2,
  MicOff,
  Square,
  Users,
  Radio,
  AlertCircle,
  Forward,
  Play,
  Pause,
  ChevronDown,
  Camera,
  Film,
  StopCircle,
  RefreshCw,
  Gift,
  Bell,
  BellOff,
  Crown,
  UserPlus,
  Shield,
  ShieldOff,
  ShieldCheck,
  KeyRound,
  BarChart3,
  Ban,
  Pencil,
  Pin,
  PinOff,
  Lock,
  Megaphone,
  Link2,
  Monitor,
  ArrowDownLeft,
  ArrowUpRight,
  Timer,
  ChevronLeft,
  ChevronRight,
  FileText,
  Download,
  Smartphone,
  QrCode,
  Copy,
  ScrollText,
  Database,
} from "lucide-react";
import { motion, AnimatePresence, MotionConfig } from "motion/react";
import { Message, Chat, GroupMember } from "./types";
import {
  loadPrefs as loadNotificationPrefs,
  savePrefs as saveNotificationPrefs,
  requestPermission as requestNotificationPermission,
  permissionState as notificationPermissionState,
  playAlert,
  showDesktopNotification,
  NotificationPrefs,
} from "./notifications";
import {
  initNativeNotifications,
  nativeNotifyMessage,
  nativeNotifyCall,
  nativeCancelAll,
  isNative,
} from "./nativeNotifications";
import { startRingback, startRingtone, stopRingtones } from "./ringtone";
import { cn } from "./lib/utils";
import { Outbox } from "./outbox";
import { format, isSameDay } from "date-fns";
import { ptBR } from "date-fns/locale";
import { toZonedTime } from "date-fns-tz";
import Markdown from "react-markdown";
import { GoogleGenAI, Modality, LiveServerMessage } from "@google/genai";
import EmojiPicker, { Theme } from "emoji-picker-react";

// Helper to format date in SP timezone
const formatSP = (date: Date | string | number, formatStr: string) => {
  const d = new Date(date);
  if (Number.isNaN(d.getTime())) return "";
  const spDate = toZonedTime(d, "America/Sao_Paulo");
  return format(spDate, formatStr, { locale: ptBR });
};

let authRedirecting = false;

// Keep in sync with the server: "~" cannot appear in usernames, so two
// different user pairs can never share the same direct-chat id.
const dmChatId = (a: string, b: string) => `dm-${[a, b].sort().join("~")}`;

// Fetch wrapper that authenticates API requests with the JWT saved on login.
const apiFetch = (input: RequestInfo | URL, init?: RequestInit) => {
  const url =
    typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;

  if (!url.startsWith("/api/")) {
    return fetch(input, init);
  }

  const token = localStorage.getItem("chat_token");
  const headers = new Headers(init?.headers);
  if (token) headers.set("Authorization", `Bearer ${token}`);

  return fetch(input, { ...init, headers }).then((response) => {
    if (response.status === 401 && !authRedirecting) {
      authRedirecting = true;
      localStorage.removeItem("chat_user");
      localStorage.removeItem("chat_token");
      window.location.reload();
    }
    return response;
  });
};

// Renderiza o texto da mensagem destacando @menções; o resto passa pelo Markdown.
const MENTION_REGEX = /@([A-Za-z0-9_]{3,})/g;
// Envolve as ocorrências de `query` (case-insensitive) em <mark>, preservando
// o resto do trecho. Usado pelo highlight da busca na conversa.
// Mensagem que contém apenas emojis (estilo WhatsApp: renderiza grande).
// Aceita emoji, variação de apresentação, ZWJ e espaços entre eles.
const isEmojiOnly = (text?: string): boolean => {
  const t = (text || "").trim();
  if (!t || t.length > 64) return false;
  return /^(?:\p{Extended_Pictographic}|\p{Emoji_Presentation}|\uFE0F|\u200D|\s)+$/u.test(t);
};

// Texto curto usado na lista de chats e nas notificações. Enquete precisa de
// ramo próprio: o `content` é JSON e apareceria cru na lista.
const messagePreviewText = (m?: { type?: string; content?: string } | null): string => {
  if (!m) return "";
  if (m.type === "image") return m.content ? `📷 ${m.content.slice(0, 60)}` : "📷 Foto";
  if (m.type === "video") return m.content ? `📹 ${m.content.slice(0, 60)}` : "📹 Vídeo";
  if (m.type === "audio") return "🎵 Áudio";
  if (m.type === "location") return "📍 Localização";
  if (m.type === "poll") return "📊 Enquete";
  if (m.type === "file") return `📎 ${m.content || "Arquivo"}`;
  return m.content || "";
};

// Conteúdo de uma linha no export (.txt) da conversa: mídia com legenda,
// enquete com os votos e documento com nome + link (Fase 9).
const exportTextFor = (m: Message): string => {
  if (m.isDeleted) return "[mensagem apagada]";
  if (m.type === "poll") {
    const poll = parsePoll(m.content);
    if (!poll) return "[enquete] (inválida)";
    const votes = m.votes || [];
    const total = votes.reduce((s, v) => s + v.count, 0);
    const tally = votes
      .slice()
      .sort((a, b) => b.count - a.count)
      .map((v) => `${poll.opts[v.choice] ?? `opção ${v.choice + 1}`}=${v.count}`)
      .join(", ");
    return `[enquete] ${poll.q} — ${poll.opts.join(" | ")}${
      total ? ` · votos (${total}): ${tally}` : " · sem votos"
    }`;
  }
  if (m.type === "image")
    return `[foto] ${m.mediaUrl || ""}${m.content ? ` — legenda: ${m.content}` : ""}`;
  if (m.type === "video")
    return `[vídeo] ${m.mediaUrl || ""}${m.content ? ` — legenda: ${m.content}` : ""}`;
  if (m.type === "audio") return `[áudio] ${m.mediaUrl || ""}`;
  if (m.type === "file") return `[documento] ${m.content || ""} — ${m.mediaUrl || ""}`;
  if (m.type === "location") return `[localização] ${m.content}`;
  return m.content || "";
};

// Enquete: `content` é `{ q, opts: [...] }`. Devolve null se malformado —
// nunca confiar no JSON que vem do broadcast.
const parsePoll = (content?: string): { q: string; opts: string[] } | null => {
  try {
    const p = JSON.parse(content || "");
    if (typeof p?.q !== "string" || !Array.isArray(p.opts)) return null;
    const opts = p.opts.filter((o: unknown): o is string => typeof o === "string");
    if (opts.length < 2) return null;
    return { q: p.q, opts };
  } catch {
    return null;
  }
};

// Tempo restante de uma mensagem efêmera, ou null se não for/ainda não expirou.
const ephemeralRemaining = (expiresAt?: string): string | null => {
  if (!expiresAt) return null;
  const ms = new Date(expiresAt).getTime() - Date.now();
  if (!Number.isFinite(ms) || ms <= 0) return null;
  const h = Math.floor(ms / 3_600_000);
  const m = Math.floor((ms % 3_600_000) / 60_000);
  return h > 0 ? `${h}h${m > 0 ? ` ${m}m` : ""}` : `${Math.max(1, m)}m`;
};

const highlightSegments = (text: string, query: string): React.ReactNode[] => {
  const out: React.ReactNode[] = [];
  const lower = text.toLowerCase();
  const needle = query.toLowerCase();
  if (!needle) return [text];
  let i = 0;
  let n = 0;
  while (i < text.length) {
    const idx = lower.indexOf(needle, i);
    if (idx === -1) {
      out.push(text.slice(i));
      break;
    }
    if (idx > i) out.push(text.slice(i, idx));
    out.push(
      <mark
        key={`h${n++}`}
        className="rounded bg-yellow-300/80 text-inherit px-0.5 dark:bg-yellow-500/40"
      >
        {text.slice(idx, idx + needle.length)}
      </mark>,
    );
    i = idx + needle.length;
  }
  return out;
};

const renderWithMentions = (content: string, highlightQuery?: string) => {
  const plain = (text: string, key: string) => {
    // Trecho sem menção: se contém o termo buscado, renderiza com <mark>;
    // caso contrário segue passando pelo Markdown (formatação intacta).
    if (highlightQuery && text.toLowerCase().includes(highlightQuery.toLowerCase())) {
      return <span key={key}>{highlightSegments(text, highlightQuery)}</span>;
    }
    return <Markdown key={key}>{text}</Markdown>;
  };

  if (!content || !MENTION_REGEX.test(content)) {
    MENTION_REGEX.lastIndex = 0;
    return plain(content || "", "full");
  }
  MENTION_REGEX.lastIndex = 0;
  const parts: React.ReactNode[] = [];
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = MENTION_REGEX.exec(content)) !== null) {
    if (match.index > lastIndex) {
      parts.push(plain(content.slice(lastIndex, match.index), `t${lastIndex}`));
    }
    parts.push(
      <span
        key={`m${match.index}`}
        className="rounded bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 px-0.5 font-medium"
      >
        {match[0]}
      </span>,
    );
    lastIndex = match.index + match[0].length;
  }
  if (lastIndex < content.length) {
    parts.push(plain(content.slice(lastIndex), `t${lastIndex}`));
  }
  return <>{parts}</>;
};

// Component for the Chat List Sidebar
const ChatList = ({
  chats,
  activeChatId,
  onChatSelect,
  typingStatus,
  onStatusClick,
  currentUser,
  onLogout,
  onCreateGroup,
  statuses,
  onStatusUpload,
  onProfileClick,
  onNewChatClick,
  notificationsEnabled,
  onToggleNotifications,
  mutedChats,
  onAdminClick,
  onBroadcastClick,
  onCallsClick,
  onTextStatus,
}: {
  chats: Chat[];
  activeChatId: string | null;
  onChatSelect: (id: string) => void;
  typingStatus: Record<string, boolean>;
  onStatusClick: (statuses: any[]) => void;
  currentUser: any;
  onLogout: () => void;
  onCreateGroup: () => void;
  statuses: any[];
  onStatusUpload: (file: File, caption: string) => void;
  onProfileClick: () => void;
  onNewChatClick: () => void;
  notificationsEnabled: boolean;
  onToggleNotifications: () => void;
  mutedChats: string[];
  onAdminClick: () => void;
  onBroadcastClick: () => void;
  onCallsClick: () => void;
  onTextStatus: (caption: string) => void;
}) => {
  const [searchQuery, setSearchQuery] = useState("");
  const statusFileInputRef = useRef<HTMLInputElement>(null);
  const [statusPreviewFile, setStatusPreviewFile] = useState<File | null>(null);
  const [statusCaption, setStatusCaption] = useState("");
  const [showTextStatus, setShowTextStatus] = useState(false);
  const [textStatus, setTextStatus] = useState("");

  const statusPreviewUrl = useMemo(
    () => (statusPreviewFile ? URL.createObjectURL(statusPreviewFile) : null),
    [statusPreviewFile],
  );

  useEffect(() => {
    return () => {
      if (statusPreviewUrl) URL.revokeObjectURL(statusPreviewUrl);
    };
  }, [statusPreviewUrl]);

  const myStatuses = statuses.filter((s) => s.username === currentUser?.username);
  const otherStatuses = statuses.filter((s) => s.username !== currentUser?.username);

  // Group other statuses by user
  const groupedStatuses = otherStatuses.reduce(
    (acc, status) => {
      if (!acc[status.username]) acc[status.username] = [];
      acc[status.username].push(status);
      return acc;
    },
    {} as Record<string, any[]>,
  );

  const filteredChats = chats.filter(
    (chat) =>
      chat.name.toLowerCase().includes(searchQuery.toLowerCase()) ||
      chat.last_message.toLowerCase().includes(searchQuery.toLowerCase()),
  );

  return (
    <div className="flex flex-col h-full bg-white border-r border-gray-200 dark:bg-gray-900 dark:border-gray-700">
      {/* Sidebar Header */}
      <div className="flex items-center justify-between gap-2 p-4 overflow-hidden bg-gray-50 border-b border-gray-200 dark:bg-gray-800 dark:border-gray-700">
        <div
          className="flex items-center gap-3 min-w-0 cursor-pointer hover:bg-gray-200 p-1.5 rounded-lg transition-colors"
          onClick={onProfileClick}
        >
          <div className="w-10 h-10 rounded-full bg-gray-300 flex items-center justify-center overflow-hidden shrink-0">
            {currentUser?.avatar ? (
              <img
                src={currentUser.avatar}
                className="w-full h-full object-cover"
                referrerPolicy="no-referrer"
              />
            ) : (
              <User className="text-gray-600" size={24} />
            )}
          </div>
          <span className="font-semibold text-sm truncate">{currentUser?.username}</span>
        </div>
        {/* Botões da barra: shrink-0 + gaps menores no mobile para não
            estourar a lateral em telas estreitas (app Android). */}
        <div className="flex items-center gap-0.5 sm:gap-2 shrink-0 text-gray-500">
          <button
            onClick={onNewChatClick}
            title="Nova Conversa"
            className="hover:text-emerald-500 transition-colors p-1.5 rounded-full hover:bg-gray-200"
          >
            <MessageSquarePlus size={20} />
          </button>
          <button
            onClick={onToggleNotifications}
            title={
              notificationsEnabled
                ? "Notificações ativadas (clique para desativar)"
                : "Notificações desativadas (clique para ativar)"
            }
            className={cn(
              "transition-colors p-1.5 rounded-full hover:bg-gray-200",
              notificationsEnabled ? "hover:text-emerald-500" : "text-gray-400",
            )}
          >
            {notificationsEnabled ? <Bell size={20} /> : <BellOff size={20} />}
          </button>
          <button
            onClick={onCreateGroup}
            title="Novo Grupo"
            className="hover:text-emerald-500 transition-colors p-1.5 rounded-full hover:bg-gray-200"
          >
            <Users size={20} />
          </button>
          <button
            onClick={onBroadcastClick}
            title="Broadcast (mensagem para várias conversas)"
            className="hover:text-emerald-500 transition-colors p-1.5 rounded-full hover:bg-gray-200"
          >
            <Megaphone size={20} />
          </button>
          <button
            onClick={onCallsClick}
            title="Chamadas"
            className="hover:text-emerald-500 transition-colors p-1.5 rounded-full hover:bg-gray-200"
          >
            <Phone size={20} />
          </button>
          {currentUser?.role === "admin" && (
            <button
              onClick={onAdminClick}
              title="Painel Administrativo"
              className="hover:text-emerald-500 transition-colors p-1.5 rounded-full hover:bg-gray-200"
            >
              <Shield size={20} />
            </button>
          )}
          <button
            onClick={onLogout}
            title="Sair"
            className="hover:text-red-500 transition-colors p-1.5 rounded-full hover:bg-gray-200"
          >
            <LogOut size={20} />
          </button>
        </div>
      </div>

      {/* Status Bar (WhatsApp Style) */}
      <div className="p-3 flex gap-3 overflow-x-auto custom-scrollbar border-b border-gray-100 bg-white dark:bg-gray-800 dark:border-gray-700">
        <input
          type="file"
          ref={statusFileInputRef}
          className="hidden"
          accept="image/*,video/*"
          onChange={(e) => {
            if (e.target.files?.[0]) {
              setStatusPreviewFile(e.target.files[0]);
            }
          }}
        />
        <div
          className="flex flex-col items-center shrink-0 cursor-pointer"
          onClick={() => {
            if (myStatuses.length > 0) {
              onStatusClick(myStatuses);
            } else {
              statusFileInputRef.current?.click();
            }
          }}
        >
          <div className="w-14 h-14 rounded-full border-2 border-emerald-500 p-0.5 mb-1 relative">
            <div className="w-full h-full rounded-full bg-gray-200 flex items-center justify-center overflow-hidden">
              {currentUser?.avatar ? (
                <img
                  src={currentUser.avatar}
                  className="w-full h-full object-cover"
                  referrerPolicy="no-referrer"
                />
              ) : (
                <User size={20} className="text-gray-400" />
              )}
            </div>
            <div
              className="absolute bottom-0 right-0 bg-emerald-500 rounded-full p-0.5 border-2 border-white z-10"
              onClick={(e) => {
                e.stopPropagation();
                statusFileInputRef.current?.click();
              }}
            >
              <Plus size={10} className="text-white" />
            </div>
          </div>
          <span className="text-xs text-gray-500 font-medium">Meu Status</span>
        </div>
        <button
          className="flex flex-col items-center shrink-0 cursor-pointer"
          title="Publicar status de texto"
          onClick={() => setShowTextStatus(true)}
        >
          <div className="w-14 h-14 rounded-full border-2 border-dashed border-emerald-500 flex items-center justify-center mb-1 bg-emerald-50 dark:bg-emerald-950">
            <span className="text-emerald-600 dark:text-emerald-400 font-bold text-lg">Aa</span>
          </div>
          <span className="text-xs text-gray-500 font-medium">Texto</span>
        </button>
        {Object.entries(groupedStatuses).map(([username, userStatuses]) => {
          // Anel verde = tem status não visto; cinza = já assistiu todos.
          const hasUnseen = (userStatuses as any[]).some((s) => !s.viewedByViewer);
          return (
            <div
              key={username}
              className="flex flex-col items-center shrink-0 cursor-pointer"
              onClick={() => onStatusClick(userStatuses as any[])}
            >
              <div
                className={cn(
                  "w-14 h-14 rounded-full border-2 p-0.5 mb-1 transition-colors",
                  hasUnseen ? "border-emerald-500" : "border-gray-300 dark:border-gray-600",
                )}
              >
                <img
                  src={
                    (userStatuses as any[])[0].avatar ||
                    `https://picsum.photos/seed/${username}/100/100`
                  }
                  className="w-full h-full rounded-full object-cover"
                  referrerPolicy="no-referrer"
                />
              </div>
              <span className="text-xs text-gray-500 font-medium truncate w-16 text-center">
                {username}
              </span>
            </div>
          );
        })}
      </div>

      {/* Status Upload Preview Modal */}
      <AnimatePresence>
        {statusPreviewFile && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-[100] bg-black/90 flex flex-col items-center justify-center p-4 backdrop-blur-sm"
          >
            <button
              className="absolute top-4 right-4 text-white/70 hover:text-white p-2 rounded-full hover:bg-white/10 transition-colors"
              onClick={() => {
                setStatusPreviewFile(null);
                setStatusCaption("");
                if (statusFileInputRef.current) statusFileInputRef.current.value = "";
              }}
            >
              <X size={32} />
            </button>

            <div className="w-full max-w-md bg-white rounded-2xl overflow-hidden shadow-2xl flex flex-col">
              <div
                className="bg-gray-100 flex items-center justify-center p-4 relative"
                style={{ minHeight: "300px" }}
              >
                {statusPreviewFile.type.startsWith("video/") ? (
                  <video
                    src={statusPreviewUrl || undefined}
                    className="max-h-[50vh] max-w-full object-contain rounded-lg"
                    controls
                  />
                ) : (
                  <img
                    src={statusPreviewUrl || undefined}
                    className="max-h-[50vh] max-w-full object-contain rounded-lg shadow-md"
                  />
                )}
              </div>
              <div className="p-4 bg-white flex items-center gap-3">
                <input
                  type="text"
                  placeholder="Adicione uma legenda..."
                  className="flex-1 bg-gray-100 border-none rounded-full px-4 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-emerald-500"
                  value={statusCaption}
                  onChange={(e) => setStatusCaption(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      onStatusUpload(statusPreviewFile, statusCaption);
                      setStatusPreviewFile(null);
                      setStatusCaption("");
                      if (statusFileInputRef.current) statusFileInputRef.current.value = "";
                    }
                  }}
                />
                <button
                  onClick={() => {
                    onStatusUpload(statusPreviewFile, statusCaption);
                    setStatusPreviewFile(null);
                    setStatusCaption("");
                    if (statusFileInputRef.current) statusFileInputRef.current.value = "";
                  }}
                  className="bg-emerald-500 text-white p-2.5 rounded-full hover:bg-emerald-600 transition-colors shadow-md"
                >
                  <Send size={20} />
                </button>
              </div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Text Status Modal */}
      <AnimatePresence>
        {showTextStatus && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-[100] bg-black/80 flex flex-col items-center justify-center p-4 backdrop-blur-sm"
          >
            <button
              className="absolute top-4 right-4 text-white/70 hover:text-white p-2 rounded-full hover:bg-white/10 transition-colors"
              onClick={() => {
                setShowTextStatus(false);
                setTextStatus("");
              }}
            >
              <X size={32} />
            </button>
            <div className="w-full max-w-md bg-gradient-to-br from-emerald-600 via-teal-700 to-cyan-800 rounded-2xl shadow-2xl p-6 flex flex-col gap-4">
              <textarea
                value={textStatus}
                onChange={(e) => setTextStatus(e.target.value.slice(0, 500))}
                rows={5}
                autoFocus
                placeholder="Escreva seu status..."
                className="w-full bg-white/15 border border-white/25 rounded-xl px-4 py-3 text-white placeholder-white/50 resize-none focus:outline-none focus:ring-2 focus:ring-white/40 text-lg"
              />
              <div className="flex items-center justify-between">
                <span className="text-xs text-white/60">{textStatus.length}/500</span>
                <button
                  disabled={!textStatus.trim()}
                  onClick={() => {
                    onTextStatus(textStatus.trim());
                    setShowTextStatus(false);
                    setTextStatus("");
                  }}
                  className="bg-white text-emerald-700 font-bold px-5 py-2 rounded-full hover:bg-emerald-50 transition-colors disabled:opacity-40 disabled:cursor-not-allowed flex items-center gap-2"
                >
                  <Send size={16} /> Publicar
                </button>
              </div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Search Bar */}
      <div className="p-2 bg-white border-b border-gray-100">
        <div className="relative flex items-center bg-gray-100 rounded-lg px-3 py-1.5 focus-within:bg-white focus-within:ring-1 focus-within:ring-emerald-500 transition-all">
          <Search size={18} className="text-gray-400 mr-2" />
          <input
            type="text"
            placeholder="Pesquisar ou iniciar nova conversa"
            className="bg-transparent border-none outline-none text-sm w-full"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
          />
          {searchQuery && (
            <X
              size={16}
              className="text-gray-400 cursor-pointer hover:text-gray-600"
              onClick={() => setSearchQuery("")}
            />
          )}
        </div>
      </div>

      {/* Chats List */}
      <div className="flex-1 overflow-y-auto custom-scrollbar">
        {filteredChats.length > 0 ? (
          filteredChats.map((chat) => (
            <div
              key={chat.id}
              onClick={() => onChatSelect(chat.id)}
              className={cn(
                "flex items-center p-3 cursor-pointer hover:bg-gray-50 dark:hover:bg-gray-800 transition-colors border-b border-gray-100 dark:border-gray-700/60",
                activeChatId === chat.id && "bg-gray-100 dark:bg-gray-800",
              )}
            >
              <div className="w-12 h-12 rounded-full bg-emerald-100 flex items-center justify-center mr-3 shrink-0 overflow-hidden relative">
                {chat.avatar ? (
                  <img
                    src={chat.avatar}
                    className="w-full h-full object-cover"
                    referrerPolicy="no-referrer"
                  />
                ) : chat.id === "gemini" ? (
                  <div className="text-emerald-600 font-bold">G</div>
                ) : chat.type === "group" ? (
                  <Users className="text-emerald-600" size={24} />
                ) : (
                  <User className="text-emerald-600" size={24} />
                )}
                {chat.isOnline && (
                  <div className="absolute bottom-0 right-0 w-3 h-3 bg-green-500 border-2 border-white rounded-full"></div>
                )}
              </div>
              <div className="flex-1 min-w-0">
                <div className="flex justify-between items-baseline">
                  <h3 className="font-semibold text-[15px] truncate text-gray-800 dark:text-gray-100">
                    {chat.name}
                  </h3>
                  <span
                    className={cn(
                      "text-xs",
                      chat.unreadCount
                        ? "text-emerald-500 font-bold"
                        : "text-gray-500 dark:text-gray-400",
                    )}
                  >
                    {new Date(chat.last_timestamp).getFullYear() > 1970
                      ? formatSP(new Date(chat.last_timestamp), "HH:mm")
                      : ""}
                  </span>
                </div>
                <div className="flex items-center justify-between gap-1 mt-0.5">
                  {typingStatus[chat.id] ? (
                    <span className="text-xs text-emerald-500 font-medium italic">
                      digitando...
                    </span>
                  ) : (
                    <p
                      className={cn(
                        "text-[13px] truncate",
                        chat.unreadCount
                          ? "text-gray-800 font-medium dark:text-gray-100"
                          : "text-gray-500 dark:text-gray-400",
                      )}
                    >
                      {chat.last_message}
                    </p>
                  )}
                  {mutedChats.includes(chat.id) && (
                    <span title="Notificações silenciadas" className="shrink-0 flex items-center">
                      <BellOff size={13} className="text-gray-400" />
                    </span>
                  )}
                  {!!chat.unreadCount && chat.unreadCount > 0 && (
                    <div className="w-5 h-5 bg-emerald-500 rounded-full flex items-center justify-center shrink-0">
                      <span className="text-[10px] text-white font-bold">{chat.unreadCount}</span>
                    </div>
                  )}
                </div>
              </div>
            </div>
          ))
        ) : (
          <div className="flex flex-col items-center justify-center h-full text-gray-400 p-4 text-center">
            <Search size={48} className="mb-4 opacity-20" />
            <p className="text-sm">Nenhuma conversa encontrada para "{searchQuery}"</p>
          </div>
        )}
      </div>
    </div>
  );
};

// Main Chat Window Component
/* --------------------------- Painel administrativo ---------------------- */

const formatBytes = (bytes: number) => {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
};

// Painel exclusivo do usuário com role "admin" (botão na sidebar + endpoints
// /api/admin/* no servidor). Abre em tela cheia e fecha com Esc.
const AdminPanel = ({ onClose }: { onClose: () => void }) => {
  const [tab, setTab] = useState<"overview" | "users" | "messages" | "security">("overview");
  const [stats, setStats] = useState<any>(null);
  const [users, setUsers] = useState<any[]>([]);
  const [messages, setMessages] = useState<any[]>([]);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  // Fase 10 (segurança): trilha de auditoria + backups do chat.db.
  const [audit, setAudit] = useState<any[]>([]);
  const [auditCursor, setAuditCursor] = useState(0);
  const [auditBusy, setAuditBusy] = useState(false);
  const [backups, setBackups] = useState<any[]>([]);

  const loadAll = () => {
    apiFetch("/api/admin/stats")
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => setStats(d))
      .catch(() => {});
    apiFetch("/api/admin/users")
      .then((r) => (r.ok ? r.json() : []))
      .then((d) => setUsers(Array.isArray(d) ? d : []))
      .catch(() => {});
    apiFetch("/api/admin/messages")
      .then((r) => (r.ok ? r.json() : []))
      .then((d) => setMessages(Array.isArray(d) ? d : []))
      .catch(() => {});
  };

  useEffect(() => {
    loadAll();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /* ------------------------ Fase 10: auditoria/backups ------------------- */

  const loadSecurity = () => {
    apiFetch("/api/audit?limit=50")
      .then((r) => (r.ok ? r.json() : []))
      .then((rows) => {
        const list = Array.isArray(rows) ? rows : [];
        setAudit(list);
        setAuditCursor(list.length ? list[list.length - 1].id : 0);
      })
      .catch(() => {});
    apiFetch("/api/backups")
      .then((r) => (r.ok ? r.json() : []))
      .then((rows) => setBackups(Array.isArray(rows) ? rows : []))
      .catch(() => {});
  };

  // Página seguinte da auditoria (o cursor é o id da última linha vista).
  const loadMoreAudit = () => {
    setAuditBusy(true);
    apiFetch(`/api/audit?limit=50&before=${auditCursor}`)
      .then((r) => (r.ok ? r.json() : []))
      .then((rows) => {
        const list = Array.isArray(rows) ? rows : [];
        setAudit((prev) => [...prev, ...list]);
        if (list.length) setAuditCursor(list[list.length - 1].id);
      })
      .catch(() => {})
      .finally(() => setAuditBusy(false));
  };

  const createBackup = () => {
    setBusy(true);
    setError("");
    apiFetch("/api/backup", { method: "POST" })
      .then((r) => (r.ok ? r.json() : r.json().then((d: any) => Promise.reject(d))))
      .then(() => loadSecurity())
      .catch((d: any) => setError(d?.error || "Falha ao gerar backup"))
      .finally(() => setBusy(false));
  };

  // Download autenticado: blob + link temporário (o fetch crú salvaria JSON/401).
  const downloadBackup = (name: string) => {
    setBusy(true);
    setError("");
    apiFetch(`/api/backups/${encodeURIComponent(name)}`)
      .then((r) => (r.ok ? r.blob() : Promise.reject(new Error("Falha no download"))))
      .then((blob) => {
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = name;
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 4000);
      })
      .catch((e: any) => setError(e?.message || "Falha no download"))
      .finally(() => setBusy(false));
  };

  // Rótulos legíveis para os eventos gravados em audit_log.
  const auditLabel = (action: string) => {
    const map: Record<string, string> = {
      login: "Login",
      register: "Conta criada",
      login_failed: "Senha incorreta",
      login_blocked_banned: "Login bloqueado (banido)",
      login_2fa_pending: "Login aguardando 2FA",
      login_2fa_failed: "Código 2FA incorreto",
      login_recovery_used: "Login com código de recuperação",
      "2fa_setup": "2FA: segredo gerado",
      "2fa_enable": "2FA ativado",
      "2fa_confirm_failed": "2FA: código de ativação inválido",
      "2fa_disable": "2FA desativado",
      "2fa_disable_failed": "2FA: código de desativação inválido",
      "2fa_recovery_generate": "Códigos de recuperação gerados",
      "2fa_recovery_generate_failed": "2FA: código inválido ao gerar códigos",
      session_revoke: "Sessão encerrada",
      logout: "Sessão finalizada",
      password_change: "Senha alterada",
      admin_password_reset: "Senha redefinida pelo admin",
      admin_promote: "Promovido a admin",
      admin_demote: "Admin rebaixado",
      user_ban: "Conta banida",
      user_unban: "Conta reativada",
      admin_message_delete: "Mensagem apagada (moderação)",
      backup_create: "Backup criado",
      backup_download: "Backup baixado",
    };
    return map[action] || action;
  };

  // Carrega auditoria e backups ao entrar na aba de segurança.
  useEffect(() => {
    if (tab === "security") loadSecurity();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab]);

  const post = async (url: string, body: any) => {
    setBusy(true);
    setError("");
    try {
      const res = await apiFetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || "Falha na operação");
        return false;
      }
      loadAll();
      return true;
    } catch {
      setError("Falha de conexão");
      return false;
    } finally {
      setBusy(false);
    }
  };

  const toggleRole = (u: any) => {
    const makeAdmin = u.role !== "admin";
    if (!window.confirm(`${makeAdmin ? "Promover" : "Rebaixar"} ${u.username}?`)) return;
    void post(`/api/admin/users/${encodeURIComponent(u.username)}/role`, { admin: makeAdmin });
  };

  const toggleBan = (u: any) => {
    const ban = !u.banned;
    if (!window.confirm(`${ban ? "Banir" : "Reativar"} ${u.username}?`)) return;
    void post(`/api/admin/users/${encodeURIComponent(u.username)}/ban`, { banned: ban });
  };

  const resetPassword = (u: any) => {
    const next = window.prompt(`Nova senha para ${u.username} (mínimo 4 caracteres):`);
    if (!next) return;
    void post(`/api/admin/users/${encodeURIComponent(u.username)}/password`, { password: next });
  };

  const removeMessage = (m: any) => {
    if (!window.confirm(`Apagar a mensagem #${m.id} de ${m.sender}?`)) return;
    setBusy(true);
    setError("");
    apiFetch(`/api/admin/messages/${m.id}`, { method: "DELETE" })
      .then((r) => (r.ok ? null : r.json().then((d) => Promise.reject(d))))
      .then(() => loadAll())
      .catch((d: any) => setError(d?.error || "Falha ao apagar"))
      .finally(() => setBusy(false));
  };

  const cards = stats
    ? [
        { label: "Usuários", value: stats.users },
        { label: "Online agora", value: stats.online },
        { label: "Administradores", value: stats.admins },
        { label: "Banidos", value: stats.banned },
        { label: "Grupos", value: stats.groups },
        { label: "Mensagens", value: stats.messages },
        { label: "Apagadas", value: stats.deletedMessages },
        { label: "Status ativos", value: stats.activeStatuses },
        { label: "Arquivos", value: stats.uploadCount },
        { label: "Armazenamento", value: formatBytes(stats.uploadBytes || 0) },
      ]
    : [];

  const tabBtn = (id: typeof tab, label: string, icon: React.ReactNode) => (
    <button
      onClick={() => setTab(id)}
      className={cn(
        "flex items-center gap-2 px-4 py-2 rounded-lg text-sm font-medium transition-colors",
        tab === id
          ? "bg-emerald-600 text-white"
          : "bg-white dark:bg-gray-800 text-gray-600 dark:text-gray-300 hover:bg-gray-50 dark:hover:bg-gray-700 border border-gray-200 dark:border-gray-700",
      )}
    >
      {icon}
      {label}
    </button>
  );

  return (
    <div className="fixed inset-0 z-50 bg-gray-100 dark:bg-gray-900 overflow-y-auto">
      <div className="max-w-5xl mx-auto p-4 sm:p-6">
        <div className="flex items-center justify-between mb-4">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-full bg-emerald-600 flex items-center justify-center text-white">
              <ShieldCheck size={20} />
            </div>
            <div>
              <h1 className="text-lg font-bold text-gray-800 dark:text-gray-100">
                Painel Administrativo
              </h1>
              <p className="text-xs text-gray-500 dark:text-gray-400">
                Acesso restrito ao administrador do sistema
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            title="Fechar (Esc)"
            className="p-2 rounded-full hover:bg-gray-200 dark:hover:bg-gray-700 text-gray-600 dark:text-gray-300"
          >
            <X size={20} />
          </button>
        </div>

        <div className="flex flex-wrap gap-2 mb-4">
          {tabBtn("overview", "Visão geral", <BarChart3 size={16} />)}
          {tabBtn("users", "Usuários", <Users size={16} />)}
          {tabBtn("messages", "Mensagens", <MessageSquare size={16} />)}
          {tabBtn("security", "Segurança", <ShieldCheck size={16} />)}
        </div>

        {error && (
          <div className="mb-4 px-4 py-2 rounded-lg bg-red-50 border border-red-200 text-red-600 text-sm dark:bg-red-950 dark:border-red-900 dark:text-red-400">
            {error}
          </div>
        )}
        {busy && <div className="mb-4 text-xs text-gray-500 dark:text-gray-400">Processando…</div>}

        {tab === "overview" && (
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
            {(cards.length ? cards : Array.from({ length: 10 }).map(() => null)).map((c, i) =>
              c ? (
                <div
                  key={c.label}
                  className="bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-xl p-4"
                >
                  <div className="text-xs text-gray-500 dark:text-gray-400 mb-1">{c.label}</div>
                  <div className="text-xl font-bold text-gray-800 dark:text-gray-100">
                    {c.value}
                  </div>
                </div>
              ) : (
                <div
                  key={i}
                  className="bg-white/60 dark:bg-gray-800/60 border border-gray-200 dark:border-gray-700 rounded-xl p-4 h-[76px] animate-pulse"
                />
              ),
            )}
          </div>
        )}

        {tab === "users" && (
          <div className="bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-xl overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left text-xs text-gray-500 dark:text-gray-400 border-b border-gray-100 dark:border-gray-700">
                  <th className="p-3">Usuário</th>
                  <th className="p-3">Papel</th>
                  <th className="p-3">Estado</th>
                  <th className="p-3">Mensagens</th>
                  <th className="p-3 text-right">Ações</th>
                </tr>
              </thead>
              <tbody>
                {users.map((u) => (
                  <tr
                    key={u.username}
                    className="border-b border-gray-50 dark:border-gray-700/60 last:border-0"
                  >
                    <td className="p-3">
                      <div className="flex items-center gap-2">
                        <img
                          src={u.avatar}
                          alt=""
                          className="w-7 h-7 rounded-full object-cover"
                          referrerPolicy="no-referrer"
                        />
                        <span className="font-medium text-gray-800 dark:text-gray-100">
                          {u.username}
                        </span>
                      </div>
                    </td>
                    <td className="p-3">
                      <span
                        className={cn(
                          "px-2 py-0.5 rounded-full text-xs font-medium",
                          u.role === "admin"
                            ? "bg-emerald-100 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-400"
                            : "bg-gray-100 text-gray-600 dark:bg-gray-700 dark:text-gray-300",
                        )}
                      >
                        {u.role === "admin" ? "Admin" : "Usuário"}
                      </span>
                    </td>
                    <td className="p-3">
                      {u.banned ? (
                        <span className="text-red-500 text-xs font-medium">Banido</span>
                      ) : u.isOnline ? (
                        <span className="text-emerald-600 text-xs font-medium">● Online</span>
                      ) : (
                        <span className="text-gray-400 text-xs">Offline</span>
                      )}
                    </td>
                    <td className="p-3 text-gray-600 dark:text-gray-300">{u.messageCount}</td>
                    <td className="p-3">
                      <div className="flex justify-end gap-1">
                        <button
                          onClick={() => toggleRole(u)}
                          disabled={busy}
                          title={u.role === "admin" ? "Rebaixar" : "Promover a admin"}
                          className="p-1.5 rounded hover:bg-gray-100 dark:hover:bg-gray-700 text-gray-500 dark:text-gray-300 disabled:opacity-50"
                        >
                          {u.role === "admin" ? <ShieldOff size={16} /> : <Shield size={16} />}
                        </button>
                        <button
                          onClick={() => toggleBan(u)}
                          disabled={busy}
                          title={u.banned ? "Reativar conta" : "Banir conta"}
                          className="p-1.5 rounded hover:bg-gray-100 dark:hover:bg-gray-700 text-gray-500 dark:text-gray-300 disabled:opacity-50"
                        >
                          <Ban size={16} />
                        </button>
                        <button
                          onClick={() => resetPassword(u)}
                          disabled={busy}
                          title="Redefinir senha"
                          className="p-1.5 rounded hover:bg-gray-100 dark:hover:bg-gray-700 text-gray-500 dark:text-gray-300 disabled:opacity-50"
                        >
                          <KeyRound size={16} />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
                {users.length === 0 && (
                  <tr>
                    <td colSpan={5} className="p-6 text-center text-gray-400 text-sm">
                      Nenhum usuário carregado.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        )}

        {tab === "messages" && (
          <div className="space-y-2">
            {messages.map((m) => (
              <div
                key={m.id}
                className="flex items-start gap-3 bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-xl p-3"
              >
                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-2 text-xs text-gray-500 dark:text-gray-400 mb-1 flex-wrap">
                    <span className="font-medium text-gray-700 dark:text-gray-200">{m.sender}</span>
                    <span>em {m.chatName}</span>
                    <span>· #{m.id}</span>
                    <span>· {formatSP(m.timestamp, "dd/MM HH:mm")}</span>
                  </div>
                  <div className="text-sm text-gray-800 dark:text-gray-100 truncate">
                    {m.type !== "text" ? `[${m.type}] ` : ""}
                    {m.content || m.mediaUrl || "—"}
                  </div>
                </div>
                <button
                  onClick={() => removeMessage(m)}
                  disabled={busy}
                  title="Apagar mensagem (moderação)"
                  className="p-2 rounded-full hover:bg-red-50 dark:hover:bg-red-950 text-red-500 disabled:opacity-50"
                >
                  <Trash2 size={16} />
                </button>
              </div>
            ))}
            {messages.length === 0 && (
              <div className="text-center text-gray-400 text-sm py-8">
                Nenhuma mensagem carregada.
              </div>
            )}
          </div>
        )}

        {/* Fase 10: trilha de auditoria + backups do banco. */}
        {tab === "security" && (
          <div className="space-y-6">
            <section>
              <div className="flex items-center justify-between mb-2 gap-3">
                <h2 className="text-sm font-bold text-gray-700 dark:text-gray-200 flex items-center gap-2">
                  <ScrollText size={16} className="text-emerald-600" />
                  Auditoria de segurança
                </h2>
                <button
                  onClick={loadSecurity}
                  title="Atualizar"
                  className="p-1.5 rounded hover:bg-gray-100 dark:hover:bg-gray-700 text-gray-500 dark:text-gray-300"
                >
                  <RefreshCw size={15} />
                </button>
              </div>
              <div className="bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-xl overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="text-left text-xs text-gray-500 dark:text-gray-400 border-b border-gray-100 dark:border-gray-700">
                      <th className="p-3">Quando</th>
                      <th className="p-3">Quem</th>
                      <th className="p-3">Evento</th>
                      <th className="p-3">Alvo</th>
                      <th className="p-3">IP</th>
                    </tr>
                  </thead>
                  <tbody>
                    {audit.map((a) => (
                      <tr
                        key={a.id}
                        className="border-b border-gray-50 dark:border-gray-700/60 last:border-0"
                      >
                        <td className="p-3 text-xs text-gray-500 dark:text-gray-400 whitespace-nowrap">
                          {formatSP(a.createdAt, "dd/MM/yy HH:mm")}
                        </td>
                        <td className="p-3 font-medium text-gray-800 dark:text-gray-100">
                          {a.actor || "—"}
                        </td>
                        <td className="p-3">
                          <span
                            className={cn(
                              "px-2 py-0.5 rounded-full text-xs font-medium",
                              /failed|blocked|ban|revoke|delete/.test(a.action)
                                ? "bg-red-50 text-red-600 dark:bg-red-950 dark:text-red-400"
                                : "bg-emerald-50 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-400",
                            )}
                          >
                            {auditLabel(a.action)}
                          </span>
                        </td>
                        <td className="p-3 text-xs text-gray-600 dark:text-gray-300">
                          {a.target || "—"}
                          {a.detail ? <span className="text-gray-400"> · {a.detail}</span> : null}
                        </td>
                        <td className="p-3 text-xs text-gray-400 whitespace-nowrap">
                          {a.ip || "—"}
                        </td>
                      </tr>
                    ))}
                    {audit.length === 0 && (
                      <tr>
                        <td colSpan={5} className="p-6 text-center text-gray-400 text-sm">
                          Nenhum evento registrado.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
              {audit.length > 0 && auditCursor > 0 && (
                <button
                  onClick={loadMoreAudit}
                  disabled={auditBusy}
                  className="mt-2 w-full border border-gray-200 dark:border-gray-700 rounded-xl py-2 text-xs font-semibold text-gray-500 dark:text-gray-400 hover:bg-gray-50 dark:hover:bg-gray-700 transition-colors disabled:opacity-50"
                >
                  {auditBusy ? "Carregando…" : "Carregar mais"}
                </button>
              )}
            </section>

            <section>
              <div className="flex items-center justify-between mb-2 gap-3">
                <h2 className="text-sm font-bold text-gray-700 dark:text-gray-200 flex items-center gap-2">
                  <Database size={16} className="text-emerald-600" />
                  Backups do banco
                </h2>
                <button
                  onClick={createBackup}
                  disabled={busy}
                  className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-600 text-white text-xs font-bold hover:bg-emerald-700 transition-colors disabled:opacity-50"
                >
                  <Plus size={14} />
                  Gerar backup agora
                </button>
              </div>
              <p className="text-xs text-gray-400 dark:text-gray-500 mb-2">
                Cópia consistente do <code>chat.db</code> (mesmo com o chat em uso). Os 7 backups
                mais recentes são mantidos.
              </p>
              <div className="space-y-2">
                {backups.map((b) => (
                  <div
                    key={b.name}
                    className="flex items-center gap-3 bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-xl p-3"
                  >
                    <FileText size={16} className="text-gray-400 shrink-0" />
                    <div className="flex-1 min-w-0">
                      <p className="text-sm font-medium text-gray-800 dark:text-gray-100 truncate">
                        {b.name}
                      </p>
                      <p className="text-xs text-gray-400">
                        {formatBytes(b.size || 0)} · {formatSP(b.createdAt, "dd/MM/yy HH:mm")}
                      </p>
                    </div>
                    <button
                      onClick={() => downloadBackup(b.name)}
                      disabled={busy}
                      title="Baixar backup"
                      className="p-2 rounded-full hover:bg-gray-100 dark:hover:bg-gray-700 text-gray-500 dark:text-gray-300 disabled:opacity-50"
                    >
                      <Download size={16} />
                    </button>
                  </div>
                ))}
                {backups.length === 0 && (
                  <div className="text-center text-gray-400 text-sm py-6 bg-white/60 dark:bg-gray-800/60 border border-dashed border-gray-200 dark:border-gray-700 rounded-xl">
                    Nenhum backup gerado ainda.
                  </div>
                )}
              </div>
            </section>
          </div>
        )}
      </div>
    </div>
  );
};

/* ------------------------------- Broadcast ------------------------------ */

// Envia a mesma mensagem para várias conversas de uma vez (fase 3).
const BroadcastModal = ({
  isOpen,
  onClose,
  chats,
}: {
  isOpen: boolean;
  onClose: () => void;
  chats: Chat[];
}) => {
  const [selected, setSelected] = useState<Record<string, boolean>>({});
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [sentCount, setSentCount] = useState<number | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    setSelected({});
    setText("");
    setError("");
    setSentCount(null);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen]);

  if (!isOpen) return null;

  const toggle = (id: string) => setSelected((prev) => ({ ...prev, [id]: !prev[id] }));
  const ids = Object.keys(selected).filter((id) => selected[id]);

  const send = async () => {
    if (busy) return;
    const content = text.trim();
    if (!content) {
      setError("Escreva a mensagem do broadcast.");
      return;
    }
    if (ids.length === 0) {
      setError("Selecione ao menos uma conversa.");
      return;
    }
    setBusy(true);
    setError("");
    try {
      const res = await apiFetch("/api/broadcast", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ chats: ids, content }),
      });
      const data = await res.json().catch(() => ({}) as any);
      if (!res.ok) throw new Error(data.error || "Falha ao enviar");
      setSentCount(data.sent ?? 0);
      setText("");
      setSelected({});
    } catch (err: any) {
      setError(err?.message || "Falha ao enviar");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4">
      <div className="bg-white dark:bg-gray-800 rounded-2xl w-full max-w-md overflow-hidden shadow-2xl max-h-[90vh] flex flex-col">
        <div className="p-4 border-b border-gray-100 dark:border-gray-700 flex justify-between items-center bg-gray-50 dark:bg-gray-900">
          <h2 className="font-bold text-gray-800 dark:text-gray-100 flex items-center gap-2">
            <Megaphone size={18} className="text-emerald-600" />
            Broadcast
          </h2>
          <button
            onClick={onClose}
            className="text-gray-500 hover:text-gray-700 dark:text-gray-400"
            title="Fechar (Esc)"
          >
            <X size={20} />
          </button>
        </div>

        <div className="p-4 overflow-y-auto custom-scrollbar space-y-3">
          <p className="text-xs text-gray-500 dark:text-gray-400">
            Escolha as conversas e escreva uma mensagem que será enviada para todas.
          </p>

          <div className="max-h-48 overflow-y-auto custom-scrollbar border border-gray-100 dark:border-gray-700 rounded-lg divide-y divide-gray-50 dark:divide-gray-700/60">
            {chats.length === 0 && (
              <p className="text-xs text-gray-400 text-center py-4">Nenhuma conversa.</p>
            )}
            {chats.map((c) => (
              <label
                key={c.id}
                className="flex items-center gap-3 px-3 py-2 hover:bg-gray-50 dark:hover:bg-gray-700 cursor-pointer"
              >
                <input
                  type="checkbox"
                  checked={!!selected[c.id]}
                  onChange={() => toggle(c.id)}
                  className="w-4 h-4 accent-emerald-500 shrink-0"
                />
                <span className="text-sm text-gray-700 dark:text-gray-200 truncate">
                  {c.name}
                  <span className="text-gray-400 text-xs">
                    {c.type === "group" ? " · grupo" : ""}
                  </span>
                </span>
              </label>
            ))}
          </div>

          <textarea
            value={text}
            onChange={(e) => setText(e.target.value)}
            maxLength={4000}
            rows={3}
            placeholder="Mensagem do broadcast…"
            className="w-full border border-gray-200 dark:border-gray-600 dark:bg-gray-900 dark:text-gray-100 rounded-lg px-3 py-2 text-sm focus:outline-none focus:border-emerald-500 resize-none"
          />

          {error && (
            <p className="text-xs text-red-600 bg-red-50 border border-red-100 rounded-lg px-3 py-2 dark:bg-red-950 dark:border-red-900 dark:text-red-400">
              {error}
            </p>
          )}
          {sentCount !== null && (
            <p className="text-xs text-emerald-700 bg-emerald-50 border border-emerald-100 rounded-lg px-3 py-2 dark:bg-emerald-950 dark:border-emerald-900 dark:text-emerald-400">
              Enviada para {sentCount} conversa{sentCount === 1 ? "" : "s"}.
            </p>
          )}
        </div>

        <div className="p-4 border-t border-gray-100 dark:border-gray-700 bg-gray-50 dark:bg-gray-900 flex gap-2">
          <button
            onClick={onClose}
            className="flex-1 text-sm font-medium text-gray-600 dark:text-gray-300 bg-white border border-gray-200 dark:border-gray-600 dark:bg-gray-800 hover:bg-gray-50 dark:hover:bg-gray-700 rounded-xl py-2.5"
          >
            Fechar
          </button>
          <button
            onClick={() => void send()}
            disabled={busy}
            className="flex-1 flex items-center justify-center gap-2 text-sm font-semibold text-white bg-emerald-500 hover:bg-emerald-600 rounded-xl py-2.5 disabled:opacity-50"
          >
            {busy ? (
              <div className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin" />
            ) : (
              <Send size={16} />
            )}
            Enviar
          </button>
        </div>
      </div>
    </div>
  );
};

/* --------------------------- Histórico de chamadas ---------------------- */

const CallsModal = ({
  isOpen,
  onClose,
  onChatStart,
}: {
  isOpen: boolean;
  onClose: () => void;
  onChatStart: (chatId: string) => void;
}) => {
  const [calls, setCalls] = useState<any[]>([]);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!isOpen) return;
    setLoading(true);
    apiFetch("/api/calls")
      .then((r) => (r.ok ? r.json() : []))
      .then((d) => setCalls(Array.isArray(d) ? d : []))
      .catch(() => {})
      .finally(() => setLoading(false));
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen]);

  if (!isOpen) return null;

  const formatDuration = (seconds: number) => {
    const m = Math.floor(seconds / 60);
    const s = Math.round(seconds % 60);
    return m > 0 ? `${m}m ${s}s` : `${s}s`;
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-gray-100 dark:bg-gray-900 overflow-y-auto"
      onClick={onClose}
    >
      <div className="max-w-2xl mx-auto p-4 sm:p-6" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between mb-4">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-full bg-emerald-600 flex items-center justify-center text-white">
              <Phone size={20} />
            </div>
            <div>
              <h1 className="text-lg font-bold text-gray-800 dark:text-gray-100">Chamadas</h1>
              <p className="text-xs text-gray-500 dark:text-gray-400">
                Histórico de chamadas de voz e vídeo
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            title="Fechar (Esc)"
            className="p-2 rounded-full hover:bg-gray-200 dark:hover:bg-gray-700 text-gray-600 dark:text-gray-300"
          >
            <X size={20} />
          </button>
        </div>

        {loading && <div className="text-sm text-gray-500 dark:text-gray-400">Carregando…</div>}

        {!loading && calls.length === 0 && (
          <div className="text-center text-gray-400 text-sm py-10">Nenhuma chamada ainda.</div>
        )}

        <div className="space-y-2">
          {calls.map((c) => (
            <button
              key={c.id}
              onClick={() => {
                onChatStart(c.chatId);
                onClose();
              }}
              className="w-full flex items-center gap-3 bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-xl p-3 text-left hover:bg-gray-50 dark:hover:bg-gray-700 transition-colors"
            >
              <span
                className={cn(
                  "shrink-0",
                  c.missed ? "text-red-500" : "text-emerald-600 dark:text-emerald-400",
                )}
                title={c.direction === "in" ? "Recebida" : "Enviada"}
              >
                {c.direction === "in" ? <ArrowDownLeft size={20} /> : <ArrowUpRight size={20} />}
              </span>
              <div className="w-10 h-10 rounded-full bg-emerald-100 dark:bg-gray-700 flex items-center justify-center overflow-hidden shrink-0">
                {c.avatar ? (
                  <img
                    src={c.avatar}
                    alt=""
                    className="w-full h-full object-cover"
                    referrerPolicy="no-referrer"
                  />
                ) : (
                  <User size={20} className="text-gray-500" />
                )}
              </div>
              <div className="flex-1 min-w-0">
                <div className="flex items-center gap-2">
                  <span className="font-medium text-sm text-gray-800 dark:text-gray-100 truncate">
                    {c.peer}
                  </span>
                  <span className="shrink-0 text-gray-400">
                    {c.kind === "voice" ? <Phone size={13} /> : <Video size={13} />}
                  </span>
                </div>
                <div className="text-xs text-gray-500 dark:text-gray-400 truncate">
                  {c.missed ? (
                    <span className="text-red-500 font-medium">Não atendida</span>
                  ) : c.duration != null ? (
                    `Duração ${formatDuration(c.duration)}`
                  ) : (
                    "Atendida"
                  )}
                  {c.chatName ? ` · ${c.chatName}` : ""}
                </div>
              </div>
              <span className="text-xs text-gray-400 dark:text-gray-500 shrink-0">
                {formatSP(c.createdAt, "dd/MM HH:mm")}
              </span>
            </button>
          ))}
        </div>
      </div>
    </div>
  );
};

const ChatWindow = ({
  chat,
  messages,
  onSendMessage,
  onBack,
  isGeminiChat,
  isTyping,
  currentUser,
  onDeleteMessage,
  onEditMessage,
  onPinMessage,
  onTyping,
  onReaction,
  onPollVote,
  chats,
  onForwardMessage,
  onClearChat,
  onDeleteChat,
  onStartVideoCall,
  onStartVoiceCall,
  onStartGroupCall,
  onOpenGroupInfo,
  isMuted,
  onToggleMute,
  hasMore,
  onLoadOlder,
  onSearchServer,
}: {
  chat: Chat | null;
  messages: Message[];
  onSendMessage: (
    content: string,
    type?: "text" | "image" | "audio" | "video" | "location" | "poll" | "file",
    mediaUrl?: string,
    replyToId?: number,
    ephemeral?: boolean,
  ) => void;
  onBack: () => void;
  isGeminiChat: boolean;
  isTyping: boolean;
  currentUser: any;
  onDeleteMessage: (id: number) => void;
  onEditMessage: (id: number, content: string) => void;
  onPinMessage: (id: number, pinned: boolean) => void;
  onTyping: (isTyping: boolean) => void;
  onReaction: (messageId: number, emoji: string) => void;
  onPollVote: (messageId: number, choice: number) => void;
  chats: Chat[];
  onForwardMessage: (targetChatId: string, messageIds: number[]) => void;
  onClearChat: () => void;
  onDeleteChat: () => void;
  onStartVideoCall?: () => void;
  onStartVoiceCall?: () => void;
  onStartGroupCall?: () => void;
  onOpenGroupInfo: () => void;
  isMuted: boolean;
  onToggleMute: () => void;
  /** Fase 8: true se há mensagens mais antigas acima da página carregada. */
  hasMore?: boolean;
  /** Carrega a página anterior; o ChatWindow compensa o scroll do prepend. */
  onLoadOlder?: () => Promise<boolean> | boolean | void;
  /** Busca server-side (FTS5) — os resultados entram em `messages`. */
  onSearchServer?: (q: string) => Promise<void> | void;
}) => {
  const [isDarkMode, setIsDarkMode] = useState(() => {
    try {
      return localStorage.getItem("chat_theme") === "dark";
    } catch {
      return false;
    }
  });

  // Persiste a escolha e espalha a classe .dark para as superfícies que usam a
  // variante `dark:` do Tailwind (sidebar, login, modais).
  useEffect(() => {
    try {
      localStorage.setItem("chat_theme", isDarkMode ? "dark" : "light");
    } catch {}
    document.documentElement.classList.toggle("dark", isDarkMode);
  }, [isDarkMode]);
  const [input, setInput] = useState("");
  const [showEmoji, setShowEmoji] = useState(false);
  const [showAttach, setShowAttach] = useState(false);
  const [replyingTo, setReplyingTo] = useState<Message | null>(null);
  const [activeReactionMessageId, setActiveReactionMessageId] = useState<number | null>(null);
  const [isUploading, setIsUploading] = useState(false);
  const [isRecording, setIsRecording] = useState(false);
  const [selectedMessageIds, setSelectedMessageIds] = useState<number[]>([]);
  const [isSelectionMode, setIsSelectionMode] = useState(false);
  const [isForwarding, setIsForwarding] = useState(false);
  const [forwardSearchQuery, setForwardSearchQuery] = useState("");
  // Edição inline: id da mensagem em edição + rascunho do texto.
  const [editingMessageId, setEditingMessageId] = useState<number | null>(null);
  const [editDraft, setEditDraft] = useState("");
  // Menção "@": query digitada após "@" e membros do grupo para o seletor.
  const [mentionQuery, setMentionQuery] = useState<string | null>(null);
  const [mentionMembers, setMentionMembers] = useState<{ username: string; avatar?: string }[]>([]);
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const cameraInputRef = useRef<HTMLInputElement>(null);
  const docInputRef = useRef<HTMLInputElement>(null);
  const typingTimeoutRef = useRef<NodeJS.Timeout | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  const MAX_CHAR_COUNT = 1000;

  const [isDropdownOpen, setIsDropdownOpen] = useState(false);

  // Fase 6: mensagem efêmera (TTL de 24h no servidor) e enquete.
  const [sendEphemeral, setSendEphemeral] = useState(false);
  const [showPollPicker, setShowPollPicker] = useState(false);
  const [pollQuestion, setPollQuestion] = useState("");
  const [pollOptions, setPollOptions] = useState<string[]>(["", ""]);
  // Respostas rápidas: atalho "/x" no composer + gerenciador.
  const [quickReplies, setQuickReplies] = useState<
    { id: number; shortcut: string; text: string }[]
  >([]);
  const [showQuickMgr, setShowQuickMgr] = useState(false);
  const [qrShortcut, setQrShortcut] = useState("");
  const [qrText, setQrText] = useState("");
  const [qrError, setQrError] = useState("");

  const [isRecordingVideo, setIsRecordingVideo] = useState(false);
  const [videoStream, setVideoStream] = useState<MediaStream | null>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const videoChunksRef = useRef<Blob[]>([]);
  const videoBlobRef = useRef<Blob | null>(null);
  const discardVideoRef = useRef(false);
  const [videoPreview, setVideoPreview] = useState<string | null>(null);

  useEffect(() => {
    if (videoRef.current && videoStream) {
      videoRef.current.srcObject = videoStream;
    }
  }, [videoStream, isRecordingVideo]);

  useEffect(() => {
    return () => {
      videoStream?.getTracks().forEach((track) => track.stop());
    };
  }, [videoStream]);

  useEffect(() => {
    return () => {
      if (videoPreview) URL.revokeObjectURL(videoPreview);
    };
  }, [videoPreview]);

  // Stop any active recording/capture when the chat window is closed.
  useEffect(() => {
    return () => {
      const recorder = mediaRecorderRef.current;
      if (recorder) {
        try {
          if (recorder.state !== "inactive") recorder.stop();
        } catch {}
        recorder.stream?.getTracks().forEach((track) => track.stop());
      }
      streamRef.current?.getTracks().forEach((track) => track.stop());
      if (audioContextRef.current) audioContextRef.current.close();
      if (sessionRef.current) sessionRef.current.close();
    };
  }, []);

  const [showGifPicker, setShowGifPicker] = useState(false);
  const [gifSearchQuery, setGifSearchQuery] = useState("");
  const [gifs, setGifs] = useState<{ title: string; thumb: string; url: string }[]>([]);
  const [isLoadingGifs, setIsLoadingGifs] = useState(false);
  const [gifError, setGifError] = useState("");
  const [isContactInfoOpen, setIsContactInfoOpen] = useState(false);
  const [contactInfo, setContactInfo] = useState<any>(null);

  // Busca real de GIFs no servidor (Wikimedia Commons), com debounce.
  useEffect(() => {
    if (!showGifPicker) return;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      setIsLoadingGifs(true);
      setGifError("");
      apiFetch(`/api/gifs?q=${encodeURIComponent(gifSearchQuery.trim())}`, {
        signal: controller.signal,
      })
        .then((res) => (res.ok ? res.json() : Promise.reject(new Error("gif"))))
        .then((data) => {
          if (controller.signal.aborted) return;
          setGifs(Array.isArray(data.gifs) ? data.gifs : []);
        })
        .catch((err) => {
          if (controller.signal.aborted || err?.name === "AbortError") return;
          setGifs([]);
          setGifError("Não foi possível buscar GIFs.");
        })
        .finally(() => {
          if (!controller.signal.aborted) setIsLoadingGifs(false);
        });
    }, 400);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [showGifPicker, gifSearchQuery]);

  useEffect(() => {
    setInput("");
    setAttachments((prev) => {
      prev.forEach((att) => URL.revokeObjectURL(att.preview));
      return [];
    });
    setRecordedAudio((previous) => {
      if (previous) URL.revokeObjectURL(previous.url);
      return null;
    });
    setIsPlayingAudio(false);
    setReplyingTo(null);
    setSelectedMessageIds([]);
    setIsSelectionMode(false);
    setIsForwarding(false);
    setIsDropdownOpen(false);
    // Estado que antes "vazava" para a próxima conversa: busca aberta, lightbox
    // do chat anterior, seletor de emoji/anexo/GIF, reação pendente e botão de
    // scroll.
    setSearchQuery("");
    setIsSearching(false);
    setLightboxIndex(null);
    setShowScrollBottom(false);
    setShowEmoji(false);
    setShowAttach(false);
    setShowGifPicker(false);
    setGifSearchQuery("");
    setActiveReactionMessageId(null);
    setEditingMessageId(null);
    setEditDraft("");
    setMentionQuery(null);
    setSendEphemeral(false);
    setShowPollPicker(false);
    setPollQuestion("");
    setPollOptions(["", ""]);
    // Saindo da conversa a sessão Gemini Live não tem mais UI para ser
    // parada — encerra aqui para o microfone não ficar aberto.
    if (sessionRef.current) stopLiveChat();
  }, [chat?.id]);

  const [isLiveActive, setIsLiveActive] = useState(false);
  const [attachments, setAttachments] = useState<
    {
      id: string;
      file: File;
      preview: string;
      progress: number;
      url?: string;
      error?: boolean;
      /** "doc" (Fase 9): arquivo enviado como mensagem `file`, não como mídia. */
      kind?: "media" | "doc";
    }[]
  >([]);
  const [recordedAudio, setRecordedAudio] = useState<{
    blob: Blob;
    url: string;
    mimeType?: string;
  } | null>(null);
  const [isPlayingAudio, setIsPlayingAudio] = useState(false);
  // Galeria (Fase 9): índice da mídia aberta no visualizador. A lista é a
  // mídia da conversa em ordem cronológica, para navegar com as setas.
  const [lightboxIndex, setLightboxIndex] = useState<number | null>(null);
  const chatMedia = useMemo(
    () =>
      messages.filter(
        (m) => (m.type === "image" || m.type === "video") && !m.isDeleted && !!m.mediaUrl,
      ),
    [messages],
  );
  const lightboxMsg = lightboxIndex != null ? chatMedia[lightboxIndex] : undefined;
  useEffect(() => {
    if (lightboxIndex == null) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setLightboxIndex(null);
      else if (e.key === "ArrowLeft") setLightboxIndex((i) => (i == null ? i : Math.max(0, i - 1)));
      else if (e.key === "ArrowRight")
        setLightboxIndex((i) => (i == null ? i : Math.min(chatMedia.length - 1, i + 1)));
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [lightboxIndex, chatMedia.length]);
  const [showScrollBottom, setShowScrollBottom] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [isSearching, setIsSearching] = useState(false);
  const audioPreviewRef = useRef<HTMLAudioElement | null>(null);
  const audioContextRef = useRef<AudioContext | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const processorRef = useRef<ScriptProcessorNode | null>(null);
  const sessionRef = useRef<any>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);

  const filteredMessages = useMemo(() => {
    if (!searchQuery) return messages;
    return messages.filter((m) => m.content?.toLowerCase().includes(searchQuery.toLowerCase()));
  }, [messages, searchQuery]);

  // Fase 10: anima só mensagens NOVAS (chegadas por broadcast). Ids antigos
  // vindos do prepend da paginação montam sem animação e não "piscam" no topo.
  const highestMsgIdRef = useRef(0);
  useEffect(() => {
    let max = highestMsgIdRef.current;
    for (const m of messages) if (m.id > max) max = m.id;
    highestMsgIdRef.current = max;
  }, [messages]);
  // Ao trocar de conversa, o fade de entrada volta (é uma "abertura", não um
  // prepend).
  useEffect(() => {
    highestMsgIdRef.current = 0;
  }, [chat?.id]);

  // Fase 8: paginação do histórico — a altura antes do prepend fica guardada
  // para o effect de mensagens compensar o scrollTop (sem pular para o fim).
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const pendingPrependRef = useRef<number | null>(null);
  const loadingOlderUiRef = useRef(false);
  const [isLoadingOlder, setIsLoadingOlder] = useState(false);

  const handleLoadOlder = async () => {
    if (!onLoadOlder || !hasMore || loadingOlderUiRef.current) return;
    loadingOlderUiRef.current = true;
    setIsLoadingOlder(true);
    try {
      const el = scrollContainerRef.current;
      pendingPrependRef.current = el ? el.scrollHeight : null;
      const changed = await onLoadOlder();
      // Nada prependou (falha/limite): descarta a compensação pendente para
      // não deslocar o scroll na próxima mensagem que chegar.
      if (changed === false) pendingPrependRef.current = null;
    } finally {
      loadingOlderUiRef.current = false;
      setIsLoadingOlder(false);
    }
  };

  // Fase 8: com histórico paginado, o filtro local sozinho não acha o que
  // está fora da página — busca no servidor (FTS5) e deixa os resultados
  // entrarem em `messages` (o useMemo de highlight passa a enxergá-los).
  useEffect(() => {
    if (!onSearchServer || !searchQuery || searchQuery.trim().length < 2) return;
    const t = setTimeout(() => void onSearchServer(searchQuery), 400);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchQuery]);

  const scrollToBottom = () => {
    messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
  };

  const handleScroll = (e: React.UIEvent<HTMLDivElement>) => {
    const { scrollTop, scrollHeight, clientHeight } = e.currentTarget;
    const isNearBottom = scrollHeight - scrollTop - clientHeight < 100;
    setShowScrollBottom(!isNearBottom);
    // Fase 8: perto do topo → carrega a página anterior automaticamente.
    if (scrollTop < 120) void handleLoadOlder();
  };

  useEffect(() => {
    // Fase 8: compensação do prepend (carregar mais antigas) — mantém o
    // visual no mesmo lugar e NÃO rola para o fim.
    if (pendingPrependRef.current != null) {
      const el = scrollContainerRef.current;
      const prevHeight = pendingPrependRef.current;
      pendingPrependRef.current = null;
      if (el) el.scrollTop = el.scrollHeight - prevHeight;
      return;
    }

    const lastMessage = messages[messages.length - 1];
    const isMyMessage = lastMessage?.sender === currentUser?.username;

    if (!showScrollBottom || isMyMessage) {
      scrollToBottom();
    }
  }, [messages, isTyping]);

  // Relógio dos contadores de mensagens efémeras ("23h 59m" → "23h 58m").
  const [, setEphemeralTick] = useState(0);
  useEffect(() => {
    const t = setInterval(() => setEphemeralTick((n) => n + 1), 30_000);
    return () => clearInterval(t);
  }, []);

  const handleSend = () => {
    if (attachments.some((att) => att.progress < 100 && !att.error)) {
      alert("Aguarde o upload dos anexos terminar.");
      return;
    }

    if (input.trim() || attachments.length > 0) {
      // Com mídia na área, o texto digitado vira legenda da mídia (em vez de
      // virar uma segunda mensagem). Documentos (Fase 9) levam só o nome.
      const hasMedia = attachments.some((att) => att.kind !== "doc");
      const caption = hasMedia ? input.trim() : "";
      if (input.trim() && !hasMedia) {
        // Send text message if exists
        onSendMessage(input, undefined, undefined, replyingTo?.id, sendEphemeral);
      }

      // Send attachments
      attachments.forEach((att) => {
        if (att.url) {
          if (att.kind === "doc") {
            // Documento: content é o nome exibido no balão (Fase 9).
            onSendMessage(att.file.name, "file", att.url, replyingTo?.id, sendEphemeral);
          } else {
            const type = att.file.type.startsWith("video/") ? "video" : "image";
            onSendMessage(caption, type, att.url, replyingTo?.id, sendEphemeral);
          }
        }
        URL.revokeObjectURL(att.preview);
      });

      setInput("");
      setAttachments([]);
      setReplyingTo(null);
      setShowEmoji(false);
      // Efêmera é modo de uma mensagem: volta ao normal depois de enviar.
      setSendEphemeral(false);
    }
  };

  // Enquete: o payload é JSON `{ q, opts }` — o servidor valida formato e
  // limites (2 a opções de até 120 caracteres) antes de gravar/broadcastar.
  const handleSendPoll = () => {
    const q = pollQuestion.trim();
    const opts = pollOptions.map((o) => o.trim()).filter(Boolean);
    if (!q) {
      alert("Escreva a pergunta da enquete.");
      return;
    }
    if (opts.length < 2) {
      alert("Informe pelo menos duas opções.");
      return;
    }
    if (opts.length > 6) {
      alert("Uma enquete pode ter no máximo 6 opções.");
      return;
    }
    onSendMessage(JSON.stringify({ q, opts }), "poll", undefined, replyingTo?.id, sendEphemeral);
    setShowPollPicker(false);
    setPollQuestion("");
    setPollOptions(["", ""]);
    setReplyingTo(null);
    setSendEphemeral(false);
  };

  /* ------------------------ Respostas rápidas --------------------------- */

  const loadQuickReplies = () => {
    apiFetch("/api/quick-replies")
      .then((r) => (r.ok ? r.json() : []))
      .then((data: any) => setQuickReplies(Array.isArray(data) ? data : []))
      .catch(() => {});
  };

  useEffect(() => {
    loadQuickReplies();
    // Recarrega ao trocar de conversa: o atalho é do usuário, mas o estado
    // pode ter mudado em outra aba.
  }, [chat?.id]);

  // "/" no início (sem espaço) abre as sugestões de atalho.
  const quickQuery = input.startsWith("/") && !/\s/.test(input) ? input : "";
  const quickMatches = quickQuery
    ? quickReplies.filter((q) => q.shortcut.toLowerCase().startsWith(quickQuery.toLowerCase()))
    : [];

  const applyQuickReply = (text: string) => {
    setInput(text);
    setTimeout(() => textareaRef.current?.focus(), 0);
  };

  const saveQuickReply = async () => {
    const shortcut = qrShortcut.trim();
    const text = qrText.trim();
    if (!/^\/[a-z0-9_-]{2,39}$/i.test(shortcut)) {
      setQrError("O atalho deve começar com / e ter 2+ caracteres.");
      return;
    }
    if (!text) {
      setQrError("Escreva o texto da resposta.");
      return;
    }
    try {
      const res = await apiFetch("/api/quick-replies", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ shortcut, text }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        setQrError(data?.error || "Não foi possível salvar.");
        return;
      }
      setQrShortcut("");
      setQrText("");
      setQrError("");
      loadQuickReplies();
    } catch {
      setQrError("Falha de rede ao salvar.");
    }
  };

  const deleteQuickReply = (id: number) => {
    apiFetch(`/api/quick-replies/${id}`, { method: "DELETE" })
      .then((r) => {
        if (r.ok) setQuickReplies((prev) => prev.filter((q) => q.id !== id));
      })
      .catch(() => {});
  };

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (!files || files.length === 0) return;

    const newAttachments = Array.from(files).map((file) => ({
      id: Math.random().toString(36).substring(7),
      file,
      preview: URL.createObjectURL(file),
      progress: 0,
      kind: "media" as const,
    }));

    setAttachments((prev) => [...prev, ...newAttachments]);

    // Upload each file
    newAttachments.forEach((att) => {
      uploadFile(att);
    });

    // Reset input
    if (fileInputRef.current) fileInputRef.current.value = "";
  };

  // Documentos (Fase 9): mesmo pipeline de upload, mas vira mensagem `file`.
  const handleDocUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (!files || files.length === 0) return;

    const newAttachments = Array.from(files).map((file) => ({
      id: Math.random().toString(36).substring(7),
      file,
      preview: "",
      progress: 0,
      kind: "doc" as const,
    }));

    setAttachments((prev) => [...prev, ...newAttachments]);
    newAttachments.forEach((att) => {
      uploadFile(att);
    });

    if (docInputRef.current) docInputRef.current.value = "";
  };

  const uploadFile = (attachment: { id: string; file: File }) => {
    const formData = new FormData();
    formData.append("file", attachment.file);

    const xhr = new XMLHttpRequest();
    xhr.open("POST", "/api/upload");
    const token = localStorage.getItem("chat_token");
    if (token) xhr.setRequestHeader("Authorization", `Bearer ${token}`);

    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable) {
        const progress = Math.round((event.loaded / event.total) * 100);
        setAttachments((prev) =>
          prev.map((a) => (a.id === attachment.id ? { ...a, progress } : a)),
        );
      }
    };

    xhr.onload = () => {
      if (xhr.status === 200) {
        const data = JSON.parse(xhr.responseText);
        setAttachments((prev) =>
          prev.map((a) => (a.id === attachment.id ? { ...a, url: data.url, progress: 100 } : a)),
        );
      } else {
        setAttachments((prev) =>
          prev.map((a) => (a.id === attachment.id ? { ...a, error: true } : a)),
        );
      }
    };

    xhr.onerror = () => {
      setAttachments((prev) =>
        prev.map((a) => (a.id === attachment.id ? { ...a, error: true } : a)),
      );
    };

    xhr.send(formData);
  };

  const removeAttachment = (id: string) => {
    setAttachments((prev) => {
      const target = prev.find((a) => a.id === id);
      if (target) URL.revokeObjectURL(target.preview);
      return prev.filter((a) => a.id !== id);
    });
  };

  const handleSendLocation = () => {
    if (navigator.geolocation) {
      navigator.geolocation.getCurrentPosition((position) => {
        const { latitude, longitude } = position.coords;
        const url = `https://www.google.com/maps?q=${latitude},${longitude}`;
        onSendMessage(url, "location");
        setShowAttach(false);
      });
    } else {
      alert("Geolocation is not supported by this browser.");
    }
  };

  const startRecording = async () => {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const preferredMimeTypes = ["audio/webm;codecs=opus", "audio/webm", "audio/mp4"];
      const mimeType = preferredMimeTypes.find(
        (type) => typeof MediaRecorder !== "undefined" && MediaRecorder.isTypeSupported(type),
      );
      const mediaRecorder = mimeType
        ? new MediaRecorder(stream, { mimeType })
        : new MediaRecorder(stream);
      mediaRecorderRef.current = mediaRecorder;
      audioChunksRef.current = [];

      mediaRecorder.ondataavailable = (e) => {
        if (e.data.size > 0) audioChunksRef.current.push(e.data);
      };

      mediaRecorder.onstop = () => {
        const audioBlob = new Blob(audioChunksRef.current, {
          type: mediaRecorder.mimeType || "audio/webm",
        });
        audioChunksRef.current = [];
        stream.getTracks().forEach((track) => track.stop());

        if (audioBlob.size === 0) {
          setIsRecording(false);
          return;
        }

        const audioUrl = URL.createObjectURL(audioBlob);
        setRecordedAudio((previous) => {
          if (previous) URL.revokeObjectURL(previous.url);
          return { blob: audioBlob, url: audioUrl, mimeType: audioBlob.type };
        });
        setIsRecording(false);
      };

      mediaRecorder.start(250);
      setIsRecording(true);
    } catch (err) {
      console.error("Error accessing microphone:", err);
      alert("Erro ao acessar o microfone. Verifique as permissões.");
    }
  };

  const clearRecordedAudio = () => {
    setRecordedAudio((previous) => {
      if (previous) URL.revokeObjectURL(previous.url);
      return null;
    });
    setIsPlayingAudio(false);
  };

  const handleSendAudio = async () => {
    if (!recordedAudio) return;

    setIsUploading(true);
    try {
      const extension = recordedAudio.blob.type.includes("mp4") ? "mp4" : "webm";
      const formData = new FormData();
      formData.append("file", recordedAudio.blob, `audio-${Date.now()}.${extension}`);

      const res = await apiFetch("/api/upload", {
        method: "POST",
        body: formData,
      });
      if (!res.ok) throw new Error("Falha no upload do áudio");
      const data = await res.json();
      if (!data.url) throw new Error("URL do áudio inválida");

      onSendMessage("", "audio", data.url, replyingTo?.id);
      clearRecordedAudio();
      setReplyingTo(null);
    } catch (err) {
      console.error("Audio upload failed:", err);
      alert("Não foi possível enviar o áudio. Tente novamente.");
    } finally {
      setIsUploading(false);
    }
  };

  const stopRecording = () => {
    if (mediaRecorderRef.current && isRecording) {
      mediaRecorderRef.current.stop();
      mediaRecorderRef.current.stream.getTracks().forEach((t) => t.stop());
      setIsRecording(false);
    }
  };

  // Live API Voice Chat Logic
  const toggleLiveChat = async () => {
    if (isLiveActive) {
      stopLiveChat();
      return;
    }

    try {
      const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });

      audioContextRef.current = new AudioContext({ sampleRate: 16000 });
      streamRef.current = await navigator.mediaDevices.getUserMedia({
        audio: true,
      });

      const source = audioContextRef.current.createMediaStreamSource(streamRef.current);
      processorRef.current = audioContextRef.current.createScriptProcessor(4096, 1, 1);

      const session = await ai.live.connect({
        model: "gemini-2.5-flash-native-audio-preview-09-2025",
        config: {
          responseModalities: [Modality.AUDIO],
          speechConfig: {
            voiceConfig: { prebuiltVoiceConfig: { voiceName: "Zephyr" } },
          },
          systemInstruction:
            "You are a helpful assistant in a WhatsApp-style chat app. Keep responses concise and conversational.",
        },
        callbacks: {
          onopen: () => {
            console.log("Live session opened");
            setIsLiveActive(true);
            source.connect(processorRef.current!);
            processorRef.current!.connect(audioContextRef.current!.destination);

            processorRef.current!.onaudioprocess = (e) => {
              const inputData = e.inputBuffer.getChannelData(0);
              const pcmData = new Int16Array(inputData.length);
              for (let i = 0; i < inputData.length; i++) {
                pcmData[i] = Math.max(-1, Math.min(1, inputData[i])) * 0x7fff;
              }
              const base64Data = btoa(String.fromCharCode(...new Uint8Array(pcmData.buffer)));
              session.sendRealtimeInput({
                media: { data: base64Data, mimeType: "audio/pcm;rate=16000" },
              });
            };
          },
          onmessage: async (message: LiveServerMessage) => {
            const base64Audio = message.serverContent?.modelTurn?.parts[0]?.inlineData?.data;
            if (base64Audio) {
              const binaryString = atob(base64Audio);
              const bytes = new Uint8Array(binaryString.length);
              for (let i = 0; i < binaryString.length; i++) {
                bytes[i] = binaryString.charCodeAt(i);
              }
              const pcmData = new Int16Array(bytes.buffer);
              const floatData = new Float32Array(pcmData.length);
              for (let i = 0; i < pcmData.length; i++) {
                floatData[i] = pcmData[i] / 0x7fff;
              }

              const buffer = audioContextRef.current!.createBuffer(1, floatData.length, 16000);
              buffer.getChannelData(0).set(floatData);
              const source = audioContextRef.current!.createBufferSource();
              source.buffer = buffer;
              source.connect(audioContextRef.current!.destination);
              source.start();
            }
          },
          onerror: (err) => console.error("Live API Error:", err),
          onclose: () => setIsLiveActive(false),
        },
      });

      sessionRef.current = session;
    } catch (err) {
      console.error("Failed to start live chat:", err);
    }
  };

  const stopLiveChat = () => {
    if (processorRef.current) processorRef.current.disconnect();
    if (streamRef.current) streamRef.current.getTracks().forEach((t) => t.stop());
    if (audioContextRef.current) audioContextRef.current.close();
    if (sessionRef.current) sessionRef.current.close();
    setIsLiveActive(false);
  };

  if (!chat) {
    return (
      <div className="flex-1 flex flex-col items-center justify-center bg-[#f0f2f5] border-b-4 border-emerald-500">
        <div className="w-64 h-64 bg-gray-200 rounded-full flex items-center justify-center mb-8">
          <MessageSquare size={120} className="text-gray-400" />
        </div>
        <h2 className="text-3xl font-light text-gray-600 mb-2">EaE instant Web</h2>
        <p className="text-gray-500 text-sm max-w-md text-center">
          Envie e receba mensagens sem manter seu telefone online. Use a IA Gemini para conversas
          inteligentes.
        </p>
      </div>
    );
  }

  const toggleMessageSelection = (messageId: number) => {
    setSelectedMessageIds((prev) => {
      const newSelection = prev.includes(messageId)
        ? prev.filter((id) => id !== messageId)
        : [...prev, messageId];

      if (newSelection.length === 0) {
        setIsSelectionMode(false);
      }
      return newSelection;
    });
  };

  const handleBulkDelete = () => {
    selectedMessageIds.forEach((id) => onDeleteMessage(id));
    setSelectedMessageIds([]);
    setIsSelectionMode(false);
  };

  const handleForward = (targetChatId: string) => {
    onForwardMessage(targetChatId, selectedMessageIds);
    setIsForwarding(false);
    setSelectedMessageIds([]);
    setIsSelectionMode(false);
  };

  const filteredForwardChats = chats.filter(
    (c) => c.id !== chat?.id && c.name.toLowerCase().includes(forwardSearchQuery.toLowerCase()),
  );

  const handleFormatText = (format: "bold" | "italic") => {
    if (!textareaRef.current) return;

    const start = textareaRef.current.selectionStart;
    const end = textareaRef.current.selectionEnd;
    const selectedText = input.substring(start, end);
    const wrapper = format === "bold" ? "**" : "_";

    const newText =
      input.substring(0, start) + wrapper + selectedText + wrapper + input.substring(end);
    setInput(newText);

    // Restore focus and selection
    setTimeout(() => {
      if (textareaRef.current) {
        textareaRef.current.focus();
        textareaRef.current.setSelectionRange(start + wrapper.length, end + wrapper.length);
      }
    }, 0);
  };

  // Substitui "@parcial" no fim do texto por "@usuario " e fecha o seletor.
  const applyMention = (username: string) => {
    const next = input.replace(/(?:^|\s)@([A-Za-z0-9_]*)$/, (match, _q, offset) => {
      const prefix = match.startsWith(" ") ? " " : "";
      return `${prefix}@${username} `;
    });
    setInput(next);
    setMentionQuery(null);
    setTimeout(() => textareaRef.current?.focus(), 0);
  };

  const clearAttachments = () => {
    setAttachments((prev) => {
      prev.forEach((att) => URL.revokeObjectURL(att.preview));
      return [];
    });
    if (fileInputRef.current) fileInputRef.current.value = "";
  };

  const startVideoRecording = async () => {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: "user" },
        audio: true,
      });
      setVideoStream(stream);
      setIsRecordingVideo(true);
      videoChunksRef.current = [];
      videoBlobRef.current = null;
      discardVideoRef.current = false;

      const preferredMimeTypes = [
        "video/webm;codecs=vp9,opus",
        "video/webm;codecs=vp8,opus",
        "video/webm",
        "video/mp4",
      ];
      const mimeType = preferredMimeTypes.find(
        (type) => typeof MediaRecorder !== "undefined" && MediaRecorder.isTypeSupported(type),
      );
      const mediaRecorder = mimeType
        ? new MediaRecorder(stream, { mimeType })
        : new MediaRecorder(stream);
      mediaRecorderRef.current = mediaRecorder;

      mediaRecorder.ondataavailable = (event) => {
        if (event.data.size > 0) {
          videoChunksRef.current.push(event.data);
        }
      };

      mediaRecorder.onstop = () => {
        stream.getTracks().forEach((track) => track.stop());
        setVideoStream(null);
        setIsRecordingVideo(false);

        if (discardVideoRef.current) {
          discardVideoRef.current = false;
          videoChunksRef.current = [];
          return;
        }

        const blob = new Blob(videoChunksRef.current, {
          type: mediaRecorder.mimeType || "video/webm",
        });
        videoChunksRef.current = [];
        videoBlobRef.current = blob;
        setVideoPreview((previous) => {
          if (previous) URL.revokeObjectURL(previous);
          return URL.createObjectURL(blob);
        });
      };

      mediaRecorder.start(250);
    } catch (err) {
      console.error("Error accessing camera:", err);
      alert("Erro ao acessar a câmera. Verifique as permissões.");
    }
  };

  const stopVideoRecording = () => {
    if (mediaRecorderRef.current && isRecordingVideo) {
      mediaRecorderRef.current.stop();
    }
  };

  const cancelVideoRecording = () => {
    if (mediaRecorderRef.current && isRecordingVideo) {
      discardVideoRef.current = true;
      mediaRecorderRef.current.stop();
    } else if (videoStream) {
      videoStream.getTracks().forEach((track) => track.stop());
      setVideoStream(null);
    }

    videoChunksRef.current = [];
    videoBlobRef.current = null;
    setIsRecordingVideo(false);
    setVideoPreview((previous) => {
      if (previous) URL.revokeObjectURL(previous);
      return null;
    });
  };

  const sendVideoMessage = async () => {
    if (!videoBlobRef.current) return;

    setIsUploading(true);
    try {
      const blob = videoBlobRef.current;
      const extension = blob.type.includes("mp4") ? "mp4" : "webm";
      const formData = new FormData();
      formData.append("file", blob, `video-${Date.now()}.${extension}`);

      const res = await apiFetch("/api/upload", {
        method: "POST",
        body: formData,
      });
      if (!res.ok) throw new Error("Falha no upload do vídeo");
      const data = await res.json();
      if (!data.url) throw new Error("URL do vídeo inválida");

      onSendMessage("", "video", data.url, replyingTo?.id);
      setReplyingTo(null);
      videoBlobRef.current = null;
      setVideoPreview((previous) => {
        if (previous) URL.revokeObjectURL(previous);
        return null;
      });
    } catch (err) {
      console.error("Video upload failed:", err);
      alert("Não foi possível enviar o vídeo. Tente novamente.");
    } finally {
      setIsUploading(false);
    }
  };

  const handleSendGif = (url: string) => {
    onSendMessage("", "image", url);
    setShowGifPicker(false);
  };

  return (
    <div
      className={cn(
        "flex-1 min-w-0 flex flex-col h-full relative overflow-hidden transition-colors duration-300",
        isDarkMode ? "bg-gray-900" : "bg-[#efeae2]",
      )}
    >
      {/* Galeria de mídia (Fase 9): visualizador com navegação entre as
          fotos e vídeos da conversa (botões e setas do teclado). */}
      <AnimatePresence>
        {lightboxMsg && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-[100] bg-black/90 flex items-center justify-center p-4 backdrop-blur-sm"
            onClick={() => setLightboxIndex(null)}
          >
            <button
              className="absolute top-4 right-4 text-white/70 hover:text-white p-2 rounded-full hover:bg-white/10 transition-colors z-10"
              onClick={() => setLightboxIndex(null)}
            >
              <X size={32} />
            </button>
            <div className="absolute top-4 left-1/2 -translate-x-1/2 text-white/80 text-sm font-medium bg-black/40 px-3 py-1 rounded-full">
              {(lightboxIndex ?? 0) + 1} / {chatMedia.length}
            </div>
            {lightboxIndex != null && lightboxIndex > 0 && (
              <button
                className="absolute left-2 top-1/2 -translate-y-1/2 text-white/70 hover:text-white p-3 rounded-full hover:bg-white/10 transition-colors z-10"
                onClick={(e) => {
                  e.stopPropagation();
                  setLightboxIndex((i) => (i == null ? i : Math.max(0, i - 1)));
                }}
                title="Mídia anterior"
              >
                <ChevronLeft size={36} />
              </button>
            )}
            {lightboxIndex != null && lightboxIndex < chatMedia.length - 1 && (
              <button
                className="absolute right-2 top-1/2 -translate-y-1/2 text-white/70 hover:text-white p-3 rounded-full hover:bg-white/10 transition-colors z-10"
                onClick={(e) => {
                  e.stopPropagation();
                  setLightboxIndex((i) => (i == null ? i : Math.min(chatMedia.length - 1, i + 1)));
                }}
                title="Próxima mídia"
              >
                <ChevronRight size={36} />
              </button>
            )}
            <motion.div
              key={lightboxMsg.id}
              initial={{ scale: 0.9, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={{ scale: 0.9, opacity: 0 }}
              className="relative max-w-full max-h-[90vh] flex items-center justify-center"
              onClick={(e) => e.stopPropagation()}
            >
              {lightboxMsg.type === "video" ? (
                <video
                  src={lightboxMsg.mediaUrl}
                  controls
                  autoPlay
                  playsInline
                  className="max-w-full max-h-[80vh] object-contain rounded-lg shadow-2xl bg-black"
                />
              ) : (
                <img
                  src={lightboxMsg.mediaUrl}
                  className="max-w-full max-h-[80vh] object-contain rounded-lg shadow-2xl"
                />
              )}
              {lightboxMsg.content && (
                <div className="absolute -bottom-8 left-1/2 -translate-x-1/2 text-white/90 text-sm bg-black/50 px-4 py-2 rounded-lg max-w-[80%] text-center">
                  {lightboxMsg.content}
                </div>
              )}
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Video recording / preview */}
      <AnimatePresence>
        {(isRecordingVideo || videoPreview) && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-[110] bg-black/95 flex items-center justify-center p-4 backdrop-blur-sm"
          >
            <div className="w-full max-w-lg bg-gray-900 rounded-2xl overflow-hidden shadow-2xl border border-white/10">
              {isRecordingVideo ? (
                <video
                  ref={videoRef}
                  autoPlay
                  muted
                  playsInline
                  className="w-full max-h-[60vh] bg-black object-contain"
                />
              ) : (
                <video
                  src={videoPreview || undefined}
                  controls
                  autoPlay
                  loop
                  playsInline
                  className="w-full max-h-[60vh] bg-black object-contain"
                />
              )}
              <div className="p-4 flex items-center justify-between gap-3">
                <div className="flex items-center gap-2 text-white/80 text-sm">
                  {isRecordingVideo && (
                    <span className="w-2.5 h-2.5 rounded-full bg-red-500 animate-pulse" />
                  )}
                  {isRecordingVideo ? "Gravando vídeo..." : "Prévia do vídeo"}
                </div>
                <div className="flex items-center gap-2">
                  {isRecordingVideo ? (
                    <button
                      onClick={stopVideoRecording}
                      className="bg-red-500 hover:bg-red-600 text-white px-4 py-2 rounded-full flex items-center gap-2 text-sm font-semibold"
                    >
                      <Square size={16} /> Parar
                    </button>
                  ) : (
                    <button
                      onClick={sendVideoMessage}
                      disabled={isUploading}
                      className="bg-emerald-500 hover:bg-emerald-600 text-white px-4 py-2 rounded-full flex items-center gap-2 text-sm font-semibold disabled:opacity-50"
                    >
                      {isUploading ? (
                        <span className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin" />
                      ) : (
                        <Send size={16} />
                      )}
                      Enviar
                    </button>
                  )}
                  <button
                    onClick={cancelVideoRecording}
                    className="bg-white/10 hover:bg-white/20 text-white px-4 py-2 rounded-full text-sm"
                  >
                    Cancelar
                  </button>
                </div>
              </div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Forward Modal */}
      {isForwarding && (
        <div className="absolute inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <div className="bg-white w-full max-w-md rounded-2xl shadow-2xl overflow-hidden flex flex-col max-h-[80vh]">
            <div className="p-4 border-b border-gray-100 flex items-center justify-between bg-emerald-500 text-white">
              <h3 className="font-bold text-lg">Encaminhar para...</h3>
              <button
                onClick={() => setIsForwarding(false)}
                className="hover:bg-white/20 p-1 rounded-full"
              >
                <X size={20} />
              </button>
            </div>
            <div className="p-3 bg-gray-50 border-b border-gray-100">
              <div className="relative">
                <Search
                  className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400"
                  size={18}
                />
                <input
                  type="text"
                  placeholder="Pesquisar..."
                  className="w-full pl-10 pr-4 py-2 rounded-lg border border-gray-200 focus:outline-none focus:border-emerald-500 focus:ring-1 focus:ring-emerald-500 text-sm"
                  value={forwardSearchQuery}
                  onChange={(e) => setForwardSearchQuery(e.target.value)}
                />
              </div>
            </div>
            <div className="flex-1 overflow-y-auto p-2">
              {filteredForwardChats.length > 0 ? (
                filteredForwardChats.map((c) => (
                  <button
                    key={c.id}
                    onClick={() => handleForward(c.id)}
                    className="w-full flex items-center p-3 hover:bg-gray-50 rounded-xl transition-colors text-left group"
                  >
                    <div className="w-10 h-10 rounded-full bg-gray-200 overflow-hidden mr-3 shrink-0">
                      {c.avatar ? (
                        <img src={c.avatar} className="w-full h-full object-cover" />
                      ) : (
                        <User className="m-2 text-gray-500" size={20} />
                      )}
                    </div>
                    <div className="flex-1 min-w-0">
                      <div className="font-semibold text-gray-800 truncate">{c.name}</div>
                      <div className="text-xs text-gray-500 truncate">Clique para enviar</div>
                    </div>
                    <Forward
                      size={16}
                      className="text-gray-400 opacity-0 group-hover:opacity-100 transition-opacity"
                    />
                  </button>
                ))
              ) : (
                <div className="p-8 text-center text-gray-500">Nenhuma conversa encontrada</div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Chat Header */}
      {isSelectionMode ? (
        <div className="flex items-center justify-between p-2 sm:p-3 bg-emerald-500 text-white z-10 shadow-sm">
          <div className="flex items-center gap-2 sm:gap-4 min-w-0">
            <button
              onClick={() => {
                setIsSelectionMode(false);
                setSelectedMessageIds([]);
              }}
              className="p-1 shrink-0"
            >
              <X size={24} />
            </button>
            <span className="font-bold text-sm sm:text-lg truncate">
              {selectedMessageIds.length} Selecionado(s)
            </span>
          </div>
          <div className="flex gap-1 sm:gap-2">
            <button
              onClick={() => setIsForwarding(true)}
              className="p-1.5 sm:p-2 hover:bg-emerald-600 rounded-full shrink-0"
              title="Encaminhar"
            >
              <Forward size={24} />
            </button>
            <button
              onClick={handleBulkDelete}
              className="p-1.5 sm:p-2 hover:bg-emerald-600 rounded-full shrink-0"
              title="Apagar"
            >
              <Trash2 size={24} />
            </button>
            {/* Ações de uso único (também o caminho das ações por mensagem no
                mobile, onde não existe hover): responder/fixar/editar. */}
            {selectedMessageIds.length === 1 &&
              (() => {
                const sel = messages.find((m) => m.id === selectedMessageIds[0]);
                if (!sel || sel.isDeleted) return null;
                const exit = () => {
                  setIsSelectionMode(false);
                  setSelectedMessageIds([]);
                };
                return (
                  <>
                    <button
                      onClick={() => {
                        setReplyingTo(sel);
                        exit();
                      }}
                      className="p-1.5 sm:p-2 hover:bg-emerald-600 rounded-full shrink-0"
                      title="Responder"
                    >
                      <ArrowLeft size={24} className="transform rotate-180" />
                    </button>
                    <button
                      onClick={() => {
                        onPinMessage(sel.id, !sel.pinned);
                        exit();
                      }}
                      className="p-1.5 sm:p-2 hover:bg-emerald-600 rounded-full shrink-0"
                      title={sel.pinned ? "Desafixar" : "Fixar mensagem"}
                    >
                      {sel.pinned ? <PinOff size={24} /> : <Pin size={24} />}
                    </button>
                    {sel.type === "text" && sel.sender === currentUser?.username && (
                      <button
                        onClick={() => {
                          setEditingMessageId(sel.id);
                          setEditDraft(sel.content);
                          exit();
                        }}
                        className="p-1.5 sm:p-2 hover:bg-emerald-600 rounded-full shrink-0"
                        title="Editar mensagem"
                      >
                        <Pencil size={24} />
                      </button>
                    )}
                  </>
                );
              })()}
          </div>
        </div>
      ) : (
        <div
          className={cn(
            "flex items-center justify-between gap-2 p-3 border-b z-10 shadow-sm transition-colors duration-300 overflow-hidden",
            isDarkMode ? "bg-gray-800 border-gray-700" : "bg-gray-50 border-gray-200",
          )}
        >
          <div className="flex items-center gap-2 sm:gap-3 min-w-0">
            <button
              onClick={onBack}
              className={cn(
                "md:hidden p-1 rounded-full transition-colors",
                isDarkMode ? "text-gray-400 hover:bg-gray-700" : "text-gray-500 hover:bg-gray-200",
              )}
            >
              <ArrowLeft size={20} />
            </button>

            <div className="relative">
              <motion.div
                whileHover={{ scale: 1.05 }}
                className="w-10 h-10 rounded-full bg-emerald-100 flex items-center justify-center overflow-hidden border border-gray-200"
              >
                {chat.avatar ? (
                  <img
                    src={chat.avatar}
                    className="w-full h-full object-cover"
                    referrerPolicy="no-referrer"
                  />
                ) : chat.id === "gemini" ? (
                  <div className="text-emerald-600 font-bold">G</div>
                ) : (
                  <User className="text-emerald-600" size={20} />
                )}
              </motion.div>
              {chat.isOnline && (
                <motion.div
                  initial={{ scale: 0 }}
                  animate={{ scale: 1 }}
                  className="absolute bottom-0 right-0 w-3 h-3 bg-green-500 border-2 border-white rounded-full"
                >
                  <div className="absolute inset-0 bg-green-500 rounded-full animate-ping opacity-75"></div>
                </motion.div>
              )}
            </div>

            <div className="flex flex-col min-w-0">
              <h3
                className={cn(
                  "font-semibold text-sm leading-tight truncate",
                  isDarkMode ? "text-gray-100" : "text-gray-800",
                )}
              >
                {chat.name}
              </h3>
              <AnimatePresence mode="wait">
                {chat.type === "group" ? (
                  <motion.p
                    key="group"
                    initial={{ opacity: 0 }}
                    animate={{ opacity: 1 }}
                    className="text-xs text-gray-500 font-medium truncate"
                  >
                    {typeof chat.memberCount === "number"
                      ? `${chat.memberCount} participante${chat.memberCount === 1 ? "" : "s"}`
                      : "Grupo"}
                  </motion.p>
                ) : isTyping ? (
                  <motion.p
                    key="typing"
                    initial={{ opacity: 0, y: 5 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: -5 }}
                    className="text-xs text-emerald-600 font-medium italic"
                  >
                    digitando...
                  </motion.p>
                ) : chat.isOnline ? (
                  <motion.p
                    key="online"
                    initial={{ opacity: 0 }}
                    animate={{ opacity: 1 }}
                    className="text-xs text-green-600 font-medium"
                  >
                    Online
                  </motion.p>
                ) : (
                  <motion.p
                    key="offline"
                    initial={{ opacity: 0 }}
                    animate={{ opacity: 1 }}
                    className="text-xs text-gray-500 font-medium truncate"
                  >
                    {chat.lastSeen
                      ? `Visto por último ${formatSP(new Date(chat.lastSeen), "d 'de' MMM 'às' HH:mm")}`
                      : "Offline"}
                  </motion.p>
                )}
              </AnimatePresence>
            </div>
          </div>
          <div
            className={cn(
              "flex gap-0.5 sm:gap-2 md:gap-4 shrink-0",
              isDarkMode ? "text-gray-400" : "text-gray-500",
            )}
          >
            <button
              onClick={() => setIsDarkMode(!isDarkMode)}
              className={cn(
                "p-2 rounded-full transition-colors",
                isDarkMode
                  ? "hover:bg-gray-700 text-yellow-400"
                  : "hover:bg-gray-200 text-gray-500",
              )}
              title="Alternar Tema"
            >
              {isDarkMode ? (
                <svg
                  xmlns="http://www.w3.org/2000/svg"
                  width="20"
                  height="20"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                >
                  <circle cx="12" cy="12" r="5" />
                  <path d="M12 1v2M12 21v2M4.2 4.2l1.4 1.4M18.4 18.4l1.4 1.4M1 12h2M21 12h2M4.2 19.8l1.4-1.4M18.4 5.6l1.4-1.4" />
                </svg>
              ) : (
                <svg
                  xmlns="http://www.w3.org/2000/svg"
                  width="20"
                  height="20"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                >
                  <path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z" />
                </svg>
              )}
            </button>
            {chat.type !== "group" && (
              <button
                onClick={() => onStartVideoCall && onStartVideoCall()}
                className={cn(
                  "p-2 rounded-full transition-colors",
                  isDarkMode ? "hover:bg-gray-700" : "hover:bg-gray-200",
                )}
                title="Chamada de Vídeo"
              >
                <Video size={20} />
              </button>
            )}
            {chat.type === "group" && (
              <button
                onClick={() => onStartGroupCall && onStartGroupCall()}
                className={cn(
                  "p-2 rounded-full transition-colors",
                  isDarkMode ? "hover:bg-gray-700" : "hover:bg-gray-200",
                )}
                title="Chamada em grupo"
              >
                <Phone size={20} />
              </button>
            )}
            {chat.type === "group" && (
              <button
                onClick={onOpenGroupInfo}
                className={cn(
                  "p-2 rounded-full transition-colors",
                  isDarkMode ? "hover:bg-gray-700" : "hover:bg-gray-200",
                )}
                title="Dados do grupo"
              >
                <Users size={20} />
              </button>
            )}
            {chat.type !== "group" && (
              <button
                onClick={() => onStartVoiceCall && onStartVoiceCall()}
                className={cn(
                  "p-2 rounded-full transition-colors",
                  isDarkMode ? "hover:bg-gray-700" : "hover:bg-gray-200",
                )}
                title="Chamada de Voz"
              >
                <Phone size={20} />
              </button>
            )}
            <div
              className={cn(
                "hidden sm:block w-[1px] h-6 mx-1 self-center",
                isDarkMode ? "bg-gray-600" : "bg-gray-300",
              )}
            ></div>
            <div className="relative">
              <button
                onClick={() => {
                  setIsSearching(!isSearching);
                  if (isSearching) setSearchQuery("");
                }}
                className={cn(
                  "p-2 rounded-full transition-colors",
                  isSearching
                    ? isDarkMode
                      ? "bg-emerald-900 text-emerald-400"
                      : "bg-emerald-100 text-emerald-600"
                    : isDarkMode
                      ? "hover:bg-gray-700"
                      : "hover:bg-gray-200",
                )}
                title="Pesquisar na conversa"
              >
                <Search size={20} />
              </button>
              <AnimatePresence>
                {isSearching && (
                  <motion.div
                    initial={{ opacity: 0, y: -10, scale: 0.95 }}
                    animate={{ opacity: 1, y: 0, scale: 1 }}
                    exit={{ opacity: 0, y: -10, scale: 0.95 }}
                    className="absolute right-0 top-full mt-2 w-64 bg-white rounded-lg shadow-xl border border-gray-100 p-2 z-50 flex items-center gap-2"
                  >
                    <Search size={16} className="text-gray-400 shrink-0" />
                    <input
                      autoFocus
                      className="flex-1 text-sm outline-none placeholder:text-gray-400"
                      placeholder="Pesquisar mensagens..."
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                    />
                    {searchQuery && (
                      <button
                        onClick={() => setSearchQuery("")}
                        className="text-gray-400 hover:text-gray-600"
                      >
                        <X size={14} />
                      </button>
                    )}
                  </motion.div>
                )}
              </AnimatePresence>
            </div>
            <div className="relative">
              <button
                onClick={() => setIsDropdownOpen(!isDropdownOpen)}
                className="hover:bg-gray-200 p-2 rounded-full transition-colors"
              >
                <MoreVertical size={20} />
              </button>
              <AnimatePresence>
                {isDropdownOpen && (
                  <motion.div
                    initial={{ opacity: 0, scale: 0.95, y: -10 }}
                    animate={{ opacity: 1, scale: 1, y: 0 }}
                    exit={{ opacity: 0, scale: 0.95, y: -10 }}
                    className="absolute right-0 top-full mt-2 w-48 bg-white rounded-lg shadow-xl border border-gray-100 py-1 z-50"
                  >
                    {chat?.type === "group" ? (
                      <button
                        onClick={() => {
                          setIsDropdownOpen(false);
                          onOpenGroupInfo();
                        }}
                        className="w-full text-left px-4 py-2 hover:bg-gray-50 text-sm text-gray-700"
                      >
                        Dados do grupo
                      </button>
                    ) : chat?.id === "gemini" ? null : (
                      <button
                        onClick={() => {
                          setIsDropdownOpen(false);
                          setIsContactInfoOpen(true);
                          if (chat?.name) {
                            apiFetch(`/api/user/${chat.name}`)
                              .then((res) => res.json())
                              .then((data) => setContactInfo(data))
                              .catch(() => setContactInfo(null));
                          }
                        }}
                        className="w-full text-left px-4 py-2 hover:bg-gray-50 text-sm text-gray-700"
                      >
                        Dados do contato
                      </button>
                    )}
                    <button
                      onClick={() => {
                        setIsSelectionMode(true);
                        setIsDropdownOpen(false);
                      }}
                      className="w-full text-left px-4 py-2 hover:bg-gray-50 text-sm text-gray-700"
                    >
                      Selecionar mensagens
                    </button>
                    <button
                      onClick={() => {
                        setIsDropdownOpen(false);
                        onToggleMute();
                      }}
                      className="w-full text-left px-4 py-2 hover:bg-gray-50 text-sm text-gray-700"
                    >
                      {isMuted ? "Ativar notificações" : "Silenciar notificações"}
                    </button>
                    <button
                      onClick={async () => {
                        setIsDropdownOpen(false);
                        const header = `Conversa: ${chat?.name || "conversa"}\nExportado em ${formatSP(new Date(), "dd/MM/yyyy HH:mm")}\n\n`;
                        // A API pagina desde a Fase 8: exportar o estado
                        // `messages` (só a última página) truncava a conversa.
                        // Busca o histórico inteiro em páginas de 200.
                        let all = messages;
                        if (chat?.id) {
                          try {
                            const collected: Message[] = [];
                            let before = 0;
                            for (let page = 0; page < 500; page++) {
                              const res = await apiFetch(
                                `/api/messages/${chat.id}?limit=200${before ? `&before=${before}` : ""}`,
                              );
                              const data = await res.json();
                              const batch: Message[] = Array.isArray(data?.messages)
                                ? data.messages
                                : [];
                              collected.unshift(...batch);
                              if (!data?.hasMore || !batch.length) break;
                              before = batch[0].id;
                            }
                            all = collected;
                          } catch (err) {
                            console.error("Falha ao buscar histórico para exportar:", err);
                          }
                        }
                        const body = all
                          .map((m) => {
                            const when = formatSP(m.timestamp, "dd/MM/yyyy HH:mm");
                            return `[${when}] ${m.sender}: ${exportTextFor(m)}`;
                          })
                          .join("\n");
                        const blob = new Blob([header + body], {
                          type: "text/plain;charset=utf-8",
                        });
                        const a = document.createElement("a");
                        a.href = URL.createObjectURL(blob);
                        a.download = `conversa-${(chat?.name || "export").replace(/[^\w-]+/g, "_")}-${Date.now()}.txt`;
                        a.click();
                        URL.revokeObjectURL(a.href);
                      }}
                      className="w-full text-left px-4 py-2 hover:bg-gray-50 text-sm text-gray-700"
                    >
                      Exportar conversa (.txt)
                    </button>
                    <button
                      onClick={() => {
                        if (window.confirm("Tem certeza que deseja limpar esta conversa?")) {
                          onClearChat();
                          setIsDropdownOpen(false);
                        }
                      }}
                      className="w-full text-left px-4 py-2 hover:bg-gray-50 text-sm text-gray-700"
                    >
                      Limpar conversa
                    </button>
                    <button
                      onClick={() => {
                        if (
                          window.confirm(
                            "Tem certeza que deseja apagar esta conversa e todas as mensagens?",
                          )
                        ) {
                          onDeleteChat();
                          setIsDropdownOpen(false);
                        }
                      }}
                      className="w-full text-left px-4 py-2 hover:bg-gray-50 text-sm text-red-600"
                    >
                      Apagar conversa
                    </button>
                  </motion.div>
                )}
              </AnimatePresence>
            </div>
          </div>
        </div>
      )}

      {/* Mensagem fixada (mais recente) */}
      {(() => {
        const pinned = [...messages]
          .filter((m) => m.pinned && !m.isDeleted)
          .sort((a, b) => b.id - a.id)[0];
        if (!pinned) return null;
        return (
          <div
            className={cn(
              "flex items-center gap-2 px-4 py-2 border-b cursor-pointer hover:brightness-95 transition-all",
              isDarkMode
                ? "bg-gray-800 border-gray-700 text-gray-200"
                : "bg-emerald-50 border-emerald-100 text-gray-700",
            )}
            onClick={() => {
              const el = document.getElementById(`message-${pinned.id}`);
              if (el) el.scrollIntoView({ behavior: "smooth", block: "center" });
            }}
            title="Ir para a mensagem fixada"
          >
            <Pin size={14} className="text-emerald-600 shrink-0" />
            <div className="min-w-0 flex-1">
              <div className="text-[11px] font-semibold text-emerald-600 truncate">
                {pinned.sender}
              </div>
              <div className="text-xs truncate opacity-80">{messagePreviewText(pinned)}</div>
            </div>
          </div>
        );
      })()}

      {/* Messages Area */}
      <div
        ref={scrollContainerRef}
        className="flex-1 overflow-y-auto p-4 space-y-2 custom-scrollbar relative transition-colors duration-300"
        onScroll={handleScroll}
        style={{
          backgroundImage: isDarkMode
            ? "none"
            : 'url("https://user-images.githubusercontent.com/15075759/28719144-86dc0f70-73b1-11e7-911d-60d70fcded21.png")',
          backgroundRepeat: "repeat",
          backgroundSize: "400px",
        }}
      >
        {/* Fase 8: página anterior do histórico — some quando tudo carregado. */}
        {hasMore && (
          <div className="flex justify-center py-1">
            {isLoadingOlder ? (
              <span className="text-xs text-gray-400 dark:text-gray-500">
                Carregando mensagens antigas…
              </span>
            ) : (
              <button
                onClick={() => void handleLoadOlder()}
                className="text-xs text-emerald-600 dark:text-emerald-400 hover:underline"
              >
                Carregar mensagens anteriores
              </button>
            )}
          </div>
        )}
        <AnimatePresence initial={false}>
          {filteredMessages.map((msg, index) => {
            const isFirstMessage = index === 0;
            const isNewDay =
              index > 0 &&
              !isSameDay(new Date(msg.timestamp), new Date(filteredMessages[index - 1].timestamp));

            return (
              <motion.div
                key={msg.id}
                layout
                initial={
                  // Fase 10: sem animação para mensagens antigas (prepend da
                  // paginação); novas mantêm o fade/slide de entrada.
                  msg.id > highestMsgIdRef.current ? { opacity: 0, y: 10, scale: 0.95 } : false
                }
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={{
                  opacity: 0,
                  scale: 0.9,
                  transition: { duration: 0.2 },
                }}
                transition={{ type: "spring", stiffness: 500, damping: 30 }}
                className="flex flex-col w-full"
              >
                {(isFirstMessage || isNewDay) && (
                  <div className="flex justify-center my-4 sticky top-2 z-10">
                    <span
                      className={cn(
                        "backdrop-blur-sm text-xs font-medium px-3 py-1 rounded-lg shadow-sm border",
                        isDarkMode
                          ? "bg-gray-800/90 text-gray-300 border-gray-700"
                          : "bg-white/90 text-gray-500 border-gray-100",
                      )}
                    >
                      {formatSP(new Date(msg.timestamp), "d 'de' MMMM 'de' yyyy")}
                    </span>
                  </div>
                )}
                <div
                  id={`message-${msg.id}`}
                  className={cn(
                    "flex w-full mb-1 relative group/message",
                    msg.sender === currentUser?.username ? "justify-end" : "justify-start",
                    isSelectionMode && "pl-10 cursor-pointer",
                  )}
                  onClick={() => {
                    if (isSelectionMode) {
                      toggleMessageSelection(msg.id);
                    }
                  }}
                  onContextMenu={(e) => {
                    e.preventDefault();
                    if (!isSelectionMode) {
                      setIsSelectionMode(true);
                      setSelectedMessageIds([msg.id]);
                    }
                  }}
                >
                  {isSelectionMode && (
                    <div className="absolute left-2 top-1/2 -translate-y-1/2 z-20">
                      <div
                        className={cn(
                          "w-5 h-5 rounded border-2 flex items-center justify-center transition-colors",
                          selectedMessageIds.includes(msg.id)
                            ? "bg-emerald-500 border-emerald-500"
                            : "border-gray-400 bg-white",
                        )}
                      >
                        {selectedMessageIds.includes(msg.id) && (
                          <Check size={14} className="text-white" />
                        )}
                      </div>
                    </div>
                  )}
                  <div
                    className={cn(
                      "max-w-[85%] md:max-w-[65%] px-3 py-2 shadow-[0_1px_0.5px_rgba(0,0,0,0.13)] text-[15px] relative group transition-all",
                      msg.sender === currentUser?.username
                        ? isDarkMode
                          ? "bg-emerald-800 rounded-l-xl rounded-br-xl rounded-tr-none text-gray-100"
                          : "bg-gradient-to-b from-[#e7ffdb] to-[#dcf8c6] rounded-l-xl rounded-br-xl rounded-tr-none text-gray-900"
                        : isDarkMode
                          ? "bg-gray-800 rounded-r-xl rounded-bl-xl rounded-tl-none text-gray-100"
                          : "bg-white rounded-r-xl rounded-bl-xl rounded-tl-none text-gray-900",
                      selectedMessageIds.includes(msg.id) &&
                        (isDarkMode ? "bg-emerald-900/50" : "bg-emerald-100"),
                    )}
                  >
                    {msg.sender === currentUser?.username && !msg.isDeleted && !isSelectionMode && (
                      <div className="absolute -left-8 top-1/2 -translate-y-1/2 opacity-0 group-hover:opacity-100 transition-opacity flex flex-col gap-1 max-md:hidden">
                        {msg.type === "text" && (
                          <div
                            className="cursor-pointer text-gray-500 p-1.5 bg-white rounded-full shadow-md hover:bg-gray-50"
                            onClick={(e) => {
                              e.stopPropagation();
                              setEditingMessageId(msg.id);
                              setEditDraft(msg.content);
                            }}
                            title="Editar mensagem"
                          >
                            <Pencil size={14} />
                          </div>
                        )}
                        <div
                          className="cursor-pointer text-red-500 p-1.5 bg-white rounded-full shadow-md hover:bg-red-50"
                          onClick={(e) => {
                            e.stopPropagation();
                            onDeleteMessage(msg.id);
                          }}
                          title="Apagar mensagem"
                        >
                          <Trash2 size={14} />
                        </div>
                      </div>
                    )}

                    {!msg.isDeleted && !isSelectionMode && (
                      <div
                        className={cn(
                          "msg-actions absolute top-1/2 -translate-y-1/2 opacity-0 group-hover:opacity-100 transition-opacity flex gap-1 max-md:hidden",
                          msg.sender === currentUser?.username ? "-left-24" : "-right-16",
                        )}
                      >
                        <div className="relative">
                          <button
                            className="p-1.5 bg-white rounded-full shadow-md hover:bg-gray-50 text-gray-500"
                            onClick={(e) => {
                              e.stopPropagation();
                              setReplyingTo(msg);
                            }}
                            title="Responder"
                          >
                            <ArrowLeft size={14} className="transform rotate-180" />
                          </button>
                        </div>
                        <div className="relative">
                          <button
                            className="p-1.5 bg-white rounded-full shadow-md hover:bg-gray-50 text-gray-500"
                            onClick={(e) => {
                              e.stopPropagation();
                              setActiveReactionMessageId(
                                activeReactionMessageId === msg.id ? null : msg.id,
                              );
                            }}
                          >
                            <Smile size={14} />
                          </button>
                          <AnimatePresence>
                            {activeReactionMessageId === msg.id && (
                              <motion.div
                                initial={{ scale: 0, opacity: 0 }}
                                animate={{ scale: 1, opacity: 1 }}
                                exit={{ scale: 0, opacity: 0 }}
                                className="absolute bottom-full mb-2 left-1/2 -translate-x-1/2 bg-white rounded-full shadow-xl border border-gray-100 p-1 flex gap-1 z-50"
                              >
                                {["👍", "❤️", "😂", "😮", "😢", "🙏"].map((emoji) => (
                                  <button
                                    key={emoji}
                                    className="hover:scale-125 transition-transform p-1"
                                    onClick={() => {
                                      onReaction(msg.id, emoji);
                                      setActiveReactionMessageId(null);
                                    }}
                                  >
                                    {emoji}
                                  </button>
                                ))}
                              </motion.div>
                            )}
                          </AnimatePresence>
                        </div>
                        <div className="relative">
                          <button
                            className="p-1.5 bg-white rounded-full shadow-md hover:bg-gray-50 text-gray-500"
                            onClick={(e) => {
                              e.stopPropagation();
                              onPinMessage(msg.id, !msg.pinned);
                            }}
                            title={msg.pinned ? "Desafixar" : "Fixar mensagem"}
                          >
                            {msg.pinned ? <PinOff size={14} /> : <Pin size={14} />}
                          </button>
                        </div>
                      </div>
                    )}

                    {msg.sender !== currentUser?.username && msg.sender !== "Gemini" && (
                      <div className="text-sm font-semibold text-emerald-600 mb-1">
                        {msg.sender}
                      </div>
                    )}

                    {msg.replyTo && (
                      <div
                        className="mb-1 p-1 bg-black/5 rounded border-l-4 border-emerald-500 text-xs cursor-pointer hover:bg-black/10 transition-colors"
                        onClick={() => {
                          const el = document.getElementById(`message-${msg.replyTo?.id}`);
                          if (el)
                            el.scrollIntoView({
                              behavior: "smooth",
                              block: "center",
                            });
                        }}
                      >
                        <div className="font-semibold text-emerald-600">{msg.replyTo.sender}</div>
                        <div className="truncate text-gray-600">
                          {messagePreviewText(msg.replyTo)}
                        </div>
                      </div>
                    )}

                    {msg.forwardedFrom && !msg.isDeleted && (
                      <div className="mb-1 flex items-center gap-1 text-xs italic text-emerald-600 dark:text-emerald-400">
                        <Forward size={12} />
                        <span>Encaminhada de {msg.forwardedFrom}</span>
                      </div>
                    )}

                    {msg.isDeleted ? (
                      <div
                        className={cn(
                          "italic flex items-center gap-1",
                          isDarkMode ? "text-gray-400" : "text-gray-500",
                        )}
                      >
                        <Trash2 size={14} /> Esta mensagem foi apagada
                      </div>
                    ) : editingMessageId === msg.id ? (
                      <div className="min-w-[220px]" onClick={(e) => e.stopPropagation()}>
                        <textarea
                          value={editDraft}
                          onChange={(e) => setEditDraft(e.target.value)}
                          rows={2}
                          autoFocus
                          className="w-full resize-none rounded-lg border border-emerald-400 bg-transparent px-2 py-1 text-sm focus:outline-none focus:ring-1 focus:ring-emerald-500"
                          onKeyDown={(e) => {
                            if (e.key === "Enter" && !e.shiftKey) {
                              e.preventDefault();
                              if (editDraft.trim()) {
                                onEditMessage(msg.id, editDraft);
                                setEditingMessageId(null);
                              }
                            }
                            if (e.key === "Escape") {
                              setEditingMessageId(null);
                            }
                          }}
                        />
                        <div className="flex justify-end gap-2 mt-1">
                          <button
                            className="text-[11px] font-medium text-gray-500 hover:text-gray-700 px-2 py-1 rounded"
                            onClick={() => setEditingMessageId(null)}
                          >
                            Cancelar
                          </button>
                          <button
                            className="text-[11px] font-medium text-white bg-emerald-600 hover:bg-emerald-700 px-3 py-1 rounded"
                            onClick={() => {
                              if (editDraft.trim()) {
                                onEditMessage(msg.id, editDraft);
                                setEditingMessageId(null);
                              }
                            }}
                          >
                            Salvar
                          </button>
                        </div>
                      </div>
                    ) : msg.type === "image" ? (
                      <div className="mb-1">
                        <img
                          src={msg.mediaUrl}
                          loading="lazy"
                          className="rounded-md max-w-full h-auto cursor-pointer hover:opacity-95 transition-opacity"
                          onClick={(e) => {
                            e.stopPropagation();
                            if (isSelectionMode) return;
                            const idx = chatMedia.findIndex((m) => m.id === msg.id);
                            if (idx >= 0) setLightboxIndex(idx);
                          }}
                        />
                        {msg.content && <p className="mt-1">{msg.content}</p>}
                      </div>
                    ) : msg.type === "video" ? (
                      <div className="mb-1">
                        <video
                          src={msg.mediaUrl}
                          controls
                          preload="metadata"
                          className="rounded-md max-w-full h-auto cursor-pointer hover:opacity-95 transition-opacity"
                          onClick={(e) => {
                            e.stopPropagation();
                          }}
                        />
                        {msg.content && <p className="mt-1">{msg.content}</p>}
                      </div>
                    ) : msg.type === "audio" ? (
                      <div className="mb-1">
                        <audio controls src={msg.mediaUrl} className="max-w-[200px] h-10" />
                      </div>
                    ) : msg.type === "file" ? (
                      // Documento (Fase 9): balão com nome + download. O
                      // servidor serve com Content-Disposition: attachment.
                      <div className="mb-1">
                        <a
                          href={msg.mediaUrl}
                          download
                          onClick={(e) => e.stopPropagation()}
                          className="flex items-center gap-2 bg-white/70 dark:bg-gray-700 border border-gray-200 dark:border-gray-600 rounded-lg px-3 py-2 hover:bg-white dark:hover:bg-gray-600 transition-colors max-w-[260px]"
                        >
                          <FileText size={20} className="text-orange-500 shrink-0" />
                          <span className="min-w-0 flex-1">
                            <span className="block text-sm font-medium truncate">
                              {msg.content || "Arquivo"}
                            </span>
                            <span className="block text-[10px] opacity-60">
                              Documento · toque para baixar
                            </span>
                          </span>
                          <Download size={16} className="opacity-60 shrink-0" />
                        </a>
                      </div>
                    ) : msg.type === "location" ? (
                      <div className="mb-1">
                        {/* Só vira link se for http(s): a mensagem vem do
                            servidor e um javascript: aqui seria XSS. */}
                        {/^https?:\/\//i.test(msg.content || "") ? (
                          <a
                            href={msg.content}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="flex items-center gap-2 text-blue-500 hover:underline bg-blue-50 p-2 rounded-lg"
                          >
                            <MapPin size={20} />
                            <span>Ver Localização</span>
                          </a>
                        ) : (
                          <span className="flex items-center gap-2 bg-blue-50 p-2 rounded-lg">
                            <MapPin size={20} />
                            <span>{msg.content || "Localização"}</span>
                          </span>
                        )}
                      </div>
                    ) : msg.type === "poll" ? (
                      (() => {
                        const poll = parsePoll(msg.content);
                        if (!poll) {
                          return <div className="text-sm opacity-70">📊 Enquete indisponível</div>;
                        }
                        const total = (msg.votes || []).reduce((s, v) => s + v.count, 0);
                        const voted = typeof msg.myVote === "number";
                        return (
                          <div className="mb-1 min-w-[220px] max-w-full">
                            <p className="font-medium mb-2 break-words">📊 {poll.q}</p>
                            <div className="flex flex-col gap-1.5">
                              {poll.opts.map((opt, i) => {
                                const count = msg.votes?.find((v) => v.choice === i)?.count || 0;
                                const pct = total > 0 ? Math.round((count / total) * 100) : 0;
                                const mine = msg.myVote === i;
                                return (
                                  <button
                                    key={`${i}-${opt}`}
                                    type="button"
                                    disabled={msg.isDeleted}
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      onPollVote(msg.id, i);
                                    }}
                                    className={cn(
                                      "relative overflow-hidden rounded-lg border px-3 py-2 text-left text-sm transition-colors disabled:cursor-default",
                                      isDarkMode
                                        ? "border-gray-600 hover:border-emerald-500"
                                        : "border-gray-200 hover:border-emerald-500",
                                      mine &&
                                        (isDarkMode
                                          ? "border-emerald-500 bg-emerald-900/30"
                                          : "border-emerald-500 bg-emerald-50"),
                                    )}
                                  >
                                    {voted && (
                                      <span
                                        className={cn(
                                          "absolute inset-y-0 left-0",
                                          mine ? "bg-emerald-500/30" : "bg-emerald-500/15",
                                        )}
                                        style={{ width: `${pct}%` }}
                                      />
                                    )}
                                    <span className="relative flex items-center justify-between gap-3">
                                      <span className="break-words">
                                        {mine ? "✓ " : ""}
                                        {opt}
                                      </span>
                                      {voted && (
                                        <span className="text-xs font-semibold shrink-0">
                                          {pct}%
                                        </span>
                                      )}
                                    </span>
                                  </button>
                                );
                              })}
                            </div>
                            <p
                              className={cn(
                                "text-[11px] mt-1.5",
                                isDarkMode ? "text-gray-400" : "text-gray-500",
                              )}
                            >
                              {voted
                                ? `${total} voto${total === 1 ? "" : "s"} · toque para trocar`
                                : `${total > 0 ? `${total} voto${total === 1 ? "" : "s"} · ` : ""}escolha uma opção`}
                            </p>
                          </div>
                        );
                      })()
                    ) : isEmojiOnly(msg.content) ? (
                      <div className="text-4xl leading-snug py-0.5">{msg.content}</div>
                    ) : (
                      <div className="markdown-body">
                        {renderWithMentions(
                          msg.content,
                          isSearching && searchQuery ? searchQuery : undefined,
                        )}
                      </div>
                    )}
                    <div className="flex justify-end items-center gap-1 mt-1 select-none">
                      {(() => {
                        const left = msg.expiresAt ? ephemeralRemaining(msg.expiresAt) : null;
                        if (!left) return null;
                        return (
                          <span
                            className={cn(
                              "flex items-center gap-0.5 text-[10px] font-medium",
                              isDarkMode ? "text-amber-400" : "text-amber-600",
                            )}
                            title="Mensagem efêmera: o servidor apaga em 24h"
                          >
                            <Timer size={10} />
                            {left}
                          </span>
                        );
                      })()}
                      <span
                        className={cn(
                          "text-xs font-medium min-w-[45px] text-right",
                          isDarkMode ? "text-gray-400" : "text-gray-500",
                        )}
                      >
                        {formatSP(new Date(msg.timestamp), "dd/MM/yyyy HH:mm")}
                      </span>
                      {msg.pinned && !msg.isDeleted && (
                        <Pin size={11} className="text-emerald-600" />
                      )}
                      {msg.editedAt && !msg.isDeleted && (
                        <span
                          className={cn(
                            "text-[10px] italic",
                            isDarkMode ? "text-gray-400" : "text-gray-500",
                          )}
                        >
                          editado
                        </span>
                      )}
                      {msg.sender === currentUser?.username && !msg.isDeleted && (
                        <div className="relative group/status">
                          {msg.status === "read" ? (
                            <CheckCheck size={15} className="text-blue-500" />
                          ) : msg.status === "delivered" ? (
                            <CheckCheck size={15} className="text-gray-400" />
                          ) : (
                            <Check size={15} className="text-gray-400" />
                          )}
                          {msg.status === "read" && msg.readTimestamp && (
                            <div className="absolute bottom-full right-0 mb-1 bg-gray-800 text-white text-[10px] px-2 py-1 rounded opacity-0 group-hover/status:opacity-100 transition-opacity whitespace-nowrap z-50 shadow-lg pointer-events-none">
                              Lido: {formatSP(new Date(msg.readTimestamp), "dd/MM/yyyy HH:mm")}
                            </div>
                          )}
                        </div>
                      )}
                    </div>

                    {msg.reactions && msg.reactions.length > 0 && (
                      <div className="flex gap-1 mt-1 flex-wrap justify-end">
                        {Object.entries(
                          msg.reactions.reduce(
                            (acc, r) => {
                              acc[r.emoji] = (acc[r.emoji] || []).concat(r.user);
                              return acc;
                            },
                            {} as Record<string, string[]>,
                          ),
                        ).map(([emoji, users]) => (
                          <button
                            key={emoji}
                            onClick={() => onReaction(msg.id, emoji)}
                            className={cn(
                              "text-[10px] bg-white/50 rounded-full px-1.5 py-0.5 border border-gray-200 flex items-center gap-1 hover:bg-white transition-colors shadow-sm",
                              users.includes(currentUser.username) &&
                                "bg-emerald-100/50 border-emerald-200",
                            )}
                            title={users.join(", ")}
                          >
                            <span>{emoji}</span>
                            <span className="text-gray-600 font-medium">{users.length}</span>
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              </motion.div>
            );
          })}
          {isTyping && (
            <motion.div
              key="typing-indicator"
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.9 }}
              className="flex justify-start mb-1"
            >
              <div
                className={cn(
                  "rounded-r-xl rounded-bl-xl rounded-tl-none px-4 py-3 shadow-[0_1px_0.5px_rgba(0,0,0,0.13)] flex gap-1 items-center",
                  isDarkMode ? "bg-gray-800" : "bg-white",
                )}
              >
                <div
                  className={cn(
                    "w-1.5 h-1.5 rounded-full animate-bounce",
                    isDarkMode ? "bg-gray-500" : "bg-gray-400",
                  )}
                />
                <div
                  className={cn(
                    "w-1.5 h-1.5 rounded-full animate-bounce [animation-delay:0.2s]",
                    isDarkMode ? "bg-gray-500" : "bg-gray-400",
                  )}
                />
                <div
                  className={cn(
                    "w-1.5 h-1.5 rounded-full animate-bounce [animation-delay:0.4s]",
                    isDarkMode ? "bg-gray-500" : "bg-gray-400",
                  )}
                />
              </div>
            </motion.div>
          )}
        </AnimatePresence>
        <div ref={messagesEndRef} />

        {/* Scroll to Bottom Button */}
        <AnimatePresence>
          {showScrollBottom && (
            <motion.button
              initial={{ scale: 0, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={{ scale: 0, opacity: 0 }}
              onClick={scrollToBottom}
              className={cn(
                "fixed bottom-24 right-4 md:right-8 p-2 rounded-full shadow-lg z-20 border hover:shadow-xl transition-all",
                isDarkMode
                  ? "bg-gray-800 text-gray-400 hover:text-emerald-400 border-gray-700"
                  : "bg-white text-gray-500 hover:text-emerald-500 border-gray-100",
              )}
            >
              <ChevronDown size={24} />
              {messages.filter((m) => m.status !== "read" && m.sender !== currentUser.username)
                .length > 0 && (
                <span
                  className={cn(
                    "absolute -top-1 -right-1 w-3 h-3 bg-emerald-500 rounded-full border-2",
                    isDarkMode ? "border-gray-800" : "border-white",
                  )}
                />
              )}
            </motion.button>
          )}
        </AnimatePresence>
      </div>

      {/* Emoji Picker */}
      <AnimatePresence>
        {showEmoji && (
          <motion.div
            initial={{ height: 0 }}
            animate={{ height: 350 }}
            exit={{ height: 0 }}
            className="overflow-hidden bg-white z-20 max-h-[45vh]"
          >
            <EmojiPicker
              width="100%"
              height="100%"
              theme={Theme.LIGHT}
              onEmojiClick={(emoji) => setInput((prev) => prev + emoji.emoji)}
            />
          </motion.div>
        )}
      </AnimatePresence>

      {/* Input Area */}
      <div
        className={cn(
          "p-2 flex items-center gap-2 z-10 relative transition-colors duration-300",
          isDarkMode ? "bg-gray-800" : "bg-[#f0f2f5]",
        )}
      >
        {/* Gate "só admins enviam": em grupo travado, o membro comum vê só o aviso. */}
        {chat?.type === "group" && chat.adminsOnlySend && !chat.isAdmin ? (
          <div className="flex-1 flex items-center justify-center gap-2 bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-xl px-3 py-2.5 text-sm text-gray-500 dark:text-gray-400">
            <Lock size={14} className="shrink-0" />
            <span>Apenas administradores podem enviar mensagens neste grupo</span>
          </div>
        ) : recordedAudio ? (
          <div className="flex-1 flex items-center gap-3 bg-white p-2 rounded-xl shadow-sm border border-gray-200">
            <button
              onClick={clearRecordedAudio}
              className="p-2 text-red-500 hover:bg-red-50 rounded-full transition-colors"
            >
              <Trash2 size={20} />
            </button>

            <div className="flex-1 flex items-center gap-2 bg-gray-100 rounded-full px-3 py-1.5">
              <button
                onClick={() => {
                  if (audioPreviewRef.current) {
                    if (isPlayingAudio) {
                      audioPreviewRef.current.pause();
                    } else {
                      audioPreviewRef.current.play();
                    }
                    setIsPlayingAudio(!isPlayingAudio);
                  }
                }}
                className="text-emerald-600 hover:text-emerald-700"
              >
                {isPlayingAudio ? (
                  <Pause size={20} fill="currentColor" />
                ) : (
                  <Play size={20} fill="currentColor" />
                )}
              </button>
              <div className="flex-1 h-1 bg-gray-300 rounded-full overflow-hidden">
                <div className="h-full bg-emerald-500 w-full animate-pulse" />
              </div>
              <audio
                ref={audioPreviewRef}
                src={recordedAudio.url}
                onEnded={() => setIsPlayingAudio(false)}
                className="hidden"
              />
            </div>

            <button
              onClick={handleSendAudio}
              disabled={isUploading}
              className="bg-emerald-500 text-white p-2 rounded-full hover:bg-emerald-600 transition-colors disabled:opacity-50"
            >
              {isUploading ? (
                <div className="w-5 h-5 border-2 border-white border-t-transparent rounded-full animate-spin" />
              ) : (
                <Send size={20} />
              )}
            </button>
          </div>
        ) : (
          <>
            <button
              type="button"
              onClick={() => setShowEmoji(!showEmoji)}
              title="Emojis"
              className={cn(
                "p-2 -m-1 rounded-full transition-colors shrink-0",
                showEmoji
                  ? "text-emerald-500"
                  : isDarkMode
                    ? "text-gray-400 hover:bg-gray-700"
                    : "text-gray-500 hover:bg-gray-200",
              )}
            >
              <Smile size={24} />
            </button>
            {/* Efêmera: o servidor grava expires_at (+24h) e o sweep apaga. */}
            <button
              type="button"
              onClick={() => setSendEphemeral((v) => !v)}
              title={
                sendEphemeral
                  ? "Mensagem efêmera ativa: será apagada em 24h"
                  : "Enviar como mensagem efêmera (apagada em 24h)"
              }
              className={cn(
                "p-2 -m-1 rounded-full transition-colors shrink-0",
                sendEphemeral
                  ? "text-amber-500 bg-amber-500/10"
                  : isDarkMode
                    ? "text-gray-400 hover:bg-gray-700"
                    : "text-gray-500 hover:bg-gray-200",
              )}
            >
              <Timer size={24} />
            </button>
            <div className="relative shrink-0">
              <button
                type="button"
                onClick={() => setShowAttach(!showAttach)}
                title="Anexar"
                className={cn(
                  "p-2 -m-1 rounded-full transition-colors",
                  isDarkMode
                    ? "text-gray-400 hover:bg-gray-700"
                    : "text-gray-500 hover:bg-gray-200",
                )}
              >
                <Paperclip size={24} />
              </button>
              <AnimatePresence>
                {showAttach && (
                  <motion.div
                    initial={{ opacity: 0, y: 10 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: 10 }}
                    className="absolute bottom-10 left-0 bg-white rounded-xl shadow-xl p-2 flex flex-col gap-2 z-50 w-40 border border-gray-100"
                  >
                    <div
                      className="flex items-center gap-3 p-2 hover:bg-gray-50 rounded-lg cursor-pointer transition-colors"
                      onClick={() => {
                        fileInputRef.current?.click();
                        setShowAttach(false);
                      }}
                    >
                      <div className="w-8 h-8 rounded-full bg-purple-100 flex items-center justify-center text-purple-600">
                        <ImageIcon size={16} />
                      </div>
                      <span className="text-sm font-medium text-gray-700">Fotos e Vídeos</span>
                    </div>
                    <div
                      className="flex items-center gap-3 p-2 hover:bg-gray-50 rounded-lg cursor-pointer transition-colors"
                      onClick={() => {
                        docInputRef.current?.click();
                        setShowAttach(false);
                      }}
                    >
                      <div className="w-8 h-8 rounded-full bg-orange-100 flex items-center justify-center text-orange-600">
                        <FileText size={16} />
                      </div>
                      <span className="text-sm font-medium text-gray-700">Documento</span>
                    </div>
                    <div
                      className="flex items-center gap-3 p-2 hover:bg-gray-50 rounded-lg cursor-pointer transition-colors"
                      onClick={() => {
                        cameraInputRef.current?.click();
                        setShowAttach(false);
                      }}
                    >
                      <div className="w-8 h-8 rounded-full bg-pink-100 flex items-center justify-center text-pink-600">
                        <Camera size={16} />
                      </div>
                      <span className="text-sm font-medium text-gray-700">Câmera</span>
                    </div>
                    <div
                      className="flex items-center gap-3 p-2 hover:bg-gray-50 rounded-lg cursor-pointer transition-colors"
                      onClick={handleSendLocation}
                    >
                      <div className="w-8 h-8 rounded-full bg-green-100 flex items-center justify-center text-green-600">
                        <MapPin size={16} />
                      </div>
                      <span className="text-sm font-medium text-gray-700">Localização</span>
                    </div>
                    <div
                      className="flex items-center gap-3 p-2 hover:bg-gray-50 rounded-lg cursor-pointer transition-colors"
                      onClick={() => {
                        setShowGifPicker(true);
                        setShowAttach(false);
                      }}
                    >
                      <div className="w-8 h-8 rounded-full bg-blue-100 flex items-center justify-center text-blue-600">
                        <Film size={16} />
                      </div>
                      <span className="text-sm font-medium text-gray-700">GIFs</span>
                    </div>
                    <div
                      className="flex items-center gap-3 p-2 hover:bg-gray-50 rounded-lg cursor-pointer transition-colors"
                      onClick={() => {
                        setShowPollPicker(true);
                        setShowGifPicker(false);
                        setShowAttach(false);
                      }}
                    >
                      <div className="w-8 h-8 rounded-full bg-amber-100 flex items-center justify-center text-amber-600">
                        <BarChart3 size={16} />
                      </div>
                      <span className="text-sm font-medium text-gray-700">Enquete</span>
                    </div>
                    <div
                      className="flex items-center gap-3 p-2 hover:bg-gray-50 rounded-lg cursor-pointer transition-colors"
                      onClick={() => {
                        setShowQuickMgr(true);
                        setShowAttach(false);
                        setQrError("");
                      }}
                    >
                      <div className="w-8 h-8 rounded-full bg-indigo-100 flex items-center justify-center text-indigo-600">
                        <MessageSquare size={16} />
                      </div>
                      <span className="text-sm font-medium text-gray-700">Respostas rápidas</span>
                    </div>
                  </motion.div>
                )}
              </AnimatePresence>
            </div>
            <input
              type="file"
              ref={fileInputRef}
              className="hidden"
              accept="image/*,video/*"
              multiple
              onChange={handleFileUpload}
            />
            <input
              type="file"
              ref={cameraInputRef}
              className="hidden"
              accept="image/*,video/*"
              capture="environment"
              onChange={handleFileUpload}
            />
            <input
              type="file"
              ref={docInputRef}
              className="hidden"
              accept=".pdf,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.txt,.csv,.zip,application/pdf,application/msword,application/vnd.openxmlformats-officedocument.wordprocessingml.document,application/vnd.ms-excel,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.ms-powerpoint,application/vnd.openxmlformats-officedocument.presentationml.presentation,text/plain,text/csv,application/zip"
              onChange={handleDocUpload}
            />

            <div className="flex-1 flex flex-col gap-2">
              {/* Criador de enquete (Fase 6): abre acima da caixa de texto. */}
              <AnimatePresence>
                {showPollPicker && (
                  <motion.div
                    initial={{ opacity: 0, height: 0 }}
                    animate={{ opacity: 1, height: "auto" }}
                    exit={{ opacity: 0, height: 0 }}
                    className={cn(
                      "w-full rounded-xl overflow-hidden flex flex-col shadow-sm border",
                      isDarkMode ? "bg-gray-800 border-gray-700" : "bg-white border-gray-200",
                    )}
                  >
                    <div
                      className={cn(
                        "p-2 border-b flex items-center justify-between",
                        isDarkMode ? "border-gray-700" : "border-gray-100",
                      )}
                    >
                      <span className="text-sm font-semibold">Nova enquete</span>
                      <button
                        type="button"
                        onClick={() => setShowPollPicker(false)}
                        className="p-1 rounded-full hover:bg-gray-100 dark:hover:bg-gray-700"
                        title="Fechar"
                      >
                        <X size={14} />
                      </button>
                    </div>
                    <div className="p-2 flex flex-col gap-2 max-h-44 overflow-y-auto custom-scrollbar">
                      <input
                        type="text"
                        value={pollQuestion}
                        onChange={(e) => setPollQuestion(e.target.value)}
                        maxLength={300}
                        placeholder="Pergunta da enquete"
                        className={cn(
                          "w-full rounded-lg border px-3 py-2 text-sm outline-none focus:border-emerald-500",
                          isDarkMode
                            ? "bg-gray-900 border-gray-700 text-white placeholder-gray-400"
                            : "bg-white border-gray-200 text-gray-900 placeholder-gray-500",
                        )}
                      />
                      {pollOptions.map((opt, i) => (
                        <div key={i} className="flex items-center gap-2">
                          <input
                            type="text"
                            value={opt}
                            onChange={(e) =>
                              setPollOptions((prev) =>
                                prev.map((p, j) => (j === i ? e.target.value : p)),
                              )
                            }
                            maxLength={120}
                            placeholder={`Opção ${i + 1}`}
                            className={cn(
                              "flex-1 rounded-lg border px-3 py-2 text-sm outline-none focus:border-emerald-500",
                              isDarkMode
                                ? "bg-gray-900 border-gray-700 text-white placeholder-gray-400"
                                : "bg-white border-gray-200 text-gray-900 placeholder-gray-500",
                            )}
                          />
                          {pollOptions.length > 2 && (
                            <button
                              type="button"
                              onClick={() =>
                                setPollOptions((prev) => prev.filter((_, j) => j !== i))
                              }
                              className="p-1.5 rounded-full text-gray-400 hover:text-red-500 hover:bg-gray-100 dark:hover:bg-gray-700"
                              title="Remover opção"
                            >
                              <X size={14} />
                            </button>
                          )}
                        </div>
                      ))}
                      {pollOptions.length < 6 && (
                        <button
                          type="button"
                          onClick={() => setPollOptions((prev) => [...prev, ""])}
                          className={cn(
                            "self-start text-xs px-2 py-1 rounded-md",
                            isDarkMode
                              ? "text-emerald-400 hover:bg-gray-700"
                              : "text-emerald-600 hover:bg-emerald-50",
                          )}
                        >
                          + Adicionar opção
                        </button>
                      )}
                    </div>
                    <div
                      className={cn(
                        "p-2 border-t flex items-center justify-between gap-2",
                        isDarkMode ? "border-gray-700" : "border-gray-100",
                      )}
                    >
                      <span className="text-[11px] text-gray-400">
                        {pollOptions.filter((o) => o.trim()).length}/6 opções
                      </span>
                      <div className="flex gap-2">
                        <button
                          type="button"
                          onClick={() => setShowPollPicker(false)}
                          className={cn(
                            "text-sm px-3 py-1.5 rounded-lg",
                            isDarkMode
                              ? "text-gray-300 hover:bg-gray-700"
                              : "text-gray-600 hover:bg-gray-100",
                          )}
                        >
                          Cancelar
                        </button>
                        <button
                          type="button"
                          onClick={handleSendPoll}
                          className="text-sm px-3 py-1.5 rounded-lg bg-emerald-500 text-white hover:bg-emerald-600"
                        >
                          Criar enquete
                        </button>
                      </div>
                    </div>
                  </motion.div>
                )}
              </AnimatePresence>
              <AnimatePresence>
                {showGifPicker && (
                  <motion.div
                    initial={{ opacity: 0, height: 0 }}
                    animate={{ opacity: 1, height: 200 }}
                    exit={{ opacity: 0, height: 0 }}
                    className={cn(
                      "w-full rounded-xl overflow-hidden flex flex-col shadow-sm border",
                      isDarkMode ? "bg-gray-800 border-gray-700" : "bg-white border-gray-200",
                    )}
                  >
                    <div
                      className={cn(
                        "p-2 border-b flex items-center gap-2",
                        isDarkMode ? "border-gray-700" : "border-gray-100",
                      )}
                    >
                      <Search
                        size={16}
                        className={isDarkMode ? "text-gray-400" : "text-gray-500"}
                      />
                      <input
                        type="text"
                        placeholder="Buscar GIFs..."
                        value={gifSearchQuery}
                        onChange={(e) => setGifSearchQuery(e.target.value)}
                        className={cn(
                          "flex-1 outline-none text-sm bg-transparent",
                          isDarkMode ? "text-white placeholder-gray-400" : "text-gray-800",
                        )}
                      />
                      <button
                        onClick={() => setShowGifPicker(false)}
                        className={
                          isDarkMode
                            ? "text-gray-400 hover:text-gray-300"
                            : "text-gray-500 hover:text-gray-700"
                        }
                      >
                        <X size={16} />
                      </button>
                    </div>
                    <div className="flex-1 overflow-y-auto p-2 grid grid-cols-4 gap-2 custom-scrollbar">
                      {isLoadingGifs ? (
                        <div className="col-span-4 flex justify-center items-center h-full">
                          <div className="w-6 h-6 border-2 border-emerald-500 border-t-transparent rounded-full animate-spin" />
                        </div>
                      ) : gifError ? (
                        <div className="col-span-4 flex justify-center items-center h-full text-xs text-gray-500">
                          {gifError}
                        </div>
                      ) : gifs.length === 0 ? (
                        <div className="col-span-4 flex justify-center items-center h-full text-xs text-gray-500">
                          Nenhum GIF encontrado.
                        </div>
                      ) : (
                        gifs.map((gif) => (
                          <img
                            key={gif.url}
                            src={gif.thumb}
                            alt={gif.title}
                            title={gif.title}
                            loading="lazy"
                            className="w-full h-20 object-cover rounded cursor-pointer hover:opacity-80 transition-opacity"
                            onClick={() => handleSendGif(gif.url)}
                          />
                        ))
                      )}
                    </div>
                  </motion.div>
                )}
              </AnimatePresence>

              {attachments.length > 0 && (
                <div className="flex flex-col gap-1 pb-2">
                  <div className="flex justify-between items-center px-1">
                    <span className="text-xs text-gray-500 font-medium">
                      {attachments.length} anexo
                      {attachments.length > 1 ? "s" : ""}
                      {attachments.some((a) => a.kind !== "doc") &&
                        " · o texto digitado vira legenda"}
                    </span>
                    <button
                      onClick={clearAttachments}
                      className="text-xs text-red-500 hover:text-red-600 hover:bg-red-50 px-2 py-0.5 rounded transition-colors"
                    >
                      Limpar Tudo
                    </button>
                  </div>
                  <div className="flex gap-2 overflow-x-auto">
                    {attachments.map((att) => (
                      <div key={att.id} className="relative w-24 h-24 flex-shrink-0 group">
                        {att.kind === "doc" ? (
                          <div className="w-full h-full flex flex-col items-center justify-center gap-1 rounded-lg border border-gray-200 bg-gray-50 dark:bg-gray-700 dark:border-gray-600 p-2">
                            <FileText size={22} className="text-orange-500" />
                            <span className="text-[9px] leading-tight text-center text-gray-600 dark:text-gray-300 break-all line-clamp-2">
                              {att.file.name}
                            </span>
                          </div>
                        ) : att.file.type.startsWith("video/") ? (
                          <video
                            src={att.preview}
                            className="w-full h-full object-cover rounded-lg border border-gray-200"
                          />
                        ) : (
                          <img
                            src={att.preview}
                            className="w-full h-full object-cover rounded-lg border border-gray-200"
                          />
                        )}
                        <button
                          onClick={() => removeAttachment(att.id)}
                          className="absolute -top-1 -right-1 bg-red-500 text-white rounded-full p-0.5 shadow-md opacity-0 group-hover:opacity-100 transition-opacity"
                        >
                          <X size={12} />
                        </button>
                        {att.progress < 100 && !att.error && (
                          <div className="absolute inset-0 bg-black/40 flex items-center justify-center rounded-lg">
                            <div className="w-8 h-8 rounded-full border-2 border-white/30 border-t-white animate-spin" />
                            <span className="absolute text-[8px] text-white font-bold">
                              {att.progress}%
                            </span>
                          </div>
                        )}
                        {att.error && (
                          <div className="absolute inset-0 bg-red-500/50 flex items-center justify-center rounded-lg">
                            <AlertCircle size={16} className="text-white" />
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {replyingTo && (
                <div className="flex items-center justify-between bg-gray-50 p-2 rounded-lg mb-2 border-l-4 border-emerald-500">
                  <div className="flex-1 min-w-0">
                    <div className="text-xs font-semibold text-emerald-600">
                      Respondendo a {replyingTo.sender}
                    </div>
                    <div className="text-xs text-gray-500 truncate">
                      {messagePreviewText(replyingTo)}
                    </div>
                  </div>
                  <button
                    onClick={() => setReplyingTo(null)}
                    className="p-1 hover:bg-gray-200 rounded-full text-gray-500"
                  >
                    <X size={14} />
                  </button>
                </div>
              )}

              {/* Caixa branca no claro; no escuro precisa escurecer também —
                  senão o texto branco do textarea fica invisível (branco em
                  branco) e o usuário não vê o que está digitando. */}
              <div className="bg-white dark:bg-gray-700 rounded-xl px-3 py-2 relative shadow-sm border border-gray-200 dark:border-gray-600 focus-within:border-emerald-500 focus-within:ring-1 focus-within:ring-emerald-500 transition-all">
                <div className="flex justify-between items-center mb-1 border-b border-gray-100 dark:border-gray-600 pb-1">
                  <div className="flex gap-2">
                    <button
                      onClick={() => handleFormatText("bold")}
                      className="p-1 hover:bg-gray-100 dark:hover:bg-gray-600 rounded text-gray-500 dark:text-gray-300 hover:text-gray-700 dark:hover:text-white text-xs font-bold"
                      title="Negrito"
                    >
                      B
                    </button>
                    <button
                      onClick={() => handleFormatText("italic")}
                      className="p-1 hover:bg-gray-100 dark:hover:bg-gray-600 rounded text-gray-500 dark:text-gray-300 hover:text-gray-700 dark:hover:text-white text-xs italic"
                      title="Itálico"
                    >
                      I
                    </button>
                  </div>
                  {sendEphemeral && (
                    <span className="text-[11px] font-medium text-amber-500">
                      ⏱ efêmera · apaga em 24h
                    </span>
                  )}
                  <span
                    className={cn(
                      "text-xs",
                      input.length > MAX_CHAR_COUNT
                        ? "text-red-500 font-bold"
                        : "text-gray-400 dark:text-gray-300",
                    )}
                  >
                    {input.length}/{MAX_CHAR_COUNT}
                  </span>
                </div>
                <textarea
                  ref={textareaRef}
                  value={input}
                  onChange={(e) => {
                    if (e.target.value.length <= MAX_CHAR_COUNT) {
                      const value = e.target.value;
                      setInput(value);
                      onTyping(true);

                      if (typingTimeoutRef.current) {
                        clearTimeout(typingTimeoutRef.current);
                      }

                      typingTimeoutRef.current = setTimeout(() => {
                        onTyping(false);
                      }, 2000);

                      // "@": abre o seletor de membros do grupo (só em grupos).
                      const mentionMatch = value.match(/(?:^|\s)@([A-Za-z0-9_]*)$/);
                      if (chat?.type === "group" && mentionMatch) {
                        setMentionQuery(mentionMatch[1]);
                        if (mentionMembers.length === 0) {
                          apiFetch(`/api/groups/${encodeURIComponent(chat.id)}/members`)
                            .then((r) => (r.ok ? r.json() : []))
                            .then((data) =>
                              setMentionMembers(
                                Array.isArray(data)
                                  ? data.map((m: any) => ({
                                      username: m.username,
                                      avatar: m.avatar || undefined,
                                    }))
                                  : [],
                              ),
                            )
                            .catch(() => {});
                        }
                      } else {
                        setMentionQuery(null);
                      }
                    }
                  }}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && !e.shiftKey) {
                      e.preventDefault();
                      // "/" com sugestões de resposta rápida: Enter aplica a 1ª.
                      if (quickMatches.length > 0) {
                        applyQuickReply(quickMatches[0].text);
                        return;
                      }
                      // Com o seletor de menção aberto, Enter escolhe o 1º item.
                      const filtered = mentionMembers.filter((m) =>
                        m.username.toLowerCase().includes((mentionQuery || "").toLowerCase()),
                      );
                      if (mentionQuery !== null && filtered.length > 0) {
                        applyMention(filtered[0].username);
                        return;
                      }
                      handleSend();
                    }
                    if (e.key === "Escape") setMentionQuery(null);
                  }}
                  placeholder="Digite uma mensagem"
                  className={cn(
                    "w-full outline-none text-base resize-none max-h-32 bg-transparent",
                    isDarkMode
                      ? "text-white placeholder-gray-300"
                      : "text-gray-900 placeholder-gray-500",
                  )}
                  rows={1}
                  style={{ minHeight: "24px" }}
                  onInput={(e) => {
                    const target = e.target as HTMLTextAreaElement;
                    target.style.height = "auto";
                    target.style.height = `${Math.min(target.scrollHeight, 128)}px`;
                  }}
                />
                {mentionQuery !== null && chat?.type === "group" && (
                  <div
                    className={cn(
                      "absolute bottom-full left-0 mb-2 w-64 max-h-48 overflow-y-auto custom-scrollbar rounded-xl shadow-xl border z-50",
                      isDarkMode ? "bg-gray-800 border-gray-700" : "bg-white border-gray-200",
                    )}
                  >
                    {mentionMembers
                      .filter((m) => m.username.toLowerCase().includes(mentionQuery.toLowerCase()))
                      .slice(0, 8)
                      .map((m) => (
                        <button
                          key={m.username}
                          type="button"
                          className="w-full flex items-center gap-2 px-3 py-2 text-left text-sm hover:bg-emerald-50 dark:hover:bg-gray-700"
                          onClick={() => applyMention(m.username)}
                        >
                          <img
                            src={
                              m.avatar ||
                              `https://picsum.photos/seed/${encodeURIComponent(m.username)}/40/40`
                            }
                            alt=""
                            className="w-6 h-6 rounded-full object-cover"
                            referrerPolicy="no-referrer"
                          />
                          <span className="font-medium text-gray-800 dark:text-gray-100">
                            @{m.username}
                          </span>
                        </button>
                      ))}
                    {mentionMembers.filter((m) =>
                      m.username.toLowerCase().includes(mentionQuery.toLowerCase()),
                    ).length === 0 && (
                      <div className="px-3 py-2 text-xs text-gray-400">Nenhum membro</div>
                    )}
                  </div>
                )}
                {quickMatches.length > 0 && (
                  <div
                    className={cn(
                      "absolute bottom-full left-0 mb-2 w-72 max-h-48 overflow-y-auto custom-scrollbar rounded-xl shadow-xl border z-50",
                      isDarkMode ? "bg-gray-800 border-gray-700" : "bg-white border-gray-200",
                    )}
                  >
                    <div
                      className={cn(
                        "px-3 py-1.5 text-[11px] uppercase tracking-wide border-b",
                        isDarkMode
                          ? "text-gray-400 border-gray-700"
                          : "text-gray-400 border-gray-100",
                      )}
                    >
                      Respostas rápidas
                    </div>
                    {quickMatches.slice(0, 8).map((q) => (
                      <button
                        key={q.id}
                        type="button"
                        className="w-full text-left px-3 py-2 text-sm hover:bg-emerald-50 dark:hover:bg-gray-700"
                        onClick={() => applyQuickReply(q.text)}
                      >
                        <span
                          className={cn(
                            "font-mono font-semibold",
                            isDarkMode ? "text-emerald-400" : "text-emerald-600",
                          )}
                        >
                          {q.shortcut}
                        </span>
                        <span
                          className={cn("ml-2", isDarkMode ? "text-gray-300" : "text-gray-600")}
                        >
                          {q.text.length > 48 ? `${q.text.slice(0, 48)}…` : q.text}
                        </span>
                      </button>
                    ))}
                  </div>
                )}
                {isUploading && (
                  <div className="absolute inset-0 bg-white/80 flex items-center justify-center rounded-xl">
                    <div className="w-4 h-4 border-2 border-emerald-500 border-t-transparent rounded-full animate-spin" />
                  </div>
                )}
              </div>
            </div>

            {input.trim() || attachments.length > 0 ? (
              <button
                onClick={handleSend}
                disabled={attachments.some((a) => a.progress < 100 && !a.error)}
                className="bg-emerald-500 text-white p-2 rounded-full hover:bg-emerald-600 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
              >
                <Send size={20} />
              </button>
            ) : isRecording ? (
              <button
                onClick={stopRecording}
                className="bg-red-500 text-white p-2 rounded-full hover:bg-red-600 transition-colors animate-pulse"
              >
                <Square size={20} />
              </button>
            ) : (
              <div className="flex gap-2">
                <button
                  onClick={startVideoRecording}
                  className={cn(
                    "p-2 rounded-full transition-colors",
                    isDarkMode
                      ? "bg-gray-700 text-gray-300 hover:bg-gray-600"
                      : "bg-gray-200 text-gray-600 hover:bg-gray-300",
                  )}
                  title="Gravar vídeo"
                >
                  <Camera size={24} />
                </button>
                <button
                  onClick={isGeminiChat ? toggleLiveChat : startRecording}
                  className={cn(
                    "p-2 rounded-full transition-all duration-300",
                    isLiveActive
                      ? "bg-red-500 text-white animate-pulse"
                      : isDarkMode
                        ? "bg-gray-700 text-gray-300 hover:bg-gray-600"
                        : "bg-gray-200 text-gray-600 hover:bg-gray-300",
                  )}
                >
                  <Mic size={24} />
                </button>
              </div>
            )}
          </>
        )}
      </div>

      {/* Gerenciador de respostas rápidas (Fase 6) */}
      <AnimatePresence>
        {showQuickMgr && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4"
            onClick={() => setShowQuickMgr(false)}
          >
            <motion.div
              initial={{ scale: 0.95, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={{ scale: 0.95, opacity: 0 }}
              onClick={(e) => e.stopPropagation()}
              className={cn(
                "w-full max-w-md rounded-xl shadow-xl border max-h-[85vh] flex flex-col",
                isDarkMode
                  ? "bg-gray-800 border-gray-700 text-gray-100"
                  : "bg-white border-gray-200 text-gray-900",
              )}
            >
              <div
                className={cn(
                  "flex items-center justify-between px-4 py-3 border-b",
                  isDarkMode ? "border-gray-700" : "border-gray-100",
                )}
              >
                <h3 className="font-semibold">Respostas rápidas</h3>
                <button
                  onClick={() => setShowQuickMgr(false)}
                  className="p-1 rounded-full hover:bg-gray-100 dark:hover:bg-gray-700"
                >
                  <X size={18} />
                </button>
              </div>

              <div className="p-4 flex flex-col gap-2 border-b dark:border-gray-700 border-gray-100">
                <input
                  type="text"
                  value={qrShortcut}
                  onChange={(e) => setQrShortcut(e.target.value)}
                  placeholder="Atalho (ex.: /obrigado)"
                  maxLength={40}
                  className={cn(
                    "rounded-lg border px-3 py-2 text-sm outline-none focus:border-emerald-500",
                    isDarkMode
                      ? "bg-gray-900 border-gray-700 text-white placeholder-gray-400"
                      : "bg-white border-gray-200 text-gray-900 placeholder-gray-500",
                  )}
                />
                <textarea
                  value={qrText}
                  onChange={(e) => setQrText(e.target.value)}
                  placeholder="Texto da resposta"
                  maxLength={2000}
                  rows={3}
                  className={cn(
                    "rounded-lg border px-3 py-2 text-sm outline-none resize-none focus:border-emerald-500",
                    isDarkMode
                      ? "bg-gray-900 border-gray-700 text-white placeholder-gray-400"
                      : "bg-white border-gray-200 text-gray-900 placeholder-gray-500",
                  )}
                />
                {qrError && <p className="text-xs text-red-500">{qrError}</p>}
                <button
                  onClick={saveQuickReply}
                  className="self-start text-sm px-3 py-1.5 rounded-lg bg-emerald-500 text-white hover:bg-emerald-600"
                >
                  Salvar atalho
                </button>
              </div>

              <div className="p-4 overflow-y-auto custom-scrollbar flex flex-col gap-2">
                {quickReplies.length === 0 ? (
                  <p className="text-sm text-gray-400">
                    Nenhuma resposta rápida. Digite <span className="font-mono">/</span> no campo
                    para usar.
                  </p>
                ) : (
                  quickReplies.map((q) => (
                    <div
                      key={q.id}
                      className={cn(
                        "flex items-start justify-between gap-2 rounded-lg border px-3 py-2",
                        isDarkMode ? "border-gray-700" : "border-gray-100",
                      )}
                    >
                      <div className="min-w-0">
                        <span
                          className={cn(
                            "font-mono text-sm font-semibold",
                            isDarkMode ? "text-emerald-400" : "text-emerald-600",
                          )}
                        >
                          {q.shortcut}
                        </span>
                        <p className="text-sm break-words opacity-80">{q.text}</p>
                      </div>
                      <button
                        onClick={() => deleteQuickReply(q.id)}
                        className="p-1.5 rounded-full text-gray-400 hover:text-red-500 hover:bg-gray-100 dark:hover:bg-gray-700 shrink-0"
                        title="Excluir"
                      >
                        <Trash2 size={14} />
                      </button>
                    </div>
                  ))
                )}
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Live API Overlay */}
      <AnimatePresence>
        {isLiveActive && (
          <motion.div
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 20 }}
            className="absolute bottom-20 left-1/2 -translate-x-1/2 bg-white shadow-xl rounded-2xl p-4 flex items-center gap-4 border border-emerald-100 z-20"
          >
            <div className="w-3 h-3 bg-red-500 rounded-full animate-ping" />
            <span className="text-sm font-medium text-gray-700">Gemini Live Ativo...</span>
            <button
              onClick={stopLiveChat}
              className="text-xs bg-gray-100 px-3 py-1 rounded-full hover:bg-gray-200"
            >
              Parar
            </button>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Contact Info Modal */}
      <AnimatePresence>
        {isContactInfoOpen && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-[120] bg-black/50 flex items-center justify-center p-4"
          >
            <div className="bg-white rounded-2xl shadow-2xl w-full max-w-sm overflow-hidden">
              <div className="p-4 border-b border-gray-100 flex justify-between items-center bg-gray-50">
                <h3 className="font-semibold text-gray-800">Dados do contato</h3>
                <button
                  onClick={() => setIsContactInfoOpen(false)}
                  className="text-gray-500 hover:text-gray-700"
                >
                  <X size={20} />
                </button>
              </div>
              <div className="p-4 flex flex-col items-center gap-3">
                <div className="w-24 h-24 rounded-full overflow-hidden bg-gray-200">
                  {contactInfo?.avatar ? (
                    <img src={contactInfo.avatar} className="w-full h-full object-cover" />
                  ) : (
                    <User size={36} className="m-5 text-gray-400" />
                  )}
                </div>
                <div className="text-center">
                  <div className="font-semibold text-gray-800">{chat?.name}</div>
                  <div className="text-xs text-gray-500 mt-1">
                    {chat?.isOnline
                      ? "Online"
                      : contactInfo?.lastSeen
                        ? `Visto por último ${formatSP(new Date(contactInfo.lastSeen), "d 'de' MMM 'às' HH:mm")}`
                        : "Offline"}
                  </div>
                </div>
              </div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
};

// Status Viewer Component
const StatusViewer = ({
  statuses,
  onClose,
  currentUser,
  onViewed,
}: {
  statuses: any[] | null;
  onClose: () => void;
  currentUser: any;
  /** Avisa o App que um status foi visto para o anel da lista mudar na hora. */
  onViewed?: (statusId: number) => void;
}) => {
  const [currentIndex, setCurrentIndex] = useState(0);
  const [progress, setProgress] = useState(0);
  const [localStatuses, setLocalStatuses] = useState<any[] | null>(statuses);
  const [showViewers, setShowViewers] = useState(false);
  const [viewers, setViewers] = useState<any[]>([]);
  const timerRef = useRef<any>(null);
  const progressRef = useRef<any>(null);
  const onCloseRef = useRef(onClose);
  const onViewedRef = useRef(onViewed);
  const localStatusesRef = useRef(localStatuses);
  const wasEmptyRef = useRef(true);

  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  useEffect(() => {
    onViewedRef.current = onViewed;
  }, [onViewed]);

  useEffect(() => {
    localStatusesRef.current = localStatuses;
  }, [localStatuses]);

  // Sync with the parent list without resetting the current status when only
  // view counts or deletions change (deletions must not restart the story).
  useEffect(() => {
    if (!statuses || statuses.length === 0) {
      setLocalStatuses(statuses);
      return;
    }

    setLocalStatuses((prev) => {
      if (!prev || prev.length === 0) return statuses;

      const incoming = new Map(statuses.map((s: any) => [s.id, s]));
      const merged = prev
        .filter((s: any) => incoming.has(s.id))
        .map((s: any) => ({ ...s, ...incoming.get(s.id) }));
      statuses.forEach((s: any) => {
        if (!merged.some((m: any) => m.id === s.id)) merged.push(s);
      });
      return merged;
    });
  }, [statuses]);

  // Reset to the first status only when a new viewing session starts.
  useEffect(() => {
    if (localStatuses && localStatuses.length > 0) {
      if (wasEmptyRef.current) {
        setCurrentIndex(0);
        setProgress(0);
        wasEmptyRef.current = false;
      }
    } else {
      wasEmptyRef.current = true;
    }
  }, [localStatuses]);

  // Keep the index valid and close the viewer when everything was deleted.
  useEffect(() => {
    if (!localStatuses) return;
    if (localStatuses.length === 0) {
      onCloseRef.current();
      return;
    }
    if (currentIndex > localStatuses.length - 1) {
      setCurrentIndex(localStatuses.length - 1);
    }
  }, [localStatuses, currentIndex]);

  // Register the view once per status.
  useEffect(() => {
    const status = localStatuses?.[currentIndex];
    if (!status || !currentUser) return;
    if (status.username === currentUser.username) return;
    if (status.viewedByViewer) return;

    let cancelled = false;
    apiFetch("/api/status/view", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ statusId: status.id }),
    })
      .then((res) => res.json())
      .then((data) => {
        if (cancelled) return;
        setLocalStatuses((prev) =>
          prev
            ? prev.map((s) =>
                s.id === status.id
                  ? {
                      ...s,
                      viewCount: data.viewCount ?? (s.viewCount || 0) + 1,
                      viewedByViewer: true,
                    }
                  : s,
              )
            : prev,
        );
        // Propaga para a lista lateral: sem isso o anel verde do usuário
        // continuava aceso mesmo depois de assistir (só o fetch inicial do
        // GET /api/status trazia viewedByViewer).
        onViewedRef.current?.(status.id);
      })
      .catch(() => {});

    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [localStatuses?.[currentIndex]?.id, currentIndex, currentUser?.username]);

  // Story timer. Depends only on the current status id so updating view counts
  // or appending statuses does not restart the progress bar.
  useEffect(() => {
    const status = localStatuses?.[currentIndex];
    if (!status) return;

    setProgress(0);

    const duration = status.type === "video" ? 15000 : 5000;
    const intervalTime = 50;
    const step = (intervalTime / duration) * 100;

    progressRef.current = setInterval(() => {
      setProgress((p) => Math.min(100, p + step));
    }, intervalTime);

    timerRef.current = setTimeout(() => {
      const total = localStatusesRef.current?.length || 0;
      if (currentIndex < total - 1) {
        setCurrentIndex(currentIndex + 1);
      } else {
        onCloseRef.current();
      }
    }, duration + 60);

    return () => {
      if (progressRef.current) clearInterval(progressRef.current);
      if (timerRef.current) clearTimeout(timerRef.current);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentIndex, localStatuses?.[currentIndex]?.id]);

  if (!localStatuses || localStatuses.length === 0) return null;

  // A status can be removed by another tab while it is being viewed; fall back
  // to the last available status instead of crashing before the clamp effect.
  const currentStatus = localStatuses[currentIndex] || localStatuses[localStatuses.length - 1];
  if (!currentStatus) return null;

  const handleDeleteStatus = async () => {
    if (!currentStatus) return;
    if (!window.confirm("Apagar este status?")) return;

    try {
      const res = await apiFetch(`/api/status/${currentStatus.id}`, { method: "DELETE" });
      if (!res.ok) return;

      const next = (localStatuses || []).filter((s) => s.id !== currentStatus.id);
      setLocalStatuses(next);
      if (next.length === 0) {
        onCloseRef.current();
        return;
      }
      setCurrentIndex((idx) => Math.min(idx, next.length - 1));
      setProgress(0);
    } catch (err) {
      console.error("Failed to delete status", err);
    }
  };

  return (
    <div className="fixed inset-0 bg-black z-50 flex flex-col">
      <div className="absolute top-0 left-0 w-full p-4 z-20 flex flex-col gap-4 bg-gradient-to-b from-black/60 via-black/30 to-transparent">
        <div className="flex gap-1 w-full px-1">
          {localStatuses.map((_, idx) => (
            <div
              key={idx}
              className="flex-1 h-1 bg-gray-500/50 rounded-full overflow-hidden backdrop-blur-sm"
            >
              <motion.div
                className="h-full bg-white shadow-[0_0_5px_rgba(255,255,255,0.8)]"
                initial={{ width: idx < currentIndex ? "100%" : "0%" }}
                animate={{
                  width: idx < currentIndex ? "100%" : idx === currentIndex ? `${progress}%` : "0%",
                }}
                transition={{ duration: 0.1, ease: "linear" }}
              />
            </div>
          ))}
        </div>
        <div className="flex justify-between items-center text-white">
          <div className="flex items-center gap-3">
            <button
              onClick={() => {
                if (progressRef.current) clearInterval(progressRef.current);
                if (timerRef.current) clearTimeout(timerRef.current);
                onClose();
              }}
            >
              <ArrowLeft size={24} />
            </button>
            <div className="w-10 h-10 rounded-full overflow-hidden">
              <img
                src={
                  currentStatus.avatar ||
                  `https://picsum.photos/seed/${currentStatus.username}/100/100`
                }
                className="w-full h-full object-cover"
                referrerPolicy="no-referrer"
              />
            </div>
            <div>
              <p className="font-semibold">{currentStatus.username}</p>
              <p className="text-xs opacity-75">
                {formatSP(new Date(currentStatus.createdAt), "HH:mm")}
              </p>
            </div>
          </div>
          <div className="flex items-center gap-3">
            {currentStatus.username === currentUser?.username && (
              <>
                <button
                  onClick={() => {
                    setShowViewers(true);
                    apiFetch(`/api/status/viewers/${currentStatus.id}`)
                      .then((res) => res.json())
                      .then((data) => setViewers(data));
                  }}
                  className="text-xs bg-white/10 rounded-full px-3 py-1 border border-white/20 hover:bg-white/20"
                >
                  {currentStatus.viewCount || 0} visualizações
                </button>
                <button
                  onClick={handleDeleteStatus}
                  className="p-2 rounded-full bg-white/10 border border-white/20 hover:bg-red-500/80 transition-colors"
                  title="Apagar status"
                >
                  <Trash2 size={16} />
                </button>
              </>
            )}
          </div>
        </div>
      </div>

      <div className="flex-1 flex items-center justify-center relative overflow-hidden bg-black">
        {/* Navegação: toque à esquerda volta, à direita avança (estilo stories). */}
        <button
          aria-label="Status anterior"
          className="absolute left-0 top-0 h-full w-1/3 z-10 cursor-default"
          onClick={() => {
            if (currentIndex > 0) {
              if (progressRef.current) clearInterval(progressRef.current);
              if (timerRef.current) clearTimeout(timerRef.current);
              setCurrentIndex(currentIndex - 1);
            }
          }}
        />
        <button
          aria-label="Próximo status"
          className="absolute right-0 top-0 h-full w-2/3 z-10 cursor-default"
          onClick={() => {
            if (progressRef.current) clearInterval(progressRef.current);
            if (timerRef.current) clearTimeout(timerRef.current);
            if (currentIndex < localStatuses.length - 1) {
              setCurrentIndex(currentIndex + 1);
            } else {
              onCloseRef.current();
            }
          }}
        />
        <AnimatePresence mode="wait">
          <motion.div
            key={currentIndex}
            initial={{ opacity: 0, scale: 0.95 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0, scale: 1.05 }}
            transition={{ duration: 0.3, ease: "easeInOut" }}
            className="absolute inset-0 flex items-center justify-center"
          >
            {currentStatus.type === "video" ? (
              <video
                src={currentStatus.mediaUrl}
                className="max-h-full max-w-full object-contain"
                autoPlay
                playsInline
                muted={false}
              />
            ) : currentStatus.type === "text" ? (
              <div className="w-full h-full flex items-center justify-center bg-gradient-to-br from-emerald-600 via-teal-700 to-cyan-800 p-8">
                <p className="text-white text-2xl md:text-3xl text-center break-words whitespace-pre-wrap max-w-2xl">
                  {currentStatus.caption}
                </p>
              </div>
            ) : (
              <img
                src={currentStatus.mediaUrl}
                className="max-h-full max-w-full object-contain"
                referrerPolicy="no-referrer"
              />
            )}
            {currentStatus.caption && currentStatus.type !== "text" && (
              <div className="absolute bottom-12 left-0 w-full text-center px-4 z-20">
                <span className="bg-black/60 text-white px-5 py-2.5 rounded-xl text-sm inline-block backdrop-blur-md shadow-lg border border-white/10">
                  {currentStatus.caption}
                </span>
              </div>
            )}
          </motion.div>
        </AnimatePresence>
      </div>
      {showViewers && (
        <div className="absolute inset-0 bg-black/60 flex items-center justify-center z-50">
          <div className="bg-white rounded-2xl w-full max-w-sm overflow-hidden shadow-2xl">
            <div className="p-4 border-b border-gray-100 flex justify-between items-center bg-gray-50">
              <h3 className="font-semibold text-gray-800">
                Visualizações ({currentStatus.viewCount || 0})
              </h3>
              <button
                onClick={() => setShowViewers(false)}
                className="text-gray-500 hover:text-gray-700"
              >
                <X size={20} />
              </button>
            </div>
            <div className="max-h-72 overflow-y-auto p-2">
              {viewers.length === 0 ? (
                <div className="text-sm text-gray-500 text-center p-6">Ninguém viu ainda</div>
              ) : (
                viewers.map((v) => (
                  <div key={v.username + v.viewedAt} className="flex items-center gap-3 p-2">
                    <div className="w-8 h-8 rounded-full overflow-hidden bg-gray-200">
                      {v.avatar ? (
                        <img src={v.avatar} className="w-full h-full object-cover" />
                      ) : (
                        <User size={14} className="m-2 text-gray-500" />
                      )}
                    </div>
                    <div className="flex-1">
                      <div className="text-sm font-medium text-gray-700">{v.username}</div>
                      <div className="text-xs text-gray-500">
                        {formatSP(new Date(v.viewedAt), "dd/MM HH:mm")}
                      </div>
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

// Create Group Modal
const CreateGroupModal = ({
  isOpen,
  onClose,
  currentUser,
  onGroupCreated,
}: {
  isOpen: boolean;
  onClose: () => void;
  currentUser: any;
  onGroupCreated: (group: Chat) => void;
}) => {
  const [name, setName] = useState("");
  const [users, setUsers] = useState<any[]>([]);
  const [selectedUsers, setSelectedUsers] = useState<string[]>([]);
  const [isLoading, setIsLoading] = useState(false);

  useEffect(() => {
    if (isOpen) {
      apiFetch("/api/users")
        .then((res) => res.json())
        .then((data) => {
          setUsers(data.filter((u: any) => u.username !== currentUser.username));
        });
    }
  }, [isOpen, currentUser]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim() || selectedUsers.length === 0) return;

    setIsLoading(true);
    const members = [...selectedUsers, currentUser.username];
    try {
      const res = await apiFetch("/api/groups", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name, members }),
      });

      if (res.ok) {
        const data = await res.json();
        onGroupCreated(data.group);
        onClose();
        setName("");
        setSelectedUsers([]);
      }
    } catch (err) {
      console.error("Failed to create group", err);
    } finally {
      setIsLoading(false);
    }
  };

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4">
      <div className="bg-white rounded-2xl w-full max-w-md overflow-hidden shadow-2xl">
        <div className="p-4 border-b border-gray-100 flex justify-between items-center bg-gray-50">
          <h2 className="font-bold text-gray-800">Criar Novo Grupo</h2>
          <button onClick={onClose} className="text-gray-500 hover:text-gray-700">
            <X size={20} />
          </button>
        </div>
        <form onSubmit={handleSubmit} className="p-4 space-y-4">
          <div>
            <label className="block text-sm font-semibold text-gray-700 mb-1.5">
              Nome do Grupo
            </label>
            <input
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="w-full border border-gray-200 rounded-xl px-4 py-2 focus:outline-none focus:border-emerald-500 focus:ring-2 focus:ring-emerald-200 transition-all bg-gray-50 focus:bg-white"
              placeholder="Digite o nome do grupo"
              required
            />
          </div>
          <div>
            <label className="block text-sm font-semibold text-gray-700 mb-1.5">
              Selecionar Membros
            </label>
            <div className="max-h-48 overflow-y-auto border border-gray-200 rounded-xl bg-gray-50 p-2 space-y-1 custom-scrollbar">
              {users.length === 0 ? (
                <p className="text-sm text-gray-500 text-center py-4">Nenhum contato disponível</p>
              ) : (
                users.map((u) => (
                  <label
                    key={u.username}
                    className="flex items-center gap-3 p-2 hover:bg-white rounded-lg cursor-pointer transition-colors"
                  >
                    <input
                      type="checkbox"
                      className="w-4 h-4 text-emerald-500 rounded border-gray-300 focus:ring-emerald-500"
                      checked={selectedUsers.includes(u.username)}
                      onChange={(e) => {
                        if (e.target.checked) {
                          setSelectedUsers((prev) => [...prev, u.username]);
                        } else {
                          setSelectedUsers((prev) => prev.filter((id) => id !== u.username));
                        }
                      }}
                    />
                    <div className="w-8 h-8 rounded-full bg-gray-200 overflow-hidden">
                      {u.avatar ? (
                        <img src={u.avatar} className="w-full h-full object-cover" />
                      ) : (
                        <User size={16} className="m-2 text-gray-500" />
                      )}
                    </div>
                    <span className="text-sm font-medium text-gray-700">{u.username}</span>
                  </label>
                ))
              )}
            </div>
          </div>
          <div className="pt-2">
            <button
              type="submit"
              disabled={isLoading || !name.trim() || selectedUsers.length === 0}
              className="w-full bg-emerald-500 text-white py-2.5 rounded-xl font-bold hover:bg-emerald-600 active:scale-[0.98] transition-all shadow-md shadow-emerald-200 disabled:opacity-50 disabled:cursor-not-allowed"
            >
              {isLoading ? "Criando..." : "Criar Grupo"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};

// Group management modal: member list, adding/removing people, renaming,
// transferring the admin role and leaving the group.
const GroupInfoModal = ({
  isOpen,
  onClose,
  chat,
  currentUser,
  onGroupUpdated,
  onGroupRemoved,
}: {
  isOpen: boolean;
  onClose: () => void;
  chat: Chat | null;
  currentUser: any;
  onGroupUpdated: (chatId: string, patch: Partial<Chat>) => void;
  onGroupRemoved: (chatId: string) => void;
}) => {
  const chatId = chat?.type === "group" ? chat.id : null;
  const [members, setMembers] = useState<GroupMember[]>([]);
  const [name, setName] = useState("");
  const [isAdmin, setIsAdmin] = useState(false);
  const [error, setError] = useState("");
  const [isRenaming, setIsRenaming] = useState(false);
  const [showAddMembers, setShowAddMembers] = useState(false);
  const [allUsers, setAllUsers] = useState<any[]>([]);
  const [userQuery, setUserQuery] = useState("");
  const [busy, setBusy] = useState(false);
  // Fase 3: descrição, convite, "só admins enviam" e foto do grupo.
  const [about, setAbout] = useState("");
  const [adminsOnlySend, setAdminsOnlySend] = useState(false);
  const [inviteCode, setInviteCode] = useState("");
  const [copied, setCopied] = useState(false);
  const [isEditingAbout, setIsEditingAbout] = useState(false);
  const [aboutDraft, setAboutDraft] = useState("");
  const avatarInputRef = useRef<HTMLInputElement>(null);

  const applyMembers = (next: GroupMember[], chatId: string) => {
    setMembers(next);
    onGroupUpdated(chatId, {
      memberCount: next.length,
      isAdmin: next.find((m) => m.username === currentUser?.username)?.isAdmin ?? false,
    });
  };

  useEffect(() => {
    if (!isOpen || !chatId) return;
    setError("");
    setIsRenaming(false);
    setShowAddMembers(false);
    setUserQuery("");
    setName(chat?.name || "");
    setAbout(chat?.about || "");
    setAdminsOnlySend(!!chat?.adminsOnlySend);
    setInviteCode(chat?.inviteCode || "");
    setIsEditingAbout(false);
    setCopied(false);
    apiFetch(`/api/groups/${encodeURIComponent(chatId)}/members`)
      .then((res) => res.json())
      .then((data) => {
        if (data.error) {
          setError(data.error);
          return;
        }
        setMembers(data.members || []);
        setName(data.name || chat?.name || "");
        setIsAdmin(!!data.isAdmin);
        setAbout(data.about || "");
        setAdminsOnlySend(!!data.adminsOnlySend);
        setInviteCode(data.inviteCode || "");
      })
      .catch(() => setError("Não foi possível carregar os dados do grupo"));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, chatId]);

  useEffect(() => {
    if (!isOpen || !showAddMembers) return;
    apiFetch("/api/users")
      .then((res) => res.json())
      .then((data) => setAllUsers(Array.isArray(data) ? data : []))
      .catch(() => setAllUsers([]));
  }, [isOpen, showAddMembers]);

  const call = async (url: string, method: string, body?: any) => {
    const res = await apiFetch(url, {
      method,
      headers: { "Content-Type": "application/json" },
      body: body ? JSON.stringify(body) : undefined,
    });
    const data = await res.json().catch(() => ({}) as any);
    if (!res.ok) throw new Error(data.error || "Falha na operação");
    return data;
  };

  const run = async (action: () => Promise<void>) => {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      await action();
    } catch (err: any) {
      setError(err?.message || "Falha na operação");
    } finally {
      setBusy(false);
    }
  };

  const handleAdd = (username: string) =>
    run(async () => {
      if (!chatId) return;
      const data = await call(`/api/groups/${encodeURIComponent(chatId)}/members`, "POST", {
        username,
      });
      applyMembers(data.members, chatId);
      setUserQuery("");
    });

  const handleRemove = (username: string) =>
    run(async () => {
      if (!chatId) return;
      const data = await call(
        `/api/groups/${encodeURIComponent(chatId)}/members/${encodeURIComponent(username)}`,
        "DELETE",
      );
      if (data.deleted) {
        onGroupRemoved(chatId);
        onClose();
        return;
      }
      applyMembers(data.members, chatId);
    });

  // Patch genérico em /api/groups/:id (sobre, foto, "só admins enviam"…).
  const handlePatch = (patch: Record<string, unknown>) =>
    run(async () => {
      if (!chatId) return;
      const data = await call(`/api/groups/${encodeURIComponent(chatId)}`, "PUT", patch);
      const out: Partial<Chat> = {};
      if (typeof data.name === "string") {
        setName(data.name);
        out.name = data.name;
      }
      if (typeof data.about === "string") {
        setAbout(data.about);
        out.about = data.about;
      }
      if (typeof data.avatar === "string") {
        out.avatar = data.avatar;
      }
      if (typeof data.adminsOnlySend === "boolean") {
        setAdminsOnlySend(data.adminsOnlySend);
        out.adminsOnlySend = data.adminsOnlySend;
      }
      if (Object.keys(out).length) onGroupUpdated(chatId, out);
    });

  const handleSetAdmin = (username: string, admin: boolean) =>
    run(async () => {
      if (!chatId) return;
      await call(`/api/groups/${encodeURIComponent(chatId)}/admin`, "POST", { username, admin });
      const updated = await call(`/api/groups/${encodeURIComponent(chatId)}/members`, "GET");
      applyMembers(updated.members, chatId);
      setIsAdmin(!!updated.isAdmin);
    });

  const handleAvatarFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file || !chatId) return;
    run(async () => {
      const form = new FormData();
      form.append("file", file);
      const res = await apiFetch("/api/upload", { method: "POST", body: form });
      const data = await res.json().catch(() => ({}) as any);
      if (!res.ok) throw new Error(data.error || "Falha no upload da foto");
      const put = await call(`/api/groups/${encodeURIComponent(chatId)}`, "PUT", {
        avatar: data.url,
      });
      onGroupUpdated(chatId, { avatar: put.avatar || data.url });
    });
  };

  const copyInvite = async () => {
    const url = `${window.location.origin}/?join=${inviteCode}`;
    try {
      await navigator.clipboard.writeText(url);
    } catch {
      window.prompt("Copiar link de convite:", url);
    }
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const handleDeleteGroup = () => {
    if (!chatId) return;
    if (!window.confirm("Excluir o grupo para todos os participantes? Sem volta.")) return;
    run(async () => {
      await call(`/api/groups/${encodeURIComponent(chatId)}/delete`, "POST");
      onGroupRemoved(chatId);
      onClose();
    });
  };

  const handleRename = (newName: string) =>
    run(async () => {
      if (!chatId) return;
      const trimmed = newName.trim();
      if (!trimmed) return;
      const data = await call(`/api/groups/${encodeURIComponent(chatId)}`, "PUT", {
        name: trimmed,
      });
      setName(data.name);
      onGroupUpdated(chatId, { name: data.name });
      setIsRenaming(false);
    });

  const handleLeave = () => {
    if (!chatId) return;
    if (!window.confirm("Tem certeza que deseja sair deste grupo?")) return;
    run(async () => {
      await call(`/api/groups/${encodeURIComponent(chatId)}/leave`, "POST");
      onGroupRemoved(chatId);
      onClose();
    });
  };

  if (!isOpen || !chatId) return null;

  const availableUsers = allUsers.filter(
    (u) =>
      u.username !== currentUser?.username &&
      !members.some((m) => m.username === u.username) &&
      u.username.toLowerCase().includes(userQuery.toLowerCase()),
  );

  return (
    <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4">
      <div className="bg-white rounded-2xl w-full max-w-md overflow-hidden shadow-2xl max-h-[90vh] flex flex-col">
        <div className="p-4 border-b border-gray-100 flex justify-between items-center bg-gray-50">
          <h2 className="font-bold text-gray-800">Dados do Grupo</h2>
          <button onClick={onClose} className="text-gray-500 hover:text-gray-700" title="Fechar">
            <X size={20} />
          </button>
        </div>

        <div className="p-4 overflow-y-auto custom-scrollbar space-y-4">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => isAdmin && avatarInputRef.current?.click()}
              disabled={!isAdmin || busy}
              title={isAdmin ? "Trocar foto do grupo" : "Foto do grupo"}
              className="w-16 h-16 rounded-full bg-emerald-100 dark:bg-gray-700 overflow-hidden shrink-0 flex items-center justify-center relative group"
            >
              {chat?.avatar ? (
                <img
                  src={chat?.avatar}
                  className="w-full h-full object-cover"
                  referrerPolicy="no-referrer"
                  alt=""
                />
              ) : (
                <Users size={28} className="text-emerald-600" />
              )}
              {isAdmin && (
                <span className="absolute inset-0 bg-black/40 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center text-white">
                  <Camera size={18} />
                </span>
              )}
            </button>
            <input
              ref={avatarInputRef}
              type="file"
              accept="image/*"
              className="hidden"
              onChange={handleAvatarFile}
            />
            <div className="min-w-0 flex-1">
              {isRenaming ? (
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    handleRename(name);
                  }}
                  className="flex gap-2"
                >
                  <input
                    autoFocus
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    maxLength={60}
                    className="flex-1 min-w-0 border border-gray-200 rounded-lg px-2 py-1.5 text-sm focus:outline-none focus:border-emerald-500"
                  />
                  <button
                    type="submit"
                    disabled={busy}
                    className="bg-emerald-500 text-white px-2.5 rounded-lg text-sm disabled:opacity-50"
                    title="Salvar"
                  >
                    <Check size={16} />
                  </button>
                </form>
              ) : (
                <div className="flex items-center gap-2 min-w-0">
                  <h3 className="font-semibold text-gray-800 truncate">{name || chat?.name}</h3>
                  {isAdmin && (
                    <button
                      onClick={() => {
                        setName(name || chat?.name || "");
                        setIsRenaming(true);
                      }}
                      className="text-gray-400 hover:text-emerald-600 shrink-0"
                      title="Renomear grupo"
                    >
                      <ChevronDown size={16} className="rotate-[-90deg]" />
                    </button>
                  )}
                </div>
              )}
              <p className="text-xs text-gray-500 mt-0.5">
                {members.length} participante{members.length === 1 ? "" : "s"}
                {isAdmin ? " · você é administrador" : ""}
              </p>
            </div>
          </div>

          {error && (
            <p className="text-xs text-red-600 bg-red-50 border border-red-100 rounded-lg px-3 py-2 dark:bg-red-950 dark:border-red-900 dark:text-red-400">
              {error}
            </p>
          )}

          {/* Descrição do grupo */}
          <div>
            <div className="flex items-center justify-between mb-1">
              <h4 className="text-xs font-semibold uppercase tracking-wide text-gray-400">
                Descrição
              </h4>
              {isAdmin && !isEditingAbout && (
                <button
                  onClick={() => {
                    setAboutDraft(about);
                    setIsEditingAbout(true);
                  }}
                  className="text-xs text-emerald-600 hover:text-emerald-700 dark:text-emerald-400"
                >
                  {about ? "Editar" : "Adicionar"}
                </button>
              )}
            </div>
            {isEditingAbout ? (
              <div className="space-y-2">
                <textarea
                  autoFocus
                  value={aboutDraft}
                  onChange={(e) => setAboutDraft(e.target.value)}
                  maxLength={500}
                  rows={3}
                  placeholder="Sobre este grupo…"
                  className="w-full border border-gray-200 dark:border-gray-600 dark:bg-gray-900 dark:text-gray-100 rounded-lg px-3 py-2 text-sm focus:outline-none focus:border-emerald-500 resize-none"
                />
                <div className="flex gap-2 justify-end">
                  <button
                    onClick={() => setIsEditingAbout(false)}
                    disabled={busy}
                    className="text-xs px-3 py-1.5 rounded-lg border border-gray-200 dark:border-gray-600 text-gray-600 dark:text-gray-300 hover:bg-gray-50 dark:hover:bg-gray-700"
                  >
                    Cancelar
                  </button>
                  <button
                    onClick={() => {
                      void handlePatch({ about: aboutDraft.trim() });
                      setIsEditingAbout(false);
                    }}
                    disabled={busy}
                    className="text-xs px-3 py-1.5 rounded-lg bg-emerald-500 text-white hover:bg-emerald-600 disabled:opacity-50"
                  >
                    Salvar
                  </button>
                </div>
              </div>
            ) : (
              <p className="text-sm text-gray-600 dark:text-gray-300">
                {about || (
                  <span className="text-gray-400 italic">
                    {isAdmin ? "Sem descrição. Toque em Adicionar." : "Sem descrição."}
                  </span>
                )}
              </p>
            )}
          </div>

          {/* Link de convite */}
          {inviteCode && (
            <div>
              <h4 className="text-xs font-semibold uppercase tracking-wide text-gray-400 mb-1">
                Link de convite
              </h4>
              <button
                onClick={() => void copyInvite()}
                disabled={busy}
                className="w-full flex items-center gap-2 text-sm text-emerald-700 dark:text-emerald-400 bg-emerald-50 dark:bg-emerald-950/50 hover:bg-emerald-100 dark:hover:bg-emerald-950 border border-emerald-100 dark:border-emerald-900 rounded-lg px-3 py-2 transition-colors disabled:opacity-50"
              >
                <Link2 size={16} className="shrink-0" />
                <span className="truncate">/?join={inviteCode}</span>
                <span className="ml-auto text-xs font-semibold shrink-0">
                  {copied ? "Copiado!" : "Copiar"}
                </span>
              </button>
            </div>
          )}

          {/* Só admins enviam */}
          {isAdmin && (
            <label className="flex items-center justify-between gap-3 bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-lg px-3 py-2.5 cursor-pointer">
              <span className="flex items-center gap-2 text-sm text-gray-700 dark:text-gray-200">
                <Lock size={14} className="text-gray-400" />
                Só administradores enviam
              </span>
              <input
                type="checkbox"
                checked={adminsOnlySend}
                onChange={() => void handlePatch({ adminsOnlySend: !adminsOnlySend })}
                disabled={busy}
                className="w-4 h-4 accent-emerald-500 shrink-0"
              />
            </label>
          )}

          {isAdmin && (
            <div>
              <button
                onClick={() => setShowAddMembers((prev) => !prev)}
                className="w-full flex items-center gap-2 text-sm font-medium text-emerald-600 bg-emerald-50 hover:bg-emerald-100 rounded-lg px-3 py-2 transition-colors"
              >
                <UserPlus size={16} />
                Adicionar participantes
              </button>
              {showAddMembers && (
                <div className="mt-2 border border-gray-200 rounded-lg overflow-hidden">
                  <input
                    autoFocus
                    value={userQuery}
                    onChange={(e) => setUserQuery(e.target.value)}
                    placeholder="Buscar usuário..."
                    className="w-full px-3 py-2 text-sm border-b border-gray-100 outline-none focus:bg-gray-50"
                  />
                  <div className="max-h-40 overflow-y-auto custom-scrollbar">
                    {availableUsers.length === 0 ? (
                      <p className="text-xs text-gray-500 text-center py-3">
                        Nenhum usuário disponível
                      </p>
                    ) : (
                      availableUsers.map((u) => (
                        <button
                          key={u.username}
                          onClick={() => handleAdd(u.username)}
                          disabled={busy}
                          className="w-full flex items-center gap-2 px-3 py-2 hover:bg-gray-50 text-left disabled:opacity-50"
                        >
                          <div className="w-7 h-7 rounded-full bg-gray-200 overflow-hidden shrink-0 flex items-center justify-center">
                            {u.avatar ? (
                              <img src={u.avatar} className="w-full h-full object-cover" alt="" />
                            ) : (
                              <User size={14} className="text-gray-500" />
                            )}
                          </div>
                          <span className="text-sm text-gray-700 truncate">{u.username}</span>
                          <Plus size={14} className="ml-auto text-emerald-500 shrink-0" />
                        </button>
                      ))
                    )}
                  </div>
                </div>
              )}
            </div>
          )}

          <div>
            <h4 className="text-xs font-semibold uppercase tracking-wide text-gray-400 mb-2">
              Participantes
            </h4>
            <div className="space-y-1">
              {members.map((member) => {
                const isMe = member.username === currentUser?.username;
                return (
                  <div
                    key={member.username}
                    className="flex items-center gap-3 p-2 rounded-lg hover:bg-gray-50 group"
                  >
                    <div className="w-9 h-9 rounded-full bg-gray-200 overflow-hidden shrink-0 relative flex items-center justify-center">
                      {member.avatar ? (
                        <img src={member.avatar} className="w-full h-full object-cover" alt="" />
                      ) : (
                        <User size={16} className="text-gray-500" />
                      )}
                      {member.isOnline && (
                        <span className="absolute bottom-0 right-0 w-2.5 h-2.5 bg-green-500 border-2 border-white rounded-full" />
                      )}
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5">
                        <span className="text-sm font-medium text-gray-800 truncate">
                          {member.username}
                          {isMe ? " (você)" : ""}
                        </span>
                        {member.isAdmin && (
                          <span
                            className="inline-flex items-center gap-0.5 text-[10px] font-bold text-amber-600 bg-amber-50 border border-amber-100 rounded px-1.5 py-px shrink-0"
                            title="Administrador"
                          >
                            <Crown size={10} /> Admin
                          </span>
                        )}
                      </div>
                      <span className="text-[11px] text-gray-400">
                        {member.isOnline ? "Online" : "Offline"}
                      </span>
                    </div>

                    {isAdmin && !isMe && (
                      <div className="flex gap-1 opacity-0 group-hover:opacity-100 focus-within:opacity-100 transition-opacity shrink-0">
                        {!member.isAdmin && (
                          <button
                            onClick={() => handleSetAdmin(member.username, true)}
                            disabled={busy}
                            title="Tornar administrador"
                            className="p-1.5 rounded-full text-gray-400 hover:text-amber-600 hover:bg-amber-50 dark:hover:bg-amber-950 disabled:opacity-50"
                          >
                            <Crown size={15} />
                          </button>
                        )}
                        {member.isAdmin && (
                          <button
                            onClick={() => handleSetAdmin(member.username, false)}
                            disabled={busy}
                            title="Remover administração"
                            className="p-1.5 rounded-full text-gray-400 hover:text-amber-600 hover:bg-amber-50 dark:hover:bg-amber-950 disabled:opacity-50"
                          >
                            <ShieldOff size={15} />
                          </button>
                        )}
                        <button
                          onClick={() => handleRemove(member.username)}
                          disabled={busy}
                          title="Remover do grupo"
                          className="p-1.5 rounded-full text-gray-400 hover:text-red-600 hover:bg-red-50 disabled:opacity-50"
                        >
                          <Trash2 size={15} />
                        </button>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        </div>

        <div className="p-4 border-t border-gray-100 bg-gray-50 dark:border-gray-700 dark:bg-gray-800 flex flex-col gap-2">
          {isAdmin && (
            <button
              onClick={handleDeleteGroup}
              disabled={busy}
              className="w-full flex items-center justify-center gap-2 text-sm font-semibold text-red-600 bg-white border border-red-200 hover:bg-red-50 rounded-xl py-2.5 transition-colors disabled:opacity-50 dark:bg-gray-900 dark:border-red-900 dark:text-red-400 dark:hover:bg-red-950"
            >
              <Trash2 size={16} />
              Excluir grupo
            </button>
          )}
          <button
            onClick={handleLeave}
            disabled={busy}
            className="w-full flex items-center justify-center gap-2 text-sm font-semibold text-red-600 bg-white border border-red-100 hover:bg-red-50 rounded-xl py-2.5 transition-colors disabled:opacity-50 dark:bg-gray-900 dark:border-gray-700 dark:text-red-400 dark:hover:bg-red-950"
          >
            <LogOut size={16} />
            Sair do grupo
          </button>
        </div>
      </div>
    </div>
  );
};

// User Profile Modal
const UserProfileModal = ({
  isOpen,
  onClose,
  currentUser,
  onUpdate,
}: {
  isOpen: boolean;
  onClose: () => void;
  currentUser: any;
  onUpdate: (user: any) => void;
}) => {
  const [bio, setBio] = useState(currentUser?.bio || "");
  const [avatar, setAvatar] = useState(currentUser?.avatar || "");
  const [cover, setCover] = useState(currentUser?.cover || "");
  const [phone, setPhone] = useState(currentUser?.phone || "");
  const [dob, setDob] = useState(currentUser?.dob || "");
  const [hideLastSeen, setHideLastSeen] = useState(!!currentUser?.hideLastSeen);
  const [hideOnline, setHideOnline] = useState(!!currentUser?.hideOnline);
  const [isLoading, setIsLoading] = useState(false);
  const [pwCurrent, setPwCurrent] = useState("");
  const [pwNew, setPwNew] = useState("");
  const [pwConfirm, setPwConfirm] = useState("");
  const [pwMessage, setPwMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const [pwBusy, setPwBusy] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const coverInputRef = useRef<HTMLInputElement>(null);

  // --- Fase 10: segurança (2FA + dispositivos conectados) ------------------
  const [sessions, setSessions] = useState<any[]>([]);
  const [twoFA, setTwoFA] = useState(!!currentUser?.twoFactorEnabled);
  // "idle" = desativado/ocioso · "setup" = segredo gerado, aguardando o código.
  const [tfaStep, setTfaStep] = useState<"idle" | "setup">("idle");
  const [tfaSecret, setTfaSecret] = useState("");
  const [tfaOtpauth, setTfaOtpauth] = useState("");
  const [tfaCode, setTfaCode] = useState("");
  const [tfaBusy, setTfaBusy] = useState(false);
  const [tfaMsg, setTfaMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [sessBusy, setSessBusy] = useState(false);
  // Códigos de recuperação: `tfaCodes` só existe depois de gerados (a lista
  // sai do servidor uma única vez); `tfaCodesLeft` é o saldo atual.
  const [tfaCodes, setTfaCodes] = useState<string[]>([]);
  const [tfaCodesLeft, setTfaCodesLeft] = useState(0);

  const loadSessions = () => {
    apiFetch("/api/sessions")
      .then((r) => (r.ok ? r.json() : []))
      .then((rows) => setSessions(Array.isArray(rows) ? rows : []))
      .catch(() => {});
  };

  // Encerra uma sessão remota: o servidor derruba o JWT dela e o socket WS.
  const revokeSession = async (id: string) => {
    if (!window.confirm("Encerrar esta sessão? O dispositivo precisará entrar novamente.")) return;
    setSessBusy(true);
    try {
      const res = await apiFetch(`/api/sessions/${encodeURIComponent(id)}`, {
        method: "DELETE",
      });
      if (res.ok) loadSessions();
    } catch {
      setTfaMsg({ ok: false, text: "Falha ao encerrar a sessão." });
    } finally {
      setSessBusy(false);
    }
  };

  const start2FA = async () => {
    setTfaBusy(true);
    setTfaMsg(null);
    try {
      const res = await apiFetch("/api/2fa/setup", { method: "POST" });
      const data = await res.json().catch(() => ({}) as any);
      if (!res.ok) throw new Error(data.error || "Falha ao iniciar a ativação");
      setTfaSecret(data.secret || "");
      setTfaOtpauth(data.otpauth || "");
      setTfaCode("");
      setTfaStep("setup");
    } catch (err: any) {
      setTfaMsg({ ok: false, text: err?.message || "Falha de conexão" });
    } finally {
      setTfaBusy(false);
    }
  };

  const syncTwoFA = (enabled: boolean) => {
    setTwoFA(enabled);
    setTfaStep("idle");
    setTfaCode("");
    setTfaSecret("");
    setTfaOtpauth("");
    if (!enabled) {
      setTfaCodes([]);
      setTfaCodesLeft(0);
    }
    if (currentUser) onUpdate({ ...currentUser, twoFactorEnabled: enabled });
  };

  const confirm2FA = async () => {
    if (tfaCode.length !== 6 || tfaBusy) return;
    const code = tfaCode;
    setTfaBusy(true);
    setTfaMsg(null);
    try {
      const res = await apiFetch("/api/2fa/confirm", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ code }),
      });
      const data = await res.json().catch(() => ({}) as any);
      if (!res.ok) throw new Error(data.error || "Código inválido");
      syncTwoFA(true);
      setTfaMsg({ ok: true, text: "Verificação em duas etapas ativada." });
      // O mesmo código ainda está dentro da janela do TOTP: aproveita para
      // emitir na hora a lista de códigos de recuperação (senão o usuário
      // ativa o 2FA sem plano B e pode se trancar fora).
      try {
        const gen = await postRecoveryCodes(code);
        setTfaCodes(gen.codes || []);
        setTfaCodesLeft(Number(gen.remaining) || 0);
      } catch {
        setTfaMsg({
          ok: true,
          text: "2FA ativada, mas os códigos de recuperação não puderam ser gerados. Use o botão abaixo.",
        });
      }
    } catch (err: any) {
      setTfaMsg({ ok: false, text: err?.message || "Falha de conexão" });
    } finally {
      setTfaBusy(false);
    }
  };

  const disable2FA = async () => {
    if (tfaCode.length !== 6 || tfaBusy) return;
    setTfaBusy(true);
    setTfaMsg(null);
    try {
      const res = await apiFetch("/api/2fa/disable", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ code: tfaCode }),
      });
      const data = await res.json().catch(() => ({}) as any);
      if (!res.ok) throw new Error(data.error || "Código inválido");
      syncTwoFA(false);
      setTfaMsg({ ok: true, text: "Verificação em duas etapas desativada." });
    } catch (err: any) {
      setTfaMsg({ ok: false, text: err?.message || "Falha de conexão" });
    } finally {
      setTfaBusy(false);
    }
  };

  const copySecret = async () => {
    try {
      await navigator.clipboard.writeText(tfaSecret);
      setTfaMsg({ ok: true, text: "Chave copiada para a área de transferência." });
    } catch {
      setTfaMsg({ ok: false, text: "Não foi possível copiar. Selecione a chave e copie." });
    }
  };

  // --- Fase 12: códigos de recuperação (plano B do 2FA) --------------------
  const postRecoveryCodes = async (code: string) => {
    const res = await apiFetch("/api/2fa/recovery-codes", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ code }),
    });
    const data = await res.json().catch(() => ({}) as any);
    if (!res.ok) throw new Error(data.error || "Falha ao gerar os códigos");
    return data as { codes: string[]; remaining: number };
  };

  const loadRecoveryCount = () => {
    apiFetch("/api/2fa/recovery-codes")
      .then((r) => (r.ok ? r.json() : { remaining: 0 }))
      .then((d) => setTfaCodesLeft(Number(d?.remaining) || 0))
      .catch(() => {});
  };

  // Regenera o lote: apaga os antigos no servidor e mostra a lista nova.
  const generateRecovery = async () => {
    if (tfaCode.length !== 6 || tfaBusy) return;
    if (
      tfaCodesLeft > 0 &&
      !window.confirm("Gerar uma lista nova invalida os códigos atuais. Continuar?")
    )
      return;
    setTfaBusy(true);
    setTfaMsg(null);
    try {
      const data = await postRecoveryCodes(tfaCode);
      setTfaCodes(data.codes || []);
      setTfaCodesLeft(Number(data.remaining) || 0);
      setTfaMsg({ ok: true, text: "Códigos gerados. Guarde-os antes de fechar." });
    } catch (err: any) {
      setTfaMsg({ ok: false, text: err?.message || "Código do autenticador inválido" });
    } finally {
      setTfaBusy(false);
    }
  };

  const recoveryText = () => tfaCodes.join("\n");

  const copyRecovery = async () => {
    try {
      await navigator.clipboard.writeText(recoveryText());
      setTfaMsg({ ok: true, text: "Códigos copiados para a área de transferência." });
    } catch {
      setTfaMsg({ ok: false, text: "Não foi possível copiar. Selecione e copie manualmente." });
    }
  };

  const downloadRecovery = () => {
    const blob = new Blob(
      [`Códigos de recuperação ES-Chat — ${currentUser?.username || ""}\n\n${recoveryText()}\n`],
      { type: "text/plain;charset=utf-8" },
    );
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `eschat-codigos-recuperacao-${currentUser?.username || "conta"}.txt`;
    a.click();
    URL.revokeObjectURL(url);
  };

  // --- Fase 11: centro de permissões (navegador) ----------------------------
  const [permStatus, setPermStatus] = useState<Record<string, string>>({
    camera: "…",
    microphone: "…",
    notifications: "…",
  });
  const [testStream, setTestStream] = useState<MediaStream | null>(null);
  const [permMsg, setPermMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const testVideoRef = useRef<HTMLVideoElement>(null);

  const queryPermission = async (name: PermissionName): Promise<string> => {
    try {
      const status = await navigator.permissions.query({ name });
      return status.state;
    } catch {
      return "unsupported";
    }
  };

  const refreshPermissions = async () => {
    const [camera, microphone, notifications] = await Promise.all([
      queryPermission("camera"),
      queryPermission("microphone"),
      queryPermission("notifications"),
    ]);
    setPermStatus({ camera, microphone, notifications });
  };

  useEffect(() => {
    if (isOpen) {
      void refreshPermissions();
    } else if (testStream) {
      // Modal fechou com o teste ativo: libera câmera/microfone.
      testStream.getTracks().forEach((t) => t.stop());
      setTestStream(null);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen]);

  useEffect(() => {
    if (testVideoRef.current && testStream) testVideoRef.current.srcObject = testStream;
  }, [testStream]);

  const startDeviceTest = async () => {
    setPermMsg(null);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: true });
      setTestStream(stream);
      void refreshPermissions();
    } catch (err: any) {
      const name = err?.name;
      setPermMsg({
        ok: false,
        text:
          name === "NotAllowedError" || name === "PermissionDeniedError"
            ? "Permissão negada. Libere o acesso (guia abaixo) e tente de novo."
            : name === "NotFoundError"
              ? "Nenhuma câmera/microfone encontrada neste dispositivo."
              : `Falha no teste: ${err?.message || err}`,
      });
    }
  };

  const stopDeviceTest = () => {
    if (testStream) testStream.getTracks().forEach((t) => t.stop());
    setTestStream(null);
    void refreshPermissions();
  };

  useEffect(() => {
    if (isOpen && currentUser) {
      setBio(currentUser.bio || "");
      setAvatar(currentUser.avatar || "");
      setCover(currentUser.cover || "");
      setPhone(currentUser.phone || "");
      setDob(currentUser.dob || "");
      setHideLastSeen(!!currentUser.hideLastSeen);
      setHideOnline(!!currentUser.hideOnline);
      setPwCurrent("");
      setPwNew("");
      setPwConfirm("");
      setPwMessage(null);
    }
  }, [isOpen, currentUser]);

  // Só na abertura do modal: lê a situação do 2FA e a lista de dispositivos.
  // Depende só de isOpen para não apagar as mensagens de sucesso/erro que a
  // própria ativação do 2FA acaba de gerar (onUpdate muda currentUser).
  useEffect(() => {
    if (!isOpen) return;
    setTwoFA(!!currentUser?.twoFactorEnabled);
    setTfaStep("idle");
    setTfaCode("");
    setTfaSecret("");
    setTfaOtpauth("");
    setTfaMsg(null);
    setTfaCodes([]);
    loadSessions();
    loadRecoveryCount();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen]);

  const handleFileUpload = (
    e: React.ChangeEvent<HTMLInputElement>,
    setUrl: (u: string) => void,
  ) => {
    const file = e.target.files?.[0];
    if (!file) return;

    const formData = new FormData();
    formData.append("file", file);

    apiFetch("/api/upload", {
      method: "POST",
      body: formData,
    })
      .then((res) => res.json())
      .then((data) => {
        if (data.url) setUrl(data.url);
      })
      .catch((err) => console.error("Failed to upload", err));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsLoading(true);
    try {
      const res = await apiFetch("/api/user", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          username: currentUser.username,
          bio,
          avatar,
          cover,
          phone,
          dob: dob || null,
          hideLastSeen,
          hideOnline,
        }),
      });

      if (res.ok) {
        const updatedUser = await res.json();
        onUpdate(updatedUser);
        onClose();
      }
    } catch (err) {
      console.error("Failed to update profile", err);
    } finally {
      setIsLoading(false);
    }
  };

  const handlePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (pwNew !== pwConfirm) {
      setPwMessage({ ok: false, text: "As senhas novas não conferem." });
      return;
    }
    setPwBusy(true);
    setPwMessage(null);
    try {
      const res = await apiFetch("/api/user/password", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ currentPassword: pwCurrent, newPassword: pwNew }),
      });
      const data = await res.json();
      if (res.ok) {
        setPwMessage({ ok: true, text: "Senha alterada com sucesso!" });
        setPwCurrent("");
        setPwNew("");
        setPwConfirm("");
      } else {
        setPwMessage({ ok: false, text: data.error || "Falha ao alterar a senha" });
      }
    } catch {
      setPwMessage({ ok: false, text: "Falha de conexão" });
    } finally {
      setPwBusy(false);
    }
  };

  if (!isOpen) return null;

  const toggleCls =
    "w-11 h-6 rounded-full transition-colors relative shrink-0 cursor-pointer disabled:opacity-50";
  const knobCls =
    "absolute top-0.5 left-0.5 w-5 h-5 bg-white rounded-full transition-transform shadow";
  const permLabel = (state: string) =>
    state === "granted"
      ? "Permitida"
      : state === "denied"
        ? "Bloqueada"
        : state === "prompt"
          ? "Perguntar ao usar"
          : state === "unsupported"
            ? "Não suportado"
            : "…";
  const permColor = (state: string) =>
    state === "granted"
      ? "text-emerald-600 bg-emerald-50 dark:bg-emerald-950"
      : state === "denied"
        ? "text-red-600 bg-red-50 dark:bg-red-950"
        : "text-amber-600 bg-amber-50 dark:bg-amber-950";

  return (
    <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4">
      <div className="bg-white dark:bg-gray-800 rounded-2xl w-full max-w-md overflow-hidden shadow-2xl max-h-[92vh] flex flex-col">
        <div className="p-4 border-b border-gray-100 dark:border-gray-700 flex justify-between items-center bg-gray-50 dark:bg-gray-900">
          <h2 className="font-bold text-gray-800 dark:text-gray-100">Meu Perfil</h2>
          <button onClick={onClose} className="text-gray-500 hover:text-gray-700">
            <X size={20} />
          </button>
        </div>
        <div className="overflow-y-auto custom-scrollbar">
          {/* Capa */}
          <div
            className="relative h-28 bg-emerald-100 dark:bg-emerald-950 cursor-pointer group overflow-hidden"
            onClick={() => coverInputRef.current?.click()}
          >
            {cover ? (
              <img
                src={cover}
                className="w-full h-full object-cover"
                referrerPolicy="no-referrer"
              />
            ) : (
              <div className="w-full h-full flex items-center justify-center text-emerald-500 text-sm">
                Adicionar capa
              </div>
            )}
            <div className="absolute inset-0 bg-black/30 flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity">
              <Camera size={22} className="text-white" />
            </div>
            <input
              type="file"
              ref={coverInputRef}
              className="hidden"
              accept="image/*"
              onChange={(e) => handleFileUpload(e, setCover)}
            />
          </div>

          <form onSubmit={handleSubmit} className="p-4 space-y-4">
            <div className="flex flex-col items-center -mt-14 relative z-10">
              <div
                className="w-24 h-24 rounded-full bg-gray-200 dark:bg-gray-700 flex items-center justify-center overflow-hidden relative cursor-pointer group ring-4 ring-white dark:ring-gray-800"
                onClick={() => fileInputRef.current?.click()}
              >
                {avatar ? (
                  <img src={avatar} className="w-full h-full object-cover" />
                ) : (
                  <User size={40} className="text-gray-400" />
                )}
                <div className="absolute inset-0 bg-black/40 flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity">
                  <Camera size={24} className="text-white" />
                </div>
              </div>
              <input
                type="file"
                ref={fileInputRef}
                className="hidden"
                accept="image/*"
                onChange={(e) => handleFileUpload(e, setAvatar)}
              />
              <p className="text-xs text-gray-500 dark:text-gray-400 mt-2">
                Clique para alterar a foto
              </p>
            </div>
            <div>
              <label className="block text-sm font-semibold text-gray-700 dark:text-gray-300 mb-1.5">
                Nome de Usuário
              </label>
              <input
                type="text"
                value={currentUser?.username || ""}
                disabled
                className="w-full border border-gray-200 dark:border-gray-600 rounded-xl px-4 py-2 bg-gray-100 dark:bg-gray-900 text-gray-500 dark:text-gray-400 cursor-not-allowed"
              />
            </div>
            <div>
              <label className="block text-sm font-semibold text-gray-700 dark:text-gray-300 mb-1.5">
                Recado (Status)
              </label>
              <input
                type="text"
                value={bio}
                onChange={(e) => setBio(e.target.value)}
                maxLength={200}
                className="w-full border border-gray-200 dark:border-gray-600 rounded-xl px-4 py-2 focus:outline-none focus:border-emerald-500 focus:ring-2 focus:ring-emerald-200 transition-all bg-gray-50 dark:bg-gray-900 focus:bg-white dark:focus:bg-gray-900 dark:text-gray-100"
                placeholder="Disponível"
              />
            </div>
            <div>
              <label className="block text-sm font-semibold text-gray-700 dark:text-gray-300 mb-1.5">
                Data de nascimento
              </label>
              <input
                type="date"
                value={dob}
                onChange={(e) => setDob(e.target.value)}
                className="w-full border border-gray-200 dark:border-gray-600 rounded-xl px-4 py-2 focus:outline-none focus:border-emerald-500 focus:ring-2 focus:ring-emerald-200 transition-all bg-gray-50 dark:bg-gray-900 dark:text-gray-100"
              />
            </div>
            <div>
              <label className="block text-sm font-semibold text-gray-700 dark:text-gray-300 mb-1.5">
                Telefone <span className="font-normal text-gray-400">(opcional)</span>
              </label>
              <input
                type="tel"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                className="w-full border border-gray-200 dark:border-gray-600 rounded-xl px-4 py-2 focus:outline-none focus:border-emerald-500 focus:ring-2 focus:ring-emerald-200 transition-all bg-gray-50 dark:bg-gray-900 dark:text-gray-100"
                placeholder="(11) 99999-0000"
              />
              <p className="text-xs text-gray-400 mt-1">
                Quem salvar este número nos contatos te encontra por aqui.
              </p>
            </div>

            {/* Privacidade */}
            <div className="border-t border-gray-100 dark:border-gray-700 pt-4 space-y-3">
              <h3 className="text-sm font-bold text-gray-700 dark:text-gray-300">Privacidade</h3>
              <label className="flex items-center justify-between gap-3 cursor-pointer">
                <span className="text-sm text-gray-600 dark:text-gray-300">
                  Ocultar meu último visto
                </span>
                <button
                  type="button"
                  role="switch"
                  aria-checked={hideLastSeen}
                  onClick={() => setHideLastSeen((v) => !v)}
                  className={cn(
                    toggleCls,
                    hideLastSeen ? "bg-emerald-500" : "bg-gray-300 dark:bg-gray-600",
                  )}
                >
                  <span
                    className={cn(knobCls, hideLastSeen && "translate-x-5")}
                    style={{ transform: hideLastSeen ? "translateX(20px)" : undefined }}
                  />
                </button>
              </label>
              <label className="flex items-center justify-between gap-3 cursor-pointer">
                <span className="text-sm text-gray-600 dark:text-gray-300">
                  Ocultar meu status online
                </span>
                <button
                  type="button"
                  role="switch"
                  aria-checked={hideOnline}
                  onClick={() => setHideOnline((v) => !v)}
                  className={cn(
                    toggleCls,
                    hideOnline ? "bg-emerald-500" : "bg-gray-300 dark:bg-gray-600",
                  )}
                >
                  <span
                    className={cn(knobCls, hideOnline && "translate-x-5")}
                    style={{ transform: hideOnline ? "translateX(20px)" : undefined }}
                  />
                </button>
              </label>
            </div>

            {/* Permissões do dispositivo (Fase 11) */}
            <div className="border-t border-gray-100 dark:border-gray-700 pt-4 space-y-3">
              <h3 className="text-sm font-bold text-gray-700 dark:text-gray-300">
                Permissões do dispositivo
              </h3>
              <ul className="space-y-2">
                {[
                  { key: "camera", label: "Câmera" },
                  { key: "microphone", label: "Microfone" },
                  { key: "notifications", label: "Notificações" },
                ].map((p) => (
                  <li key={p.key} className="flex items-center justify-between gap-3">
                    <span className="text-sm text-gray-600 dark:text-gray-300">{p.label}</span>
                    <span
                      className={cn(
                        "text-xs font-semibold px-2 py-0.5 rounded-full",
                        permColor(permStatus[p.key]),
                      )}
                    >
                      {permLabel(permStatus[p.key])}
                    </span>
                  </li>
                ))}
              </ul>
              {testStream ? (
                <video
                  ref={testVideoRef}
                  autoPlay
                  muted
                  playsInline
                  className="w-full rounded-xl bg-black aspect-video object-cover"
                />
              ) : null}
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={startDeviceTest}
                  className="flex-1 border border-emerald-500 text-emerald-600 dark:text-emerald-400 py-2 rounded-xl text-sm font-bold hover:bg-emerald-50 dark:hover:bg-emerald-950 transition-all"
                >
                  {testStream ? "Testando…" : "Testar câmera e microfone"}
                </button>
                {testStream && (
                  <button
                    type="button"
                    onClick={stopDeviceTest}
                    className="px-3 border border-gray-200 dark:border-gray-600 rounded-xl text-sm text-gray-500 dark:text-gray-400 hover:bg-gray-50 dark:hover:bg-gray-900 transition-all"
                  >
                    Parar
                  </button>
                )}
              </div>
              {permMsg && (
                <p className={cn("text-xs", permMsg.ok ? "text-emerald-600" : "text-red-500")}>
                  {permMsg.text}
                </p>
              )}
              <p className="text-xs text-gray-400 dark:text-gray-500">
                Liberando: clique no ícone da barra de endereço → Permitir; no Windows, em
                Configurações → Privacidade → Câmera/Microfone; no Brave, relaxe os Shields deste
                site. Notificações: mesmo ícone → Notificações → Permitir.
              </p>
            </div>

            <div className="pt-1">
              <button
                type="submit"
                disabled={isLoading}
                className="w-full bg-emerald-500 text-white py-2.5 rounded-xl font-bold hover:bg-emerald-600 active:scale-[0.98] transition-all shadow-md shadow-emerald-200 disabled:opacity-50 disabled:cursor-not-allowed"
              >
                {isLoading ? "Salvando..." : "Salvar Alterações"}
              </button>
            </div>
          </form>

          {/* Troca de senha */}
          <form onSubmit={handlePassword} className="p-4 pt-0 space-y-3">
            <h3 className="text-sm font-bold text-gray-700 dark:text-gray-300 border-t border-gray-100 dark:border-gray-700 pt-4">
              Alterar senha
            </h3>
            <input
              type="password"
              value={pwCurrent}
              onChange={(e) => setPwCurrent(e.target.value)}
              required
              autoComplete="current-password"
              className="w-full border border-gray-200 dark:border-gray-600 rounded-xl px-4 py-2 text-sm focus:outline-none focus:border-emerald-500 focus:ring-2 focus:ring-emerald-200 bg-gray-50 dark:bg-gray-900 dark:text-gray-100"
              placeholder="Senha atual"
            />
            <div className="flex gap-2">
              <input
                type="password"
                value={pwNew}
                onChange={(e) => setPwNew(e.target.value)}
                required
                minLength={4}
                autoComplete="new-password"
                className="flex-1 min-w-0 border border-gray-200 dark:border-gray-600 rounded-xl px-4 py-2 text-sm focus:outline-none focus:border-emerald-500 focus:ring-2 focus:ring-emerald-200 bg-gray-50 dark:bg-gray-900 dark:text-gray-100"
                placeholder="Nova senha"
              />
              <input
                type="password"
                value={pwConfirm}
                onChange={(e) => setPwConfirm(e.target.value)}
                required
                minLength={4}
                autoComplete="new-password"
                className="flex-1 min-w-0 border border-gray-200 dark:border-gray-600 rounded-xl px-4 py-2 text-sm focus:outline-none focus:border-emerald-500 focus:ring-2 focus:ring-emerald-200 bg-gray-50 dark:bg-gray-900 dark:text-gray-100"
                placeholder="Repita a nova senha"
              />
            </div>
            {pwMessage && (
              <p className={cn("text-xs", pwMessage.ok ? "text-emerald-600" : "text-red-500")}>
                {pwMessage.text}
              </p>
            )}
            <button
              type="submit"
              disabled={pwBusy}
              className="w-full border border-emerald-500 text-emerald-600 dark:text-emerald-400 py-2.5 rounded-xl font-bold hover:bg-emerald-50 dark:hover:bg-emerald-950 transition-all disabled:opacity-50"
            >
              {pwBusy ? "Alterando..." : "Alterar senha"}
            </button>
          </form>

          {/* Fase 10: verificação em duas etapas (TOTP) */}
          <div className="px-4 pb-4 space-y-3">
            <div className="rounded-xl border border-gray-100 dark:border-gray-700 p-3 space-y-2">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-sm font-semibold text-gray-700 dark:text-gray-200 flex items-center gap-1.5">
                    <ShieldCheck size={15} className="text-emerald-600" />
                    Verificação em duas etapas
                  </p>
                  <p className="text-xs text-gray-500 dark:text-gray-400">
                    {twoFA
                      ? "Ativa: além da senha, o login pede um código de 6 dígitos."
                      : "Pede um código do app autenticador depois da senha."}
                  </p>
                </div>
                <span
                  className={cn(
                    "text-xs font-semibold px-2 py-0.5 rounded-full shrink-0",
                    twoFA
                      ? "text-emerald-600 bg-emerald-50 dark:bg-emerald-950"
                      : "text-gray-500 bg-gray-100 dark:bg-gray-700",
                  )}
                >
                  {twoFA ? "Ativa" : "Inativa"}
                </span>
              </div>

              {!twoFA && tfaStep !== "setup" && (
                <button
                  type="button"
                  onClick={() => void start2FA()}
                  disabled={tfaBusy}
                  className="w-full border border-emerald-500 text-emerald-600 dark:text-emerald-400 py-2 rounded-xl text-sm font-bold hover:bg-emerald-50 dark:hover:bg-emerald-950 transition-all disabled:opacity-50"
                >
                  {tfaBusy ? "Gerando…" : "Ativar verificação em duas etapas"}
                </button>
              )}

              {!twoFA && tfaStep === "setup" && (
                <div className="space-y-2">
                  <p className="text-xs text-gray-500 dark:text-gray-400">
                    1. Abra o app autenticador (Google Authenticator, Aegis, 1Password…).
                    <br />
                    2. Adicione uma conta manual e digite a chave abaixo.
                    <br />
                    3. Informe o código de 6 dígitos para confirmar.
                  </p>
                  <div className="flex items-center gap-2 rounded-lg bg-gray-50 dark:bg-gray-900 border border-gray-100 dark:border-gray-700 px-3 py-2">
                    <QrCode size={16} className="text-gray-400 shrink-0" />
                    <code className="flex-1 min-w-0 font-mono text-sm tracking-wider text-gray-700 dark:text-gray-200 break-all">
                      {(tfaSecret.match(/.{1,4}/g) || []).join(" ")}
                    </code>
                    <button
                      type="button"
                      onClick={() => void copySecret()}
                      title="Copiar chave"
                      className="p-1.5 rounded hover:bg-gray-100 dark:hover:bg-gray-700 text-gray-500 shrink-0"
                    >
                      <Copy size={14} />
                    </button>
                  </div>
                  {tfaOtpauth && (
                    <a
                      href={tfaOtpauth}
                      className="inline-flex items-center gap-1 text-xs text-emerald-600 hover:underline"
                    >
                      <Link2 size={12} />
                      Abrir direto no app autenticador
                    </a>
                  )}
                  <div className="flex gap-2">
                    <input
                      type="text"
                      inputMode="numeric"
                      autoComplete="one-time-code"
                      maxLength={6}
                      value={tfaCode}
                      onChange={(e) => setTfaCode(e.target.value.replace(/\D/g, ""))}
                      className="flex-1 min-w-0 border border-gray-200 dark:border-gray-600 rounded-xl px-3 py-2 text-center tracking-[0.4em] focus:outline-none focus:border-emerald-500 focus:ring-2 focus:ring-emerald-200 bg-gray-50 dark:bg-gray-900 dark:text-gray-100"
                      placeholder="000000"
                    />
                    <button
                      type="button"
                      onClick={() => void confirm2FA()}
                      disabled={tfaBusy || tfaCode.length !== 6}
                      className="px-4 rounded-xl bg-emerald-500 text-white text-sm font-bold hover:bg-emerald-600 transition-all disabled:opacity-50"
                    >
                      {tfaBusy ? "…" : "Confirmar"}
                    </button>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setTfaStep("idle");
                      setTfaCode("");
                      setTfaSecret("");
                      setTfaOtpauth("");
                      setTfaMsg(null);
                    }}
                    className="text-xs text-gray-500 hover:text-gray-700 transition-colors dark:text-gray-400 dark:hover:text-gray-200"
                  >
                    Cancelar
                  </button>
                </div>
              )}

              {twoFA && (
                <div className="flex gap-2">
                  <input
                    type="text"
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    maxLength={6}
                    value={tfaCode}
                    onChange={(e) => setTfaCode(e.target.value.replace(/\D/g, ""))}
                    className="flex-1 min-w-0 border border-gray-200 dark:border-gray-600 rounded-xl px-3 py-2 text-center tracking-[0.4em] focus:outline-none focus:border-emerald-500 focus:ring-2 focus:ring-emerald-200 bg-gray-50 dark:bg-gray-900 dark:text-gray-100"
                    placeholder="000000"
                    aria-label="Código de verificação"
                  />
                  <button
                    type="button"
                    onClick={() => void disable2FA()}
                    disabled={tfaBusy || tfaCode.length !== 6}
                    className="px-4 rounded-xl border border-red-300 text-red-600 text-sm font-bold hover:bg-red-50 dark:border-red-800 dark:text-red-400 dark:hover:bg-red-950 transition-all disabled:opacity-50"
                  >
                    {tfaBusy ? "…" : "Desativar"}
                  </button>
                </div>
              )}

              {/* Fase 12: códigos de recuperação (plano B do 2FA) */}
              {twoFA && (
                <div className="space-y-2">
                  {tfaCodes.length > 0 ? (
                    <div className="space-y-2 rounded-lg bg-amber-50 dark:bg-amber-950 border border-amber-200 dark:border-amber-900 p-3">
                      <p className="text-xs font-semibold text-amber-800 dark:text-amber-300">
                        Anote estes códigos: cada um serve uma vez no login e é a única forma de
                        entrar se você perder o celular.
                      </p>
                      <div className="grid grid-cols-2 gap-1.5">
                        {tfaCodes.map((c) => (
                          <code
                            key={c}
                            className="font-mono text-xs tracking-wider text-gray-800 dark:text-gray-100 bg-white dark:bg-gray-900 border border-amber-200 dark:border-amber-900 rounded px-2 py-1 text-center"
                          >
                            {c}
                          </code>
                        ))}
                      </div>
                      <div className="flex flex-wrap gap-2">
                        <button
                          type="button"
                          onClick={() => void copyRecovery()}
                          className="flex items-center gap-1.5 text-xs font-semibold text-amber-800 dark:text-amber-300 hover:underline"
                        >
                          <Copy size={13} /> Copiar todos
                        </button>
                        <button
                          type="button"
                          onClick={downloadRecovery}
                          className="flex items-center gap-1.5 text-xs font-semibold text-amber-800 dark:text-amber-300 hover:underline"
                        >
                          <Download size={13} /> Baixar .txt
                        </button>
                        <button
                          type="button"
                          onClick={() => setTfaCodes([])}
                          className="text-xs font-semibold text-gray-500 hover:text-gray-700 dark:text-gray-400 dark:hover:text-gray-200"
                        >
                          Já guardei
                        </button>
                      </div>
                    </div>
                  ) : (
                    <div className="flex items-center justify-between gap-3 rounded-lg bg-gray-50 dark:bg-gray-900 border border-gray-100 dark:border-gray-700 px-3 py-2">
                      <p className="text-xs text-gray-500 dark:text-gray-400">
                        <KeyRound size={12} className="inline -mt-0.5 mr-1" />
                        Códigos de recuperação:{" "}
                        <span
                          className={cn(
                            "font-semibold",
                            tfaCodesLeft > 0 ? "text-emerald-600" : "text-red-500",
                          )}
                        >
                          {tfaCodesLeft > 0 ? `${tfaCodesLeft} disponíveis` : "nenhum"}
                        </span>
                      </p>
                      <button
                        type="button"
                        onClick={() => void generateRecovery()}
                        disabled={tfaBusy || tfaCode.length !== 6}
                        title="Gera uma lista nova a partir do código do autenticador"
                        className="text-xs font-semibold text-emerald-600 hover:underline disabled:opacity-50 disabled:no-underline shrink-0"
                      >
                        {tfaBusy ? "Gerando…" : tfaCodesLeft > 0 ? "Gerar novos" : "Gerar códigos"}
                      </button>
                    </div>
                  )}
                </div>
              )}

              {tfaMsg && (
                <p className={cn("text-xs", tfaMsg.ok ? "text-emerald-600" : "text-red-500")}>
                  {tfaMsg.text}
                </p>
              )}
            </div>

            {/* Fase 4: acesso permanente ao APK — visível só em navegador
                Android (o app nativo já é o app, e desktop não recebe oferta). */}
            {isAndroidWeb() && (
              <div className="rounded-xl border border-gray-100 dark:border-gray-700 p-3 space-y-2">
                <p className="text-sm font-semibold text-gray-700 dark:text-gray-200 flex items-center gap-1.5">
                  <Smartphone size={15} className="text-emerald-600" />
                  Aplicativo InstantBR
                </p>
                <div className="flex items-center justify-between gap-3 rounded-lg bg-gray-50 dark:bg-gray-900 border border-gray-100 dark:border-gray-700 px-3 py-2">
                  <p className="text-xs text-gray-500 dark:text-gray-400 min-w-0">
                    Instale o app nativo para receber notificações com o site fechado.
                  </p>
                  <a
                    href="/app.apk"
                    download
                    onClick={() => {
                      try {
                        localStorage.setItem("instantbr.apk.installed", String(Date.now()));
                      } catch {}
                    }}
                    className="shrink-0 text-xs font-semibold text-emerald-600 hover:underline"
                  >
                    Baixar APK
                  </a>
                </div>
              </div>
            )}

            {/* Dispositivos conectados */}
            <div className="rounded-xl border border-gray-100 dark:border-gray-700 p-3 space-y-2">
              <div className="flex items-center justify-between gap-3">
                <p className="text-sm font-semibold text-gray-700 dark:text-gray-200 flex items-center gap-1.5">
                  <Smartphone size={15} className="text-emerald-600" />
                  Dispositivos conectados
                </p>
                <button
                  type="button"
                  onClick={loadSessions}
                  title="Atualizar lista"
                  className="p-1.5 rounded hover:bg-gray-100 dark:hover:bg-gray-700 text-gray-500"
                >
                  <RefreshCw size={14} />
                </button>
              </div>
              <div className="space-y-2">
                {sessions.map((s) => (
                  <div
                    key={s.id}
                    className="flex items-center gap-3 rounded-lg bg-gray-50 dark:bg-gray-900 border border-gray-100 dark:border-gray-700 px-3 py-2"
                  >
                    <Smartphone size={16} className="text-gray-400 shrink-0" />
                    <div className="min-w-0 flex-1">
                      <p className="text-xs font-medium text-gray-700 dark:text-gray-200 flex items-center min-w-0">
                        <span className="truncate">{s.device}</span>
                        {s.current && (
                          <span className="ml-1.5 text-emerald-600 font-semibold shrink-0 whitespace-nowrap">
                            · este dispositivo
                          </span>
                        )}
                      </p>
                      <p className="text-[11px] text-gray-400 truncate">
                        {s.ip ? `${s.ip} · ` : ""}
                        {s.lastSeenAt ? `visto ${formatSP(s.lastSeenAt, "dd/MM HH:mm")}` : "—"}
                      </p>
                    </div>
                    {s.current ? (
                      <span className="text-[11px] text-emerald-600 font-semibold shrink-0">
                        Ativa
                      </span>
                    ) : s.revoked ? (
                      <span className="text-[11px] text-gray-400 shrink-0">Encerrada</span>
                    ) : (
                      <button
                        type="button"
                        onClick={() => void revokeSession(s.id)}
                        disabled={sessBusy}
                        className="text-xs font-semibold text-red-500 hover:text-red-600 shrink-0 disabled:opacity-50"
                      >
                        Encerrar
                      </button>
                    )}
                  </div>
                ))}
                {sessions.length === 0 && (
                  <p className="text-xs text-gray-400 text-center py-2">
                    Nenhuma sessão registrada.
                  </p>
                )}
              </div>
              <p className="text-xs text-gray-400 dark:text-gray-500">
                Alterar a senha encerra automaticamente as outras sessões.
              </p>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};

// Contact List Modal
const ContactListModal = ({
  isOpen,
  onClose,
  currentUser,
  onChatStart,
}: {
  isOpen: boolean;
  onClose: () => void;
  currentUser: any;
  onChatStart: (userId: string) => void;
}) => {
  const [users, setUsers] = useState<any[]>([]);
  const [searchQuery, setSearchQuery] = useState("");
  const [tab, setTab] = useState<"all" | "saved">("all");
  const [saved, setSaved] = useState<any[]>([]);
  const [newLabel, setNewLabel] = useState("");
  const [newUsername, setNewUsername] = useState("");
  const [newPhone, setNewPhone] = useState("");
  const [contactError, setContactError] = useState("");
  const [contactBusy, setContactBusy] = useState(false);

  const loadSaved = () => {
    apiFetch("/api/contacts")
      .then((r) => (r.ok ? r.json() : []))
      .then((d) => setSaved(Array.isArray(d) ? d : []))
      .catch(() => {});
  };

  useEffect(() => {
    if (isOpen && currentUser) {
      apiFetch("/api/users")
        .then((res) => res.json())
        .then((data) => {
          setUsers(data.filter((u: any) => u.username !== currentUser.username));
        });
      loadSaved();
      setContactError("");
    }
  }, [isOpen, currentUser]);

  const addContact = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newUsername.trim() && !newPhone.trim()) {
      setContactError("Informe o username ou o telefone");
      return;
    }
    setContactBusy(true);
    setContactError("");
    try {
      const res = await apiFetch("/api/contacts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          label: newLabel,
          username: newUsername.trim(),
          phone: newPhone.trim(),
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setContactError(data.error || "Não foi possível salvar");
        return;
      }
      setNewLabel("");
      setNewUsername("");
      setNewPhone("");
      loadSaved();
    } catch {
      setContactError("Falha de conexão");
    } finally {
      setContactBusy(false);
    }
  };

  const removeContact = async (id: number) => {
    await apiFetch(`/api/contacts/${id}`, { method: "DELETE" }).catch(() => {});
    loadSaved();
  };

  const filteredUsers = users.filter((u) =>
    u.username.toLowerCase().includes(searchQuery.toLowerCase()),
  );

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4">
      <div className="bg-white dark:bg-gray-800 rounded-2xl w-full max-w-md overflow-hidden shadow-2xl flex flex-col max-h-[85vh]">
        <div className="p-4 border-b border-gray-100 dark:border-gray-700 flex justify-between items-center bg-gray-50 dark:bg-gray-900">
          <h2 className="font-bold text-gray-800 dark:text-gray-100">Nova Conversa</h2>
          <button onClick={onClose} className="text-gray-500 hover:text-gray-700">
            <X size={20} />
          </button>
        </div>

        <div className="flex gap-2 p-3 border-b border-gray-100 dark:border-gray-700">
          <button
            onClick={() => setTab("all")}
            className={cn(
              "flex-1 text-sm font-medium py-1.5 rounded-lg transition-colors",
              tab === "all"
                ? "bg-emerald-600 text-white"
                : "bg-gray-100 dark:bg-gray-700 text-gray-600 dark:text-gray-300",
            )}
          >
            Todos
          </button>
          <button
            onClick={() => setTab("saved")}
            className={cn(
              "flex-1 text-sm font-medium py-1.5 rounded-lg transition-colors",
              tab === "saved"
                ? "bg-emerald-600 text-white"
                : "bg-gray-100 dark:bg-gray-700 text-gray-600 dark:text-gray-300",
            )}
          >
            Contatos salvos ({saved.length})
          </button>
        </div>

        {tab === "saved" ? (
          <>
            <form
              onSubmit={addContact}
              className="p-3 border-b border-gray-100 dark:border-gray-700 space-y-2"
            >
              <input
                type="text"
                value={newLabel}
                onChange={(e) => setNewLabel(e.target.value)}
                placeholder="Nome (opcional)"
                className="w-full border border-gray-200 dark:border-gray-600 rounded-xl px-3 py-2 text-sm bg-gray-50 dark:bg-gray-900 dark:text-gray-100 outline-none focus:border-emerald-500"
              />
              <div className="flex gap-2">
                <input
                  type="text"
                  value={newUsername}
                  onChange={(e) => setNewUsername(e.target.value)}
                  placeholder="Username"
                  className="flex-1 min-w-0 border border-gray-200 dark:border-gray-600 rounded-xl px-3 py-2 text-sm bg-gray-50 dark:bg-gray-900 dark:text-gray-100 outline-none focus:border-emerald-500"
                />
                <input
                  type="tel"
                  value={newPhone}
                  onChange={(e) => setNewPhone(e.target.value)}
                  placeholder="Telefone"
                  className="flex-1 min-w-0 border border-gray-200 dark:border-gray-600 rounded-xl px-3 py-2 text-sm bg-gray-50 dark:bg-gray-900 dark:text-gray-100 outline-none focus:border-emerald-500"
                />
                <button
                  type="submit"
                  disabled={contactBusy}
                  title="Salvar contato"
                  className="px-3 py-2 rounded-xl bg-emerald-600 text-white text-sm font-medium hover:bg-emerald-700 disabled:opacity-50"
                >
                  <Plus size={16} />
                </button>
              </div>
              {contactError && <p className="text-xs text-red-500">{contactError}</p>}
            </form>

            <div className="flex-1 overflow-y-auto p-2 custom-scrollbar">
              {saved.length === 0 ? (
                <p className="text-sm text-gray-500 text-center py-8">
                  Nenhum contato salvo. Adicione por username ou telefone — quando a conta existir,
                  aparece "Iniciar conversa" aqui.
                </p>
              ) : (
                saved.map((c) => (
                  <div
                    key={c.id}
                    className="flex items-center gap-3 p-3 hover:bg-gray-50 dark:hover:bg-gray-700 rounded-xl transition-colors"
                  >
                    <div className="w-12 h-12 rounded-full bg-emerald-100 dark:bg-emerald-900 flex items-center justify-center shrink-0 overflow-hidden">
                      {c.avatar ? (
                        <img src={c.avatar} className="w-full h-full object-cover" />
                      ) : (
                        <User size={24} className="text-emerald-600" />
                      )}
                    </div>
                    <div className="flex-1 min-w-0">
                      <h3 className="font-semibold text-sm text-gray-800 dark:text-gray-100 truncate">
                        {c.label}
                      </h3>
                      <p className="text-xs text-gray-500 truncate">
                        {c.contactUsername ? `@${c.contactUsername}` : `📞 ${c.contactPhone}`}
                        {c.registered && c.username ? ` · @${c.username}` : ""}
                      </p>
                    </div>
                    {c.registered && c.username ? (
                      <button
                        onClick={() => {
                          onChatStart(c.username);
                          onClose();
                        }}
                        className="px-3 py-1.5 rounded-lg bg-emerald-600 text-white text-xs font-semibold hover:bg-emerald-700 shrink-0"
                      >
                        Iniciar conversa
                      </button>
                    ) : (
                      <span className="text-[10px] text-gray-400 shrink-0">Não registrado</span>
                    )}
                    <button
                      onClick={() => removeContact(c.id)}
                      title="Remover contato"
                      className="p-1.5 rounded-full hover:bg-red-50 text-gray-400 hover:text-red-500 shrink-0"
                    >
                      <Trash2 size={14} />
                    </button>
                  </div>
                ))
              )}
            </div>
          </>
        ) : (
          <>
            <div className="p-3 border-b border-gray-100 dark:border-gray-700">
              <div className="relative">
                <Search
                  size={18}
                  className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400"
                />
                <input
                  type="text"
                  placeholder="Buscar contatos..."
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  className="w-full pl-10 pr-4 py-2 bg-gray-100 dark:bg-gray-700 border-transparent focus:bg-white dark:focus:bg-gray-600 focus:border-emerald-500 focus:ring-2 focus:ring-emerald-200 rounded-xl outline-none transition-all text-sm dark:text-gray-100"
                />
              </div>
            </div>
            <div className="flex-1 overflow-y-auto p-2 custom-scrollbar">
              {filteredUsers.length === 0 ? (
                <p className="text-sm text-gray-500 text-center py-8">Nenhum contato encontrado</p>
              ) : (
                filteredUsers.map((u) => (
                  <div
                    key={u.username}
                    onClick={() => onChatStart(u.username)}
                    className="flex items-center gap-3 p-3 hover:bg-gray-50 dark:hover:bg-gray-700 rounded-xl cursor-pointer transition-colors"
                  >
                    <div className="w-12 h-12 rounded-full bg-emerald-100 flex items-center justify-center shrink-0 overflow-hidden">
                      {u.avatar ? (
                        <img src={u.avatar} className="w-full h-full object-cover" />
                      ) : (
                        <User size={24} className="text-emerald-600" />
                      )}
                    </div>
                    <div className="flex-1 min-w-0">
                      <h3 className="font-semibold text-gray-800 dark:text-gray-100 truncate">
                        {u.username}
                      </h3>
                      <p className="text-xs text-gray-500 truncate">{u.bio || "Disponível"}</p>
                    </div>
                  </div>
                ))
              )}
            </div>
          </>
        )}
      </div>
    </div>
  );
};

/** Fase 4: navegador Android fora do app InstantBR — é o único público que
 *  deve receber a oferta de instalar o APK (o próprio app nativo não). */
const isAndroidWeb = () =>
  !isNative() &&
  /Android/i.test(navigator.userAgent) &&
  !/iPhone|iPad|iPod/i.test(navigator.userAgent);

export default function App() {
  const [currentUser, setCurrentUser] = useState<any>(null);

  // Tema salvo: aplica a classe .dark no carregamento (tela de login/sidebar),
  // antes de qualquer chat abrir.
  useEffect(() => {
    try {
      document.documentElement.classList.toggle(
        "dark",
        localStorage.getItem("chat_theme") === "dark",
      );
    } catch {}
  }, []);
  const [isLogin, setIsLogin] = useState(true);
  const [authUsername, setAuthUsername] = useState("");
  const [authPassword, setAuthPassword] = useState("");
  const [authPhone, setAuthPhone] = useState("");
  const [authError, setAuthError] = useState("");
  // Fase 10 (2FA): token de curta duração pendente do código do autenticador.
  const [pending2FA, setPending2FA] = useState<string | null>(null);
  const [authCode, setAuthCode] = useState("");

  const [chats, setChats] = useState<Chat[]>([]);
  const chatsRef = useRef<Chat[]>([]);
  const [activeChatId, setActiveChatId] = useState<string | null>(null);
  const [messages, setMessages] = useState<Message[]>([]);
  const [socket, setSocket] = useState<WebSocket | null>(null);
  const [isSidebarOpen, setIsSidebarOpen] = useState(true);
  const [typingStatus, setTypingStatus] = useState<Record<string, boolean>>({});
  const typingTimeoutRef = useRef<Record<string, NodeJS.Timeout>>({});
  // Evita enviar user_typing a cada tecla: reenvia no máximo a cada 1,5s.
  const lastTypingSentRef = useRef<Record<string, number>>({});
  const [activeStatuses, setActiveStatuses] = useState<any[] | null>(null);
  const [statuses, setStatuses] = useState<any[]>([]);
  const [isCreateGroupOpen, setIsCreateGroupOpen] = useState(false);
  const [isProfileOpen, setIsProfileOpen] = useState(false);
  const [isContactListOpen, setIsContactListOpen] = useState(false);
  const [isGroupInfoOpen, setIsGroupInfoOpen] = useState(false);
  const [isAdminPanelOpen, setIsAdminPanelOpen] = useState(false);
  const [isBroadcastOpen, setIsBroadcastOpen] = useState(false);
  const [isCallsOpen, setIsCallsOpen] = useState(false);
  // Contato salvo que acabou de se registrar — banner "Iniciar conversa".
  const [contactJoined, setContactJoined] = useState<{ username: string; avatar?: string } | null>(
    null,
  );
  // Fase 4: oferta do app Android (InstantBR) — só em navegador Android e
  // nunca dentro do próprio app nativo. "snooze" guarda o "depois" (7 dias)
  // e "installed" evita oferecer de novo depois do download.
  const [apkInfo, setApkInfo] = useState<{ version: string; size: number } | null>(null);
  useEffect(() => {
    if (!currentUser || !isAndroidWeb()) return;
    try {
      if (localStorage.getItem("instantbr.apk.installed")) return;
      const snooze = Number(localStorage.getItem("instantbr.apk.snooze") || 0);
      if (snooze && Date.now() - snooze < 7 * 86_400_000) return;
    } catch {
      return;
    }
    let alive = true;
    fetch("/api/app/info")
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (alive && d?.available) setApkInfo({ version: d.version, size: d.size });
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [currentUser]);
  const [notifPrefs, setNotifPrefs] = useState<NotificationPrefs>(() => loadNotificationPrefs());
  const notifPrefsRef = useRef<NotificationPrefs>(notifPrefs);
  const [isConnected, setIsConnected] = useState(true);
  // Fila de mensagens escritas enquanto o socket estava fechado (Fase 7):
  // drenada no próximo onopen, na ordem original.
  const outboxRef = useRef(new Outbox());
  const [queuedCount, setQueuedCount] = useState(0);
  // Fase 8: paginação do histórico — true se há mensagens mais antigas acima
  // da página carregada; loadingOlderRef evita disparos duplos no scroll.
  const [hasMore, setHasMore] = useState(false);
  const loadingOlderRef = useRef(false);
  // Efémeras vencidas somem da UI sem esperar o sweep do servidor (5 min).
  useEffect(() => {
    const dropExpired = () =>
      setMessages((prev) =>
        prev.some((m) => m.expiresAt && Date.parse(m.expiresAt) <= Date.now())
          ? prev.filter((m) => !m.expiresAt || Date.parse(m.expiresAt) > Date.now())
          : prev,
      );
    const t = setInterval(dropExpired, 30_000);
    return () => clearInterval(t);
  }, []);
  const peerRef = useRef<RTCPeerConnection | null>(null);
  const localStreamRef = useRef<MediaStream | null>(null);
  const remoteStreamRef = useRef<MediaStream | null>(null);
  const localVideoRef = useRef<HTMLVideoElement | null>(null);
  const remoteVideoRef = useRef<HTMLVideoElement | null>(null);
  const [callInfo, setCallInfo] = useState<{
    active: boolean;
    incoming: boolean;
    from?: string;
    to?: string;
    chatId?: string;
    offer?: any;
    kind?: "voice" | "video";
    /** Eu iniciei e estou aguardando atender (DM ou grupo). */
    outgoing?: boolean;
    /** Roster da chamada em grupo (todos os participantes, incluindo eu). */
    participants?: string[];
  }>({ active: false, incoming: false });
  const [callStatus, setCallStatus] = useState<"Chamando" | "Conectado" | "Idle">("Idle");
  const [isMicOn, setIsMicOn] = useState(true);
  const [isCamOn, setIsCamOn] = useState(true);
  /** Aviso de degradação de mídia (sem câmera/mic) exibido na tela da chamada. */
  const [mediaWarning, setMediaWarning] = useState<string | null>(null);
  /** Dispositivos ausentes na chamada atual (botões ficam desabilitados). */
  const [callDevices, setCallDevices] = useState<{ camMissing: boolean; micMissing: boolean }>({
    camMissing: false,
    micMissing: false,
  });
  const [remoteMediaState, setRemoteMediaState] = useState<{ micOn: boolean; camOn: boolean }>({
    micOn: true,
    camOn: true,
  });
  const [showDevicePanel, setShowDevicePanel] = useState(false);
  const [audioInputs, setAudioInputs] = useState<MediaDeviceInfo[]>([]);
  const [videoInputs, setVideoInputs] = useState<MediaDeviceInfo[]>([]);
  const [selectedAudioId, setSelectedAudioId] = useState<string | null>(null);
  const [selectedVideoId, setSelectedVideoId] = useState<string | null>(null);
  const statsTimerRef = useRef<any>(null);
  const lastBytesRef = useRef<{ ts: number; bytes: number }>({ ts: 0, bytes: 0 });
  const [quality, setQuality] = useState<{ rtt?: number; bitrateKbps?: number; label: string }>({
    label: "—",
  });

  // --- Chamadas em grupo (mesh) e compartilhamento de tela -------------------
  // O socket e o callInfo vêm das closures do login nos handlers do WS; sem
  // refs, tudo que roda via evento usaria valores obsoletos (null/stale).
  const socketRef = useRef<WebSocket | null>(null);
  const callInfoRef = useRef(callInfo);
  const micOnRef = useRef(true);
  const camOnRef = useRef(true);
  /** Um peer por participante (chave = username do outro lado). */
  const peersRef = useRef<Map<string, RTCPeerConnection>>(new Map());
  /** ICE recebido antes do setRemoteDescription — enfileirado e descarregado. */
  const pendingIceRef = useRef<Map<string, any[]>>(new Map());
  /** Ofertas recebidas enquanto já estou em outra chamada no mesmo chat. */
  const pendingOffersRef = useRef<
    Map<string, { offer: any; kind: "voice" | "video"; chatId?: string; participants?: string[] }>
  >(new Map());
  const [remoteStreams, setRemoteStreams] = useState<Record<string, MediaStream>>({});
  const [remoteMediaStates, setRemoteMediaStates] = useState<
    Record<string, { micOn: boolean; camOn: boolean }>
  >({});
  const [isScreenSharing, setIsScreenSharing] = useState(false);
  const screenTrackRef = useRef<MediaStreamTrack | null>(null);
  const screenStreamRef = useRef<MediaStream | null>(null);

  useEffect(() => {
    callInfoRef.current = callInfo;
  }, [callInfo]);
  useEffect(() => {
    micOnRef.current = isMicOn;
  }, [isMicOn]);
  useEffect(() => {
    camOnRef.current = isCamOn;
  }, [isCamOn]);

  /**
   * Envio seguro: os handlers do WS não podem depender do `socket` do closure.
   * Devolve `false` quando a conexão está fechada — chamadas usam isso para
   * avisar em vez de descartar o sinal em silêncio.
   */
  const wsSend = (payload: unknown): boolean => {
    const s = socketRef.current;
    if (s && s.readyState === WebSocket.OPEN) {
      s.send(JSON.stringify(payload));
      return true;
    }
    return false;
  };

  const activeChatIdRef = useRef<string | null>(null);

  useEffect(() => {
    const storedUser = localStorage.getItem("chat_user");
    const storedToken = localStorage.getItem("chat_token");
    if (storedUser && storedToken) {
      try {
        setCurrentUser(JSON.parse(storedUser));
      } catch {
        localStorage.removeItem("chat_user");
        localStorage.removeItem("chat_token");
      }
    } else {
      localStorage.removeItem("chat_user");
      localStorage.removeItem("chat_token");
    }
  }, []);

  // Sessões antigas não têm `role` salvo: busca o perfil fresco (papel no
  // painel admin, bio/avatar/dob atualizados) uma vez por login. Depende só do
  // username para não entrar em loop com o próprio setCurrentUser.
  useEffect(() => {
    if (!currentUser?.username) return;
    apiFetch("/api/me")
      .then((res) => (res.ok ? res.json() : null))
      .then((me) => {
        if (!me) return;
        setCurrentUser((prev: any) => {
          if (!prev) return prev;
          const merged = { ...prev, ...me };
          try {
            localStorage.setItem("chat_user", JSON.stringify(merged));
          } catch {}
          return merged;
        });
      })
      .catch(() => {});
  }, [currentUser?.username]);

  // Link de convite ?join=CÓDIGO: entra no grupo (ou abre, se já membro)
  // assim que o usuário está logado. A URL é limpa na hora para o link não
  // ser reprocessado em refresh.
  useEffect(() => {
    if (!currentUser?.username) return;
    const params = new URLSearchParams(window.location.search);
    const code = params.get("join");
    if (!code) return;
    window.history.replaceState({}, "", window.location.pathname + window.location.hash);
    apiFetch("/api/groups/join", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ code }),
    })
      .then(async (res) => {
        const data = await res.json().catch(() => ({}) as any);
        const open = (chatId: string) => {
          setActiveChatId(chatId);
          if (window.innerWidth < 768) setIsSidebarOpen(false);
        };
        if (res.ok && data.chatId) {
          apiFetch("/api/chats")
            .then((r) => r.json())
            .then((list) => setChats(Array.isArray(list) ? list : []))
            .catch(() => {});
          open(data.chatId);
        } else if (res.status === 409 && data.chatId) {
          // Já é membro: só abre a conversa.
          open(data.chatId);
        } else if (res.status === 404) {
          alert("Convite inválido.");
        } else if (data.error) {
          alert(data.error);
        }
      })
      .catch(() => {});
  }, [currentUser?.username]);

  const finishLogin = (data: { token: string; user: any }) => {
    localStorage.setItem("chat_user", JSON.stringify(data.user));
    localStorage.setItem("chat_token", data.token);
    setCurrentUser(data.user);
    setPending2FA(null);
    setAuthCode("");
    // Ask for notification permission right after the login gesture.
    if (notifPrefs.enabled) {
      void requestNotificationPermission();
      // Android (InstantBR): cria canais e pede permissão de notificação.
      if (isNative()) void initNativeNotifications();
    }
  };

  const handleAuth = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthError("");
    try {
      // Fase 10 (2FA): segunda etapa — troca o token pendente pelo código.
      if (pending2FA) {
        const res = await fetch("/api/2fa/login", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ token: pending2FA, code: authCode }),
        });
        const data = await res.json();
        if (res.ok) {
          finishLogin(data);
        } else {
          setAuthError(data.error || "Código inválido");
        }
        return;
      }

      const res = await fetch(`/api/${isLogin ? "login" : "register"}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          username: authUsername,
          password: authPassword,
          // Telefone só no cadastro: casa com contatos salvos por número.
          ...(isLogin ? {} : { phone: authPhone }),
        }),
      });
      const data = await res.json();
      if (res.ok) {
        // 2FA ativo: o servidor devolve só o token de verificação.
        if (data.requires2FA) {
          setPending2FA(data.twoFactorToken);
          setAuthCode("");
          setAuthError("");
          return;
        }
        finishLogin(data);
      } else {
        setAuthError(data.error);
      }
    } catch (err) {
      setAuthError("Ocorreu um erro");
    }
  };

  const handleLogout = () => {
    endCall(false);
    // Revoga a sessão no servidor (best-effort, fetch puro: um 401 aqui não
    // deve acionar o redirect global do apiFetch, já que estamos saindo).
    const token = localStorage.getItem("chat_token");
    if (token) {
      void fetch("/api/logout", {
        method: "POST",
        headers: { Authorization: `Bearer ${token}` },
      }).catch(() => {});
    }
    localStorage.removeItem("chat_user");
    localStorage.removeItem("chat_token");
    setCurrentUser(null);
    setSocket(null);
    socketRef.current = null;
  };

  useEffect(() => {
    activeChatIdRef.current = activeChatId;
  }, [activeChatId]);

  useEffect(() => {
    chatsRef.current = chats;
  }, [chats]);

  /* --------------------------- Notifications ---------------------------- */

  useEffect(() => {
    notifPrefsRef.current = notifPrefs;
    saveNotificationPrefs(notifPrefs);
  }, [notifPrefs]);

  // Tab badge: shows how many unread messages are waiting.
  const totalUnread = chats.reduce((sum, chat) => sum + (chat.unreadCount || 0), 0);
  useEffect(() => {
    document.title = totalUnread > 0 ? `(${totalUnread}) EaE instant` : "EaE instant";
  }, [totalUnread]);

  // Native app: clear the notification tray as soon as the user comes back.
  useEffect(() => {
    if (!isNative()) return;
    const onVisible = () => {
      if (!document.hidden) void nativeCancelAll();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, []);

  const toggleNotifications = async () => {
    if (!notifPrefs.enabled) {
      // Enabling asks for permission while we still have a user gesture.
      await requestNotificationPermission();
      if (isNative()) await initNativeNotifications();
      setNotifPrefs((prev) => ({ ...prev, enabled: true }));
      if (!isNative() && notificationPermissionState() === "denied") {
        alert(
          "As notificações do navegador estão bloqueadas. Libere-as no cadeado da barra de endereço para recebê-las.",
        );
      }
    } else {
      setNotifPrefs((prev) => ({ ...prev, enabled: false }));
    }
  };

  const toggleMuteChat = (chatId: string) => {
    setNotifPrefs((prev) => ({
      ...prev,
      mutedChats: prev.mutedChats.includes(chatId)
        ? prev.mutedChats.filter((id) => id !== chatId)
        : [...prev.mutedChats, chatId],
    }));
  };

  // Fires for messages that arrive while the conversation is not on screen.
  const notifyIncomingMessage = (payload: Message) => {
    const prefs = notifPrefsRef.current;
    if (!prefs.enabled || payload.sender === currentUser?.username) return;
    if (prefs.mutedChats.includes(payload.chatId)) return;

    const isActiveChat = payload.chatId === activeChatIdRef.current;
    const isInBackground = document.hidden;
    if (!isInBackground && isActiveChat) return;

    const chatName = chatsRef.current.find((c) => c.id === payload.chatId)?.name || payload.sender;
    const preview = messagePreviewText(payload);

    playAlert("message");

    if (isInBackground) {
      const title = chatName;
      const body = chatName !== payload.sender ? `${payload.sender}: ${preview}` : preview;
      if (isNative()) {
        // WebView não tem Web Notifications: agenda uma notificação nativa.
        void nativeNotifyMessage({ title, body, chatId: payload.chatId, username: payload.sender });
      } else {
        showDesktopNotification({
          title,
          body,
          tag: payload.chatId,
          onClick: () => {
            window.focus();
            setActiveChatId(payload.chatId);
            setIsSidebarOpen(false);
          },
        });
      }
    }
  };

  /* ------------------------- Group management --------------------------- */

  const handleGroupUpdated = (chatId: string, patch: Partial<Chat>) => {
    setChats((prev) => prev.map((c) => (c.id === chatId ? { ...c, ...patch } : c)));
  };

  const handleGroupRemoved = (chatId: string) => {
    setChats((prev) => prev.filter((c) => c.id !== chatId));
    if (activeChatIdRef.current === chatId) {
      setActiveChatId(null);
      setIsSidebarOpen(true);
    }
  };

  const fetchStatuses = () => {
    if (currentUser) {
      apiFetch(`/api/status`)
        .then((res) => res.json())
        .then((data) => setStatuses(data));
    }
  };

  useEffect(() => {
    fetchStatuses();
    const interval = setInterval(fetchStatuses, 5 * 60 * 1000);
    return () => clearInterval(interval);
  }, [currentUser]);

  const handleStatusUpload = async (file: File, caption: string = "") => {
    try {
      const formData = new FormData();
      formData.append("file", file);

      const uploadRes = await apiFetch("/api/upload", {
        method: "POST",
        body: formData,
      });
      if (!uploadRes.ok) throw new Error("Falha no upload do status");
      const uploadData = await uploadRes.json();
      if (!uploadData.url) throw new Error("URL do status inválida");

      const type = file.type.startsWith("video/") ? "video" : "image";

      const statusRes = await apiFetch("/api/status", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          mediaUrl: uploadData.url,
          type: type,
          caption: caption,
        }),
      });
      if (!statusRes.ok) throw new Error("Falha ao publicar o status");

      fetchStatuses();
    } catch (err) {
      console.error("Failed to upload status", err);
      alert("Não foi possível publicar o status. Tente novamente.");
    }
  };

  // Status de texto: sem upload, só o caption vai para o servidor.
  const handleTextStatus = async (caption: string) => {
    try {
      const res = await apiFetch("/api/status", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ type: "text", caption }),
      });
      if (!res.ok) throw new Error("Falha ao publicar o status");
      fetchStatuses();
    } catch (err) {
      console.error("Failed to post text status", err);
      alert("Não foi possível publicar o status. Tente novamente.");
    }
  };

  useEffect(() => {
    if (!currentUser) return;

    // Fetch initial chats
    apiFetch(`/api/chats`)
      .then((res) => res.json())
      .then((data) => setChats(data));

    let ws: WebSocket;
    let reconnectTimeout: NodeJS.Timeout;
    let shouldReconnect = true;
    // true depois da 1ª conexão: distingue reconexão (precisa ressincronizar)
    // do fetch inicial que já roda acima.
    let hasConnected = false;

    const refreshChats = () => {
      apiFetch(`/api/chats`)
        .then((res) => res.json())
        .then((data) => setChats(Array.isArray(data) ? data : []))
        .catch(() => {});
    };

    // Envia o que ficou na fila enquanto esteve offline. Se o socket cair no
    // meio, o restante volta para a fila e sai na próxima reconexão.
    const flushOutbox = (target: WebSocket) => {
      const pending = outboxRef.current.drain();
      if (pending.length === 0) return;
      const unsent: Record<string, unknown>[] = [];
      for (const item of pending) {
        if (target.readyState !== WebSocket.OPEN) {
          unsent.push(item);
          continue;
        }
        try {
          target.send(JSON.stringify(item));
        } catch {
          unsent.push(item);
        }
      }
      outboxRef.current.restore(unsent);
      setQueuedCount(outboxRef.current.size);
    };

    const connectWebSocket = () => {
      // Setup WebSocket
      const protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
      ws = new WebSocket(`${protocol}//${window.location.host}/ws`);

      ws.onopen = () => {
        setIsConnected(true);
        ws.send(
          JSON.stringify({
            type: "user_online",
            payload: {
              userId: currentUser.username,
              token: localStorage.getItem("chat_token"),
            },
          }),
        );
        // Reconexão: o que chegou enquanto o socket esteve caído não vem pelo
        // broadcast — recarrega a lista (previews, badges, presença) e reenvia
        // as mensagens que ficaram na fila. As mensagens do chat ativo já são
        // recarregadas pelo effect de [socket] abaixo.
        if (hasConnected) refreshChats();
        hasConnected = true;
        flushOutbox(ws);
      };

      ws.onclose = () => {
        setIsConnected(false);
        if (shouldReconnect) {
          reconnectTimeout = setTimeout(connectWebSocket, 3000);
        }
      };

      ws.onerror = () => {
        setIsConnected(false);
      };

      ws.onmessage = async (event) => {
        const message = JSON.parse(event.data);
        if (message.type === "chat_message") {
          const payload = message.payload;

          // Send delivered receipt if it's not from current user
          if (payload.sender !== currentUser.username) {
            ws.send(
              JSON.stringify({
                type: "messages_delivered",
                payload: {
                  chatId: payload.chatId,
                  userId: currentUser.username,
                  messageId: payload.id,
                },
              }),
            );
          }

          if (payload.chatId === activeChatIdRef.current) {
            setMessages((prev) => [...prev, payload]);

            // Marca como lido apenas com a aba visível; em segundo plano o
            // badge permanece e o mark-as-read acontece ao voltar (ver
            // visibilitychange abaixo).
            if (payload.sender !== currentUser.username && !document.hidden) {
              ws.send(
                JSON.stringify({
                  type: "messages_read",
                  payload: {
                    chatId: payload.chatId,
                    userId: currentUser.username,
                  },
                }),
              );
            }
          }
          // Update chat list last message
          setChats((prev) =>
            prev
              .map((c) =>
                c.id === payload.chatId
                  ? {
                      ...c,
                      last_message: messagePreviewText(payload),
                      last_timestamp: payload.timestamp,
                      unreadCount:
                        payload.sender !== currentUser.username &&
                        (payload.chatId !== activeChatIdRef.current || document.hidden)
                          ? (c.unreadCount || 0) + 1
                          : c.unreadCount,
                    }
                  : c,
              )
              .sort(
                (a, b) =>
                  new Date(b.last_timestamp).getTime() - new Date(a.last_timestamp).getTime(),
              ),
          );

          // The conversation may have been deleted locally; fetch it again.
          if (!chatsRef.current.some((c) => c.id === payload.chatId)) {
            refreshChats();
          }

          notifyIncomingMessage(payload);
        } else if (message.type === "user_typing") {
          const { chatId, isTyping } = message.payload;
          setTypingStatus((prev) => ({ ...prev, [chatId]: !!isTyping }));
          // Expira o indicador: se o "digitando: false" nunca chegar (aba
          // fechada, rede caindo), o estado não fica travado para sempre.
          const timers = typingTimeoutRef.current;
          if (timers[chatId]) clearTimeout(timers[chatId]);
          if (isTyping) {
            timers[chatId] = setTimeout(() => {
              setTypingStatus((prev) => ({ ...prev, [chatId]: false }));
              delete timers[chatId];
            }, 6000);
          }
        } else if (message.type === "messages_delivered") {
          const { chatId, userId, messageId } = message.payload;
          if (chatId === activeChatIdRef.current && userId !== currentUser.username) {
            setMessages((prev) =>
              prev.map((m) =>
                m.sender === currentUser.username &&
                (messageId ? m.id === messageId : m.status === "sent")
                  ? { ...m, status: "delivered" }
                  : m,
              ),
            );
          }
        } else if (message.type === "messages_read") {
          const { chatId, userId, readTimestamp } = message.payload;
          if (chatId === activeChatIdRef.current && userId !== currentUser.username) {
            setMessages((prev) =>
              prev.map((m) =>
                m.sender === currentUser.username ? { ...m, status: "read", readTimestamp } : m,
              ),
            );
          }
        } else if (message.type === "add_reaction") {
          const { messageId, emoji, userId } = message.payload;
          setMessages((prev) =>
            prev.map((m) => {
              if (m.id === messageId) {
                const reactions = m.reactions || [];
                if (!reactions.some((r) => r.user === userId && r.emoji === emoji)) {
                  return {
                    ...m,
                    reactions: [...reactions, { user: userId, emoji }],
                  };
                }
              }
              return m;
            }),
          );
        } else if (message.type === "remove_reaction") {
          const { messageId, emoji, userId } = message.payload;
          setMessages((prev) =>
            prev.map((m) => {
              if (m.id === messageId) {
                return {
                  ...m,
                  reactions: (m.reactions || []).filter(
                    (r) => !(r.user === userId && r.emoji === emoji),
                  ),
                };
              }
              return m;
            }),
          );
        } else if (message.type === "delete_message") {
          const { messageId, chatId, lastMessage } = message.payload;
          setMessages((prev) =>
            prev
              .map((m) => (m.id === messageId ? { ...m, isDeleted: true } : m))
              // Efêmera vencida: some da UI em vez de virar "mensagem apagada".
              .filter((m) => !(m.id === messageId && m.expiresAt)),
          );
          // O servidor recalculou o preview da conversa (apagada pode ser a
          // última): aplica na lista senão fica texto velho até o refresh.
          if (typeof lastMessage === "string") {
            setChats((prev) =>
              prev.map((c) =>
                c.id === chatId
                  ? {
                      ...c,
                      last_message:
                        lastMessage ||
                        (c.id === "gemini"
                          ? "Converse com a IA"
                          : c.type === "group"
                            ? "Grupo criado"
                            : "Inicie uma conversa"),
                    }
                  : c,
              ),
            );
          }
        } else if (message.type === "poll_updated") {
          const { messageId, votes, votedBy, choice } = message.payload;
          setMessages((prev) =>
            prev.map((m) =>
              m.id === messageId
                ? {
                    ...m,
                    votes,
                    // O próprio voto vem em broadcast também (outra aba/dispositivo).
                    myVote: votedBy === currentUser.username ? choice : m.myVote,
                  }
                : m,
            ),
          );
        } else if (message.type === "message_edited") {
          const { messageId, content, editedAt } = message.payload;
          setMessages((prev) =>
            prev.map((m) => (m.id === messageId ? { ...m, content, editedAt } : m)),
          );
        } else if (message.type === "message_pinned") {
          const { messageId, pinned } = message.payload;
          setMessages((prev) => prev.map((m) => (m.id === messageId ? { ...m, pinned } : m)));
        } else if (message.type === "message_mentioned") {
          // Citado em um grupo: notifica mesmo com a conversa aberta.
          const { chatId, by, all } = message.payload;
          const prefs = notifPrefsRef.current;
          if (!prefs.enabled || prefs.mutedChats.includes(chatId) || by === currentUser.username)
            return;
          const chatName = chatsRef.current.find((c) => c.id === chatId)?.name || chatId;
          const mentionBody = all ? `${by} mencionou todos (@todos)` : `${by} mencionou você`;
          playAlert("message");
          if (isNative()) {
            void nativeNotifyMessage({
              title: chatName,
              body: mentionBody,
              chatId,
              username: by,
            });
          } else {
            showDesktopNotification({
              title: chatName,
              body: mentionBody,
              tag: `mention-${chatId}`,
              onClick: () => {
                window.focus();
                setActiveChatId(chatId);
                setIsSidebarOpen(false);
              },
            });
          }
        } else if (message.type === "clear_chat") {
          const { chatId } = message.payload;
          if (chatId === activeChatIdRef.current) setMessages([]);
          setChats((prev) =>
            prev.map((c) =>
              c.id === chatId ? { ...c, last_message: "Nenhuma mensagem", unreadCount: 0 } : c,
            ),
          );
        } else if (message.type === "delete_chat") {
          const { chatId } = message.payload;
          setChats((prev) => prev.filter((c) => c.id !== chatId));
          if (chatId === activeChatIdRef.current) {
            setActiveChatId(null);
            setMessages([]);
          }
        } else if (message.type === "user_status") {
          const { userId, isOnline, lastSeen } = message.payload;
          // Só DMs: um grupo com o mesmo nome do usuário não pode herdar a
          // presença dele.
          setChats((prev) =>
            prev.map((c) =>
              c.type === "dm" && c.name === userId ? { ...c, isOnline, lastSeen } : c,
            ),
          );
        } else if (message.type === "contact_registered") {
          // Alguém cujo contato eu tinha salvo (username ou telefone) acabou de
          // se registrar: oferece iniciar a conversa na hora.
          const u = message.payload;
          if (u?.username && u.username !== currentUser.username) {
            setContactJoined({ username: u.username, avatar: u.avatar });
          }
        } else if (message.type === "new_user") {
          const newUser = message.payload;
          if (newUser.username !== currentUser.username) {
            const id = dmChatId(currentUser.username, newUser.username);
            const newChat: Chat = {
              id,
              name: newUser.username,
              avatar: newUser.avatar,
              last_message: "Inicie uma conversa",
              last_timestamp: new Date(0).toISOString(),
            };
            setChats((prev) => {
              if (prev.find((c) => c.id === id)) return prev;
              return [...prev, newChat].sort(
                (a, b) =>
                  new Date(b.last_timestamp).getTime() - new Date(a.last_timestamp).getTime(),
              );
            });
          }
        } else if (message.type === "new_group") {
          const newGroup = message.payload;
          setChats((prev) => {
            if (prev.find((c) => c.id === newGroup.id)) return prev;
            return [newGroup, ...prev].sort(
              (a, b) => new Date(b.last_timestamp).getTime() - new Date(a.last_timestamp).getTime(),
            );
          });
        } else if (message.type === "new_status") {
          const newStatus = message.payload;
          setStatuses((prev) =>
            prev.some((s) => s.id === newStatus.id) ? prev : [newStatus, ...prev],
          );
        } else if (message.type === "status_deleted") {
          const deletedId = message.payload?.id;
          setStatuses((prev) => prev.filter((s) => s.id !== deletedId));
          setActiveStatuses((prev) => (prev ? prev.filter((s) => s.id !== deletedId) : prev));
        } else if (message.type === "auth_error") {
          handleLogout();
        } else if (message.type === "group_updated") {
          const { chatId, name, members, memberCount, about, avatar, adminsOnlySend } =
            message.payload || {};
          if (!chatId) return;

          // I was removed from this group: drop it from my list entirely.
          if (
            Array.isArray(members) &&
            !members.some((m: GroupMember) => m.username === currentUser.username)
          ) {
            handleGroupRemoved(chatId);
            return;
          }

          setChats((prev) =>
            prev.map((c) =>
              c.id === chatId
                ? {
                    ...c,
                    ...(name ? { name } : {}),
                    ...(typeof memberCount === "number" ? { memberCount } : {}),
                    ...(typeof about === "string" ? { about } : {}),
                    ...(avatar ? { avatar } : {}),
                    ...(typeof adminsOnlySend === "boolean" ? { adminsOnlySend } : {}),
                    ...(Array.isArray(members)
                      ? {
                          isAdmin: members.some(
                            (m: GroupMember) => m.username === currentUser.username && m.isAdmin,
                          ),
                        }
                      : {}),
                  }
                : c,
            ),
          );

          // I was just added to a group that is not on my list yet.
          if (Array.isArray(members) && !chatsRef.current.some((c) => c.id === chatId)) {
            refreshChats();
          }
        } else if (message.type === "group_deleted") {
          const { chatId } = message.payload || {};
          if (chatId) handleGroupRemoved(chatId);
        } else if (message.type === "start_call") {
          const { chatId, from, to, offer, kind, participants } = message.payload || {};
          if (currentUser && to === currentUser.username && from && offer) {
            const callKind = kind === "voice" ? "voice" : "video";
            const roster: string[] | undefined =
              Array.isArray(participants) && participants.length
                ? participants.filter((p: any) => typeof p === "string")
                : undefined;
            const ci = callInfoRef.current;
            const busyOther =
              ci.chatId && chatId !== ci.chatId && (ci.active || ci.incoming || ci.outgoing);
            const activeHere = ci.active && chatId === ci.chatId;
            const outgoingHere = !ci.active && !ci.incoming && ci.outgoing && ci.chatId === chatId;

            if (busyOther) {
              // Ocupado em outra conversa: recusa com end_call direto ao remetente.
              wsSend({
                type: "end_call",
                payload: { chatId, from: currentUser.username, to: from },
              });
            } else if (activeHere) {
              // Já estou na chamada deste chat (mesh): responde na hora.
              void autoAnswerPeer(from, chatId, offer, callKind);
            } else if (outgoingHere) {
              // Início simultâneo: quem tem o username menor ignora a oferta
              // alheia (a dele será respondida), o maior descarta a própria e
              // responde — evita glare com duas ofertas para o mesmo par.
              if (currentUser.username > from) {
                void autoAnswerPeer(from, chatId, offer, callKind);
              }
            } else if (ci.incoming && ci.from === from && ci.chatId === chatId) {
              // Oferta repetida de quem já está tocando aqui — ignorada.
            } else if (ci.incoming && chatId === ci.chatId) {
              // Terceiro participante chegou enquanto decido atender.
              pendingOffersRef.current.set(from, {
                offer,
                kind: callKind,
                chatId,
                participants: roster,
              });
            } else {
              // Livre: mostra a UI de chamada recebida.
              setCallInfo({
                active: false,
                incoming: true,
                from,
                to: currentUser.username,
                chatId,
                offer,
                kind: callKind,
                participants: roster,
              });
              startRingtone();

              const prefs = notifPrefsRef.current;
              const callLabel =
                roster && roster.length > 1
                  ? "Chamada de grupo"
                  : callKind === "voice"
                    ? "Chamada de voz"
                    : "Chamada de vídeo";
              if (prefs.enabled && !(chatId && prefs.mutedChats.includes(chatId))) {
                playAlert("call");
                if (isNative()) {
                  void nativeNotifyCall({
                    title: `${callLabel} de ${from}`,
                    body: "Toque para atender",
                    chatId,
                  });
                } else {
                  showDesktopNotification({
                    title: `${callLabel} de ${from}`,
                    body: "Toque para atender",
                    tag: `call-${from}`,
                    onClick: () => window.focus(),
                  });
                }
              }
            }
          }
        } else if (message.type === "accept_call") {
          const { from, to, answer, chatId } = message.payload || {};
          if (!currentUser || to !== currentUser.username || !from || !answer) return;
          stopRingtones();
          const pc = peersRef.current.get(from) || peerRef.current;
          if (pc) {
            try {
              await pc.setRemoteDescription(new RTCSessionDescription(answer));
              await flushIce(from);
              setCallInfo((prev) => ({ ...prev, active: true, incoming: false, outgoing: false }));
              setCallStatus("Conectado");
              await processPendingOffers(chatId || callInfoRef.current.chatId);
            } catch (err) {
              // Catch vazio escondia falha ao aplicar a resposta do outro lado.
              console.error("Falha ao processar resposta de chamada:", err);
            }
          }
        } else if (message.type === "ice_candidate") {
          const { from, to, candidate } = message.payload || {};
          if (!currentUser || to !== currentUser.username) return;
          if (from) addIce(from, candidate);
        } else if (message.type === "media_state") {
          const { from, to, micOn, camOn } = message.payload || {};
          if (!currentUser || to !== currentUser.username) return;
          setRemoteMediaState({ micOn: !!micOn, camOn: !!camOn });
          if (from) {
            setRemoteMediaStates((prev) => ({
              ...prev,
              [from]: { micOn: !!micOn, camOn: !!camOn },
            }));
          }
        } else if (message.type === "end_call") {
          const { from, to, participants } = message.payload || {};
          const involvesMe = from === currentUser.username || to === currentUser.username;
          if (!involvesMe) return;
          if (Array.isArray(participants) && participants.length > 0) {
            // Grupo: só remove o par com quem saiu; a chamada segue com os demais.
            const leaving = from === currentUser.username ? to : from;
            if (leaving) {
              const pc = peersRef.current.get(leaving);
              if (pc) {
                try {
                  pc.close();
                } catch {}
                peersRef.current.delete(leaving);
                if (peerRef.current === pc) peerRef.current = null;
              }
              pendingIceRef.current.delete(leaving);
              pendingOffersRef.current.delete(leaving);
              setRemoteStreams((prev) => {
                if (!(leaving in prev)) return prev;
                const next = { ...prev };
                delete next[leaving];
                return next;
              });
              setRemoteMediaStates((prev) => {
                if (!(leaving in prev)) return prev;
                const next = { ...prev };
                delete next[leaving];
                return next;
              });
            }
            if (peersRef.current.size === 0) endCall(false);
          } else {
            endCall(false);
          }
        }
      };

      socketRef.current = ws;
      setSocket(ws);
    };

    connectWebSocket();

    return () => {
      shouldReconnect = false;
      clearTimeout(reconnectTimeout);
      if (ws) ws.close();
      // Logout/troca de usuário: não reenviar nada do usuário anterior.
      outboxRef.current.clear();
      setQueuedCount(0);
    };
  }, [currentUser]); // Connect when user logs in

  /** Fase 8: carrega a página anterior (mais antigas) e prependa na lista.
   *  Retorna se alguma mensagem entrou (o ChatWindow usa para o scroll). */
  const loadOlderMessages = async (): Promise<boolean> => {
    if (!activeChatId || loadingOlderRef.current) return false;
    const oldestId = messages[0]?.id;
    if (!oldestId || !hasMore) return false;
    loadingOlderRef.current = true;
    try {
      const res = await apiFetch(`/api/messages/${activeChatId}?before=${oldestId}&limit=50`);
      const data = await res.json();
      const older = Array.isArray(data?.messages) ? data.messages : [];
      setHasMore(!!data?.hasMore);
      // `changed` é calculado fora do updater: ele pode rodar adiado e o
      // ChatWindow precisa do retorno para decidir se compensa o scroll.
      const known = new Set(messages.map((m: any) => m.id));
      const extras = older.filter((m: any) => !known.has(m.id));
      setMessages((prev) => {
        const ids = new Set(older.map((m: any) => m.id));
        return [...older, ...prev.filter((m: any) => !ids.has(m.id))];
      });
      return extras.length > 0;
    } catch {
      // Falha de rede: o próximo scroll tenta de novo.
      return false;
    } finally {
      loadingOlderRef.current = false;
    }
  };

  /**
   * Fase 8: busca server-side (FTS5). O que achar entra no estado `messages`
   * (ordenado por id) e o filtro local de highlight passa a enxergar — sem
   * precisar de UI nova de resultados.
   */
  const searchMessagesServer = async (q: string) => {
    const query = q.trim();
    if (!activeChatId || query.length < 2) return;
    try {
      const res = await apiFetch(
        `/api/messages/${activeChatId}/search?q=${encodeURIComponent(query)}&limit=50`,
      );
      const data = await res.json();
      const found = Array.isArray(data?.messages) ? data.messages : [];
      if (found.length === 0) return;
      setMessages((prev) => {
        const have = new Set(prev.map((m: any) => m.id));
        const extras = found.filter((m: any) => !have.has(m.id));
        if (extras.length === 0) return prev;
        return [...prev, ...extras].sort((a: any, b: any) => a.id - b.id);
      });
    } catch {
      // Busca falhou: mantém o filtro local com o que já está carregado.
    }
  };

  useEffect(() => {
    if (activeChatId && currentUser) {
      // Cancela o fetch anterior ao trocar de conversa: sem isso a resposta
      // antiga pode chegar depois e misturar mensagens de outro chat.
      const controller = new AbortController();
      setMessages([]);
      setHasMore(false);

      apiFetch(`/api/messages/${activeChatId}?limit=50`, { signal: controller.signal })
        .then((res) => res.json())
        .then((data) => {
          if (controller.signal.aborted) return;
          setHasMore(!!data?.hasMore);
          // Merge em vez de replace: uma broadcast que chegue durante o fetch
          // (reconexão com fila) não pode ser descartada pela resposta velha.
          setMessages((prev) => {
            const list = Array.isArray(data?.messages) ? data.messages : [];
            const ids = new Set(list.map((m: any) => m.id));
            const extras = prev.filter((m: any) => !ids.has(m.id));
            return extras.length ? [...list, ...extras] : list;
          });

          // Com a aba em segundo plano o badge permanece; ao voltar o listener
          // de visibilitychange faz o mark-as-read.
          if (document.hidden) return;

          setChats((prev) =>
            prev.map((c) => (c.id === activeChatId ? { ...c, unreadCount: 0 } : c)),
          );

          // Mark as read when opening chat
          if (socket && socket.readyState === WebSocket.OPEN) {
            socket.send(
              JSON.stringify({
                type: "messages_read",
                payload: { chatId: activeChatId, userId: currentUser.username },
              }),
            );
          }
        })
        .catch(() => {
          // Fetch cancelado (troca de conversa) ou falha de rede — ignorado.
        });

      if (window.innerWidth < 768) {
        setIsSidebarOpen(false);
      }

      return () => controller.abort();
    }
  }, [activeChatId, socket, currentUser]);

  // Ao voltar para a aba com uma conversa aberta, marca como lida o que chegou
  // em segundo plano (badge volta a zero junto com o receipt).
  useEffect(() => {
    const onVisible = () => {
      if (document.hidden) return;
      const chatId = activeChatIdRef.current;
      if (!chatId || !currentUser || !socket || socket.readyState !== WebSocket.OPEN) return;
      socket.send(
        JSON.stringify({
          type: "messages_read",
          payload: { chatId, userId: currentUser.username },
        }),
      );
      setChats((prev) => prev.map((c) => (c.id === chatId ? { ...c, unreadCount: 0 } : c)));
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, [currentUser, socket]);

  const sendMessage = async (
    content: string,
    type: "text" | "image" | "audio" | "location" | "video" | "poll" | "file" = "text",
    mediaUrl?: string,
    replyToId?: number,
    ephemeral = false,
  ) => {
    if (!socket || !activeChatId || !currentUser) return;

    const msg = {
      type: "chat_message",
      payload: {
        sender: currentUser.username,
        content,
        chatId: activeChatId,
        type,
        mediaUrl,
        replyToId,
        // Só sai no payload quando marcado: o servidor ignora o resto.
        ...(ephemeral ? { ephemeral: true } : {}),
      },
    };

    // Socket fechado: em vez de perder a mensagem, enfileira — o próximo
    // onopen drena a fila na ordem original (banner mostra o tamanho).
    if (socket.readyState !== WebSocket.OPEN) {
      outboxRef.current.enqueue(msg);
      setQueuedCount(outboxRef.current.size);
      return;
    }

    try {
      socket.send(JSON.stringify(msg));
    } catch (err) {
      console.error("Failed to send message", err);
      // Send lançou (socket caiu entre a checagem e aqui): guarda para reenviar.
      outboxRef.current.enqueue(msg);
      setQueuedCount(outboxRef.current.size);
      return;
    }

    // Chat IA: a resposta agora vem do servidor (evento chat_message com
    // sender "Gemini") — nada é chamado do bundle do client.
  };

  // Enquete: o servidor faz upsert (trocar de opção é permitido) e reemite
  // `poll_updated` com os totais para todos os participantes.
  const handlePollVote = (messageId: number, choice: number) => {
    if (!socket || !activeChatId) return;
    const msg = messages.find((m) => m.id === messageId);
    if (!msg || msg.type !== "poll" || msg.isDeleted) return;
    socket.send(
      JSON.stringify({
        type: "poll_vote",
        payload: { messageId, choice, chatId: activeChatId },
      }),
    );
  };

  const handleForwardMessage = (targetChatId: string, messageIds: number[]) => {
    if (!socket || !currentUser) return;

    messageIds.forEach((id) => {
      const originalMessage = messages.find((m) => m.id === id);
      if (originalMessage) {
        const msg = {
          type: "chat_message",
          payload: {
            sender: currentUser.username,
            content: originalMessage.content,
            chatId: targetChatId,
            type: originalMessage.type,
            mediaUrl: originalMessage.mediaUrl,
            // Atribuição: preserva o autor original (e a origem da cadeia se a
            // mensagem já era um encaminhamento).
            forwardedFrom: originalMessage.forwardedFrom || originalMessage.sender,
          },
        };
        // Mesmo send-or-queue do envio normal: offline enfileira (Fase 7).
        if (socket.readyState === WebSocket.OPEN) {
          try {
            socket.send(JSON.stringify(msg));
          } catch {
            outboxRef.current.enqueue(msg);
            setQueuedCount(outboxRef.current.size);
          }
        } else {
          outboxRef.current.enqueue(msg);
          setQueuedCount(outboxRef.current.size);
        }
      }
    });

    setActiveChatId(targetChatId);
  };

  const handleDeleteMessage = (messageId: number) => {
    if (socket && activeChatId) {
      socket.send(
        JSON.stringify({
          type: "delete_message",
          payload: { messageId, chatId: activeChatId },
        }),
      );
    }
  };

  const handleEditMessage = (messageId: number, content: string) => {
    if (socket && activeChatId && content.trim()) {
      socket.send(
        JSON.stringify({
          type: "edit_message",
          payload: { messageId, chatId: activeChatId, content: content.trim() },
        }),
      );
    }
  };

  const handlePinMessage = (messageId: number, pinned: boolean) => {
    if (socket && activeChatId) {
      socket.send(
        JSON.stringify({
          type: "pin_message",
          payload: { messageId, chatId: activeChatId, pinned },
        }),
      );
    }
  };

  const handleTyping = (isTyping: boolean) => {
    if (socket && activeChatId) {
      // Throttle no "digitando": o ChatWindow já faz debounce do `false`, mas
      // o `true` era disparado a cada tecla e inundava o WebSocket.
      if (isTyping) {
        const last = lastTypingSentRef.current[activeChatId] || 0;
        if (Date.now() - last < 1500) return;
        lastTypingSentRef.current[activeChatId] = Date.now();
      }
      socket.send(
        JSON.stringify({
          type: "user_typing",
          payload: { chatId: activeChatId, isTyping },
        }),
      );
    }
  };

  const handleReaction = (messageId: number, emoji: string) => {
    if (socket && activeChatId) {
      const msg = messages.find((m) => m.id === messageId);
      const hasReacted = msg?.reactions?.some(
        (r) => r.user === currentUser.username && r.emoji === emoji,
      );

      socket.send(
        JSON.stringify({
          type: hasReacted ? "remove_reaction" : "add_reaction",
          payload: {
            messageId,
            chatId: activeChatId,
            emoji,
            userId: currentUser.username,
          },
        }),
      );
    }
  };

  const handleClearChat = () => {
    if (socket && activeChatId) {
      socket.send(
        JSON.stringify({
          type: "clear_chat",
          payload: { chatId: activeChatId },
        }),
      );
      setMessages([]);
    }
  };

  const handleDeleteChat = () => {
    if (socket && activeChatId) {
      // Chat da IA é permanente: o servidor converte "apagar" em limpeza de
      // histórico e responde `clear_chat`, que já atualiza a lista. Remover a
      // entrada aqui faria ela sumir até o próximo refresh.
      if (activeChatId === "gemini") {
        socket.send(JSON.stringify({ type: "delete_chat", payload: { chatId: activeChatId } }));
        return;
      }
      socket.send(
        JSON.stringify({
          type: "delete_chat",
          payload: { chatId: activeChatId },
        }),
      );
      setChats((prev) => prev.filter((c) => c.id !== activeChatId));
      setActiveChatId(null);
      setIsSidebarOpen(true);
    }
  };

  const activeChat = chats.find((c) => c.id === activeChatId) || null;
  const otherUserInDM = activeChat && activeChat.id?.startsWith("dm-") ? activeChat.name : null;

  /**
   * Garante mídia local com degradação máxima (escolha do usuário):
   *  1. vídeo+áudio → perfeito;
   *  2. sem câmera/bloqueada → tenta só áudio ("atendendo só com áudio");
   *  3. sem microfone/negado → entra "só para ouvir" (sem lançar erro).
   * Sempre devolve os flags + um aviso quando degradou, com diagnóstico
   * (quantos dispositivos o navegador enxerga) e guia de liberação.
   */
  const ensureLocalMedia = async (
    kind: "voice" | "video",
  ): Promise<{ camMissing: boolean; micMissing: boolean; warning: string | null }> => {
    const needsVideo = kind === "video";

    // Stream antigo com tracks encerradas (chamada anterior) não serve: pedir
    // de novo senão o PC recebe mídia morta e a chamada "nunca conecta".
    if (localStreamRef.current) {
      const hasLiveTrack = localStreamRef.current.getTracks().some((t) => t.readyState === "live");
      if (!hasLiveTrack) {
        localStreamRef.current.getTracks().forEach((t) => t.stop());
        localStreamRef.current = null;
      }
    }

    // Reutiliza só com as tracks que a chamada precisa: sem essa checagem uma
    // chamada de vídeo recebia stream de áudio antigo e o outro lado ficava
    // sem imagem (só verificava "alguma track live").
    if (localStreamRef.current) {
      const hasAudio = localStreamRef.current.getAudioTracks().some((t) => t.readyState === "live");
      const hasVideo = localStreamRef.current.getVideoTracks().some((t) => t.readyState === "live");
      if (hasAudio && (!needsVideo || hasVideo)) {
        return { camMissing: false, micMissing: false, warning: null };
      }
      localStreamRef.current.getTracks().forEach((t) => t.stop());
      localStreamRef.current = null;
    }

    const attach = (stream: MediaStream) => {
      localStreamRef.current = stream;
      if (localVideoRef.current) {
        // @ts-ignore
        localVideoRef.current.srcObject = stream;
      }
    };

    // Diagnóstico: distingue "sem hardware" de "permissão negada".
    const deviceSummary = async () => {
      try {
        const devices = await navigator.mediaDevices.enumerateDevices();
        const cams = devices.filter((d) => d.kind === "videoinput").length;
        const mics = devices.filter((d) => d.kind === "audioinput").length;
        return `${cams} câmera(s) e ${mics} microfone(s) visíveis`;
      } catch {
        return "não foi possível listar os dispositivos";
      }
    };
    const permissionGuide =
      "Guia: libere o acesso no ícone da barra de endereço, confira a privacidade do Windows e, no Brave, os Shields.";

    if (!navigator.mediaDevices?.getUserMedia) {
      return {
        camMissing: true,
        micMissing: true,
        warning: `Não foi possível acessar microfone/câmera neste navegador. ${permissionGuide}`,
      };
    }

    let lastErrorName = "";
    const attempt = async (constraints: MediaStreamConstraints): Promise<MediaStream | null> => {
      try {
        const stream = await navigator.mediaDevices.getUserMedia(constraints);
        const tracks = stream.getTracks();
        if (!tracks.some((t) => t.readyState === "live")) {
          tracks.forEach((t) => t.stop());
          lastErrorName = "NotReadableError";
          return null;
        }
        return stream;
      } catch (err: any) {
        lastErrorName = err?.name || "Error";
        return null;
      }
    };
    const isPermission = (name: string) =>
      name === "NotAllowedError" || name === "PermissionDeniedError";

    if (needsVideo) {
      const full = await attempt({ video: true, audio: true });
      if (full) {
        attach(full);
        return { camMissing: false, micMissing: false, warning: null };
      }
      const camError = lastErrorName;
      const audioOnly = await attempt({ audio: true });
      if (audioOnly) {
        attach(audioOnly);
        const summary = await deviceSummary();
        return {
          camMissing: true,
          micMissing: false,
          warning: isPermission(camError)
            ? `Câmera bloqueada — atendendo só com áudio. ${permissionGuide} (${summary}).`
            : `Sem câmera — atendendo só com áudio. (${summary})`,
        };
      }
      const summary = await deviceSummary();
      return {
        camMissing: true,
        micMissing: true,
        warning: isPermission(lastErrorName)
          ? `Permissão de microfone/câmera negada — você entrou só para ouvir. ${permissionGuide} (${summary}).`
          : `Nenhum microfone encontrado — você entrou só para ouvir. (${summary})`,
      };
    }

    const audio = await attempt({ audio: true });
    if (audio) {
      attach(audio);
      return { camMissing: false, micMissing: false, warning: null };
    }
    const summary = await deviceSummary();
    return {
      camMissing: false,
      micMissing: true,
      warning: isPermission(lastErrorName)
        ? `Permissão de microfone negada — você entrou só para ouvir. ${permissionGuide} (${summary}).`
        : `Nenhum microfone encontrado — você entrou só para ouvir. (${summary})`,
    };
  };

  /**
   * Aplica o resultado do ensureLocalMedia na UI (aviso + botões) e devolve
   * o que deve ser anunciado ao outro lado via media_state — honesto: sem
   * câmera o camOn sai `false` em vez de sempre `true`.
   */
  const applyMediaResult = (
    kind: "voice" | "video",
    media: { camMissing: boolean; micMissing: boolean; warning: string | null },
  ) => {
    setMediaWarning(media.warning);
    setCallDevices({
      camMissing: kind === "video" ? media.camMissing : false,
      micMissing: media.micMissing,
    });
    const micOk = !media.micMissing;
    setIsMicOn(micOk);
    micOnRef.current = micOk;
    if (kind === "video") {
      const camOk = !media.camMissing;
      setIsCamOn(camOk);
      camOnRef.current = camOk;
    }
    return { micOk, camOk: kind === "video" && !media.camMissing };
  };

  const createPeer = async (
    target: string,
    chatIdOverride?: string,
  ): Promise<RTCPeerConnection | null> => {
    const callChatId = chatIdOverride || activeChatId;
    let iceServers = [
      { urls: "stun:stun.l.google.com:19302" },
      { urls: "stun:stun1.l.google.com:19302" },
    ] as any[];
    try {
      const res = await apiFetch("/api/ice");
      const data = await res.json();
      if (Array.isArray(data.iceServers)) {
        iceServers = data.iceServers;
      }
    } catch {}
    // Um peer por participante: substitui (fechando) um par anterior se existir.
    const previous = peersRef.current.get(target);
    if (previous) {
      try {
        previous.close();
      } catch {}
      if (peerRef.current === previous) peerRef.current = null;
    }
    const pc = new RTCPeerConnection({ iceServers });
    pc.onicecandidate = (e) => {
      if (e.candidate && callChatId && currentUser) {
        wsSend({
          type: "ice_candidate",
          payload: {
            chatId: callChatId,
            from: currentUser.username,
            to: target,
            candidate: e.candidate,
          },
        });
      }
    };
    pc.ontrack = (e) => {
      const stream = e.streams[0];
      // No grupo cada par tem seu próprio stream; o DM mantém o caminho
      // antigo do <video> grande (remoteVideoRef).
      setRemoteStreams((prev) => ({ ...prev, [target]: stream }));
      if (peersRef.current.size <= 1) {
        remoteStreamRef.current = stream;
        if (remoteVideoRef.current) {
          // @ts-ignore
          remoteVideoRef.current.srcObject = stream;
        }
      }
    };
    pc.onconnectionstatechange = () => {
      if (pc.connectionState === "connected") setCallStatus("Conectado");
    };
    // start stats polling
    if (statsTimerRef.current) clearInterval(statsTimerRef.current);
    statsTimerRef.current = setInterval(async () => {
      try {
        const stats = await pc.getStats();
        let rtt: number | undefined;
        let bytesNow: number | undefined;
        let tsNow: number | undefined;
        stats.forEach((r) => {
          if (r.type === "candidate-pair" && (r as any).currentRoundTripTime) {
            const v = (r as any).currentRoundTripTime;
            rtt = Math.round(v * 1000);
          }
          if ((r.type === "outbound-rtp" || r.type === "inbound-rtp") && (r as any).bytesSent) {
            bytesNow = (r as any).bytesSent;
            tsNow = (r as any).timestamp;
          }
        });
        let bitrateKbps: number | undefined = undefined;
        if (bytesNow !== undefined && tsNow !== undefined) {
          if (lastBytesRef.current.bytes && lastBytesRef.current.ts) {
            const deltaBytes = bytesNow - lastBytesRef.current.bytes;
            const deltaTime = (tsNow - lastBytesRef.current.ts) / 1000;
            bitrateKbps =
              deltaTime > 0 ? Math.round((deltaBytes * 8) / 1000 / deltaTime) : undefined;
          }
          lastBytesRef.current = { bytes: bytesNow, ts: tsNow };
        }
        const label =
          rtt !== undefined && bitrateKbps !== undefined
            ? rtt < 80 && bitrateKbps > 800
              ? "Excelente"
              : rtt < 150 && bitrateKbps > 400
                ? "Boa"
                : rtt < 300 && bitrateKbps > 200
                  ? "Regular"
                  : "Ruim"
            : "—";
        setQuality({ rtt, bitrateKbps, label });
      } catch {}
    }, 1000);
    if (localStreamRef.current) {
      localStreamRef.current
        .getTracks()
        .forEach((t) => pc.addTrack(t, localStreamRef.current as MediaStream));
    }
    peersRef.current.set(target, pc);
    peerRef.current = pc;
    return pc;
  };

  const sendMediaState = (
    micOn: boolean,
    camOn: boolean,
    targetOverride?: string,
    chatIdOverride?: string,
  ) => {
    if (!currentUser) return;
    const info = callInfoRef.current;
    const target =
      targetOverride || (info.to && info.to !== currentUser.username ? info.to : info.from);
    if (!target) return;
    wsSend({
      type: "media_state",
      payload: {
        chatId: chatIdOverride || info.chatId,
        from: currentUser.username,
        to: target,
        micOn,
        camOn,
      },
    });
  };

  /** Repassa microfone/câmera a todos os participantes (DM = só o par). */
  const broadcastMediaState = (micOn: boolean, camOn: boolean, chatIdOverride?: string) => {
    if (!currentUser) return;
    const info = callInfoRef.current;
    const chatId = chatIdOverride || info.chatId;
    const targets =
      info.participants && info.participants.length
        ? info.participants.filter((p) => p !== currentUser.username)
        : [info.to && info.to !== currentUser.username ? info.to : info.from].filter(
            (t): t is string => !!t,
          );
    for (const t of targets) sendMediaState(micOn, camOn, t, chatId);
  };

  /** ICE: adiciona agora ou enfileira até o setRemoteDescription. */
  const addIce = (from: string, candidate: any) => {
    if (!candidate) return;
    const pc = peersRef.current.get(from) || peerRef.current;
    if (pc && pc.remoteDescription) {
      pc.addIceCandidate(new RTCIceCandidate(candidate)).catch(() => {});
    } else {
      const queue = pendingIceRef.current.get(from) || [];
      queue.push(candidate);
      pendingIceRef.current.set(from, queue);
    }
  };

  const flushIce = async (from: string) => {
    const pc = peersRef.current.get(from);
    const queue = pendingIceRef.current.get(from);
    if (!pc || !queue) return;
    pendingIceRef.current.delete(from);
    for (const candidate of queue) {
      try {
        await pc.addIceCandidate(new RTCIceCandidate(candidate));
      } catch {}
    }
  };

  /**
   * Responde uma oferta recebida sem UI (já estou na chamada do chat, ou
   * início simultâneo). Usa refs/params porque roda dentro do closure do WS.
   */
  const autoAnswerPeer = async (
    from: string,
    chatId: string,
    offer: any,
    kind: "voice" | "video",
  ) => {
    if (!currentUser) return;
    try {
      const media = await ensureLocalMedia(kind);
      const { micOk, camOk } = applyMediaResult(kind, media);
      let pc = peersRef.current.get(from);
      if (pc && pc.signalingState === "have-local-offer") {
        // Glare: minha oferta para este par ainda não foi respondida —
        // descarto a minha e assumo a papel de quem responde.
        try {
          pc.close();
        } catch {}
        peersRef.current.delete(from);
        if (peerRef.current === pc) peerRef.current = null;
        pc = undefined;
      }
      if (!pc) pc = (await createPeer(from, chatId)) as RTCPeerConnection;
      if (!pc) return;
      await pc.setRemoteDescription(new RTCSessionDescription(offer));
      await flushIce(from);
      const answer = await pc.createAnswer();
      await pc.setLocalDescription(answer);
      if (
        !wsSend({
          type: "accept_call",
          payload: { chatId, from: currentUser.username, to: from, answer },
        })
      ) {
        throw new Error("Conexão perdida — tente de novo em instantes.");
      }
      setCallInfo((prev) => ({
        ...prev,
        active: true,
        incoming: false,
        outgoing: false,
        chatId: prev.chatId || chatId,
      }));
      setCallStatus("Conectado");
      stopRingtones();
      broadcastMediaState(micOk, camOk, chatId);
    } catch (err) {
      // Catch vazio aqui escondia falha de resposta automática (glare): loga
      // para diagnóstico em vez de descartar em silêncio.
      console.error("Falha ao responder chamada automática:", err);
    }
  };

  /** Responde ofertas que chegaram enquanto eu tomava uma decisão. */
  const processPendingOffers = async (chatId?: string) => {
    if (!currentUser) return;
    for (const [from, pending] of Array.from(pendingOffersRef.current.entries())) {
      if (chatId && pending.chatId !== chatId) continue;
      pendingOffersRef.current.delete(from);
      await autoAnswerPeer(from, pending.chatId || chatId || "", pending.offer, pending.kind);
    }
  };

  const startCall = async (kind: "voice" | "video") => {
    if (!currentUser || !activeChat || !otherUserInDM) {
      alert("Apenas chamadas diretas são suportadas");
      return;
    }
    if (callInfoRef.current.active || callInfoRef.current.incoming || callInfoRef.current.outgoing)
      return;
    let media: { camMissing: boolean; micMissing: boolean; warning: string | null };
    try {
      media = await ensureLocalMedia(kind);
    } catch (err: any) {
      alert(err?.message || "Não foi possível iniciar a chamada.");
      return;
    }
    const { micOk, camOk } = applyMediaResult(kind, media);
    const pc = await createPeer(otherUserInDM, activeChat.id);
    if (!pc) return;
    const offer = await pc.createOffer();
    await pc.setLocalDescription(offer);
    if (
      !wsSend({
        type: "start_call",
        payload: {
          chatId: activeChat.id,
          from: currentUser.username,
          to: otherUserInDM,
          offer,
          kind,
        },
      })
    ) {
      // Socket fechado: descartar o sinal em silêncio deixava o outro lado
      // "tocando" para sempre. Limpa o peer/streams e avisa.
      alert("Conexão perdida — tente de novo em instantes.");
      endCall(false);
      return;
    }
    setCallInfo({
      active: false,
      incoming: false,
      outgoing: true,
      from: currentUser.username,
      to: otherUserInDM,
      chatId: activeChat.id,
      offer,
      kind,
    });
    setCallStatus("Chamando");
    sendMediaState(micOk, camOk, otherUserInDM, activeChat.id);
    if (kind === "voice") startRingback();
  };

  /** Chamada em grupo: oferta WebRTC a cada membro (malha completa). */
  const startGroupCall = async () => {
    if (!currentUser || !activeChat || activeChat.type !== "group") return;
    if (callInfoRef.current.active || callInfoRef.current.incoming || callInfoRef.current.outgoing)
      return;
    let members: string[] = [];
    try {
      const res = await apiFetch(`/api/groups/${activeChat.id}/members`);
      const data = await res.json();
      members = (Array.isArray(data.members) ? data.members : [])
        .map((m: any) => m?.username)
        .filter((u: any): u is string => typeof u === "string" && u !== currentUser.username);
    } catch {
      alert("Não foi possível carregar os participantes do grupo.");
      return;
    }
    if (!members.length) {
      alert("Este grupo não tem outros participantes.");
      return;
    }
    let media: { camMissing: boolean; micMissing: boolean; warning: string | null };
    try {
      media = await ensureLocalMedia("video");
    } catch (err: any) {
      alert(err?.message || "Não foi possível iniciar a chamada.");
      return;
    }
    const { micOk, camOk } = applyMediaResult("video", media);
    const participants = [currentUser.username, ...members];
    for (const member of members) {
      const pc = await createPeer(member, activeChat.id);
      if (!pc) continue;
      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);
      if (
        !wsSend({
          type: "start_call",
          payload: {
            chatId: activeChat.id,
            from: currentUser.username,
            to: member,
            offer,
            kind: "video",
            participants,
          },
        })
      ) {
        alert("Conexão perdida — tente de novo em instantes.");
        endCall(false);
        return;
      }
      sendMediaState(micOk, camOk, member, activeChat.id);
    }
    setCallInfo({
      active: false,
      incoming: false,
      outgoing: true,
      from: currentUser.username,
      to: members[0],
      chatId: activeChat.id,
      kind: "video",
      participants,
    });
    setCallStatus("Chamando");
    startRingback();
  };

  const acceptCall = async () => {
    const info = callInfoRef.current;
    if (!currentUser || !info.from || !info.offer) {
      alert("Oferta da chamada perdida — peça para a pessoa ligar de novo.");
      return;
    }
    stopRingtones();
    let media: { camMissing: boolean; micMissing: boolean; warning: string | null };
    try {
      media = await ensureLocalMedia(info.kind || "video");
    } catch (err: any) {
      alert(err?.message || "Não foi possível atender a chamada.");
      return;
    }
    const { micOk, camOk } = applyMediaResult(info.kind || "video", media);
    try {
      const pc = await createPeer(info.from, info.chatId);
      if (!pc) return;
      await pc.setRemoteDescription(new RTCSessionDescription(info.offer));
      await flushIce(info.from);
      const answer = await pc.createAnswer();
      await pc.setLocalDescription(answer);
      if (
        !wsSend({
          type: "accept_call",
          payload: {
            chatId: info.chatId,
            from: currentUser.username,
            to: info.from,
            answer,
          },
        })
      ) {
        // Enviar em silêncio com o socket fechado faria o outro lado esperar
        // para sempre. Lança para o catch: o alerta aparece e a UI de
        // recebida fica para o usuário tentar de novo.
        throw new Error("Conexão perdida — tente de novo em instantes.");
      }
      setCallInfo((prev) => ({ ...prev, active: true, incoming: false, outgoing: false }));
      setCallStatus("Conectado");
      sendMediaState(micOk, camOk, info.from, info.chatId);

      // Malha: completa os pares que faltam com os demais participantes.
      // Só quem tem o username menor oferece — cada par tem exatamente uma
      // oferta; o outro lado responde via autoAnswerPeer/pendingOffers.
      const others = (info.participants || []).filter(
        (p) => p !== currentUser.username && p !== info.from,
      );
      for (const other of others) {
        if (currentUser.username < other && !peersRef.current.has(other)) {
          const oPc = await createPeer(other, info.chatId);
          if (!oPc) continue;
          const offer = await oPc.createOffer();
          await oPc.setLocalDescription(offer);
          if (
            !wsSend({
              type: "start_call",
              payload: {
                chatId: info.chatId,
                from: currentUser.username,
                to: other,
                offer,
                kind: info.kind || "video",
                participants: info.participants,
              },
            })
          ) {
            throw new Error("Conexão perdida — tente de novo em instantes.");
          }
          sendMediaState(micOk, camOk, other, info.chatId);
        }
      }
      await processPendingOffers(info.chatId);
    } catch (err: any) {
      // Sem este feedback o clique em "atender" morria em silêncio e o
      // usuário só conseguia desligar. A UI de recebida fica para retry.
      console.error("Falha ao atender chamada:", err);
      alert(err?.message || "Não foi possível atender a chamada. Tente novamente.");
    }
  };

  const endCall = (notify: boolean = true) => {
    stopRingtones();
    const info = callInfoRef.current;
    const me = currentUser?.username;
    if (notify && me && (info.participants?.length || info.to || info.from)) {
      const targets =
        info.participants && info.participants.length
          ? info.participants.filter((p) => p !== me)
          : [info.to && info.to !== me ? info.to : info.from].filter((t): t is string => !!t);
      for (const target of targets) {
        wsSend({
          type: "end_call",
          payload: { chatId: info.chatId, from: me, to: target },
        });
      }
    }
    // Compartilhamento de tela: para o track e volta para a câmera.
    stopScreenShare();
    peersRef.current.forEach((peer) => {
      try {
        peer.close();
      } catch {}
    });
    peersRef.current.clear();
    pendingIceRef.current.clear();
    pendingOffersRef.current.clear();
    setRemoteStreams({});
    setRemoteMediaStates({});
    if (peerRef.current) {
      peerRef.current.close();
      peerRef.current = null;
    }
    if (localStreamRef.current) {
      localStreamRef.current.getTracks().forEach((t) => t.stop());
      localStreamRef.current = null;
    }
    if (remoteStreamRef.current) {
      remoteStreamRef.current.getTracks().forEach((t) => t.stop());
      remoteStreamRef.current = null;
    }
    // O polling de qualidade (getStats) era iniciado e nunca encerrado aqui:
    // continuava rodando após o fim da chamada e após o logout.
    if (statsTimerRef.current) {
      clearInterval(statsTimerRef.current);
      statsTimerRef.current = null;
    }
    lastBytesRef.current = { ts: 0, bytes: 0 };
    setCallInfo({ active: false, incoming: false });
    setCallStatus("Idle");
    setIsMicOn(true);
    setIsCamOn(true);
    setIsScreenSharing(false);
    setShowDevicePanel(false);
    setMediaWarning(null);
    setCallDevices({ camMissing: false, micMissing: false });
  };

  /** Screen share: troca a track de vídeo de todos os pares pela da tela. */
  const toggleScreenShare = async () => {
    if (isScreenSharing) {
      stopScreenShare();
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getDisplayMedia({
        video: true,
        audio: false,
      });
      const track = stream.getVideoTracks()[0];
      if (!track) return;
      screenStreamRef.current = stream;
      screenTrackRef.current = track;
      track.onended = () => stopScreenShare();
      peersRef.current.forEach((pc) => {
        const sender = pc.getSenders().find((s) => s.track?.kind === "video");
        sender?.replaceTrack(track).catch(() => {});
      });
      if (localVideoRef.current) {
        // @ts-ignore
        localVideoRef.current.srcObject = stream;
      }
      setIsScreenSharing(true);
    } catch {
      // Usuário cancelou o seletor de janela/tela.
    }
  };

  const stopScreenShare = () => {
    const track = screenTrackRef.current;
    if (track) {
      track.onended = null;
      track.stop();
    }
    screenStreamRef.current = null;
    screenTrackRef.current = null;
    const camTrack = localStreamRef.current?.getVideoTracks()[0];
    if (camTrack) {
      peersRef.current.forEach((pc) => {
        const sender = pc.getSenders().find((s) => s.track?.kind === "video");
        sender?.replaceTrack(camTrack).catch(() => {});
      });
    }
    if (localVideoRef.current && localStreamRef.current) {
      // @ts-ignore
      localVideoRef.current.srcObject = localStreamRef.current;
    }
    setIsScreenSharing(false);
  };

  if (!currentUser) {
    return (
      <div className="h-screen w-full flex items-center justify-center bg-gradient-to-br from-emerald-50 to-[#dcf8c6] dark:from-gray-900 dark:to-gray-800 p-4">
        <div className="bg-white p-6 sm:p-8 rounded-2xl shadow-2xl w-full max-w-md border border-emerald-100 dark:bg-gray-800 dark:border-gray-700">
          <div className="flex flex-col items-center mb-8">
            <div className="w-20 h-20 bg-emerald-500 rounded-full flex items-center justify-center mb-4 shadow-lg shadow-emerald-200">
              <MessageSquare size={40} className="text-white" />
            </div>
            <h1 className="text-3xl font-bold text-gray-800 tracking-tight dark:text-gray-100">
              EaE instant
            </h1>
            <p className="text-gray-500 text-sm mt-2 font-medium dark:text-gray-400">
              Conecte-se com amigos e IA
            </p>
          </div>

          <form onSubmit={handleAuth} className="space-y-5">
            {authError && (
              <div className="bg-red-50 text-red-500 p-3 rounded-xl text-sm text-center border border-red-100 font-medium dark:bg-red-950 dark:border-red-900 dark:text-red-400">
                {authError}
              </div>
            )}
            {!pending2FA && (
              <>
                <div>
                  <label className="block text-sm font-semibold text-gray-700 mb-1.5 dark:text-gray-300">
                    Usuário
                  </label>
                  <input
                    type="text"
                    value={authUsername}
                    onChange={(e) => setAuthUsername(e.target.value)}
                    className="w-full border border-gray-200 rounded-xl px-4 py-3 focus:outline-none focus:border-emerald-500 focus:ring-2 focus:ring-emerald-200 transition-all bg-gray-50 focus:bg-white dark:border-gray-600 dark:bg-gray-900 dark:focus:bg-gray-900 dark:text-gray-100 dark:placeholder:text-gray-500"
                    placeholder="Digite seu usuário"
                    required
                  />
                </div>
                <div>
                  <label className="block text-sm font-semibold text-gray-700 mb-1.5 dark:text-gray-300">
                    Senha
                  </label>
                  <input
                    type="password"
                    value={authPassword}
                    onChange={(e) => setAuthPassword(e.target.value)}
                    className="w-full border border-gray-200 rounded-xl px-4 py-3 focus:outline-none focus:border-emerald-500 focus:ring-2 focus:ring-emerald-200 transition-all bg-gray-50 focus:bg-white dark:border-gray-600 dark:bg-gray-900 dark:focus:bg-gray-900 dark:text-gray-100 dark:placeholder:text-gray-500"
                    placeholder="Digite sua senha"
                    required
                  />
                </div>
              </>
            )}
            {/* Fase 10 (2FA): etapa do código do autenticador. */}
            {pending2FA && (
              <div>
                <label className="block text-sm font-semibold text-gray-700 mb-1.5 dark:text-gray-300">
                  Código de verificação (2FA)
                </label>
                <input
                  type="text"
                  autoComplete="one-time-code"
                  maxLength={9}
                  value={authCode}
                  onChange={(e) =>
                    setAuthCode(
                      e.target.value
                        .toUpperCase()
                        .replace(/[^A-Z0-9-]/g, "")
                        .slice(0, 9),
                    )
                  }
                  className="w-full border border-gray-200 rounded-xl px-4 py-3 text-center tracking-[0.4em] focus:outline-none focus:border-emerald-500 focus:ring-2 focus:ring-emerald-200 transition-all bg-gray-50 focus:bg-white dark:border-gray-600 dark:bg-gray-900 dark:focus:bg-gray-900 dark:text-gray-100"
                  placeholder="000000"
                  required
                  autoFocus
                />
                <p className="text-xs text-gray-400 mt-1">
                  Digite o código de 6 dígitos do app autenticador — ou um código de recuperação (8
                  caracteres) se você perdeu o celular.
                </p>
              </div>
            )}
            {!isLogin && (
              <div>
                <label className="block text-sm font-semibold text-gray-700 mb-1.5 dark:text-gray-300">
                  Telefone <span className="font-normal text-gray-400">(opcional)</span>
                </label>
                <input
                  type="tel"
                  value={authPhone}
                  onChange={(e) => setAuthPhone(e.target.value)}
                  className="w-full border border-gray-200 rounded-xl px-4 py-3 focus:outline-none focus:border-emerald-500 focus:ring-2 focus:ring-emerald-200 transition-all bg-gray-50 focus:bg-white dark:border-gray-600 dark:bg-gray-900 dark:focus:bg-gray-900 dark:text-gray-100 dark:placeholder:text-gray-500"
                  placeholder="(11) 99999-0000"
                />
                <p className="text-xs text-gray-400 mt-1">
                  Amigos que salvarem este número nos contatos vão ver você por aqui.
                </p>
              </div>
            )}
            <button
              type="submit"
              className="w-full bg-emerald-500 text-white py-3 rounded-xl font-bold hover:bg-emerald-600 active:scale-[0.98] transition-all shadow-md shadow-emerald-200"
            >
              {pending2FA ? "Verificar código" : isLogin ? "Entrar" : "Criar Conta"}
            </button>
            {pending2FA && (
              <button
                type="button"
                onClick={() => {
                  setPending2FA(null);
                  setAuthCode("");
                  setAuthError("");
                }}
                className="w-full text-sm text-gray-500 hover:text-gray-700 transition-colors dark:text-gray-400 dark:hover:text-gray-200"
              >
                Usar outra conta
              </button>
            )}
          </form>

          <div className="mt-8 text-center">
            <button
              onClick={() => {
                setIsLogin(!isLogin);
                setAuthError("");
                setAuthPhone("");
              }}
              className="text-emerald-600 text-sm font-semibold hover:text-emerald-700 transition-colors dark:text-emerald-400 dark:hover:text-emerald-300"
            >
              {isLogin ? "Não tem uma conta? Cadastre-se" : "Já tem uma conta? Entre"}
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    // h-dvh: no iOS/Safari 100vh inclui a barra do navegador e esconde o
    // composer; o valor inline cai para h-screen em navegadores sem suporte.
    // MotionConfig: respeita a preferência do SO por menos animações.
    <MotionConfig reducedMotion="user">
      <div
        className="h-screen w-full flex overflow-hidden bg-[#dadbd3] dark:bg-gray-950"
        style={{ height: "100dvh" }}
      >
        <div className="hidden md:block absolute top-0 left-0 w-full h-32 bg-[#00a884] z-0"></div>

        <div className="relative z-10 w-full h-full md:p-4 flex">
          <div className="w-full h-full bg-white shadow-2xl flex rounded-none md:rounded-sm overflow-hidden relative">
            <AnimatePresence>
              {!isConnected && (
                <motion.div
                  initial={{ y: -40, opacity: 0 }}
                  animate={{ y: 0, opacity: 1 }}
                  exit={{ y: -40, opacity: 0 }}
                  transition={{ type: "spring", stiffness: 400, damping: 32 }}
                  className="absolute top-0 left-0 w-full bg-red-500 text-white text-xs text-center py-1 z-50 flex items-center justify-center gap-2"
                >
                  <AlertCircle size={12} />
                  <span>
                    Conexão perdida. Tentando reconectar...
                    {queuedCount > 0 && ` (${queuedCount} na fila)`}
                  </span>
                </motion.div>
              )}
            </AnimatePresence>
            <div
              className={cn(
                "w-full md:w-[30%] lg:w-[25%] shrink-0 h-full transition-all duration-300",
                !isSidebarOpen && "hidden md:block",
              )}
            >
              <ChatList
                chats={chats}
                activeChatId={activeChatId}
                onChatSelect={(id) => {
                  setActiveChatId(id);
                  setIsSidebarOpen(false);
                }}
                typingStatus={typingStatus}
                onStatusClick={setActiveStatuses}
                currentUser={currentUser}
                onLogout={handleLogout}
                onCreateGroup={() => setIsCreateGroupOpen(true)}
                statuses={statuses}
                onStatusUpload={handleStatusUpload}
                onProfileClick={() => setIsProfileOpen(true)}
                onNewChatClick={() => setIsContactListOpen(true)}
                notificationsEnabled={notifPrefs.enabled}
                onToggleNotifications={toggleNotifications}
                mutedChats={notifPrefs.mutedChats}
                onAdminClick={() => setIsAdminPanelOpen(true)}
                onBroadcastClick={() => setIsBroadcastOpen(true)}
                onCallsClick={() => setIsCallsOpen(true)}
                onTextStatus={handleTextStatus}
              />
            </div>

            <div
              className={cn(
                // min-w-0: sem ele o flex item não encolhe abaixo do
                // min-content (516px no mobile) e os botões do cabeçalho
                // estouram para fora da tela no app Android.
                "flex-1 min-w-0 h-full transition-all duration-300",
                isSidebarOpen && "hidden md:flex",
              )}
            >
              <ChatWindow
                chat={activeChat}
                messages={messages}
                onSendMessage={sendMessage}
                onBack={() => setIsSidebarOpen(true)}
                isGeminiChat={activeChatId === "gemini"}
                isTyping={typingStatus[activeChatId || ""] || false}
                currentUser={currentUser}
                onDeleteMessage={handleDeleteMessage}
                onEditMessage={handleEditMessage}
                onPinMessage={handlePinMessage}
                onTyping={handleTyping}
                onReaction={handleReaction}
                onPollVote={handlePollVote}
                chats={chats}
                onForwardMessage={handleForwardMessage}
                onClearChat={handleClearChat}
                onDeleteChat={handleDeleteChat}
                onStartVideoCall={() => startCall("video")}
                onStartVoiceCall={() => startCall("voice")}
                onStartGroupCall={() => void startGroupCall()}
                onOpenGroupInfo={() => setIsGroupInfoOpen(true)}
                isMuted={notifPrefs.mutedChats.includes(activeChatId || "")}
                onToggleMute={() => activeChatId && toggleMuteChat(activeChatId)}
                hasMore={hasMore}
                onLoadOlder={loadOlderMessages}
                onSearchServer={searchMessagesServer}
              />
            </div>
          </div>
        </div>

        <AnimatePresence>
          {(callInfo.incoming || callInfo.active || callInfo.offer || callInfo.outgoing) && (
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.2 }}
              className="fixed inset-0 z-[100] bg-gray-900/95 flex flex-col items-center justify-center text-white"
            >
              <div className="absolute top-0 left-0 w-full p-4 flex items-center justify-between bg-black/30 backdrop-blur-sm">
                <div className="flex items-center gap-3">
                  <button onClick={() => endCall(true)} title="Fechar">
                    <X size={22} />
                  </button>
                  <span className="text-sm opacity-80">
                    {callStatus === "Idle" ? "" : callStatus}
                    {quality.label !== "—" && (
                      <>
                        {" "}
                        · {quality.label}
                        {quality.rtt !== undefined ? ` · ${quality.rtt}ms` : ""}
                        {quality.bitrateKbps !== undefined ? ` · ${quality.bitrateKbps}kbps` : ""}
                      </>
                    )}
                  </span>
                </div>
                <div className="flex items-center gap-3">
                  <button
                    disabled={callDevices.micMissing}
                    onClick={() => {
                      const next = !isMicOn;
                      setIsMicOn(next);
                      if (localStreamRef.current) {
                        localStreamRef.current.getAudioTracks().forEach((t) => (t.enabled = next));
                      }
                      broadcastMediaState(next, isCamOn);
                    }}
                    className={
                      "p-2 rounded-full " +
                      (callDevices.micMissing
                        ? "bg-white/5 opacity-50 cursor-not-allowed"
                        : isMicOn
                          ? "bg-white/10"
                          : "bg-red-600/70")
                    }
                    title={
                      callDevices.micMissing
                        ? "Microfone indisponível neste dispositivo"
                        : isMicOn
                          ? "Desligar microfone"
                          : "Ligar microfone"
                    }
                  >
                    {isMicOn ? <Mic size={18} /> : <MicOff size={18} />}
                  </button>
                  <button
                    disabled={callDevices.camMissing}
                    onClick={() => {
                      const next = !isCamOn;
                      setIsCamOn(next);
                      if (localStreamRef.current) {
                        localStreamRef.current.getVideoTracks().forEach((t) => (t.enabled = next));
                      }
                      broadcastMediaState(isMicOn, next);
                    }}
                    className={
                      "p-2 rounded-full " +
                      (callDevices.camMissing
                        ? "bg-white/5 opacity-50 cursor-not-allowed"
                        : isCamOn
                          ? "bg-white/10"
                          : "bg-red-600/70")
                    }
                    title={
                      callDevices.camMissing
                        ? "Câmera indisponível neste dispositivo"
                        : isCamOn
                          ? "Desligar câmera"
                          : "Ligar câmera"
                    }
                  >
                    <Camera size={18} />
                  </button>
                  <button
                    onClick={async () => {
                      try {
                        const devices = await navigator.mediaDevices.enumerateDevices();
                        setAudioInputs(devices.filter((d) => d.kind === "audioinput"));
                        setVideoInputs(devices.filter((d) => d.kind === "videoinput"));
                        setShowDevicePanel(true);
                      } catch (err) {
                        console.error("Falha ao listar dispositivos de áudio/vídeo:", err);
                      }
                    }}
                    className="p-2 rounded-full bg-white/10"
                    title="Trocar dispositivo"
                  >
                    <RefreshCw size={18} />
                  </button>
                  {callInfo.active && callInfo.kind !== "voice" && (
                    <button
                      onClick={() => void toggleScreenShare()}
                      className={
                        "p-2 rounded-full " + (isScreenSharing ? "bg-emerald-600" : "bg-white/10")
                      }
                      title={
                        isScreenSharing ? "Parar compartilhamento de tela" : "Compartilhar tela"
                      }
                    >
                      <Monitor size={18} />
                    </button>
                  )}
                </div>
              </div>
              {mediaWarning && (
                <div className="mb-4 max-w-lg rounded-lg border border-amber-400/40 bg-amber-500/15 px-4 py-3 text-center text-sm text-amber-200">
                  ⚠️ {mediaWarning}
                </div>
              )}
              {callInfo.active ? (
                callInfo.participants && callInfo.participants.length > 1 ? (
                  /* Grupo: malha completa — um tile por participante. */
                  <div className="w-full h-full p-4 flex items-center justify-center overflow-y-auto">
                    <div
                      className="grid gap-3 w-full max-w-5xl content-center"
                      style={{ gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))" }}
                    >
                      {callInfo.participants.map((p) => {
                        const isMe = p === currentUser?.username;
                        const stream = isMe
                          ? isScreenSharing
                            ? screenStreamRef.current
                            : localStreamRef.current
                          : remoteStreams[p];
                        const ms = isMe
                          ? { micOn: isMicOn, camOn: isCamOn }
                          : remoteMediaStates[p] || { micOn: true, camOn: true };
                        const camOk = !!stream && ms.camOn;
                        return (
                          <div
                            key={p}
                            className="relative aspect-video bg-gray-800 rounded-xl overflow-hidden border border-white/10"
                          >
                            <video
                              autoPlay
                              playsInline
                              muted={isMe}
                              className={"w-full h-full object-cover " + (camOk ? "" : "invisible")}
                              ref={(el) => {
                                if (!el || !stream) return;
                                if (el.srcObject !== stream) {
                                  // @ts-ignore
                                  el.srcObject = stream;
                                }
                              }}
                            />
                            {!camOk && (
                              <div className="absolute inset-0 flex flex-col items-center justify-center gap-2">
                                <div className="w-16 h-16 rounded-full bg-gray-700 flex items-center justify-center text-xl font-semibold text-gray-200">
                                  {p.charAt(0).toUpperCase()}
                                </div>
                              </div>
                            )}
                            <div className="absolute bottom-1 left-1 right-1 flex items-center justify-between gap-1">
                              <span className="text-xs bg-black/50 px-2 py-0.5 rounded-full truncate">
                                {isMe ? "Você" : p}
                              </span>
                              {!ms.micOn && (
                                <span className="text-red-400 bg-black/50 p-1 rounded-full shrink-0">
                                  <MicOff size={12} />
                                </span>
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                ) : callInfo.kind === "voice" ? (
                  /* Voz (DM): avatar + status, sem vídeo. */
                  <div className="flex flex-col items-center gap-6 px-4 text-center">
                    <div className="relative">
                      <div className="w-32 h-32 rounded-full bg-gray-700 flex items-center justify-center">
                        <User size={64} className="text-gray-300" />
                      </div>
                      {!remoteMediaState.micOn && (
                        <span className="absolute bottom-1 right-1 bg-red-500 p-2 rounded-full border border-white/20">
                          <MicOff size={16} />
                        </span>
                      )}
                    </div>
                    <h2 className="text-2xl font-semibold">
                      {otherUserInDM || callInfo.to || callInfo.from}
                    </h2>
                    <p className="text-gray-400">
                      {callStatus === "Chamando" ? "Chamando..." : "Conectado"}
                    </p>
                    <button
                      onClick={() => endCall(true)}
                      className="bg-red-500 p-4 rounded-full hover:bg-red-600 transition-colors shadow-lg"
                      title="Encerrar"
                    >
                      <Phone size={28} className="transform rotate-135" />
                    </button>
                  </div>
                ) : (
                  <div className="relative w-full h-full flex items-center justify-center">
                    <video
                      ref={remoteVideoRef}
                      autoPlay
                      playsInline
                      className="w-full h-full object-cover opacity-90"
                    />
                    {!remoteMediaState.camOn && (
                      <div className="absolute inset-0 bg-black/60 flex items-center justify-center text-white">
                        <div className="text-sm bg-white/10 px-4 py-2 rounded-full border border-white/20">
                          Câmera do contato desligada
                        </div>
                      </div>
                    )}
                    {!remoteMediaState.micOn && (
                      <div className="absolute top-4 right-4 bg-black/40 px-2 py-1 rounded-full border border-white/20 flex items-center gap-1">
                        <MicOff size={14} /> <span className="text-xs">Mic desligado</span>
                      </div>
                    )}
                    <div className="absolute top-4 left-4 w-40">
                      <video
                        ref={localVideoRef}
                        autoPlay
                        playsInline
                        muted
                        className="w-40 h-28 object-cover rounded-lg border border-white/20 shadow-lg"
                      />
                    </div>
                    <div className="absolute bottom-10 left-1/2 -translate-x-1/2">
                      <button
                        onClick={() => endCall(true)}
                        className="bg-red-500 p-4 rounded-full hover:bg-red-600 transition-colors shadow-lg"
                        title="Encerrar"
                      >
                        <Phone size={28} className="transform rotate-135" />
                      </button>
                    </div>
                  </div>
                )
              ) : callInfo.incoming ? (
                <div className="flex flex-col items-center gap-6">
                  <div className="w-32 h-32 rounded-full bg-gray-700 flex items-center justify-center relative">
                    <div className="absolute inset-0 rounded-full border-4 border-emerald-500 animate-ping opacity-20"></div>
                    <User size={64} className="text-gray-300" />
                  </div>
                  <h2 className="text-2xl font-semibold">{callInfo.from}</h2>
                  <p className="text-gray-400">
                    {callStatus === "Conectado"
                      ? "Conectado"
                      : callInfo.participants && callInfo.participants.length > 1
                        ? "Chamada de grupo"
                        : callInfo.kind === "voice"
                          ? "Chamada de voz"
                          : "Chamada de vídeo"}
                  </p>
                  <div className="flex gap-8">
                    <button
                      onClick={acceptCall}
                      className="bg-emerald-500 p-4 rounded-full hover:bg-emerald-600 transition-colors shadow-lg"
                      title="Atender"
                    >
                      {callInfo.kind === "voice" ? <Phone size={28} /> : <Video size={28} />}
                    </button>
                    <button
                      onClick={() => endCall(true)}
                      className="bg-red-500 p-4 rounded-full hover:bg-red-600 transition-colors shadow-lg"
                      title="Recusar"
                    >
                      <Phone size={28} className="transform rotate-135" />
                    </button>
                  </div>
                </div>
              ) : (
                <div className="flex flex-col items-center gap-6">
                  <div className="w-32 h-32 rounded-full bg-gray-700 flex items-center justify-center relative">
                    <div className="absolute inset-0 rounded-full border-4 border-emerald-500 animate-ping opacity-20"></div>
                    <User size={64} className="text-gray-300" />
                  </div>
                  <h2 className="text-2xl font-semibold">
                    {activeChat?.type === "group" ? activeChat.name : otherUserInDM || callInfo.to}
                  </h2>
                  <p className="text-gray-400 animate-pulse">
                    {callStatus === "Conectado" ? "Conectado" : "Chamando..."}
                  </p>
                  <button
                    onClick={() => endCall(true)}
                    className="bg-red-500 p-4 rounded-full hover:bg-red-600 transition-colors shadow-lg"
                    title="Cancelar"
                  >
                    <Phone size={28} className="transform rotate-135" />
                  </button>
                </div>
              )}
            </motion.div>
          )}
        </AnimatePresence>

        {/* Device panel */}
        <AnimatePresence>
          {showDevicePanel && (
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              className="fixed inset-0 z-[130] bg-black/50 flex items-center justify-center p-4"
            >
              <div className="bg-white rounded-2xl shadow-2xl w-full max-w-md overflow-hidden">
                <div className="p-4 border-b border-gray-100 flex justify-between items-center bg-gray-50">
                  <h3 className="font-semibold text-gray-800">Selecionar dispositivos</h3>
                  <button
                    onClick={() => setShowDevicePanel(false)}
                    className="text-gray-500 hover:text-gray-700"
                  >
                    <X size={20} />
                  </button>
                </div>
                <div className="p-4 space-y-4">
                  <div>
                    <div className="text-sm font-semibold text-gray-700 mb-1.5">Microfone</div>
                    <div className="space-y-2 max-h-40 overflow-y-auto">
                      {audioInputs.map((d) => (
                        <label key={d.deviceId} className="flex items-center gap-2 text-sm">
                          <input
                            type="radio"
                            name="audio-in"
                            checked={selectedAudioId === d.deviceId}
                            onChange={() => setSelectedAudioId(d.deviceId)}
                          />
                          <span className="text-gray-700">{d.label || "Microfone"}</span>
                        </label>
                      ))}
                    </div>
                  </div>
                  <div>
                    <div className="text-sm font-semibold text-gray-700 mb-1.5">Câmera</div>
                    <div className="space-y-2 max-h-40 overflow-y-auto">
                      {videoInputs.map((d) => (
                        <label key={d.deviceId} className="flex items-center gap-2 text-sm">
                          <input
                            type="radio"
                            name="video-in"
                            checked={selectedVideoId === d.deviceId}
                            onChange={() => setSelectedVideoId(d.deviceId)}
                          />
                          <span className="text-gray-700">{d.label || "Câmera"}</span>
                        </label>
                      ))}
                    </div>
                  </div>
                  <div className="pt-2 flex justify-end gap-2">
                    <button
                      onClick={() => setShowDevicePanel(false)}
                      className="px-3 py-1.5 rounded-lg border text-sm"
                    >
                      Cancelar
                    </button>
                    <button
                      onClick={async () => {
                        try {
                          if (selectedAudioId) {
                            const s = await navigator.mediaDevices.getUserMedia({
                              audio: { deviceId: { exact: selectedAudioId } },
                              video: false,
                            });
                            const newTrack = s.getAudioTracks()[0];
                            if (localStreamRef.current && newTrack) {
                              peersRef.current.forEach((peer) => {
                                const sender = peer
                                  .getSenders()
                                  .find((sd) => sd.track?.kind === "audio");
                                sender?.replaceTrack(newTrack).catch(() => {});
                              });
                              localStreamRef.current.getAudioTracks().forEach((t) => t.stop());
                              localStreamRef.current.addTrack(newTrack);
                              newTrack.enabled = isMicOn;
                            }
                          }
                          if (selectedVideoId) {
                            const s = await navigator.mediaDevices.getUserMedia({
                              video: { deviceId: { exact: selectedVideoId } },
                              audio: false,
                            });
                            const newTrack = s.getVideoTracks()[0];
                            if (localStreamRef.current && newTrack) {
                              peersRef.current.forEach((peer) => {
                                const sender = peer
                                  .getSenders()
                                  .find((sd) => sd.track?.kind === "video");
                                sender?.replaceTrack(newTrack).catch(() => {});
                              });
                              localStreamRef.current.getVideoTracks().forEach((t) => t.stop());
                              localStreamRef.current.addTrack(newTrack);
                              newTrack.enabled = isCamOn;
                              if (localVideoRef.current) {
                                // @ts-ignore
                                localVideoRef.current.srcObject = localStreamRef.current;
                              }
                            }
                          }
                        } catch {}
                        setShowDevicePanel(false);
                      }}
                      className="px-3 py-1.5 rounded-lg bg-emerald-500 text-white text-sm"
                    >
                      Aplicar
                    </button>
                  </div>
                </div>
              </div>
            </motion.div>
          )}
        </AnimatePresence>
        <StatusViewer
          statuses={activeStatuses}
          onClose={() => setActiveStatuses(null)}
          currentUser={currentUser}
          onViewed={(id) => {
            // Marca como visto nas duas listas: a do topo (anel lateral) e a
            // que está aberta no visualizador.
            const mark = (list: any[] | null) =>
              list ? list.map((s) => (s.id === id ? { ...s, viewedByViewer: true } : s)) : list;
            setStatuses(mark);
            setActiveStatuses(mark);
          }}
        />

        {/* Create Group Modal */}
        <CreateGroupModal
          isOpen={isCreateGroupOpen}
          onClose={() => setIsCreateGroupOpen(false)}
          currentUser={currentUser}
          onGroupCreated={(group) => {
            setChats((prev) =>
              prev.some((c) => c.id === group.id)
                ? prev
                : [group, ...prev].sort(
                    (a, b) =>
                      new Date(b.last_timestamp).getTime() - new Date(a.last_timestamp).getTime(),
                  ),
            );
            setActiveChatId(group.id);
            setIsSidebarOpen(false);
          }}
        />

        {/* Group Management Modal */}
        <GroupInfoModal
          isOpen={isGroupInfoOpen && activeChat?.type === "group"}
          onClose={() => setIsGroupInfoOpen(false)}
          chat={activeChat}
          currentUser={currentUser}
          onGroupUpdated={handleGroupUpdated}
          onGroupRemoved={handleGroupRemoved}
        />

        {/* User Profile Modal */}
        <UserProfileModal
          isOpen={isProfileOpen}
          onClose={() => setIsProfileOpen(false)}
          currentUser={currentUser}
          onUpdate={(user) => {
            setCurrentUser(user);
            localStorage.setItem("chat_user", JSON.stringify(user));
          }}
        />

        {/* Contact List Modal */}
        <ContactListModal
          isOpen={isContactListOpen}
          onClose={() => setIsContactListOpen(false)}
          currentUser={currentUser}
          onChatStart={(userId) => {
            const id = dmChatId(currentUser.username, userId);
            setActiveChatId(id);
            setIsContactListOpen(false);
            setIsSidebarOpen(false);
          }}
        />

        {/* Admin Panel (only for role=admin) */}
        {isAdminPanelOpen && currentUser?.role === "admin" && (
          <AdminPanel onClose={() => setIsAdminPanelOpen(false)} />
        )}

        {/* Broadcast para várias conversas */}
        <BroadcastModal
          isOpen={isBroadcastOpen}
          onClose={() => setIsBroadcastOpen(false)}
          chats={chats}
        />

        {/* Histórico de chamadas */}
        <CallsModal
          isOpen={isCallsOpen}
          onClose={() => setIsCallsOpen(false)}
          onChatStart={(chatId) => {
            setActiveChatId(chatId);
            setIsSidebarOpen(false);
          }}
        />

        {/* Contato salvo que acabou de se registrar */}
        {contactJoined && (
          <div className="fixed bottom-4 left-1/2 -translate-x-1/2 z-40 bg-white dark:bg-gray-800 border border-emerald-200 dark:border-emerald-800 shadow-xl rounded-2xl px-4 py-3 flex items-center gap-3 max-w-[92vw]">
            <div className="w-10 h-10 rounded-full bg-emerald-100 dark:bg-emerald-900 flex items-center justify-center overflow-hidden shrink-0">
              {contactJoined.avatar ? (
                <img src={contactJoined.avatar} className="w-full h-full object-cover" />
              ) : (
                <User size={20} className="text-emerald-600" />
              )}
            </div>
            <div className="min-w-0">
              <p className="text-sm font-semibold text-gray-800 dark:text-gray-100 truncate">
                {contactJoined.username} está no EaE instant
              </p>
              <p className="text-xs text-gray-500">Salvo nos seus contatos</p>
            </div>
            <button
              onClick={() => {
                const id = dmChatId(currentUser.username, contactJoined.username);
                setActiveChatId(id);
                setIsSidebarOpen(false);
                setContactJoined(null);
              }}
              className="px-3 py-1.5 rounded-lg bg-emerald-600 text-white text-xs font-bold hover:bg-emerald-700 shrink-0"
            >
              Iniciar conversa
            </button>
            <button
              onClick={() => setContactJoined(null)}
              title="Dispensar"
              className="p-1 rounded-full text-gray-400 hover:text-gray-600 shrink-0"
            >
              <X size={16} />
            </button>
          </div>
        )}

        {/* Fase 4: faixa "instale o app InstantBR" — só em navegador Android,
            no topo para não cobrir o compositor nem o teclado. */}
        {apkInfo && (
          <motion.div
            initial={{ y: -56, opacity: 0 }}
            animate={{ y: 0, opacity: 1 }}
            transition={{ type: "spring", stiffness: 400, damping: 32 }}
            className="fixed top-0 inset-x-0 z-[95] bg-emerald-600 text-white shadow-lg"
          >
            <div className="flex items-center gap-2.5 px-3 py-2.5 max-w-3xl mx-auto">
              <div className="w-9 h-9 rounded-lg bg-white/15 flex items-center justify-center shrink-0">
                <Smartphone size={18} />
              </div>
              <div className="min-w-0 flex-1">
                <p className="text-[13px] font-semibold leading-tight truncate">
                  Instale o InstantBR no seu celular
                </p>
                <p className="text-[11px] text-white/75 truncate">
                  App nativo · v{apkInfo.version} · {formatBytes(apkInfo.size)} · notificações
                  sempre ativas
                </p>
              </div>
              <a
                href="/app.apk"
                download
                onClick={() => {
                  try {
                    localStorage.setItem("instantbr.apk.installed", String(Date.now()));
                  } catch {}
                  setApkInfo(null);
                }}
                className="shrink-0 bg-white text-emerald-700 text-xs font-bold px-3.5 py-2 rounded-lg hover:bg-emerald-50 transition-colors"
              >
                Instalar
              </a>
              <button
                onClick={() => {
                  try {
                    localStorage.setItem("instantbr.apk.snooze", String(Date.now()));
                  } catch {}
                  setApkInfo(null);
                }}
                title="Talvez depois"
                className="shrink-0 p-1.5 rounded-full text-white/80 hover:text-white hover:bg-white/10"
              >
                <X size={18} />
              </button>
            </div>
          </motion.div>
        )}
      </div>
    </MotionConfig>
  );
}

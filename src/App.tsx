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
  BellOff,
} from "lucide-react";
import { motion, AnimatePresence } from "motion/react";
import { Message, Chat } from "./types";
import { cn } from "./lib/utils";
import { format, isSameDay } from "date-fns";
import { ptBR } from "date-fns/locale";
import { toZonedTime } from "date-fns-tz";
import Markdown from "react-markdown";
import { GoogleGenAI, Modality, LiveServerMessage } from "@google/genai";
import EmojiPicker, { Theme } from "emoji-picker-react";

// Helper to format date in SP timezone
const formatSP = (date: Date | string | number, formatStr: string) => {
  const d = new Date(date);
  const spDate = toZonedTime(d, "America/Sao_Paulo");
  return format(spDate, formatStr, { locale: ptBR });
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
}) => {
  const [searchQuery, setSearchQuery] = useState("");
  const statusFileInputRef = useRef<HTMLInputElement>(null);
  const [statusPreviewFile, setStatusPreviewFile] = useState<File | null>(null);
  const [statusCaption, setStatusCaption] = useState("");

  const myStatuses = statuses.filter(
    (s) => s.username === currentUser?.username,
  );
  const otherStatuses = statuses.filter(
    (s) => s.username !== currentUser?.username,
  );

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
    <div className="flex flex-col h-full bg-white border-r border-gray-200">
      {/* Sidebar Header */}
      <div className="flex items-center justify-between p-4 bg-gray-50 border-b border-gray-200">
        <div 
          className="flex items-center gap-3 cursor-pointer hover:bg-gray-200 p-1.5 rounded-lg transition-colors"
          onClick={onProfileClick}
        >
          <div className="w-10 h-10 rounded-full bg-gray-300 flex items-center justify-center overflow-hidden">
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
          <span className="font-semibold text-sm">{currentUser?.username}</span>
        </div>
        <div className="flex gap-3 text-gray-500">
          <button
            onClick={onNewChatClick}
            title="Nova Conversa"
            className="hover:text-emerald-500 transition-colors p-1.5 rounded-full hover:bg-gray-200"
          >
            <MessageSquarePlus size={20} />
          </button>
          <button
            onClick={onCreateGroup}
            title="Novo Grupo"
            className="hover:text-emerald-500 transition-colors p-1.5 rounded-full hover:bg-gray-200"
          >
            <Users size={20} />
          </button>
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
      <div className="p-3 flex gap-3 overflow-x-auto custom-scrollbar border-b border-gray-100 bg-white">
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
          <div className="w-12 h-12 rounded-full border-2 border-emerald-500 p-0.5 mb-1 relative">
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
          <span className="text-[10px] text-gray-500 font-medium">
            Meu Status
          </span>
        </div>
        {Object.entries(groupedStatuses).map(([username, userStatuses]) => (
          <div
            key={username}
            className="flex flex-col items-center shrink-0 cursor-pointer"
            onClick={() => onStatusClick(userStatuses as any[])}
          >
            <div className="w-12 h-12 rounded-full border-2 border-emerald-500 p-0.5 mb-1">
              <img
                src={
                  (userStatuses as any[])[0].avatar ||
                  `https://picsum.photos/seed/${username}/100/100`
                }
                className="w-full h-full rounded-full object-cover"
                referrerPolicy="no-referrer"
              />
            </div>
            <span className="text-[10px] text-gray-500 font-medium truncate w-14 text-center">
              {username}
            </span>
          </div>
        ))}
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
              <div className="bg-gray-100 flex items-center justify-center p-4 relative" style={{ minHeight: "300px" }}>
                {statusPreviewFile.type.startsWith("video/") ? (
                  <video
                    src={URL.createObjectURL(statusPreviewFile)}
                    className="max-h-[50vh] max-w-full object-contain rounded-lg"
                    controls
                  />
                ) : (
                  <img
                    src={URL.createObjectURL(statusPreviewFile)}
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
                "flex items-center p-3 cursor-pointer hover:bg-gray-50 transition-colors border-b border-gray-100",
                activeChatId === chat.id && "bg-gray-100",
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
                ) : (
                  <User className="text-emerald-600" size={24} />
                )}
                {chat.isOnline && (
                  <div className="absolute bottom-0 right-0 w-3 h-3 bg-green-500 border-2 border-white rounded-full"></div>
                )}
              </div>
              <div className="flex-1 min-w-0">
                <div className="flex justify-between items-baseline">
                  <h3 className="font-semibold text-sm truncate text-gray-800">
                    {chat.name}
                  </h3>
                  <span className={cn("text-[10px]", chat.unreadCount ? "text-emerald-500 font-bold" : "text-gray-500")}>
                    {formatSP(new Date(chat.last_timestamp), "HH:mm")}
                  </span>
                </div>
                <div className="flex items-center justify-between gap-1 mt-0.5">
                  {typingStatus[chat.id] ? (
                    <span className="text-xs text-emerald-500 font-medium italic">
                      digitando...
                    </span>
                  ) : (
                    <p className={cn("text-xs truncate", chat.unreadCount ? "text-gray-800 font-medium" : "text-gray-500")}>
                      {chat.last_message}
                    </p>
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
            <p className="text-sm">
              Nenhuma conversa encontrada para "{searchQuery}"
            </p>
          </div>
        )}
      </div>
    </div>
  );
};

// Main Chat Window Component
const ChatWindow = ({
  chat,
  messages,
  onSendMessage,
  onBack,
  isGeminiChat,
  isTyping,
  currentUser,
  onDeleteMessage,
  onTyping,
  onReaction,
  chats,
  onForwardMessage,
  onClearChat,
  onDeleteChat,
  onStartVideoCall,
}: {
  chat: Chat | null;
  messages: Message[];
  onSendMessage: (
    content: string,
    type?: "text" | "image" | "audio" | "video" | "location",
    mediaUrl?: string,
    replyToId?: number,
  ) => void;
  onBack: () => void;
  isGeminiChat: boolean;
  isTyping: boolean;
  currentUser: any;
  onDeleteMessage: (id: number) => void;
  onTyping: (isTyping: boolean) => void;
  onReaction: (messageId: number, emoji: string) => void;
  chats: Chat[];
  onForwardMessage: (targetChatId: string, messageIds: number[]) => void;
  onClearChat: () => void;
  onDeleteChat: () => void;
  onStartVideoCall?: () => void;
}) => {
  const [isDarkMode, setIsDarkMode] = useState(false);
  const [input, setInput] = useState("");
  const [showEmoji, setShowEmoji] = useState(false);
  const [showAttach, setShowAttach] = useState(false);
  const [replyingTo, setReplyingTo] = useState<Message | null>(null);
  const [activeReactionMessageId, setActiveReactionMessageId] = useState<
    number | null
  >(null);
  const [isUploading, setIsUploading] = useState(false);
  const [isRecording, setIsRecording] = useState(false);
  const [selectedMessageIds, setSelectedMessageIds] = useState<number[]>([]);
  const [isSelectionMode, setIsSelectionMode] = useState(false);
  const [isForwarding, setIsForwarding] = useState(false);
  const [forwardSearchQuery, setForwardSearchQuery] = useState("");
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const cameraInputRef = useRef<HTMLInputElement>(null);
  const typingTimeoutRef = useRef<NodeJS.Timeout | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  const MAX_CHAR_COUNT = 1000;

  const [isDropdownOpen, setIsDropdownOpen] = useState(false);

  const [isRecordingVideo, setIsRecordingVideo] = useState(false);
  const [videoStream, setVideoStream] = useState<MediaStream | null>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const [videoChunks, setVideoChunks] = useState<Blob[]>([]);
  const [videoPreview, setVideoPreview] = useState<string | null>(null);

  const [showGifPicker, setShowGifPicker] = useState(false);
  const [gifSearchQuery, setGifSearchQuery] = useState("");
  const [gifs, setGifs] = useState<string[]>([]);
  const [isLoadingGifs, setIsLoadingGifs] = useState(false);
  const [isContactInfoOpen, setIsContactInfoOpen] = useState(false);
  const [contactInfo, setContactInfo] = useState<any>(null);

  // Mock GIF search
  useEffect(() => {
    if (showGifPicker) {
      setIsLoadingGifs(true);
      // Simulate API call
      setTimeout(() => {
        const mockGifs = [
          "https://media.tenor.com/m805qG8ySjoAAAAM/cat-typing.gif",
          "https://media.tenor.com/2nZ39kM0j14AAAAM/coding.gif",
          "https://media.tenor.com/pUjQY0A5u6YAAAAM/thumbs-up.gif",
          "https://media.tenor.com/11246197368524327339/funny-dog.gif",
          "https://media.tenor.com/15942846566411585236/excited-minions.gif",
          "https://media.tenor.com/1493630467339462955/confused-travolta.gif",
          "https://media.tenor.com/15132537238733226998/party-parrot.gif",
          "https://media.tenor.com/10565863266922826666/thinking-emoji.gif",
        ];
        // Filter if query exists (simple mock filter)
        if (gifSearchQuery) {
          // Just shuffle for demo effect on search
          setGifs([...mockGifs].sort(() => Math.random() - 0.5));
        } else {
          setGifs(mockGifs);
        }
        setIsLoadingGifs(false);
      }, 500);
    }
  }, [showGifPicker, gifSearchQuery]);

  useEffect(() => {
    setInput("");
    setAttachments([]);
    setRecordedAudio(null);
    setIsPlayingAudio(false);
    setReplyingTo(null);
    setSelectedMessageIds([]);
    setIsSelectionMode(false);
    setIsForwarding(false);
    setIsDropdownOpen(false);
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
    }[]
  >([]);
  const [recordedAudio, setRecordedAudio] = useState<{
    blob: Blob;
    url: string;
  } | null>(null);
  const [isPlayingAudio, setIsPlayingAudio] = useState(false);
  const [lightboxMedia, setLightboxMedia] = useState<string | null>(null);
  const [showScrollBottom, setShowScrollBottom] = useState(false);
  const [isCalling, setIsCalling] = useState(false);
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
    return messages.filter(
      (m) =>
        m.content?.toLowerCase().includes(searchQuery.toLowerCase())
    );
  }, [messages, searchQuery]);

  const scrollToBottom = () => {
    messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
  };

  const handleScroll = (e: React.UIEvent<HTMLDivElement>) => {
    const { scrollTop, scrollHeight, clientHeight } = e.currentTarget;
    const isNearBottom = scrollHeight - scrollTop - clientHeight < 100;
    setShowScrollBottom(!isNearBottom);
  };

  useEffect(() => {
    const lastMessage = messages[messages.length - 1];
    const isMyMessage = lastMessage?.sender === currentUser?.username;
    
    if (!showScrollBottom || isMyMessage) {
      scrollToBottom();
    }
  }, [messages, isTyping]);

  const handleSend = () => {
    if (input.trim() || attachments.length > 0) {
      // Send text message if exists
      if (input.trim()) {
        onSendMessage(input, undefined, undefined, replyingTo?.id);
      }

      // Send attachments
      attachments.forEach((att) => {
        if (att.url) {
          const type = att.file.type.startsWith("video/") ? "video" : "image";
          onSendMessage("", type, att.url, replyingTo?.id);
        }
      });

      setInput("");
      setAttachments([]);
      setReplyingTo(null);
      setShowEmoji(false);
    }
  };

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (!files || files.length === 0) return;

    const newAttachments = Array.from(files).map((file) => ({
      id: Math.random().toString(36).substring(7),
      file,
      preview: URL.createObjectURL(file),
      progress: 0,
    }));

    setAttachments((prev) => [...prev, ...newAttachments]);

    // Upload each file
    newAttachments.forEach((att) => {
      uploadFile(att);
    });

    // Reset input
    if (fileInputRef.current) fileInputRef.current.value = "";
  };

  const uploadFile = (attachment: { id: string; file: File }) => {
    const formData = new FormData();
    formData.append("file", attachment.file);

    const xhr = new XMLHttpRequest();
    xhr.open("POST", "/api/upload");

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
          prev.map((a) =>
            a.id === attachment.id ? { ...a, url: data.url, progress: 100 } : a,
          ),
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
    setAttachments((prev) => prev.filter((a) => a.id !== id));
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
      const mediaRecorder = new MediaRecorder(stream);
      mediaRecorderRef.current = mediaRecorder;
      audioChunksRef.current = [];

      mediaRecorder.ondataavailable = (e) => {
        if (e.data.size > 0) audioChunksRef.current.push(e.data);
      };

      mediaRecorder.onstop = async () => {
        const audioBlob = new Blob(audioChunksRef.current, {
          type: "audio/webm",
        });
        const audioUrl = URL.createObjectURL(audioBlob);
        setRecordedAudio({ blob: audioBlob, url: audioUrl });
        setIsRecording(false);
      };

      mediaRecorder.start();
      setIsRecording(true);
    } catch (err) {
      console.error("Error accessing microphone:", err);
    }
  };

  const handleSendAudio = async () => {
    if (!recordedAudio) return;

    setIsUploading(true);
    try {
      const formData = new FormData();
      formData.append("file", recordedAudio.blob, "audio.webm");

      const res = await fetch("/api/upload", {
        method: "POST",
        body: formData,
      });
      const data = await res.json();
      onSendMessage("", "audio", data.url, replyingTo?.id);
      setRecordedAudio(null);
      setReplyingTo(null);
    } catch (err) {
      console.error("Audio upload failed:", err);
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

      const source = audioContextRef.current.createMediaStreamSource(
        streamRef.current,
      );
      processorRef.current = audioContextRef.current.createScriptProcessor(
        4096,
        1,
        1,
      );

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
              const base64Data = btoa(
                String.fromCharCode(...new Uint8Array(pcmData.buffer)),
              );
              session.sendRealtimeInput({
                media: { data: base64Data, mimeType: "audio/pcm;rate=16000" },
              });
            };
          },
          onmessage: async (message: LiveServerMessage) => {
            const base64Audio =
              message.serverContent?.modelTurn?.parts[0]?.inlineData?.data;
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

              const buffer = audioContextRef.current!.createBuffer(
                1,
                floatData.length,
                16000,
              );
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
    if (streamRef.current)
      streamRef.current.getTracks().forEach((t) => t.stop());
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
        <h2 className="text-3xl font-light text-gray-600 mb-2">
          GeminiChat Web
        </h2>
        <p className="text-gray-500 text-sm max-w-md text-center">
          Envie e receba mensagens sem manter seu telefone online. Use a IA
          Gemini para conversas inteligentes.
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
    (c) =>
      c.id !== chat?.id &&
      c.name.toLowerCase().includes(forwardSearchQuery.toLowerCase()),
  );

  const handleFormatText = (format: "bold" | "italic") => {
    if (!textareaRef.current) return;

    const start = textareaRef.current.selectionStart;
    const end = textareaRef.current.selectionEnd;
    const selectedText = input.substring(start, end);
    const wrapper = format === "bold" ? "**" : "_";

    const newText =
      input.substring(0, start) +
      wrapper +
      selectedText +
      wrapper +
      input.substring(end);
    setInput(newText);

    // Restore focus and selection
    setTimeout(() => {
      if (textareaRef.current) {
        textareaRef.current.focus();
        textareaRef.current.setSelectionRange(
          start + wrapper.length,
          end + wrapper.length,
        );
      }
    }, 0);
  };

  const clearAttachments = () => {
    setAttachments([]);
    if (fileInputRef.current) fileInputRef.current.value = "";
  };

  const startVideoRecording = async () => {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: true,
        audio: true,
      });
      setVideoStream(stream);
      setIsRecordingVideo(true);
      setVideoChunks([]);

      if (videoRef.current) {
        videoRef.current.srcObject = stream;
      }

      const mediaRecorder = new MediaRecorder(stream);
      mediaRecorderRef.current = mediaRecorder;

      mediaRecorder.ondataavailable = (event) => {
        if (event.data.size > 0) {
          setVideoChunks((prev) => [...prev, event.data]);
        }
      };

      mediaRecorder.start();
    } catch (err) {
      console.error("Error accessing camera:", err);
      alert("Erro ao acessar a câmera. Verifique as permissões.");
    }
  };

  const stopVideoRecording = () => {
    if (mediaRecorderRef.current && isRecordingVideo) {
      mediaRecorderRef.current.stop();
      setIsRecordingVideo(false);

      if (videoStream) {
        videoStream.getTracks().forEach((track) => track.stop());
        setVideoStream(null);
      }

      mediaRecorderRef.current.onstop = () => {
        const blob = new Blob(videoChunks, { type: "video/webm" });
        const url = URL.createObjectURL(blob);
        setVideoPreview(url);
      };
    }
  };

  const cancelVideoRecording = () => {
    if (mediaRecorderRef.current && isRecordingVideo) {
      mediaRecorderRef.current.stop();
      setIsRecordingVideo(false);
      if (videoStream) {
        videoStream.getTracks().forEach((track) => track.stop());
        setVideoStream(null);
      }
      setVideoChunks([]);
    }
    setVideoPreview(null);
  };

  const sendVideoMessage = () => {
    if (videoPreview) {
      onSendMessage("", "video", videoPreview);
      setVideoPreview(null);
      setVideoChunks([]);
    }
  };

  const handleSendGif = (url: string) => {
    onSendMessage("", "image", url);
    setShowGifPicker(false);
  };

  return (
    <div className={cn("flex-1 flex flex-col h-full relative overflow-hidden transition-colors duration-300", isDarkMode ? "bg-gray-900" : "bg-[#efeae2]")}>
      {/* Lightbox Modal */}
      <AnimatePresence>
        {lightboxMedia && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-[100] bg-black/90 flex items-center justify-center p-4 backdrop-blur-sm"
            onClick={() => setLightboxMedia(null)}
          >
            <button
              className="absolute top-4 right-4 text-white/70 hover:text-white p-2 rounded-full hover:bg-white/10 transition-colors"
              onClick={() => setLightboxMedia(null)}
            >
              <X size={32} />
            </button>
            <motion.img
              initial={{ scale: 0.9, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={{ scale: 0.9, opacity: 0 }}
              src={lightboxMedia}
              className="max-w-full max-h-[90vh] object-contain rounded-lg shadow-2xl"
              onClick={(e) => e.stopPropagation()}
            />
          </motion.div>
        )}
      </AnimatePresence>

      {/* Calling UI */}
      <AnimatePresence>
        {isCalling && (
          <motion.div
            initial={{ opacity: 0, scale: 0.9 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0, scale: 0.9 }}
            className="fixed inset-0 z-[100] bg-gray-900 flex flex-col items-center justify-center text-white"
          >
            <div className="w-32 h-32 rounded-full bg-gray-700 flex items-center justify-center mb-8 relative">
              {chat?.avatar ? (
                <img
                  src={chat.avatar}
                  className="w-full h-full rounded-full object-cover opacity-50"
                />
              ) : (
                <User size={64} className="text-gray-400" />
              )}
              <div className="absolute inset-0 rounded-full border-4 border-emerald-500 animate-ping opacity-20"></div>
            </div>
            <h2 className="text-3xl font-semibold mb-2">{chat?.name}</h2>
            <p className="text-gray-400 mb-12 animate-pulse">Chamando...</p>
            <div className="flex gap-8">
              <button
                onClick={() => setIsCalling(false)}
                className="bg-red-500 p-6 rounded-full hover:bg-red-600 transition-colors shadow-lg hover:scale-110 transform duration-200"
              >
                <Phone
                  size={32}
                  className="transform rotate-135 fill-current"
                />
              </button>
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
                        <img
                          src={c.avatar}
                          className="w-full h-full object-cover"
                        />
                      ) : (
                        <User className="m-2 text-gray-500" size={20} />
                      )}
                    </div>
                    <div className="flex-1 min-w-0">
                      <div className="font-semibold text-gray-800 truncate">
                        {c.name}
                      </div>
                      <div className="text-xs text-gray-500 truncate">
                        Clique para enviar
                      </div>
                    </div>
                    <Forward
                      size={16}
                      className="text-gray-400 opacity-0 group-hover:opacity-100 transition-opacity"
                    />
                  </button>
                ))
              ) : (
                <div className="p-8 text-center text-gray-500">
                  Nenhuma conversa encontrada
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Chat Header */}
      {isSelectionMode ? (
        <div className="flex items-center justify-between p-3 bg-emerald-500 text-white z-10 shadow-sm">
          <div className="flex items-center gap-4">
            <button
              onClick={() => {
                setIsSelectionMode(false);
                setSelectedMessageIds([]);
              }}
            >
              <X size={24} />
            </button>
            <span className="font-bold text-lg">
              {selectedMessageIds.length} Selecionado(s)
            </span>
          </div>
          <div className="flex gap-2">
            <button
              onClick={() => setIsForwarding(true)}
              className="p-2 hover:bg-emerald-600 rounded-full"
              title="Encaminhar"
            >
              <Forward size={24} />
            </button>
            <button
              onClick={handleBulkDelete}
              className="p-2 hover:bg-emerald-600 rounded-full"
              title="Apagar"
            >
              <Trash2 size={24} />
            </button>
          </div>
        </div>
      ) : (
        <div className={cn("flex items-center justify-between p-3 border-b z-10 shadow-sm transition-colors duration-300", isDarkMode ? "bg-gray-800 border-gray-700" : "bg-gray-50 border-gray-200")}>
          <div className="flex items-center gap-3">
            <button
              onClick={onBack}
              className={cn("md:hidden p-1 rounded-full transition-colors", isDarkMode ? "text-gray-400 hover:bg-gray-700" : "text-gray-500 hover:bg-gray-200")}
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

            <div className="flex flex-col">
              <h3 className={cn("font-semibold text-sm leading-tight", isDarkMode ? "text-gray-100" : "text-gray-800")}>
                {chat.name}
              </h3>
              <AnimatePresence mode="wait">
                {isTyping ? (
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
                    className="text-xs text-gray-500 font-medium"
                  >
                    {chat.lastSeen
                      ? `Visto por último ${formatSP(new Date(chat.lastSeen), "d 'de' MMM 'às' HH:mm")}`
                      : "Offline"}
                  </motion.p>
                )}
              </AnimatePresence>
            </div>
          </div>
          <div className={cn("flex gap-2 sm:gap-4", isDarkMode ? "text-gray-400" : "text-gray-500")}>
            <button
              onClick={() => setIsDarkMode(!isDarkMode)}
              className={cn("p-2 rounded-full transition-colors", isDarkMode ? "hover:bg-gray-700 text-yellow-400" : "hover:bg-gray-200 text-gray-500")}
              title="Alternar Tema"
            >
              {isDarkMode ? <svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="5"/><path d="M12 1v2M12 21v2M4.2 4.2l1.4 1.4M18.4 18.4l1.4 1.4M1 12h2M21 12h2M4.2 19.8l1.4-1.4M18.4 5.6l1.4-1.4"/></svg> : <svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/></svg>}
            </button>
            <button
              onClick={() => onStartVideoCall && onStartVideoCall()}
              className={cn("p-2 rounded-full transition-colors", isDarkMode ? "hover:bg-gray-700" : "hover:bg-gray-200")}
              title="Chamada de Vídeo"
            >
              <Video size={20} />
            </button>
            <button
              onClick={() => setIsCalling(true)}
              className={cn("p-2 rounded-full transition-colors", isDarkMode ? "hover:bg-gray-700" : "hover:bg-gray-200")}
              title="Chamada de Voz"
            >
              <Phone size={20} />
            </button>
            <div className={cn("w-[1px] h-6 mx-1 self-center", isDarkMode ? "bg-gray-600" : "bg-gray-300")}></div>
            <div className="relative">
              <button
                onClick={() => {
                  setIsSearching(!isSearching);
                  if (isSearching) setSearchQuery("");
                }}
                className={cn(
                  "p-2 rounded-full transition-colors",
                  isSearching 
                    ? (isDarkMode ? "bg-emerald-900 text-emerald-400" : "bg-emerald-100 text-emerald-600")
                    : (isDarkMode ? "hover:bg-gray-700" : "hover:bg-gray-200")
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
                    <button
                      onClick={() => {
                  setIsDropdownOpen(false);
                        setIsContactInfoOpen(true);
                        if (chat?.name) {
                          fetch(`/api/user/${chat.name}`)
                            .then((res) => res.json())
                            .then((data) => setContactInfo(data))
                            .catch(() => setContactInfo(null));
                        }
                      }}
                      className="w-full text-left px-4 py-2 hover:bg-gray-50 text-sm text-gray-700"
                    >
                      Dados do contato
                    </button>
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
                        // Implement mute functionality later
                        alert("Funcionalidade em desenvolvimento");
                      }}
                      className="w-full text-left px-4 py-2 hover:bg-gray-50 text-sm text-gray-700"
                    >
                      Silenciar notificações
                    </button>
                    <button
                      onClick={() => {
                        if (
                          window.confirm(
                            "Tem certeza que deseja limpar esta conversa?",
                          )
                        ) {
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

      {/* Messages Area */}
      <div
        className="flex-1 overflow-y-auto p-4 space-y-2 custom-scrollbar relative transition-colors duration-300"
        onScroll={handleScroll}
        style={{
          backgroundImage: isDarkMode ? 'none' : 'url("https://user-images.githubusercontent.com/15075759/28719144-86dc0f70-73b1-11e7-911d-60d70fcded21.png")',
          backgroundRepeat: "repeat",
          backgroundSize: "400px",
        }}
      >
        <AnimatePresence initial={false}>
          {filteredMessages.map((msg, index) => {
            const isFirstMessage = index === 0;
            const isNewDay =
              index > 0 &&
              !isSameDay(
                new Date(msg.timestamp),
                new Date(filteredMessages[index - 1].timestamp),
              );

            return (
              <motion.div
                key={msg.id}
                layout
                initial={{ opacity: 0, y: 10, scale: 0.95 }}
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
                    <span className={cn("backdrop-blur-sm text-xs font-medium px-3 py-1 rounded-lg shadow-sm border", isDarkMode ? "bg-gray-800/90 text-gray-300 border-gray-700" : "bg-white/90 text-gray-500 border-gray-100")}>
                      {formatSP(
                        new Date(msg.timestamp),
                        "d 'de' MMMM 'de' yyyy",
                      )}
                    </span>
                  </div>
                )}
                <div
                  id={`message-${msg.id}`}
                  className={cn(
                    "flex w-full mb-1 relative group/message",
                    msg.sender === currentUser?.username
                      ? "justify-end"
                      : "justify-start",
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
                      "max-w-[85%] md:max-w-[65%] px-3 py-2 shadow-[0_1px_0.5px_rgba(0,0,0,0.13)] text-sm relative group transition-all",
                      msg.sender === currentUser?.username
                        ? (isDarkMode ? "bg-emerald-800 rounded-l-xl rounded-br-xl rounded-tr-none text-gray-100" : "bg-gradient-to-b from-[#e7ffdb] to-[#dcf8c6] rounded-l-xl rounded-br-xl rounded-tr-none text-gray-900")
                        : (isDarkMode ? "bg-gray-800 rounded-r-xl rounded-bl-xl rounded-tl-none text-gray-100" : "bg-white rounded-r-xl rounded-bl-xl rounded-tl-none text-gray-900"),
                      selectedMessageIds.includes(msg.id) && (isDarkMode ? "bg-emerald-900/50" : "bg-emerald-100"),
                    )}
                  >
                    {msg.sender === currentUser?.username &&
                      !msg.isDeleted &&
                      !isSelectionMode && (
                        <div
                          className="absolute -left-8 top-1/2 -translate-y-1/2 opacity-0 group-hover:opacity-100 transition-opacity cursor-pointer text-red-500 p-1.5 bg-white rounded-full shadow-md hover:bg-red-50"
                          onClick={(e) => {
                            e.stopPropagation();
                            onDeleteMessage(msg.id);
                          }}
                          title="Apagar mensagem"
                        >
                          <Trash2 size={14} />
                        </div>
                      )}

                    {!msg.isDeleted && !isSelectionMode && (
                      <div
                        className={cn(
                          "absolute top-1/2 -translate-y-1/2 opacity-0 group-hover:opacity-100 transition-opacity flex gap-1",
                          msg.sender === currentUser?.username
                            ? "-left-24"
                            : "-right-16",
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
                            <ArrowLeft
                              size={14}
                              className="transform rotate-180"
                            />
                          </button>
                        </div>
                        <div className="relative">
                          <button
                            className="p-1.5 bg-white rounded-full shadow-md hover:bg-gray-50 text-gray-500"
                            onClick={(e) => {
                              e.stopPropagation();
                              setActiveReactionMessageId(
                                activeReactionMessageId === msg.id
                                  ? null
                                  : msg.id,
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
                                {["👍", "❤️", "😂", "😮", "😢", "🙏"].map(
                                  (emoji) => (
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
                                  ),
                                )}
                              </motion.div>
                            )}
                          </AnimatePresence>
                        </div>
                      </div>
                    )}

                    {msg.sender !== currentUser?.username &&
                      msg.sender !== "Gemini" && (
                        <div className="text-xs font-semibold text-emerald-600 mb-1">
                          {msg.sender}
                        </div>
                      )}

                    {msg.replyTo && (
                      <div
                        className="mb-1 p-1 bg-black/5 rounded border-l-4 border-emerald-500 text-xs cursor-pointer hover:bg-black/10 transition-colors"
                        onClick={() => {
                          const el = document.getElementById(
                            `message-${msg.replyTo?.id}`,
                          );
                          if (el)
                            el.scrollIntoView({
                              behavior: "smooth",
                              block: "center",
                            });
                        }}
                      >
                        <div className="font-semibold text-emerald-600">
                          {msg.replyTo.sender}
                        </div>
                        <div className="truncate text-gray-600">
                          {msg.replyTo.type === "image"
                            ? "📷 Foto"
                            : msg.replyTo.type === "video"
                              ? "📹 Vídeo"
                              : msg.replyTo.type === "audio"
                                ? "🎵 Áudio"
                                : msg.replyTo.content}
                        </div>
                      </div>
                    )}

                    {msg.isDeleted ? (
                      <div className={cn("italic flex items-center gap-1", isDarkMode ? "text-gray-400" : "text-gray-500")}>
                        <Trash2 size={14} /> Esta mensagem foi apagada
                      </div>
                    ) : msg.type === "image" ? (
                      <div className="mb-1">
                        <img
                          src={msg.mediaUrl}
                          loading="lazy"
                          className="rounded-md max-w-full h-auto cursor-pointer hover:opacity-95 transition-opacity"
                          onClick={(e) => {
                            e.stopPropagation();
                            if (!isSelectionMode)
                              setLightboxMedia(msg.mediaUrl);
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
                        <audio
                          controls
                          src={msg.mediaUrl}
                          className="max-w-[200px] h-10"
                        />
                      </div>
                    ) : msg.type === "location" ? (
                      <div className="mb-1">
                        <a
                          href={msg.content}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="flex items-center gap-2 text-blue-500 hover:underline bg-blue-50 p-2 rounded-lg"
                        >
                          <MapPin size={20} />
                          <span>Ver Localização</span>
                        </a>
                      </div>
                    ) : (
                      <div className="markdown-body">
                        <Markdown>{msg.content}</Markdown>
                      </div>
                    )}
                    <div className="flex justify-end items-center gap-1 mt-1 select-none">
                      <span className={cn("text-[10px] font-medium min-w-[45px] text-right", isDarkMode ? "text-gray-400" : "text-gray-500")}>
                        {formatSP(new Date(msg.timestamp), "dd/MM/yyyy HH:mm")}
                      </span>
                      {msg.sender === currentUser?.username &&
                        !msg.isDeleted && (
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
                                Lido:{" "}
                                {formatSP(new Date(msg.readTimestamp), "dd/MM/yyyy HH:mm")}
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
                              acc[r.emoji] = (acc[r.emoji] || []).concat(
                                r.user,
                              );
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
                            <span className="text-gray-600 font-medium">
                              {users.length}
                            </span>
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
              <div className={cn("rounded-r-xl rounded-bl-xl rounded-tl-none px-4 py-3 shadow-[0_1px_0.5px_rgba(0,0,0,0.13)] flex gap-1 items-center", isDarkMode ? "bg-gray-800" : "bg-white")}>
                <div className={cn("w-1.5 h-1.5 rounded-full animate-bounce", isDarkMode ? "bg-gray-500" : "bg-gray-400")} />
                <div className={cn("w-1.5 h-1.5 rounded-full animate-bounce [animation-delay:0.2s]", isDarkMode ? "bg-gray-500" : "bg-gray-400")} />
                <div className={cn("w-1.5 h-1.5 rounded-full animate-bounce [animation-delay:0.4s]", isDarkMode ? "bg-gray-500" : "bg-gray-400")} />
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
              className={cn("fixed bottom-24 right-8 p-2 rounded-full shadow-lg z-20 border hover:shadow-xl transition-all", isDarkMode ? "bg-gray-800 text-gray-400 hover:text-emerald-400 border-gray-700" : "bg-white text-gray-500 hover:text-emerald-500 border-gray-100")}
            >
              <ChevronDown size={24} />
              {messages.filter(
                (m) => m.status !== "read" && m.sender !== currentUser.username,
              ).length > 0 && (
                <span className={cn("absolute -top-1 -right-1 w-3 h-3 bg-emerald-500 rounded-full border-2", isDarkMode ? "border-gray-800" : "border-white")} />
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
            className="overflow-hidden bg-white z-20"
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
      <div className={cn("p-2 flex items-center gap-2 z-10 relative transition-colors duration-300", isDarkMode ? "bg-gray-800" : "bg-[#f0f2f5]")}>
        {recordedAudio ? (
          <div className="flex-1 flex items-center gap-3 bg-white p-2 rounded-xl shadow-sm border border-gray-200">
            <button
              onClick={() => {
                setRecordedAudio(null);
                setIsPlayingAudio(false);
              }}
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
            <Smile
              size={24}
              className={cn(
                "cursor-pointer",
                showEmoji ? "text-emerald-500" : (isDarkMode ? "text-gray-400" : "text-gray-500"),
              )}
              onClick={() => setShowEmoji(!showEmoji)}
            />
            <div className="relative">
              <Paperclip
                size={24}
                className={cn("cursor-pointer", isDarkMode ? "text-gray-400" : "text-gray-500")}
                onClick={() => setShowAttach(!showAttach)}
              />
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
                      <span className="text-sm font-medium text-gray-700">
                        Fotos e Vídeos
                      </span>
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
                      <span className="text-sm font-medium text-gray-700">
                        Câmera
                      </span>
                    </div>
                    <div
                      className="flex items-center gap-3 p-2 hover:bg-gray-50 rounded-lg cursor-pointer transition-colors"
                      onClick={handleSendLocation}
                    >
                      <div className="w-8 h-8 rounded-full bg-green-100 flex items-center justify-center text-green-600">
                        <MapPin size={16} />
                      </div>
                      <span className="text-sm font-medium text-gray-700">
                        Localização
                      </span>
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
                      <span className="text-sm font-medium text-gray-700">
                        GIFs
                      </span>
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

            <div className="flex-1 flex flex-col gap-2">
              <AnimatePresence>
                {showGifPicker && (
                  <motion.div
                    initial={{ opacity: 0, height: 0 }}
                    animate={{ opacity: 1, height: 200 }}
                    exit={{ opacity: 0, height: 0 }}
                    className={cn("w-full rounded-xl overflow-hidden flex flex-col shadow-sm border", isDarkMode ? "bg-gray-800 border-gray-700" : "bg-white border-gray-200")}
                  >
                    <div className={cn("p-2 border-b flex items-center gap-2", isDarkMode ? "border-gray-700" : "border-gray-100")}>
                      <Search size={16} className={isDarkMode ? "text-gray-400" : "text-gray-500"} />
                      <input
                        type="text"
                        placeholder="Buscar GIFs..."
                        value={gifSearchQuery}
                        onChange={(e) => setGifSearchQuery(e.target.value)}
                        className={cn("flex-1 outline-none text-sm bg-transparent", isDarkMode ? "text-white placeholder-gray-400" : "text-gray-800")}
                      />
                      <button onClick={() => setShowGifPicker(false)} className={isDarkMode ? "text-gray-400 hover:text-gray-300" : "text-gray-500 hover:text-gray-700"}>
                        <X size={16} />
                      </button>
                    </div>
                    <div className="flex-1 overflow-y-auto p-2 grid grid-cols-4 gap-2 custom-scrollbar">
                      {isLoadingGifs ? (
                        <div className="col-span-4 flex justify-center items-center h-full">
                          <div className="w-6 h-6 border-2 border-emerald-500 border-t-transparent rounded-full animate-spin" />
                        </div>
                      ) : (
                        gifs.map((gif, idx) => (
                          <img
                            key={idx}
                            src={gif}
                            alt="GIF"
                            className="w-full h-20 object-cover rounded cursor-pointer hover:opacity-80 transition-opacity"
                            onClick={() => handleSendGif(gif)}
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
                      <div
                        key={att.id}
                        className="relative w-16 h-16 flex-shrink-0 group"
                      >
                        {att.file.type.startsWith("video/") ? (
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
                      {replyingTo.type === "image"
                        ? "📷 Foto"
                        : replyingTo.type === "video"
                          ? "📹 Vídeo"
                          : replyingTo.type === "audio"
                            ? "🎵 Áudio"
                            : replyingTo.content}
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

              <div className="bg-white rounded-xl px-3 py-2 relative shadow-sm border border-gray-200 focus-within:border-emerald-500 focus-within:ring-1 focus-within:ring-emerald-500 transition-all">
                <div className="flex justify-between items-center mb-1 border-b border-gray-100 pb-1">
                  <div className="flex gap-2">
                    <button
                      onClick={() => handleFormatText("bold")}
                      className="p-1 hover:bg-gray-100 rounded text-gray-500 hover:text-gray-700 text-xs font-bold"
                      title="Negrito"
                    >
                      B
                    </button>
                    <button
                      onClick={() => handleFormatText("italic")}
                      className="p-1 hover:bg-gray-100 rounded text-gray-500 hover:text-gray-700 text-xs italic"
                      title="Itálico"
                    >
                      I
                    </button>
                  </div>
                  <span
                    className={cn(
                      "text-[10px]",
                      input.length > MAX_CHAR_COUNT
                        ? "text-red-500 font-bold"
                        : "text-gray-400",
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
                      setInput(e.target.value);
                      onTyping(true);

                      if (typingTimeoutRef.current) {
                        clearTimeout(typingTimeoutRef.current);
                      }

                      typingTimeoutRef.current = setTimeout(() => {
                        onTyping(false);
                      }, 2000);
                    }
                  }}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && !e.shiftKey) {
                      e.preventDefault();
                      handleSend();
                    }
                  }}
                  placeholder="Digite uma mensagem"
                  className={cn("w-full outline-none text-sm resize-none max-h-32 bg-transparent", isDarkMode ? "text-white placeholder-gray-400" : "text-gray-900")}
                  rows={1}
                  style={{ minHeight: "20px" }}
                  onInput={(e) => {
                    const target = e.target as HTMLTextAreaElement;
                    target.style.height = "auto";
                    target.style.height = `${Math.min(target.scrollHeight, 128)}px`;
                  }}
                />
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
                  className={cn("p-2 rounded-full transition-colors", isDarkMode ? "bg-gray-700 text-gray-300 hover:bg-gray-600" : "bg-gray-200 text-gray-600 hover:bg-gray-300")}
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
                      : (isDarkMode ? "bg-gray-700 text-gray-300 hover:bg-gray-600" : "bg-gray-200 text-gray-600 hover:bg-gray-300"),
                  )}
                >
                  <Mic size={24} />
                </button>
              </div>
            )}
          </>
        )}
      </div>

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
            <span className="text-sm font-medium text-gray-700">
              Gemini Live Ativo...
            </span>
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
}: {
  statuses: any[] | null;
  onClose: () => void;
  currentUser: any;
}) => {
  const [currentIndex, setCurrentIndex] = useState(0);
  const [progress, setProgress] = useState(0);
  const [localStatuses, setLocalStatuses] = useState<any[] | null>(statuses);
  const [showViewers, setShowViewers] = useState(false);
  const [viewers, setViewers] = useState<any[]>([]);
  const timerRef = useRef<any>(null);
  const progressRef = useRef<any>(null);

  useEffect(() => {
    if (!statuses || statuses.length === 0) return;
    setLocalStatuses(statuses);
    setCurrentIndex(0);
    setProgress(0);
  }, [statuses]);

  useEffect(() => {
    if (!localStatuses || localStatuses.length === 0) return;

    setProgress(0);

    const currentStatus = localStatuses[currentIndex];
    const duration = currentStatus.type === "video" ? 15000 : 5000;
    const intervalTime = 50;
    const step = (intervalTime / duration) * 100;

    if (
      currentUser &&
      currentStatus &&
      currentStatus.username !== currentUser.username &&
      !currentStatus.viewedByViewer
    ) {
      fetch("/api/status/view", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          statusId: currentStatus.id,
          viewer: currentUser.username,
        }),
      })
        .then((res) => res.json())
        .then((data) => {
          setLocalStatuses((prev) => {
            if (!prev) return prev;
            const updated = [...prev];
            updated[currentIndex] = {
              ...updated[currentIndex],
              viewCount: data.viewCount ?? (updated[currentIndex].viewCount || 0) + 1,
              viewedByViewer: true,
            };
            return updated;
          });
        })
        .catch(() => {});
    }

    // progress animation
    progressRef.current = setInterval(() => {
      setProgress((p) => Math.min(100, p + step));
    }, intervalTime);
    // hard timeout to advance or close
    timerRef.current = setTimeout(() => {
      if (currentIndex < (localStatuses?.length || 0) - 1) {
        setCurrentIndex((prev) => prev + 1);
      } else {
        onClose();
      }
    }, duration + 60);

    return () => {
      if (progressRef.current) clearInterval(progressRef.current);
      if (timerRef.current) clearTimeout(timerRef.current);
    };
  }, [localStatuses, currentIndex, onClose, currentUser]);

  if (!localStatuses || localStatuses.length === 0) return null;

  const currentStatus = localStatuses[currentIndex];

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
                  width:
                    idx < currentIndex
                      ? "100%"
                      : idx === currentIndex
                        ? `${progress}%`
                        : "0%",
                }}
                transition={{ duration: 0.1, ease: "linear" }}
              />
            </div>
          ))}
        </div>
        <div className="flex justify-between items-center text-white">
          <div className="flex items-center gap-3">
            <button onClick={() => {
              if (progressRef.current) clearInterval(progressRef.current);
              if (timerRef.current) clearTimeout(timerRef.current);
              onClose();
            }}>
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
              <button
                onClick={() => {
                  setShowViewers(true);
                  fetch(`/api/status/viewers/${currentStatus.id}`)
                    .then((res) => res.json())
                    .then((data) => setViewers(data));
                }}
                className="text-xs bg-white/10 rounded-full px-3 py-1 border border-white/20 hover:bg-white/20"
              >
                {currentStatus.viewCount || 0} visualizações
              </button>
            )}
            <MoreVertical size={24} />
          </div>
        </div>
      </div>

      <div className="flex-1 flex items-center justify-center relative overflow-hidden bg-black">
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
            ) : (
              <img
                src={currentStatus.mediaUrl}
                className="max-h-full max-w-full object-contain"
                referrerPolicy="no-referrer"
              />
            )}
            {currentStatus.caption && (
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
                <div className="text-sm text-gray-500 text-center p-6">
                  Ninguém viu ainda
                </div>
              ) : (
                viewers.map((v) => (
                  <div
                    key={v.username + v.viewedAt}
                    className="flex items-center gap-3 p-2"
                  >
                    <div className="w-8 h-8 rounded-full overflow-hidden bg-gray-200">
                      {v.avatar ? (
                        <img
                          src={v.avatar}
                          className="w-full h-full object-cover"
                        />
                      ) : (
                        <User size={14} className="m-2 text-gray-500" />
                      )}
                    </div>
                    <div className="flex-1">
                      <div className="text-sm font-medium text-gray-700">
                        {v.username}
                      </div>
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
      fetch("/api/users")
        .then((res) => res.json())
        .then((data) => {
          setUsers(
            data.filter((u: any) => u.username !== currentUser.username),
          );
        });
    }
  }, [isOpen, currentUser]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim() || selectedUsers.length === 0) return;

    setIsLoading(true);
    const members = [...selectedUsers, currentUser.username];
    try {
      const res = await fetch("/api/groups", {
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
          <button
            onClick={onClose}
            className="text-gray-500 hover:text-gray-700"
          >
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
                <p className="text-sm text-gray-500 text-center py-4">
                  Nenhum contato disponível
                </p>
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
                          setSelectedUsers((prev) =>
                            prev.filter((id) => id !== u.username),
                          );
                        }
                      }}
                    />
                    <div className="w-8 h-8 rounded-full bg-gray-200 overflow-hidden">
                      {u.avatar ? (
                        <img
                          src={u.avatar}
                          className="w-full h-full object-cover"
                        />
                      ) : (
                        <User size={16} className="m-2 text-gray-500" />
                      )}
                    </div>
                    <span className="text-sm font-medium text-gray-700">
                      {u.username}
                    </span>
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
  const [isLoading, setIsLoading] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (isOpen && currentUser) {
      setBio(currentUser.bio || "");
      setAvatar(currentUser.avatar || "");
    }
  }, [isOpen, currentUser]);

  const handleAvatarUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    const formData = new FormData();
    formData.append("file", file);

    try {
      const res = await fetch("/api/upload", {
        method: "POST",
        body: formData,
      });
      const data = await res.json();
      if (data.url) {
        setAvatar(data.url);
      }
    } catch (err) {
      console.error("Failed to upload avatar", err);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsLoading(true);
    try {
      const res = await fetch("/api/user", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          username: currentUser.username,
          bio,
          avatar,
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

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4">
      <div className="bg-white rounded-2xl w-full max-w-md overflow-hidden shadow-2xl">
        <div className="p-4 border-b border-gray-100 flex justify-between items-center bg-gray-50">
          <h2 className="font-bold text-gray-800">Meu Perfil</h2>
          <button onClick={onClose} className="text-gray-500 hover:text-gray-700">
            <X size={20} />
          </button>
        </div>
        <form onSubmit={handleSubmit} className="p-4 space-y-4">
          <div className="flex flex-col items-center">
            <div 
              className="w-24 h-24 rounded-full bg-gray-200 flex items-center justify-center overflow-hidden relative cursor-pointer group"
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
              onChange={handleAvatarUpload}
            />
            <p className="text-xs text-gray-500 mt-2">Clique para alterar a foto</p>
          </div>
          <div>
            <label className="block text-sm font-semibold text-gray-700 mb-1.5">
              Nome de Usuário
            </label>
            <input
              type="text"
              value={currentUser?.username || ""}
              disabled
              className="w-full border border-gray-200 rounded-xl px-4 py-2 bg-gray-100 text-gray-500 cursor-not-allowed"
            />
          </div>
          <div>
            <label className="block text-sm font-semibold text-gray-700 mb-1.5">
              Recado (Status)
            </label>
            <input
              type="text"
              value={bio}
              onChange={(e) => setBio(e.target.value)}
              className="w-full border border-gray-200 rounded-xl px-4 py-2 focus:outline-none focus:border-emerald-500 focus:ring-2 focus:ring-emerald-200 transition-all bg-gray-50 focus:bg-white"
              placeholder="Disponível"
            />
          </div>
          <div className="pt-2">
            <button
              type="submit"
              disabled={isLoading}
              className="w-full bg-emerald-500 text-white py-2.5 rounded-xl font-bold hover:bg-emerald-600 active:scale-[0.98] transition-all shadow-md shadow-emerald-200 disabled:opacity-50 disabled:cursor-not-allowed"
            >
              {isLoading ? "Salvando..." : "Salvar Alterações"}
            </button>
          </div>
        </form>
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

  useEffect(() => {
    if (isOpen && currentUser) {
      fetch("/api/users")
        .then((res) => res.json())
        .then((data) => {
          setUsers(
            data.filter((u: any) => u.username !== currentUser.username),
          );
        });
    }
  }, [isOpen, currentUser]);

  const filteredUsers = users.filter((u) =>
    u.username.toLowerCase().includes(searchQuery.toLowerCase())
  );

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4">
      <div className="bg-white rounded-2xl w-full max-w-md overflow-hidden shadow-2xl flex flex-col max-h-[80vh]">
        <div className="p-4 border-b border-gray-100 flex justify-between items-center bg-gray-50">
          <h2 className="font-bold text-gray-800">Nova Conversa</h2>
          <button onClick={onClose} className="text-gray-500 hover:text-gray-700">
            <X size={20} />
          </button>
        </div>
        <div className="p-3 border-b border-gray-100">
          <div className="relative">
            <Search size={18} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
            <input
              type="text"
              placeholder="Buscar contatos..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="w-full pl-10 pr-4 py-2 bg-gray-100 border-transparent focus:bg-white focus:border-emerald-500 focus:ring-2 focus:ring-emerald-200 rounded-xl outline-none transition-all text-sm"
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
                className="flex items-center gap-3 p-3 hover:bg-gray-50 rounded-xl cursor-pointer transition-colors"
              >
                <div className="w-12 h-12 rounded-full bg-emerald-100 flex items-center justify-center shrink-0 overflow-hidden">
                  {u.avatar ? (
                    <img src={u.avatar} className="w-full h-full object-cover" />
                  ) : (
                    <User size={24} className="text-emerald-600" />
                  )}
                </div>
                <div className="flex-1 min-w-0">
                  <h3 className="font-semibold text-gray-800 truncate">{u.username}</h3>
                  <p className="text-xs text-gray-500 truncate">{u.bio || "Disponível"}</p>
                </div>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
};

export default function App() {
  const [currentUser, setCurrentUser] = useState<any>(null);
  const [isLogin, setIsLogin] = useState(true);
  const [authUsername, setAuthUsername] = useState("");
  const [authPassword, setAuthPassword] = useState("");
  const [authError, setAuthError] = useState("");

  const [chats, setChats] = useState<Chat[]>([]);
  const [activeChatId, setActiveChatId] = useState<string | null>(null);
  const [messages, setMessages] = useState<Message[]>([]);
  const [socket, setSocket] = useState<WebSocket | null>(null);
  const [isSidebarOpen, setIsSidebarOpen] = useState(true);
  const [typingStatus, setTypingStatus] = useState<Record<string, boolean>>({});
  const typingTimeoutRef = useRef<Record<string, NodeJS.Timeout>>({});
  const [activeStatuses, setActiveStatuses] = useState<any[] | null>(null);
  const [statuses, setStatuses] = useState<any[]>([]);
  const [isCreateGroupOpen, setIsCreateGroupOpen] = useState(false);
  const [isProfileOpen, setIsProfileOpen] = useState(false);
  const [isContactListOpen, setIsContactListOpen] = useState(false);
  const [isConnected, setIsConnected] = useState(true);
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
  }>({ active: false, incoming: false });
  const [callStatus, setCallStatus] = useState<"Chamando" | "Conectado" | "Idle">("Idle");
  const [isMicOn, setIsMicOn] = useState(true);
  const [isCamOn, setIsCamOn] = useState(true);
  const [remoteMediaState, setRemoteMediaState] = useState<{ micOn: boolean; camOn: boolean }>({ micOn: true, camOn: true });
  const [showDevicePanel, setShowDevicePanel] = useState(false);
  const [audioInputs, setAudioInputs] = useState<MediaDeviceInfo[]>([]);
  const [videoInputs, setVideoInputs] = useState<MediaDeviceInfo[]>([]);
  const [selectedAudioId, setSelectedAudioId] = useState<string | null>(null);
  const [selectedVideoId, setSelectedVideoId] = useState<string | null>(null);
  const statsTimerRef = useRef<any>(null);
  const lastBytesRef = useRef<{ ts: number; bytes: number }>({ ts: 0, bytes: 0 });
  const [quality, setQuality] = useState<{ rtt?: number; bitrateKbps?: number; label: string }>({ label: "—" });

  const activeChatIdRef = useRef<string | null>(null);

  useEffect(() => {
    const storedUser = localStorage.getItem("chat_user");
    if (storedUser) {
      setCurrentUser(JSON.parse(storedUser));
    }
  }, []);

  const handleAuth = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthError("");
    try {
      const res = await fetch(`/api/${isLogin ? "login" : "register"}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          username: authUsername,
          password: authPassword,
        }),
      });
      const data = await res.json();
      if (res.ok) {
        localStorage.setItem("chat_user", JSON.stringify(data.user));
        localStorage.setItem("chat_token", data.token);
        setCurrentUser(data.user);
      } else {
        setAuthError(data.error);
      }
    } catch (err) {
      setAuthError("Ocorreu um erro");
    }
  };

  const handleLogout = () => {
    localStorage.removeItem("chat_user");
    localStorage.removeItem("chat_token");
    setCurrentUser(null);
    setSocket(null);
  };

  useEffect(() => {
    activeChatIdRef.current = activeChatId;
  }, [activeChatId]);

  const fetchStatuses = () => {
    if (currentUser) {
      fetch(`/api/status?viewer=${currentUser.username}`)
        .then((res) => res.json())
        .then((data) => setStatuses(data));
    }
  };

  useEffect(() => {
    fetchStatuses();
  }, [currentUser]);

  const handleStatusUpload = async (file: File, caption: string = "") => {
    try {
      const formData = new FormData();
      formData.append("file", file);

      const uploadRes = await fetch("/api/upload", {
        method: "POST",
        body: formData,
      });
      const uploadData = await uploadRes.json();

      const type = file.type.startsWith("video/") ? "video" : "image";

      await fetch("/api/status", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          username: currentUser.username,
          mediaUrl: uploadData.url,
          type: type,
          caption: caption,
        }),
      });

      fetchStatuses();
    } catch (err) {
      console.error("Failed to upload status", err);
    }
  };

  useEffect(() => {
    if (!currentUser) return;

    // Fetch initial chats
    fetch(`/api/chats?username=${currentUser.username}`)
      .then((res) => res.json())
      .then((data) => setChats(data));

    let ws: WebSocket;
    let reconnectTimeout: NodeJS.Timeout;

    const connectWebSocket = () => {
      // Setup WebSocket
      const protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
      ws = new WebSocket(`${protocol}//${window.location.host}`);

      ws.onopen = () => {
        setIsConnected(true);
        ws.send(
          JSON.stringify({
            type: "user_online",
            payload: { userId: currentUser.username },
          }),
        );
      };

      ws.onclose = () => {
        setIsConnected(false);
        reconnectTimeout = setTimeout(connectWebSocket, 3000);
      };

      ws.onerror = () => {
        setIsConnected(false);
      };

      ws.onmessage = (event) => {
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

          // If message is from someone else, mark as read
          if (payload.sender !== currentUser.username) {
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
                    last_message:
                      payload.type === "image"
                        ? "📷 Foto"
                        : payload.type === "video"
                          ? "📹 Vídeo"
                          : payload.content,
                    last_timestamp: payload.timestamp,
                    unreadCount: payload.chatId !== activeChatIdRef.current && payload.sender !== currentUser.username ? (c.unreadCount || 0) + 1 : c.unreadCount,
                  }
                : c,
            )
            .sort(
              (a, b) =>
                new Date(b.last_timestamp).getTime() -
                new Date(a.last_timestamp).getTime(),
            ),
        );
      } else if (message.type === "user_typing") {
        const { chatId, isTyping } = message.payload;
        setTypingStatus((prev) => ({ ...prev, [chatId]: isTyping }));
      } else if (message.type === "messages_delivered") {
        const { chatId, userId, messageId } = message.payload;
        if (
          chatId === activeChatIdRef.current &&
          userId !== currentUser.username
        ) {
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
        if (
          chatId === activeChatIdRef.current &&
          userId !== currentUser.username
        ) {
          setMessages((prev) =>
            prev.map((m) =>
              m.sender === currentUser.username
                ? { ...m, status: "read", readTimestamp }
                : m,
            ),
          );
        }
      } else if (message.type === "add_reaction") {
        const { messageId, emoji, userId } = message.payload;
        setMessages((prev) =>
          prev.map((m) => {
            if (m.id === messageId) {
              const reactions = m.reactions || [];
              if (
                !reactions.some((r) => r.user === userId && r.emoji === emoji)
              ) {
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
        const { messageId } = message.payload;
        setMessages((prev) =>
          prev.map((m) => (m.id === messageId ? { ...m, isDeleted: true } : m)),
        );
      } else if (message.type === "user_status") {
        const { userId, isOnline, lastSeen } = message.payload;
        setChats((prev) =>
          prev.map((c) =>
            c.name === userId ? { ...c, isOnline, lastSeen } : c,
          ),
        );
      } else if (message.type === "new_user") {
        const newUser = message.payload;
        if (newUser.username !== currentUser.username) {
          const participants = [currentUser.username, newUser.username].sort();
          const id = `dm-${participants[0]}-${participants[1]}`;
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
                new Date(b.last_timestamp).getTime() -
                new Date(a.last_timestamp).getTime(),
            );
          });
        }
      } else if (message.type === "new_group") {
        const newGroup = message.payload;
        setChats((prev) => {
          if (prev.find((c) => c.id === newGroup.id)) return prev;
          return [newGroup, ...prev].sort(
            (a, b) =>
              new Date(b.last_timestamp).getTime() -
              new Date(a.last_timestamp).getTime(),
          );
        });
      } else if (message.type === "new_status") {
        const newStatus = message.payload;
        setStatuses((prev) => [newStatus, ...prev]);
      } else if (message.type === "start_call") {
        const { chatId, from, to, offer } = message.payload || {};
        if (currentUser && to === currentUser.username) {
          setCallInfo({ active: false, incoming: true, from, to, chatId, offer });
        }
      } else if (message.type === "accept_call") {
        const { to, answer } = message.payload || {};
        if (!currentUser || to !== currentUser.username) return;
        if (peerRef.current) {
          peerRef.current.setRemoteDescription(new RTCSessionDescription(answer));
          setCallInfo((prev) => ({ ...prev, active: true, incoming: false }));
          setCallStatus("Conectado");
        }
      } else if (message.type === "ice_candidate") {
        const { to, candidate } = message.payload || {};
        if (!currentUser || to !== currentUser.username) return;
        if (peerRef.current && candidate) {
          peerRef.current.addIceCandidate(new RTCIceCandidate(candidate));
        }
      } else if (message.type === "media_state") {
        const { to, micOn, camOn } = message.payload || {};
        if (!currentUser || to !== currentUser.username) return;
        setRemoteMediaState({ micOn: !!micOn, camOn: !!camOn });
      } else if (message.type === "end_call") {
        endCall(false);
      }
    };

    setSocket(ws);
    };

    connectWebSocket();

    return () => {
      clearTimeout(reconnectTimeout);
      if (ws) ws.close();
    };
  }, [currentUser]); // Connect when user logs in

  useEffect(() => {
    if (activeChatId && currentUser) {
      fetch(`/api/messages/${activeChatId}`)
        .then((res) => res.json())
        .then((data) => {
          setMessages(data);
          
          setChats((prev) => 
            prev.map(c => c.id === activeChatId ? { ...c, unreadCount: 0 } : c)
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
        });

      if (window.innerWidth < 768) {
        setIsSidebarOpen(false);
      }
    }
  }, [activeChatId, socket, currentUser]);

  const sendMessage = async (
    content: string,
    type: "text" | "image" | "audio" | "location" | "video" = "text",
    mediaUrl?: string,
    replyToId?: number,
  ) => {
    if (!socket || !activeChatId || !currentUser) return;

    if (socket.readyState !== WebSocket.OPEN) {
      alert("Conexão perdida. Tentando reconectar...");
      return;
    }

    try {
      const msg = {
        type: "chat_message",
        payload: {
          sender: currentUser.username,
          content,
          chatId: activeChatId,
          type,
          mediaUrl,
          replyToId,
        },
      };
      socket.send(JSON.stringify(msg));
    } catch (err) {
      console.error("Failed to send message", err);
      alert("Falha ao enviar mensagem. Tente novamente.");
      return;
    }

    // If it's the Gemini chat, trigger a response
    if (activeChatId === "gemini") {
      // Gemini receives the message instantly
      socket.send(
        JSON.stringify({
          type: "messages_delivered",
          payload: { chatId: "gemini", userId: "Gemini" },
        }),
      );

      // Gemini reads the message instantly
      socket.send(
        JSON.stringify({
          type: "messages_read",
          payload: { chatId: "gemini", userId: "Gemini" },
        }),
      );

      // Show typing indicator
      socket.send(
        JSON.stringify({
          type: "user_typing",
          payload: { chatId: "gemini", isTyping: true },
        }),
      );

      try {
        const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });

        let contents;
        if (type === "image" && mediaUrl) {
          // For images, we need to fetch the image and convert to base64 for Gemini
          const response = await fetch(mediaUrl);
          const blob = await response.blob();
          const base64 = await new Promise<string>((resolve) => {
            const reader = new FileReader();
            reader.onloadend = () =>
              resolve((reader.result as string).split(",")[1]);
            reader.readAsDataURL(blob);
          });

          contents = {
            parts: [
              { text: content || "Describe this image" },
              { inlineData: { mimeType: blob.type, data: base64 } },
            ],
          };
        } else {
          contents = content;
        }

        const response = await ai.models.generateContent({
          model: "gemini-3-flash-preview",
          contents: contents,
          config: {
            systemInstruction:
              "You are Gemini, a helpful assistant in a WhatsApp-style chat app. Keep your responses concise, friendly, and use emojis occasionally.",
          },
        });

        const geminiMsg = {
          type: "chat_message",
          payload: {
            sender: "Gemini",
            content: response.text || "I'm sorry, I couldn't process that.",
            chatId: "gemini",
          },
        };
        socket.send(JSON.stringify(geminiMsg));
      } catch (err) {
        console.error("Gemini Error:", err);
      } finally {
        socket.send(
          JSON.stringify({
            type: "user_typing",
            payload: { chatId: "gemini", isTyping: false },
          }),
        );
      }
    }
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
          },
        };
        socket.send(JSON.stringify(msg));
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

  const handleTyping = (isTyping: boolean) => {
    if (socket && activeChatId) {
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

  const ensureLocalMedia = async () => {
    if (!localStreamRef.current) {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: true,
        audio: true,
      });
      localStreamRef.current = stream;
      if (localVideoRef.current) {
        // @ts-ignore
        localVideoRef.current.srcObject = stream;
      }
    }
  };

  const createPeer = async (target: string) => {
    let iceServers = [
      { urls: "stun:stun.l.google.com:19302" },
      { urls: "stun:stun1.l.google.com:19302" },
    ] as any[];
    try {
      const res = await fetch("/api/ice");
      const data = await res.json();
      if (Array.isArray(data.iceServers)) {
        iceServers = data.iceServers;
      }
    } catch {}
    const pc = new RTCPeerConnection({ iceServers });
    pc.onicecandidate = (e) => {
      if (e.candidate && socket && activeChatId && currentUser) {
        socket.send(
          JSON.stringify({
            type: "ice_candidate",
            payload: {
              chatId: activeChatId,
              from: currentUser.username,
              to: target,
              candidate: e.candidate,
            },
          }),
        );
      }
    };
    pc.ontrack = (e) => {
      const stream = e.streams[0];
      remoteStreamRef.current = stream;
      if (remoteVideoRef.current) {
        // @ts-ignore
        remoteVideoRef.current.srcObject = stream;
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
            bitrateKbps = deltaTime > 0 ? Math.round((deltaBytes * 8) / 1000 / deltaTime) : undefined;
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
      localStreamRef.current.getTracks().forEach((t) =>
        pc.addTrack(t, localStreamRef.current as MediaStream),
      );
    }
    peerRef.current = pc;
  };

  const startVideoCall = async () => {
    if (!socket || !currentUser || !activeChat || !otherUserInDM) {
      alert("Apenas chamadas diretas são suportadas");
      return;
    }
    await ensureLocalMedia();
    await createPeer(otherUserInDM);
    if (!peerRef.current) return;
    const offer = await peerRef.current.createOffer();
    await peerRef.current.setLocalDescription(offer);
    socket.send(
      JSON.stringify({
        type: "start_call",
        payload: {
          chatId: activeChat.id,
          from: currentUser.username,
          to: otherUserInDM,
          offer,
        },
      }),
    );
    setCallInfo({ active: false, incoming: false, from: currentUser.username, to: otherUserInDM, chatId: activeChat.id, offer });
    setCallStatus("Chamando");
  };

  const acceptCall = async () => {
    if (!socket || !currentUser || !callInfo.offer || !callInfo.from) return;
    await ensureLocalMedia();
    await createPeer(callInfo.from);
    if (!peerRef.current) return;
    await peerRef.current.setRemoteDescription(
      new RTCSessionDescription(callInfo.offer),
    );
    const answer = await peerRef.current.createAnswer();
    await peerRef.current.setLocalDescription(answer);
    socket.send(
      JSON.stringify({
        type: "accept_call",
        payload: {
          chatId: callInfo.chatId,
          from: currentUser.username,
          to: callInfo.from,
          answer,
        },
      }),
    );
    setCallInfo((prev) => ({ ...prev, active: true, incoming: false }));
    setCallStatus("Conectado");
  };

  const endCall = (notify: boolean = true) => {
    if (notify && socket && currentUser && (callInfo.to || callInfo.from)) {
      const target = callInfo.to && callInfo.to !== currentUser.username ? callInfo.to : callInfo.from;
      socket.send(
        JSON.stringify({
          type: "end_call",
          payload: {
            chatId: callInfo.chatId,
            from: currentUser.username,
            to: target,
          },
        }),
      );
    }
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
    setCallInfo({ active: false, incoming: false });
    setCallStatus("Idle");
    setIsMicOn(true);
    setIsCamOn(true);
  };

  if (!currentUser) {
    return (
      <div className="h-screen w-full flex items-center justify-center bg-gradient-to-br from-emerald-50 to-[#dcf8c6] p-4">
        <div className="bg-white p-8 rounded-2xl shadow-2xl w-full max-w-md border border-emerald-100">
          <div className="flex flex-col items-center mb-8">
            <div className="w-20 h-20 bg-emerald-500 rounded-full flex items-center justify-center mb-4 shadow-lg shadow-emerald-200">
              <MessageSquare size={40} className="text-white" />
            </div>
            <h1 className="text-3xl font-bold text-gray-800 tracking-tight">
              GeminiChat
            </h1>
            <p className="text-gray-500 text-sm mt-2 font-medium">
              Conecte-se com amigos e IA
            </p>
          </div>

          <form onSubmit={handleAuth} className="space-y-5">
            {authError && (
              <div className="bg-red-50 text-red-500 p-3 rounded-xl text-sm text-center border border-red-100 font-medium">
                {authError}
              </div>
            )}
            <div>
              <label className="block text-sm font-semibold text-gray-700 mb-1.5">
                Usuário
              </label>
              <input
                type="text"
                value={authUsername}
                onChange={(e) => setAuthUsername(e.target.value)}
                className="w-full border border-gray-200 rounded-xl px-4 py-3 focus:outline-none focus:border-emerald-500 focus:ring-2 focus:ring-emerald-200 transition-all bg-gray-50 focus:bg-white"
                placeholder="Digite seu usuário"
                required
              />
            </div>
            <div>
              <label className="block text-sm font-semibold text-gray-700 mb-1.5">
                Senha
              </label>
              <input
                type="password"
                value={authPassword}
                onChange={(e) => setAuthPassword(e.target.value)}
                className="w-full border border-gray-200 rounded-xl px-4 py-3 focus:outline-none focus:border-emerald-500 focus:ring-2 focus:ring-emerald-200 transition-all bg-gray-50 focus:bg-white"
                placeholder="Digite sua senha"
                required
              />
            </div>
            <button
              type="submit"
              className="w-full bg-emerald-500 text-white py-3 rounded-xl font-bold hover:bg-emerald-600 active:scale-[0.98] transition-all shadow-md shadow-emerald-200"
            >
              {isLogin ? "Entrar" : "Criar Conta"}
            </button>
          </form>

          <div className="mt-8 text-center">
            <button
              onClick={() => {
                setIsLogin(!isLogin);
                setAuthError("");
              }}
              className="text-emerald-600 text-sm font-semibold hover:text-emerald-700 transition-colors"
            >
              {isLogin
                ? "Não tem uma conta? Cadastre-se"
                : "Já tem uma conta? Entre"}
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="h-screen w-full flex overflow-hidden bg-[#dadbd3]">
      <div className="hidden md:block absolute top-0 left-0 w-full h-32 bg-[#00a884] z-0"></div>

      <div className="relative z-10 w-full h-full md:p-4 flex">
        <div className="w-full h-full bg-white shadow-2xl flex rounded-none md:rounded-sm overflow-hidden relative">
          {!isConnected && (
            <div className="absolute top-0 left-0 w-full bg-red-500 text-white text-xs text-center py-1 z-50 flex items-center justify-center gap-2">
              <AlertCircle size={12} />
              <span>Conexão perdida. Tentando reconectar...</span>
            </div>
          )}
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
            />
          </div>

          <div
            className={cn(
              "flex-1 h-full transition-all duration-300",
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
              onTyping={handleTyping}
              onReaction={handleReaction}
              chats={chats}
              onForwardMessage={handleForwardMessage}
              onClearChat={handleClearChat}
              onDeleteChat={handleDeleteChat}
              onStartVideoCall={startVideoCall}
            />
          </div>
        </div>
      </div>

      { (callInfo.incoming || callInfo.active || callInfo.offer) && (
        <div className="fixed inset-0 z-[100] bg-gray-900/95 flex flex-col items-center justify-center text-white">
          <div className="absolute top-0 left-0 w-full p-4 flex items-center justify-between bg-black/30 backdrop-blur-sm">
            <div className="flex items-center gap-3">
              <button onClick={() => endCall(true)} title="Fechar">
                <X size={22} />
              </button>
              <span className="text-sm opacity-80">
                {callStatus === "Idle" ? "" : callStatus}
                {quality.label !== "—" && (
                  <> · {quality.label}{quality.rtt !== undefined ? ` · ${quality.rtt}ms` : ""}{quality.bitrateKbps !== undefined ? ` · ${quality.bitrateKbps}kbps` : ""}</>
                )}
              </span>
            </div>
            <div className="flex items-center gap-3">
              <button
                onClick={() => {
                  setIsMicOn((v) => {
                    const nv = !v;
                    if (localStreamRef.current) {
                      localStreamRef.current.getAudioTracks().forEach((t) => (t.enabled = nv));
                    }
                    return nv;
                  });
                }}
                className={"p-2 rounded-full " + (isMicOn ? "bg-white/10" : "bg-red-600/70")}
                title={isMicOn ? "Desligar microfone" : "Ligar microfone"}
              >
                {isMicOn ? <Mic size={18} /> : <MicOff size={18} />}
              </button>
              <button
                onClick={() => {
                  setIsCamOn((v) => {
                    const nv = !v;
                    if (localStreamRef.current) {
                      localStreamRef.current.getVideoTracks().forEach((t) => (t.enabled = nv));
                    }
                    return nv;
                  });
                }}
                className={"p-2 rounded-full " + (isCamOn ? "bg-white/10" : "bg-red-600/70")}
                title={isCamOn ? "Desligar câmera" : "Ligar câmera"}
              >
                <Camera size={18} />
              </button>
              <button
                onClick={async () => {
                  try {
                    const devices = await navigator.mediaDevices.enumerateDevices();
                    setAudioInputs(devices.filter(d => d.kind === "audioinput"));
                    setVideoInputs(devices.filter(d => d.kind === "videoinput"));
                    setShowDevicePanel(true);
                  } catch {}
                }}
                className="p-2 rounded-full bg-white/10"
                title="Trocar dispositivo"
              >
                <RefreshCw size={18} />
              </button>
            </div>
          </div>
          {callInfo.active ? (
            <div className="relative w-full h-full flex items-center justify-center">
              <video
                ref={remoteVideoRef}
                autoPlay
                playsInline
                className="w-full h-full object-cover opacity-90"
              />
              {!remoteMediaState.camOn && (
                <div className="absolute inset-0 bg-black/60 flex items-center justify-center text-white">
                  <div className="text-sm bg-white/10 px-4 py-2 rounded-full border border-white/20">Câmera do contato desligada</div>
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
          ) : callInfo.incoming ? (
            <div className="flex flex-col items-center gap-6">
              <div className="w-32 h-32 rounded-full bg-gray-700 flex items-center justify-center relative">
                <div className="absolute inset-0 rounded-full border-4 border-emerald-500 animate-ping opacity-20"></div>
                <User size={64} className="text-gray-300" />
              </div>
              <h2 className="text-2xl font-semibold">{callInfo.from}</h2>
              <p className="text-gray-400">{callStatus === "Conectado" ? "Conectado" : "Chamada de vídeo"}</p>
              <div className="flex gap-8">
                <button
                  onClick={acceptCall}
                  className="bg-emerald-500 p-4 rounded-full hover:bg-emerald-600 transition-colors shadow-lg"
                  title="Atender"
                >
                  <Video size={28} />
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
              <h2 className="text-2xl font-semibold">{otherUserInDM}</h2>
              <p className="text-gray-400 animate-pulse">{callStatus === "Conectado" ? "Conectado" : "Chamando..."}</p>
              <button
                onClick={() => endCall(true)}
                className="bg-red-500 p-4 rounded-full hover:bg-red-600 transition-colors shadow-lg"
                title="Cancelar"
              >
                <Phone size={28} className="transform rotate-135" />
              </button>
            </div>
          )}
        </div>
      )}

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
                <button onClick={() => setShowDevicePanel(false)} className="text-gray-500 hover:text-gray-700">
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
                          const s = await navigator.mediaDevices.getUserMedia({ audio: { deviceId: { exact: selectedAudioId } }, video: false });
                          const newTrack = s.getAudioTracks()[0];
                          if (localStreamRef.current && newTrack) {
                            const sender = peerRef.current?.getSenders().find((sd) => sd.track?.kind === "audio");
                            sender?.replaceTrack(newTrack);
                            localStreamRef.current.getAudioTracks().forEach((t) => t.stop());
                            localStreamRef.current.addTrack(newTrack);
                            newTrack.enabled = isMicOn;
                          }
                        }
                        if (selectedVideoId) {
                          const s = await navigator.mediaDevices.getUserMedia({ video: { deviceId: { exact: selectedVideoId } }, audio: false });
                          const newTrack = s.getVideoTracks()[0];
                          if (localStreamRef.current && newTrack) {
                            const sender = peerRef.current?.getSenders().find((sd) => sd.track?.kind === "video");
                            sender?.replaceTrack(newTrack);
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
      />

      {/* Create Group Modal */}
      <CreateGroupModal
        isOpen={isCreateGroupOpen}
        onClose={() => setIsCreateGroupOpen(false)}
        currentUser={currentUser}
        onGroupCreated={(group) => {
          setChats((prev) => [group, ...prev]);
          setActiveChatId(group.id);
          setIsSidebarOpen(false);
        }}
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
          const participants = [currentUser.username, userId].sort();
          const id = `dm-${participants[0]}-${participants[1]}`;
          setActiveChatId(id);
          setIsContactListOpen(false);
          setIsSidebarOpen(false);
        }}
      />
    </div>
  );
}

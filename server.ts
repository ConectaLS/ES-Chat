import 'dotenv/config';
import express from "express";
import { createServer as createViteServer } from "vite";
import { WebSocketServer, WebSocket } from "ws";
import { createServer } from "http";
import Database from "better-sqlite3";
import path from "path";
import { fileURLToPath } from "url";

import multer from "multer";
import fs from "fs";
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const uploadDir = path.join(__dirname, "uploads");
if (!fs.existsSync(uploadDir)) {
  fs.mkdirSync(uploadDir);
}

const JWT_SECRET = process.env.JWT_SECRET || "a29e039252941c2d1f23da4e94637c00aab6a50a546e813120a963d6d560dc4c";

const storage = multer.diskStorage({
  destination: (req, file, cb) => cb(null, uploadDir),
  filename: (req, file, cb) => cb(null, Date.now() + "-" + file.originalname)
});
const upload = multer({ storage });

const db = new Database("chat.db");

// Initialize database
db.exec(`
  CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY,
    username TEXT UNIQUE,
    password TEXT,
    avatar TEXT
  );
  CREATE TABLE IF NOT EXISTS messages (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    sender TEXT,
    content TEXT,
    timestamp DATETIME DEFAULT CURRENT_TIMESTAMP,
    chat_id TEXT,
    type TEXT DEFAULT 'text',
    media_url TEXT
  );
  CREATE TABLE IF NOT EXISTS chats (
    id TEXT PRIMARY KEY,
    name TEXT,
    last_message TEXT,
    last_timestamp DATETIME DEFAULT CURRENT_TIMESTAMP,
    avatar TEXT
  );
`);

try {
  db.exec("ALTER TABLE messages ADD COLUMN status TEXT DEFAULT 'sent'");
} catch (err) {
  // Ignore if column already exists
}
try { db.exec("ALTER TABLE messages ADD COLUMN read_timestamp DATETIME"); } catch (err) {}
try { db.exec("ALTER TABLE messages ADD COLUMN is_deleted INTEGER DEFAULT 0"); } catch (err) {}
try { db.exec("ALTER TABLE messages ADD COLUMN reply_to_id INTEGER"); } catch (err) {}
try { db.exec("ALTER TABLE messages ADD COLUMN thumbnail_url TEXT"); } catch (err) {}
try { db.exec("ALTER TABLE users ADD COLUMN is_online INTEGER DEFAULT 0"); } catch (err) {}
try { db.exec("ALTER TABLE users ADD COLUMN last_seen DATETIME"); } catch (err) {}
try { db.exec("ALTER TABLE users ADD COLUMN bio TEXT"); } catch (err) {}
try { db.exec("ALTER TABLE users ADD COLUMN dob TEXT"); } catch (err) {}
try { db.exec("ALTER TABLE chats ADD COLUMN type TEXT DEFAULT 'global'"); } catch (err) {}

// Reset online status on server start
db.exec("UPDATE users SET is_online = 0");

db.exec(`
  CREATE TABLE IF NOT EXISTS chat_members (
    chat_id TEXT,
    username TEXT,
    PRIMARY KEY (chat_id, username)
  );
  CREATE TABLE IF NOT EXISTS reactions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    message_id INTEGER,
    user_id TEXT,
    emoji TEXT,
    timestamp DATETIME DEFAULT CURRENT_TIMESTAMP,
    UNIQUE(message_id, user_id, emoji)
  );
  CREATE TABLE IF NOT EXISTS statuses (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    username TEXT,
    type TEXT DEFAULT 'image',
    media_url TEXT,
    caption TEXT,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    expires_at DATETIME
  );
  CREATE TABLE IF NOT EXISTS status_views (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    status_id INTEGER,
    viewer TEXT,
    viewed_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    UNIQUE(status_id, viewer)
  );
`);

// Remove legacy seeded chats and their history for all users
db.prepare("DELETE FROM messages WHERE chat_id IN ('global','gemini')").run();
db.prepare("DELETE FROM chat_members WHERE chat_id IN ('global','gemini')").run();
db.prepare("DELETE FROM chats WHERE id IN ('global','gemini')").run();

async function startServer() {
  const app = express();
  const server = createServer(app);
  const wss = new WebSocketServer({ server });

  app.use(express.json());
  app.use("/uploads", express.static(uploadDir));

  // Auth Routes
  app.post("/api/register", (req, res) => {
    const { username, password } = req.body;
    if (!username || !password) return res.status(400).json({ error: "Username and password required" });
    
    try {
      const hashedPassword = bcrypt.hashSync(password, 10);
      const id = username.toLowerCase().replace(/\s+/g, '-');
      const avatar = `https://picsum.photos/seed/${id}/100/100`;
      
      db.prepare("INSERT INTO users (id, username, password, avatar) VALUES (?, ?, ?, ?)").run(id, username, hashedPassword, avatar);
      
      const token = jwt.sign({ id, username, avatar }, JWT_SECRET);
      const user = { id, username, avatar };
      
      // Broadcast new user
      wss.clients.forEach((client) => {
        if (client.readyState === WebSocket.OPEN) {
          client.send(JSON.stringify({ type: 'new_user', payload: user }));
        }
      });

      res.json({ token, user });
    } catch (err) {
      res.status(400).json({ error: "Username already exists" });
    }
  });

  app.post("/api/login", (req, res) => {
    const { username, password } = req.body;
    const user = db.prepare("SELECT * FROM users WHERE username = ?").get(username) as any;
    
    if (!user || !bcrypt.compareSync(password, user.password)) {
      return res.status(401).json({ error: "Invalid credentials" });
    }
    
    const token = jwt.sign({ id: user.id, username: user.username, avatar: user.avatar }, JWT_SECRET);
    res.json({ token, user: { id: user.id, username: user.username, avatar: user.avatar } });
  });

  app.get("/api/users", (req, res) => {
    const users = db.prepare("SELECT id, username, avatar FROM users").all();
    res.json(users);
  });

  app.get("/api/user/:username", (req, res) => {
    const username = req.params.username;
    const user = db.prepare("SELECT id, username, avatar, is_online, last_seen, bio, dob FROM users WHERE username = ?").get(username) as any;
    if (!user) return res.status(404).json({ error: "User not found" });
    res.json({
      id: user.id,
      username: user.username,
      avatar: user.avatar,
      isOnline: !!user.is_online,
      lastSeen: user.last_seen,
      bio: user.bio || "",
      dob: user.dob || null
    });
  });

  // ICE servers (STUN/TURN) configuration endpoint
  app.get("/api/ice", (req, res) => {
    const iceServers: any[] = [
      { urls: "stun:stun.l.google.com:19302" },
      { urls: "stun:stun1.l.google.com:19302" },
    ];
    const turnUrl = process.env.TURN_URL;
    const turnUser = process.env.TURN_USERNAME;
    const turnCred = process.env.TURN_PASSWORD;
    if (turnUrl && turnUser && turnCred) {
      iceServers.push({
        urls: turnUrl,
        username: turnUser,
        credential: turnCred,
      });
    }
    res.json({ iceServers });
  });

  app.put("/api/user", (req, res) => {
    const { username, avatar, bio, dob } = req.body as { username: string; avatar?: string; bio?: string; dob?: string | null };
    if (!username) return res.status(400).json({ error: "Username required" });
    const user = db.prepare("SELECT * FROM users WHERE username = ?").get(username) as any;
    if (!user) return res.status(404).json({ error: "User not found" });
    const newAvatar = typeof avatar === "string" ? avatar : user.avatar;
    const newBio = typeof bio === "string" ? bio : user.bio;
    const newDob = typeof dob === "string" ? dob : user.dob;
    db.prepare("UPDATE users SET avatar = ?, bio = ?, dob = ? WHERE username = ?").run(newAvatar, newBio, newDob, username);
    const updated = db.prepare("SELECT id, username, avatar, is_online, last_seen, bio, dob FROM users WHERE username = ?").get(username) as any;
    res.json({
      id: updated.id,
      username: updated.username,
      avatar: updated.avatar,
      isOnline: !!updated.is_online,
      lastSeen: updated.last_seen,
      bio: updated.bio || "",
      dob: updated.dob || null
    });
  });

  // Status APIs
  app.post("/api/status", (req, res) => {
    const { username, mediaUrl, type, caption } = req.body as { username: string; mediaUrl?: string; type?: string; caption?: string };
    if (!username) return res.status(400).json({ error: "username required" });
    const user = db.prepare("SELECT username FROM users WHERE username = ?").get(username) as any;
    if (!user) return res.status(404).json({ error: "User not found" });
    const hours = 24;
    const expiresAt = new Date(Date.now() + hours * 3600 * 1000).toISOString();
    const statusType = (type || 'image').toLowerCase();
    const media = statusType === 'text' ? '' : (mediaUrl || '');
    const info = db.prepare("INSERT INTO statuses (username, type, media_url, caption, expires_at) VALUES (?, ?, ?, ?, ?)").run(username, statusType, media, caption || '', expiresAt);
    const created = db.prepare("SELECT s.id, s.username, s.type, s.media_url as mediaUrl, s.caption, s.created_at as createdAt, s.expires_at as expiresAt, u.avatar FROM statuses s LEFT JOIN users u ON u.username = s.username WHERE s.id = ?").get(info.lastInsertRowid as number) as any;
    // broadcast
    wss.clients.forEach((client) => {
      if (client.readyState === WebSocket.OPEN) {
        client.send(JSON.stringify({ type: 'new_status', payload: created }));
      }
    });
    res.json({ success: true, status: created });
  });

  app.get("/api/status", (req, res) => {
    const viewer = (req.query.viewer as string) || '';
    // friends defined as users with at least one message exchange in DM with viewer
    const friends = db.prepare(`
      SELECT DISTINCT CASE 
        WHEN m.chat_id LIKE ? THEN SUBSTR(m.chat_id, LENGTH(?) + 1)
        WHEN m.chat_id LIKE ? THEN SUBSTR(m.chat_id, 4, LENGTH(m.chat_id) - LENGTH(?) - 3)
        ELSE m.sender
      END AS friend
      FROM messages m
      WHERE (m.chat_id LIKE ? OR m.chat_id LIKE ?)
    `).all(`dm-${viewer}-%`, `dm-${viewer}-`, `dm-%-${viewer}`, `-${viewer}`, `dm-${viewer}-%`, `dm-%-${viewer}`) as any[];
    const friendSet = new Set<string>(friends.map((f: any) => f.friend).filter((n: string) => !!n && n !== viewer));
    // include self
    friendSet.add(viewer);
    const statuses = db.prepare(`
      SELECT s.id, s.username, s.type, s.media_url as mediaUrl, s.caption, s.created_at as createdAt, s.expires_at as expiresAt, u.avatar
      FROM statuses s
      LEFT JOIN users u ON u.username = s.username
      WHERE s.expires_at > CURRENT_TIMESTAMP
      ORDER BY s.created_at DESC
    `).all() as any[];
    const ids = statuses.map(s => s.id);
    let views: any[] = [];
    if (ids.length) {
      const placeholders = ids.map(() => '?').join(',');
      views = db.prepare(`SELECT status_id, COUNT(*) as count FROM status_views WHERE status_id IN (${placeholders}) GROUP BY status_id`).all(...ids) as any[];
    }
    const countMap = new Map<number, number>();
    views.forEach(v => countMap.set(v.status_id, v.count));
    const viewerSet = new Set<number>(db.prepare(`SELECT status_id FROM status_views WHERE viewer = ?`).all(viewer).map((r: any) => r.status_id));
    const visible = statuses.filter(s => friendSet.has(s.username)).map(s => ({
      ...s,
      viewCount: countMap.get(s.id) || 0,
      viewedByViewer: viewerSet.has(s.id),
      visibleToCount: s.username === viewer ? friendSet.size : null
    }));
    res.json(visible);
  });

  app.post("/api/status/view", (req, res) => {
    const { statusId, viewer } = req.body as { statusId: number; viewer: string };
    if (!statusId || !viewer) return res.status(400).json({ error: "statusId and viewer required" });
    try {
      db.prepare("INSERT INTO status_views (status_id, viewer) VALUES (?, ?)").run(statusId, viewer);
    } catch (err) {}
    const countRow = db.prepare("SELECT COUNT(*) as count FROM status_views WHERE status_id = ?").get(statusId) as any;
    res.json({ success: true, viewCount: countRow.count });
  });

  app.get("/api/status/viewers/:id", (req, res) => {
    const id = Number(req.params.id);
    if (!id) return res.status(400).json({ error: "invalid id" });
    const rows = db.prepare(`
      SELECT sv.viewer as username, sv.viewed_at as viewedAt, u.avatar
      FROM status_views sv
      LEFT JOIN users u ON u.username = sv.viewer
      WHERE sv.status_id = ?
      ORDER BY sv.viewed_at DESC
    `).all(id) as any[];
    res.json(rows);
  });
  
  app.delete("/api/status/:id", (req, res) => {
    const id = Number(req.params.id);
    const username = (req.query.username as string) || '';
    if (!id || !username) return res.status(400).json({ error: "id and username required" });
    const row = db.prepare("SELECT username FROM statuses WHERE id = ?").get(id) as any;
    if (!row) return res.status(404).json({ error: "Not found" });
    if (row.username !== username) return res.status(403).json({ error: "Forbidden" });
    db.prepare("DELETE FROM status_views WHERE status_id = ?").run(id);
    db.prepare("DELETE FROM statuses WHERE id = ?").run(id);
    res.json({ success: true });
  });
  // API Routes
  app.post("/api/upload", upload.single("file"), (req, res) => {
    if (!req.file) return res.status(400).json({ error: "No file uploaded" });
    res.json({ url: `/uploads/${req.file.filename}` });
  });

  app.post("/api/chats", (req, res) => {
    const { id, name, avatar } = req.body;
    try {
      db.prepare("INSERT INTO chats (id, name, avatar, last_message) VALUES (?, ?, ?, ?)").run(id, name, avatar || '', 'New chat started');
      res.json({ success: true });
    } catch (err) {
      res.status(400).json({ error: "Chat already exists" });
    }
  });
  app.get("/api/chats", (req, res) => {
    const username = req.query.username as string;
    
    if (username) {
      const chats = db.prepare(`
        SELECT DISTINCT c.* FROM chats c
        LEFT JOIN chat_members cm ON c.id = cm.chat_id
        WHERE cm.username = ? AND c.id NOT IN ('global','gemini')
        ORDER BY last_timestamp DESC
      `).all(username) as any[];
      
      const groupChats = chats.map(c => {
        const unreadCount = db.prepare("SELECT COUNT(*) as count FROM messages WHERE chat_id = ? AND sender != ? AND status != 'read'").get(c.id, username) as any;
        return {
          ...c,
          unreadCount: unreadCount ? unreadCount.count : 0
        };
      });
      
      const users = db.prepare("SELECT * FROM users WHERE username != ?").all(username) as any[];
      
      const dmChats = users.map(u => {
        const participants = [username, u.username].sort();
        const id = `dm-${participants[0]}-${participants[1]}`;
        
        const lastMsg = db.prepare("SELECT content, type, timestamp, is_deleted FROM messages WHERE chat_id = ? ORDER BY timestamp DESC LIMIT 1").get(id) as any;
        const unreadCount = db.prepare("SELECT COUNT(*) as count FROM messages WHERE chat_id = ? AND sender != ? AND status != 'read'").get(id, username) as any;
        
        return {
          id,
          name: u.username,
          avatar: u.avatar,
          isOnline: !!u.is_online,
          lastSeen: u.last_seen,
          last_message: lastMsg ? (lastMsg.is_deleted ? '🚫 Mensagem apagada' : (lastMsg.type === 'image' ? '📷 Foto' : lastMsg.type === 'video' ? '📹 Vídeo' : lastMsg.type === 'audio' ? '🎵 Áudio' : lastMsg.type === 'location' ? '📍 Localização' : lastMsg.content)) : 'Inicie uma conversa',
          last_timestamp: lastMsg ? lastMsg.timestamp : new Date(0).toISOString(),
          unreadCount: unreadCount ? unreadCount.count : 0
        };
      });
      
      const allChats = [...groupChats, ...dmChats].sort((a, b) => new Date(b.last_timestamp).getTime() - new Date(a.last_timestamp).getTime());
      res.json(allChats);
    } else {
      const allChats = db.prepare("SELECT * FROM chats WHERE id NOT IN ('global','gemini') ORDER BY last_timestamp DESC").all();
      res.json(allChats);
    }
  });

  app.post("/api/groups", (req, res) => {
    const { name, members } = req.body;
    const id = 'group-' + Date.now();
    const avatar = `https://picsum.photos/seed/${id}/100/100`;
    
    try {
      db.prepare("INSERT INTO chats (id, name, avatar, last_message, type) VALUES (?, ?, ?, ?, 'group')").run(id, name, avatar, 'Group created');
      
      const insertMember = db.prepare("INSERT INTO chat_members (chat_id, username) VALUES (?, ?)");
      members.forEach((m: string) => insertMember.run(id, m));
      
      const newGroup = {
        id,
        name,
        avatar,
        last_message: 'Group created',
        last_timestamp: new Date().toISOString(),
        type: 'group',
        members
      };

      wss.clients.forEach((client) => {
        if (client.readyState === WebSocket.OPEN) {
          const userId = clientMap.get(client);
          if (userId && members.includes(userId)) {
            client.send(JSON.stringify({ type: 'new_group', payload: newGroup }));
          }
        }
      });

      res.json({ success: true, group: newGroup });
    } catch (err) {
      res.status(500).json({ error: "Failed to create group" });
    }
  });

  app.get("/api/messages/:chatId", (req, res) => {
    const messages = db.prepare(`
      SELECT 
        m.id, m.sender, m.content, m.timestamp, m.chat_id as chatId, m.type, m.media_url as mediaUrl, m.thumbnail_url as thumbnailUrl, m.status, m.read_timestamp as readTimestamp, m.is_deleted as isDeleted,
        r.id as replyToId, r.sender as replyToSender, r.content as replyToContent, r.type as replyToType, r.thumbnail_url as replyToThumbnail
      FROM messages m
      LEFT JOIN messages r ON m.reply_to_id = r.id
      WHERE m.chat_id = ?
      ORDER BY m.timestamp ASC
    `).all(req.params.chatId);
    
    const mappedMessages = messages.map((m: any) => ({
      id: m.id,
      sender: m.sender,
      content: m.content,
      timestamp: m.timestamp,
      chatId: m.chatId,
      type: m.type,
      mediaUrl: m.mediaUrl,
      thumbnailUrl: m.thumbnailUrl,
      status: m.status,
      readTimestamp: m.readTimestamp,
      isDeleted: !!m.isDeleted,
      replyTo: m.replyToId ? {
        id: m.replyToId,
        sender: m.replyToSender,
        content: m.replyToContent,
        type: m.replyToType,
        thumbnailUrl: m.replyToThumbnail
      } : undefined
    }));

    const messageIds = mappedMessages.map((m: any) => m.id);
    if (messageIds.length > 0) {
      const placeholders = messageIds.map(() => '?').join(',');
      const reactions = db.prepare(`SELECT message_id, user_id as user, emoji FROM reactions WHERE message_id IN (${placeholders})`).all(...messageIds);
      
      const reactionsMap = new Map();
      reactions.forEach((r: any) => {
        if (!reactionsMap.has(r.message_id)) {
          reactionsMap.set(r.message_id, []);
        }
        reactionsMap.get(r.message_id).push({ user: r.user, emoji: r.emoji });
      });
      
      mappedMessages.forEach((m: any) => {
        m.reactions = reactionsMap.get(m.id) || [];
      });
    } else {
       mappedMessages.forEach((m: any) => {
        m.reactions = [];
      });
    }

    res.json(mappedMessages);
  });

  // WebSocket handling
  const clientMap = new Map<WebSocket, string>();

  wss.on("connection", (ws) => {
    console.log("New client connected");

    ws.on("message", (data) => {
      try {
        const message = JSON.parse(data.toString());
        
        if (message.type === "user_online") {
          const { userId } = message.payload;
          clientMap.set(ws, userId);
          db.prepare("UPDATE users SET is_online = 1 WHERE username = ?").run(userId);
          
          // Mark messages as delivered for this user
          const undeliveredChats = db.prepare(`
            SELECT DISTINCT m.chat_id, m.sender 
            FROM messages m
            LEFT JOIN chat_members cm ON m.chat_id = cm.chat_id
            WHERE m.status = 'sent' AND m.sender != ? AND (
              m.chat_id LIKE ? OR m.chat_id LIKE ? OR cm.username = ?
            )
          `).all(userId, `dm-${userId}-%`, `dm-%-${userId}`, userId) as any[];

          if (undeliveredChats.length > 0) {
            db.prepare(`
              UPDATE messages 
              SET status = 'delivered' 
              WHERE status = 'sent' AND sender != ? AND (
                chat_id LIKE ? OR chat_id LIKE ? OR chat_id IN (SELECT chat_id FROM chat_members WHERE username = ?)
              )
            `).run(userId, `dm-${userId}-%`, `dm-%-${userId}`, userId);

            // Notify senders
            undeliveredChats.forEach(chat => {
              wss.clients.forEach((client) => {
                if (client.readyState === WebSocket.OPEN) {
                  client.send(JSON.stringify({
                    type: 'messages_delivered',
                    payload: { chatId: chat.chat_id, userId }
                  }));
                }
              });
            });
          }

          wss.clients.forEach((client) => {
            if (client.readyState === WebSocket.OPEN) {
              client.send(JSON.stringify({ type: 'user_status', payload: { userId, isOnline: true } }));
            }
          });
        } else if (message.type === "chat_message") {
          const { sender, content, chatId, type, mediaUrl, replyToId, thumbnailUrl } = message.payload;
          
          // Save to DB (include thumbnail)
          const stmt = db.prepare("INSERT INTO messages (sender, content, chat_id, type, media_url, reply_to_id, thumbnail_url) VALUES (?, ?, ?, ?, ?, ?, ?)");
          const info = stmt.run(sender, content, chatId, type || 'text', mediaUrl || null, replyToId || null, thumbnailUrl || null);
          
          // Update chat last message
          db.prepare("UPDATE chats SET last_message = ?, last_timestamp = CURRENT_TIMESTAMP WHERE id = ?").run(type === 'image' ? '📷 Photo' : type === 'video' ? '📹 Video' : type === 'audio' ? '🎵 Audio' : type === 'location' ? '📍 Location' : content, chatId);

          let replyTo = undefined;
          if (replyToId) {
            const replyMsg = db.prepare("SELECT id, sender, content, type FROM messages WHERE id = ?").get(replyToId) as any;
            if (replyMsg) {
              replyTo = {
                id: replyMsg.id,
                sender: replyMsg.sender,
                content: replyMsg.content,
                type: replyMsg.type
              };
            }
          }

          const broadcastMessage = {
            type: "chat_message",
            payload: {
              id: info.lastInsertRowid,
              sender,
              content,
              chatId,
              type: type || 'text',
              mediaUrl: mediaUrl || null,
              thumbnailUrl: thumbnailUrl || null,
              timestamp: new Date().toISOString(),
              status: 'sent',
              isDeleted: false,
              replyTo
            }
          };

          // Broadcast to all clients
          wss.clients.forEach((client) => {
            if (client.readyState === WebSocket.OPEN) {
              client.send(JSON.stringify(broadcastMessage));
            }
          });
    } else if (message.type === "start_call" || message.type === "end_call" || message.type === "accept_call" || message.type === "ice_candidate" || message.type === "media_state") {
      // Simple signaling: broadcast to others
      wss.clients.forEach((client) => {
        if (client.readyState === WebSocket.OPEN && client !== ws) {
          client.send(JSON.stringify(message));
        }
      });
        } else if (message.type === "user_typing") {
          // Broadcast typing status to others
          wss.clients.forEach((client) => {
            if (client.readyState === WebSocket.OPEN && client !== ws) {
              client.send(JSON.stringify(message));
            }
          });
        } else if (message.type === "messages_delivered") {
          const { chatId, userId, messageId } = message.payload;
          
          // Update DB
          if (messageId) {
            db.prepare("UPDATE messages SET status = 'delivered' WHERE id = ? AND status = 'sent'").run(messageId);
          } else {
            db.prepare("UPDATE messages SET status = 'delivered' WHERE chat_id = ? AND sender != ? AND status = 'sent'").run(chatId, userId);
          }
          
          // Broadcast to all clients
          wss.clients.forEach((client) => {
            if (client.readyState === WebSocket.OPEN) {
              client.send(JSON.stringify(message));
            }
          });
        } else if (message.type === "messages_read") {
          const { chatId, userId } = message.payload;
          
          const readTimestamp = new Date().toISOString();
          // Update DB
          db.prepare("UPDATE messages SET status = 'read', read_timestamp = ? WHERE chat_id = ? AND sender != ? AND status != 'read'").run(readTimestamp, chatId, userId);
          
          message.payload.readTimestamp = readTimestamp;
          // Broadcast to all clients
          wss.clients.forEach((client) => {
            if (client.readyState === WebSocket.OPEN) {
              client.send(JSON.stringify(message));
            }
          });
        } else if (message.type === "delete_message") {
          const { messageId } = message.payload;
          db.prepare("UPDATE messages SET is_deleted = 1 WHERE id = ?").run(messageId);
          wss.clients.forEach((client) => {
            if (client.readyState === WebSocket.OPEN) {
              client.send(JSON.stringify(message));
            }
          });
        } else if (message.type === "add_reaction") {
          const { messageId, emoji, userId } = message.payload;
          try {
            db.prepare("INSERT INTO reactions (message_id, user_id, emoji) VALUES (?, ?, ?)").run(messageId, userId, emoji);
            wss.clients.forEach((client) => {
              if (client.readyState === WebSocket.OPEN) {
                client.send(JSON.stringify(message));
              }
            });
          } catch (err) {
            // Ignore duplicate reactions
          }
        } else if (message.type === "remove_reaction") {
          const { messageId, emoji, userId } = message.payload;
          db.prepare("DELETE FROM reactions WHERE message_id = ? AND user_id = ? AND emoji = ?").run(messageId, userId, emoji);
          wss.clients.forEach((client) => {
            if (client.readyState === WebSocket.OPEN) {
              client.send(JSON.stringify(message));
            }
          });
        } else if (message.type === "clear_chat") {
          const { chatId } = message.payload;
          db.prepare("DELETE FROM reactions WHERE message_id IN (SELECT id FROM messages WHERE chat_id = ?)").run(chatId);
          db.prepare("DELETE FROM messages WHERE chat_id = ?").run(chatId);
          db.prepare("UPDATE chats SET last_message = '', last_timestamp = CURRENT_TIMESTAMP WHERE id = ?").run(chatId);
          wss.clients.forEach((client) => {
            if (client.readyState === WebSocket.OPEN) {
              client.send(JSON.stringify(message));
            }
          });
        } else if (message.type === "delete_chat") {
          const { chatId } = message.payload;
          db.prepare("DELETE FROM reactions WHERE message_id IN (SELECT id FROM messages WHERE chat_id = ?)").run(chatId);
          db.prepare("DELETE FROM messages WHERE chat_id = ?").run(chatId);
          db.prepare("DELETE FROM chat_members WHERE chat_id = ?").run(chatId);
          db.prepare("DELETE FROM chats WHERE id = ?").run(chatId);
          wss.clients.forEach((client) => {
            if (client.readyState === WebSocket.OPEN) {
              client.send(JSON.stringify(message));
            }
          });
        }
      } catch (err) {
        console.error("Error processing message:", err);
      }
    });

    ws.on("close", () => {
      console.log("Client disconnected");
      const userId = clientMap.get(ws);
      if (userId) {
        const lastSeen = new Date().toISOString();
        db.prepare("UPDATE users SET is_online = 0, last_seen = ? WHERE username = ?").run(lastSeen, userId);
        wss.clients.forEach((client) => {
          if (client.readyState === WebSocket.OPEN) {
            client.send(JSON.stringify({ type: 'user_status', payload: { userId, isOnline: false, lastSeen } }));
          }
        });
        clientMap.delete(ws);
      }
    });
  });

  // Vite middleware for development
  if (process.env.NODE_ENV !== "production") {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    app.use(express.static(path.join(__dirname, "dist")));
    app.get("*", (req, res) => {
      res.sendFile(path.join(__dirname, "dist", "index.html"));
    });
  }

  const PORT = Number(process.env.PORT) || 3000;
  const HOST = process.env.HOST || "::";
  server.listen(PORT, HOST, () => {
    console.log(`Server running on http://${HOST}:${PORT}`);
  });

  // Periodic job to clean up expired statuses
  setInterval(() => {
    try {
      const expired = db.prepare("SELECT id FROM statuses WHERE expires_at <= CURRENT_TIMESTAMP").all() as any[];
      if (expired.length) {
        const ids = expired.map((e: any) => e.id);
        const placeholders = ids.map(() => "?").join(",");
        db.prepare(`DELETE FROM status_views WHERE status_id IN (${placeholders})`).run(...ids);
        db.prepare(`DELETE FROM statuses WHERE id IN (${placeholders})`).run(...ids);
        console.log(`Cleaned ${ids.length} expired statuses`);
      }
    } catch (err) {
      console.error("Status cleanup job failed:", err);
    }
  }, 60 * 60 * 1000); // hourly
}

startServer();

import "dotenv/config";
import express from "express";
import { createServer as createViteServer } from "vite";
import { WebSocketServer, WebSocket } from "ws";
import { createServer } from "http";
import Database from "better-sqlite3";
import path from "path";
import { fileURLToPath } from "url";

import multer from "multer";
import fs from "fs";
import sharp from "sharp";
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import { randomBytes, createHmac } from "node:crypto";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const uploadDir = path.join(__dirname, "uploads");
if (!fs.existsSync(uploadDir)) {
  fs.mkdirSync(uploadDir, { recursive: true });
}

const JWT_SECRET =
  process.env.JWT_SECRET || "a29e039252941c2d1f23da4e94637c00aab6a50a546e813120a963d6d560dc4c";
if (!process.env.JWT_SECRET) {
  console.warn("[auth] JWT_SECRET não definido. Usando segredo padrão de desenvolvimento.");
}

const MAX_UPLOAD_BYTES = 50 * 1024 * 1024;

// Extensão derivada do MIME já validado no fileFilter — o nome enviado pelo
// cliente é tratado apenas como rótulo, nunca decide como o arquivo é servido.
const MIME_EXTENSIONS: Record<string, string> = {
  "image/jpeg": ".jpg",
  "image/png": ".png",
  "image/gif": ".gif",
  "image/webp": ".webp",
  "image/avif": ".avif",
  "image/heic": ".heic",
  "image/heif": ".heif",
  "video/mp4": ".mp4",
  "video/webm": ".webm",
  "video/quicktime": ".mov",
  "audio/webm": ".weba",
  "audio/mpeg": ".mp3",
  "audio/mp4": ".m4a",
  "audio/ogg": ".ogg",
  "audio/wav": ".wav",
  "audio/x-wav": ".wav",
  // Documentos (Fase 9): só formatos que o navegador baixa, nunca renderiza
  // como página — o extensão vem do MIME validado no fileFilter.
  "application/pdf": ".pdf",
  "application/msword": ".doc",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document": ".docx",
  "application/vnd.ms-excel": ".xls",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": ".xlsx",
  "application/vnd.ms-powerpoint": ".ppt",
  "application/vnd.openxmlformats-officedocument.presentationml.presentation": ".pptx",
  "text/plain": ".txt",
  "text/csv": ".csv",
  "application/zip": ".zip",
};

// Extensões servidas como download (nunca exibidas inline): qualquer formato
// que possa conter script ou markup fica Content-Disposition: attachment.
const ATTACHMENT_EXT = /\.(pdf|docx?|xlsx?|pptx?|txt|csv|zip)$/i;

// Rate limiting em memória (sem dependência externa). Limita por IP+rota para
// conter brute-force em login/register e abuso de upload sem afetar testes.
const rateBuckets = new Map<string, { count: number; resetAt: number }>();

// Fase 18 — métricas em memória (sem Prometheus/agent externo). São contadores
// desde a subida do processo, expostos em /api/health e /api/admin/health.
const metrics = {
  startedAt: Date.now(),
  httpRequests: 0,
  httpErrors: 0,
  rateLimited: 0,
  wsConnections: 0,
  wsMessagesIn: 0,
  wsMessagesOut: 0,
  broadcastCount: 0,
  broadcastMsSum: 0,
  broadcastMsMax: 0,
};

const rateLimit = (windowMs: number, max: number, scope: string): express.RequestHandler => {
  return (req, res, next) => {
    const key = `${scope}:${req.ip || "unknown"}`;
    const now = Date.now();
    let bucket = rateBuckets.get(key);
    if (!bucket || bucket.resetAt <= now) {
      bucket = { count: 0, resetAt: now + windowMs };
      rateBuckets.set(key, bucket);
    }
    bucket.count += 1;
    if (bucket.count > max) {
      metrics.rateLimited += 1;
      res.status(429).json({ error: "Muitas tentativas. Aguarde um pouco e tente novamente." });
      return;
    }
    next();
  };
};
// Remove janelas expiradas para o Map não crescer sem limite.
setInterval(() => {
  const now = Date.now();
  for (const [key, bucket] of rateBuckets) {
    if (bucket.resetAt <= now) rateBuckets.delete(key);
  }
}, 60_000).unref();

// Telefone normalizado para casamento de contatos: só dígitos, sem o55
// inicial do Brasil quando o número tem 12-13 dígitos (55 + DDD + número).
const normalizePhone = (value: string): string => {
  const digits = String(value || "").replace(/\D/g, "");
  if (digits.length >= 12 && digits.length <= 13 && digits.startsWith("55")) {
    return digits.slice(2);
  }
  return digits;
};

const storage = multer.diskStorage({
  destination: (_req, _file, cb) => cb(null, uploadDir),
  filename: (_req, file, cb) => {
    const safeName = path
      .basename(file.originalname)
      .replace(/[^a-zA-Z0-9._-]/g, "_")
      .slice(-80);
    const unique = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const ext = MIME_EXTENSIONS[file.mimetype.toLowerCase()] || "";
    const base = safeName.replace(/\.[A-Za-z0-9]{1,10}$/, "") || "file";
    cb(null, `${unique}-${base}${ext}`);
  },
});

const upload = multer({
  storage,
  limits: { fileSize: MAX_UPLOAD_BYTES },
  fileFilter: (_req, file, cb) => {
    // Only real media types are accepted. SVG (and HTML) are rejected because
    // they can execute scripts when served from the app origin. Documentos
    // (Fase 9) entram junto: o navegador baixa, não renderiza.
    const allowed =
      /^(image\/(jpeg|png|gif|webp|avif|heic|heif)|video\/(mp4|webm|quicktime)|audio\/(webm|mpeg|mp4|ogg|wav|x-wav)|application\/(pdf|zip|msword|vnd\.openxmlformats-officedocument\.wordprocessingml\.document|vnd\.ms-excel|vnd\.openxmlformats-officedocument\.spreadsheetml\.sheet|vnd\.ms-powerpoint|vnd\.openxmlformats-officedocument\.presentationml\.presentation)|text\/(plain|csv))/i;
    if (allowed.test(file.mimetype)) {
      cb(null, true);
      return;
    }
    cb(new Error("Tipo de arquivo não permitido"));
  },
});

const db = new Database("chat.db");
db.pragma("journal_mode = WAL");

const nowIso = () => new Date().toISOString();

function toIso(value: any): string {
  if (!value) return new Date(0).toISOString();
  if (value instanceof Date) return value.toISOString();
  const raw = String(value).trim();
  if (!raw) return new Date(0).toISOString();
  const hasZone = /[zZ]$/.test(raw) || /[+-]\d{2}:?\d{2}$/.test(raw);
  const parsed = new Date(hasZone ? raw : `${raw.replace(" ", "T")}Z`);
  return Number.isNaN(parsed.getTime()) ? new Date(0).toISOString() : parsed.toISOString();
}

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
  CREATE TABLE IF NOT EXISTS message_reads (
    message_id INTEGER,
    username TEXT,
    read_at DATETIME,
    PRIMARY KEY (message_id, username)
  );
  CREATE TABLE IF NOT EXISTS chat_clears (
    chat_id TEXT,
    username TEXT,
    cleared_at DATETIME,
    PRIMARY KEY (chat_id, username)
  );
  CREATE TABLE IF NOT EXISTS chat_hidden (
    chat_id TEXT,
    username TEXT,
    hidden_at DATETIME,
    PRIMARY KEY (chat_id, username)
  );
  CREATE TABLE IF NOT EXISTS contacts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    owner TEXT NOT NULL,
    label TEXT,
    contact_username TEXT,
    contact_phone TEXT,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
  );
  CREATE TABLE IF NOT EXISTS calls (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    chat_id TEXT NOT NULL,
    caller TEXT NOT NULL,
    callee TEXT NOT NULL,
    kind TEXT NOT NULL DEFAULT 'voice',
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    answered_at DATETIME,
    ended_at DATETIME
  );
`);

// Lightweight migrations for databases created by older versions.
const addColumn = (sql: string) => {
  try {
    db.exec(sql);
  } catch {
    // Column already exists.
  }
};
addColumn("ALTER TABLE messages ADD COLUMN status TEXT DEFAULT 'sent'");
addColumn("ALTER TABLE messages ADD COLUMN read_timestamp DATETIME");
addColumn("ALTER TABLE messages ADD COLUMN is_deleted INTEGER DEFAULT 0");
addColumn("ALTER TABLE messages ADD COLUMN reply_to_id INTEGER");
addColumn("ALTER TABLE messages ADD COLUMN thumbnail_url TEXT");
addColumn("ALTER TABLE messages ADD COLUMN edited_at DATETIME");
addColumn("ALTER TABLE messages ADD COLUMN pinned INTEGER DEFAULT 0");
addColumn("ALTER TABLE messages ADD COLUMN forwarded_from TEXT");
addColumn("ALTER TABLE users ADD COLUMN is_online INTEGER DEFAULT 0");
addColumn("ALTER TABLE users ADD COLUMN last_seen DATETIME");
addColumn("ALTER TABLE users ADD COLUMN bio TEXT");
addColumn("ALTER TABLE users ADD COLUMN dob TEXT");
addColumn("ALTER TABLE chats ADD COLUMN type TEXT DEFAULT 'global'");
addColumn("ALTER TABLE chat_members ADD COLUMN is_admin INTEGER DEFAULT 0");
addColumn("ALTER TABLE users ADD COLUMN role TEXT DEFAULT 'user'");
addColumn("ALTER TABLE users ADD COLUMN banned INTEGER DEFAULT 0");
// Telefone usado para casar contatos salvos com contas registradas.
addColumn("ALTER TABLE users ADD COLUMN phone TEXT");
addColumn("ALTER TABLE users ADD COLUMN cover TEXT");
addColumn("ALTER TABLE users ADD COLUMN hide_last_seen INTEGER DEFAULT 0");
addColumn("ALTER TABLE users ADD COLUMN hide_online INTEGER DEFAULT 0");
// Fase 17: preferências visuais (tema, acento, fonte, densidade, idioma).
addColumn("ALTER TABLE users ADD COLUMN preferences TEXT");
// Fase 3: descrição, link de convite e "só admins enviam" no grupo.
addColumn("ALTER TABLE chats ADD COLUMN about TEXT");
addColumn("ALTER TABLE chats ADD COLUMN invite_code TEXT");
addColumn("ALTER TABLE chats ADD COLUMN admins_only_send INTEGER DEFAULT 0");
// Fase 6: mensagens efémeras (TTL) e enquetes.
addColumn("ALTER TABLE messages ADD COLUMN expires_at DATETIME");
db.exec(`
  CREATE TABLE IF NOT EXISTS poll_votes (
    message_id INTEGER,
    username TEXT,
    choice INTEGER,
    PRIMARY KEY (message_id, username)
  );
  CREATE TABLE IF NOT EXISTS quick_replies (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    username TEXT,
    shortcut TEXT,
    text TEXT,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
  );
  -- Atalho único por usuário: sem isso o INSERT nunca conflita e o 409 do
  -- endpoint de criação nunca é disparado (duplicatas passavam silenciosas).
  CREATE UNIQUE INDEX IF NOT EXISTS idx_quick_replies_user_shortcut
    ON quick_replies (username, shortcut);
`);

// Fase 10: sessões por dispositivo, auditoria de segurança e 2FA (TOTP).
db.exec(`
  CREATE TABLE IF NOT EXISTS sessions (
    id TEXT PRIMARY KEY,
    username TEXT NOT NULL,
    device TEXT,
    ip TEXT,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    last_seen_at DATETIME,
    revoked_at DATETIME
  );
  CREATE INDEX IF NOT EXISTS idx_sessions_username ON sessions (username);
  CREATE TABLE IF NOT EXISTS audit_log (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    actor TEXT,
    action TEXT NOT NULL,
    target TEXT,
    detail TEXT,
    ip TEXT,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
  );
  CREATE INDEX IF NOT EXISTS idx_audit_created ON audit_log (created_at DESC);
  -- Fase 12: saída de emergência quando o autenticador se perde. Guardamos
  -- apenas o hash HMAC do código; a lista só sai do servidor uma vez.
  CREATE TABLE IF NOT EXISTS recovery_codes (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    username TEXT NOT NULL,
    code_hash TEXT NOT NULL,
    used_at DATETIME,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
  );
  CREATE INDEX IF NOT EXISTS idx_recovery_username ON recovery_codes (username);
`);
addColumn("ALTER TABLE users ADD COLUMN totp_secret TEXT");
addColumn("ALTER TABLE users ADD COLUMN totp_enabled INTEGER DEFAULT 0");

// Housekeeping: descarta sessões mortas há mais de 60 dias (a tabela só
// cresce; sem isto o histórico de dispositivos fica eterno).
db.prepare(
  `DELETE FROM sessions
   WHERE (revoked_at IS NOT NULL AND revoked_at < ?)
      OR (revoked_at IS NULL AND COALESCE(last_seen_at, created_at) < ?)`,
).run(
  new Date(Date.now() - 60 * 86_400_000).toISOString(),
  new Date(Date.now() - 60 * 86_400_000).toISOString(),
);

// Código de convite único por grupo (link de entrada via /?join=<code>).
const randomInvite = () => randomBytes(8).toString("hex");

/* -------------------------- Fase 10: segurança -------------------------- */

// Auditoria de eventos de segurança (login, 2FA, ban, backup…). Nunca lança:
// falha de log não pode derrubar a operação principal.
const audit = (
  actor: string | null,
  action: string,
  opts: { target?: string | null; detail?: string | null; ip?: string | null } = {},
) => {
  try {
    db.prepare(
      "INSERT INTO audit_log (actor, action, target, detail, ip) VALUES (?, ?, ?, ?, ?)",
    ).run(actor, action, opts.target || null, opts.detail || null, opts.ip || null);
  } catch (err) {
    console.error("audit error:", err);
  }
};

const clientIp = (req: express.Request): string => {
  const fwd = String(req.headers["x-forwarded-for"] || "")
    .split(",")[0]
    .trim();
  return fwd || req.socket.remoteAddress || "";
};

const deviceLabel = (req: express.Request): string => {
  const ua = String(req.headers["user-agent"] || "").slice(0, 120);
  if (!ua) return "desconhecido";
  if (/Mobile|Android|iPhone/i.test(ua)) return `Mobile · ${ua.slice(0, 60)}`;
  return `Web · ${ua.slice(0, 80)}`;
};

// Cria a linha de sessão e devolve o `sid` embutido no JWT: revogar a
// sessão invalida o token mesmo com os 30 dias de validade restantes.
const createSession = (username: string, req: express.Request): string => {
  const sid = randomBytes(16).toString("hex");
  db.prepare(
    "INSERT INTO sessions (id, username, device, ip, last_seen_at) VALUES (?, ?, ?, ?, ?)",
  ).run(sid, username, deviceLabel(req), clientIp(req), nowIso());
  return sid;
};

// Token de acesso: inclui `sid` quando há sessão. Tokens antigos (sem sid)
// continuam válidos — só não aparecem na lista de dispositivos.
const signToken = (user: { id: string; username: string; avatar?: string }, sid?: string) =>
  jwt.sign(
    { id: user.id, username: user.username, avatar: user.avatar, ...(sid ? { sid } : {}) },
    JWT_SECRET,
    {
      expiresIn: "30d",
    },
  );

const isSessionRevoked = (sid?: string): boolean => {
  if (!sid) return false;
  const row = db.prepare("SELECT revoked_at FROM sessions WHERE id = ?").get(sid) as any;
  // Sessão desconhecida (sid não nosso) também é tratada como revogada:
  // um token forjado com sid aleatório não passa na checagem.
  return !row || !!row.revoked_at;
};

// TOTP (RFC 6238, SHA-1, 6 dígitos) implementado com node:crypto — sem
// dependência extra. O segredo é base32 (padrão dos apps autenticadores).
const B32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

const base32Encode = (buf: Buffer): string => {
  let bits = 0;
  let value = 0;
  let out = "";
  for (const byte of buf) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += B32[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += B32[(value << (5 - bits)) & 31];
  return out;
};

const base32Decode = (s: string): Buffer => {
  const clean = s.toUpperCase().replace(/[^A-Z2-7]/g, "");
  let bits = 0;
  let value = 0;
  const out: number[] = [];
  for (const ch of clean) {
    value = (value << 5) | B32.indexOf(ch);
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  return Buffer.from(out);
};

const totpCode = (secretB32: string, counter: number): string => {
  const buf = Buffer.alloc(8);
  buf.writeBigUInt64BE(BigInt(counter));
  const hmac = createHmac("sha1", base32Decode(secretB32)).update(buf).digest();
  const offset = hmac[hmac.length - 1] & 0x0f;
  const bin =
    ((hmac[offset] & 0x7f) << 24) |
    (hmac[offset + 1] << 16) |
    (hmac[offset + 2] << 8) |
    hmac[offset + 3];
  return String(bin % 1_000_000).padStart(6, "0");
};

// Aceita a janela atual ±1 passo de 30s (desvio de relógio do autenticador).
const totpVerify = (secretB32: string, code: string): boolean => {
  const clean = String(code || "").replace(/\D/g, "");
  if (clean.length !== 6) return false;
  const counter = Math.floor(Date.now() / 30_000);
  for (let c = counter - 1; c <= counter + 1; c++) {
    const expected = totpCode(secretB32, c);
    // Comparação em tempo constante (não é segredo de alto valor, mas é grátis).
    if (expected.length === clean.length && timingSafeEqualStr(expected, clean)) return true;
  }
  return false;
};

const timingSafeEqualStr = (a: string, b: string): boolean => {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
};

/* ------------------- Fase 12: códigos de recuperação ---------------------- */
// Quem perde o celular fica fora da própria conta: estes códigos de uso único
// são o plano B do login com 2FA. Guardados como HMAC-SHA256 com o segredo da
// app (nunca em claro) e comparados em tempo constante.

const RECOVERY_COUNT = 10;
// Alfabeto sem caracteres ambíguos (I/L/O/0/1) para não virar confusão na hora
// de digitar um código anotado em papel.
const RECOVERY_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";

const normalizeRecovery = (code: string): string =>
  String(code || "")
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, "");

const hashRecovery = (username: string, code: string): string =>
  createHmac("sha256", JWT_SECRET)
    .update(`${username.toLowerCase()}:${normalizeRecovery(code)}`)
    .digest("hex");

const newRecoveryCode = (): string => {
  let out = "";
  for (let i = 0; i < 8; i++) {
    out += RECOVERY_ALPHABET[randomBytes(1)[0] % RECOVERY_ALPHABET.length];
  }
  return `${out.slice(0, 4)}-${out.slice(4)}`;
};

// Troca os códigos do usuário por um lote novo e devolve a lista (única vez).
const generateRecoveryCodes = (username: string): string[] => {
  db.prepare("DELETE FROM recovery_codes WHERE username = ?").run(username);
  const insert = db.prepare("INSERT INTO recovery_codes (username, code_hash) VALUES (?, ?)");
  const codes: string[] = [];
  while (codes.length < RECOVERY_COUNT) {
    const code = newRecoveryCode();
    insert.run(username, hashRecovery(username, code));
    codes.push(code);
  }
  return codes;
};

const countRecoveryCodes = (username: string): number => {
  const row = db
    .prepare("SELECT COUNT(*) AS n FROM recovery_codes WHERE username = ? AND used_at IS NULL")
    .get(username) as any;
  return Number(row?.n || 0);
};

// Marca um código como usado; devolve false se não existir ou já foi gasto.
const consumeRecovery = (username: string, input: string): boolean => {
  const clean = normalizeRecovery(input);
  if (clean.length < 8) return false;
  const row = db
    .prepare(
      "SELECT id FROM recovery_codes WHERE username = ? AND code_hash = ? AND used_at IS NULL",
    )
    .get(username, hashRecovery(username, clean)) as any;
  if (!row) return false;
  db.prepare("UPDATE recovery_codes SET used_at = ? WHERE id = ?").run(nowIso(), row.id);
  return true;
};

// A conta dona do projeto é sempre administradora do painel.
db.prepare("UPDATE users SET role = 'admin' WHERE username = 'admin'").run();

db.exec(`
  CREATE INDEX IF NOT EXISTS idx_messages_chat ON messages(chat_id, timestamp);
  CREATE INDEX IF NOT EXISTS idx_message_reads_user ON message_reads(username, message_id);
  CREATE INDEX IF NOT EXISTS idx_status_views_status ON status_views(status_id);
  CREATE INDEX IF NOT EXISTS idx_chat_members_chat ON chat_members(chat_id);
`);

// Fase 8 — busca server-side: FTS5 com content apontando para a própria
// tabela `messages` (content_rowid = id). Os triggers mantêm o índice em
// sincronia com insert/update/delete sem duplicar o conteúdo no banco.
db.exec(`
  CREATE VIRTUAL TABLE IF NOT EXISTS messages_fts USING fts5(
    content,
    content='messages',
    content_rowid='id'
  );
  CREATE TRIGGER IF NOT EXISTS messages_fts_ai AFTER INSERT ON messages BEGIN
    INSERT INTO messages_fts(rowid, content) VALUES (new.id, new.content);
  END;
  CREATE TRIGGER IF NOT EXISTS messages_fts_ad AFTER DELETE ON messages BEGIN
    INSERT INTO messages_fts(messages_fts, rowid, content) VALUES ('delete', old.id, old.content);
  END;
  CREATE TRIGGER IF NOT EXISTS messages_fts_au AFTER UPDATE OF content ON messages BEGIN
    INSERT INTO messages_fts(messages_fts, rowid, content) VALUES ('delete', old.id, old.content);
    INSERT INTO messages_fts(rowid, content) VALUES (new.id, new.content);
  END;
`);
// Primeira execução (ou dessincronismo): reconstrói o índice uma vez.
try {
  const msgCount = (db.prepare("SELECT COUNT(*) c FROM messages").get() as any).c as number;
  const ftsCount = (db.prepare("SELECT COUNT(*) c FROM messages_fts").get() as any).c as number;
  if (msgCount !== ftsCount) {
    db.prepare("INSERT INTO messages_fts(messages_fts) VALUES ('rebuild')").run();
  }
} catch (err) {
  console.error("FTS rebuild falhou:", err);
}

// Groups created before roles existed have no admin. Promote the oldest member
// (lowest rowid) so every group always has someone able to manage it.
try {
  const legacyGroups = db
    .prepare(
      `SELECT chat_id FROM chat_members
       WHERE chat_id NOT IN (SELECT chat_id FROM chat_members WHERE is_admin = 1)
       GROUP BY chat_id`,
    )
    .all() as any[];
  const promote = db.transaction(() => {
    for (const group of legacyGroups) {
      const first = db
        .prepare("SELECT username FROM chat_members WHERE chat_id = ? ORDER BY rowid ASC LIMIT 1")
        .get(group.chat_id) as any;
      if (first) {
        db.prepare("UPDATE chat_members SET is_admin = 1 WHERE chat_id = ? AND username = ?").run(
          group.chat_id,
          first.username,
        );
      }
    }
  });
  promote();
} catch (err) {
  console.error("Failed to assign legacy group admins:", err);
}

// Reset online status on server start.
db.exec("UPDATE users SET is_online = 0");

// Remove legacy seeded chats and their history for all users.
// 'gemini' (chat IA) NÃO é apagado mais: vira um chat persistente (Fase 6).
db.prepare("DELETE FROM messages WHERE chat_id = 'global'").run();
db.prepare("DELETE FROM chat_members WHERE chat_id = 'global'").run();
db.prepare("DELETE FROM chats WHERE id = 'global'").run();

// Chat IA: existe para todos e todo usuário é membro (histórico compartilhado,
// como o design original). Recriado no boot e no register.
const AI_CHAT_ID = "gemini";
const ensureAiChat = () => {
  db.prepare(
    `INSERT OR IGNORE INTO chats (id, name, avatar, type, last_message, last_timestamp)
     VALUES ('gemini', 'Gemini IA', ?, 'group', 'Converse com a IA', ?)`,
  ).run("https://picsum.photos/seed/gemini-ai/100/100", nowIso());
  const insertMember = db.prepare(
    "INSERT OR IGNORE INTO chat_members (chat_id, username) VALUES (?, ?)",
  );
  for (const name of allUsernames()) insertMember.run(AI_CHAT_ID, name);
};
ensureAiChat();

/* -------------------------------------------------------------------------- */
/* Helpers                                                                    */
/* -------------------------------------------------------------------------- */

const dmChatId = (a: string, b: string) => `dm-${[a, b].sort().join("~")}`;
const legacyDmChatId = (a: string, b: string) => `dm-${[a, b].sort().join("-")}`;

function allUsernames(): string[] {
  return (db.prepare("SELECT username FROM users").all() as any[]).map((u) => u.username);
}

function getChatParticipants(chatId: string): string[] {
  if (!chatId) return [];
  if (chatId.startsWith("dm-")) {
    const senders = (
      db.prepare("SELECT DISTINCT sender FROM messages WHERE chat_id = ?").all(chatId) as any[]
    )
      .map((r) => r.sender)
      .filter(Boolean);
    const names = allUsernames();
    const matched: string[] = [];
    for (let i = 0; i < names.length; i++) {
      for (let j = i + 1; j < names.length; j++) {
        if (dmChatId(names[i], names[j]) === chatId) {
          matched.push(names[i], names[j]);
        }
      }
    }
    return [...new Set([...senders, ...matched])];
  }
  return (
    db.prepare("SELECT username FROM chat_members WHERE chat_id = ?").all(chatId) as any[]
  ).map((r) => r.username);
}

function isChatParticipant(chatId: string, username: string): boolean {
  if (!chatId || !username) return false;
  if (chatId.startsWith("dm-")) {
    return getChatParticipants(chatId).includes(username);
  }
  return !!db
    .prepare("SELECT 1 FROM chat_members WHERE chat_id = ? AND username = ?")
    .get(chatId, username);
}

function isGroup(chatId: string): boolean {
  // O chat da IA mora na tabela `chats` (é "grupo" no banco), mas é exposto
  // como DM: os endpoints de gestão de grupo não podem mexer nele.
  return (
    !!chatId &&
    chatId !== AI_CHAT_ID &&
    !chatId.startsWith("dm-") &&
    !!db.prepare("SELECT 1 FROM chats WHERE id = ?").get(chatId)
  );
}

function isAdminOf(chatId: string, username: string): boolean {
  return !!db
    .prepare("SELECT 1 FROM chat_members WHERE chat_id = ? AND username = ? AND is_admin = 1")
    .get(chatId, username);
}

function groupMembers(chatId: string): any[] {
  return db
    .prepare(
      `
      SELECT cm.username, cm.is_admin, u.avatar, u.is_online, u.last_seen, u.hide_online, u.hide_last_seen
      FROM chat_members cm
      LEFT JOIN users u ON u.username = cm.username
      WHERE cm.chat_id = ?
      ORDER BY cm.is_admin DESC, cm.username ASC
    `,
    )
    .all(chatId)
    .map((row: any) => ({
      username: row.username,
      isAdmin: !!row.is_admin,
      avatar: row.avatar || null,
      isOnline: row.hide_online ? false : !!row.is_online,
      lastSeen: row.hide_last_seen ? null : row.last_seen || null,
    }));
}

// Keeps every group with at least one admin: promotes the oldest member when
// the current admin leaves or is removed.
function ensureGroupAdmin(chatId: string): void {
  const hasAdmin = db
    .prepare("SELECT 1 FROM chat_members WHERE chat_id = ? AND is_admin = 1 LIMIT 1")
    .get(chatId);
  if (hasAdmin) return;
  const first = db
    .prepare("SELECT username FROM chat_members WHERE chat_id = ? ORDER BY rowid ASC LIMIT 1")
    .get(chatId) as any;
  if (first) {
    db.prepare("UPDATE chat_members SET is_admin = 1 WHERE chat_id = ? AND username = ?").run(
      chatId,
      first.username,
    );
  }
}

function chatIdsFor(username: string): string[] {
  const dmIds = allUsernames()
    .filter((u) => u !== username)
    .map((u) => dmChatId(username, u));
  const groupIds = (
    db.prepare("SELECT chat_id FROM chat_members WHERE username = ?").all(username) as any[]
  ).map((r) => r.chat_id);
  return [...new Set([...dmIds, ...groupIds])];
}

/* ---------------------- Preferências visuais (Fase 17) -------------------- */
const PREFERENCE_VALUES: Record<string, string[]> = {
  theme: ["light", "dark"],
  accent: ["emerald", "blue", "violet", "rose"],
  fontSize: ["sm", "md", "lg"],
  density: ["comfortable", "compact"],
  language: ["pt", "en", "es"],
};

// Só chaves e valores conhecidos entram no banco: o cliente pode mandar lixo.
function sanitizePreferences(raw: any): Record<string, string> {
  const next: Record<string, string> = {};
  if (!raw || typeof raw !== "object") return next;
  for (const [key, allowed] of Object.entries(PREFERENCE_VALUES)) {
    const value = raw[key];
    if (typeof value === "string" && allowed.includes(value)) next[key] = value;
  }
  return next;
}

function parsePreferences(raw: any): Record<string, string> | null {
  if (typeof raw !== "string" || !raw) return null;
  try {
    const parsed = sanitizePreferences(JSON.parse(raw));
    return Object.keys(parsed).length ? parsed : null;
  } catch {
    return null;
  }
}

function friendsOf(username: string): string[] {
  return allUsernames().filter(
    (u) =>
      u !== username &&
      !!db.prepare("SELECT 1 FROM messages WHERE chat_id = ? LIMIT 1").get(dmChatId(username, u)),
  );
}

function messagePreview(msg: any): string {
  if (!msg) return "";
  if (msg.is_deleted) return "🚫 Mensagem apagada";
  switch (msg.type) {
    case "image":
      return msg.content ? `📷 ${String(msg.content).slice(0, 60)}` : "📷 Foto";
    case "video":
      return msg.content ? `📹 ${String(msg.content).slice(0, 60)}` : "📹 Vídeo";
    case "audio":
      return "🎵 Áudio";
    case "location":
      return "📍 Localização";
    case "poll":
      try {
        return `📊 ${JSON.parse(msg.content).q || "Enquete"}`;
      } catch {
        return "📊 Enquete";
      }
    case "file":
      return `📎 ${msg.content || "Arquivo"}`;
    default:
      return msg.content || "";
  }
}

function getLastVisibleMessage(chatId: string, username: string): any {
  return db
    .prepare(
      `
      SELECT m.content, m.type, m.is_deleted, strftime('%Y-%m-%dT%H:%M:%SZ', m.timestamp) as timestamp
      FROM messages m
      LEFT JOIN chat_clears cc ON cc.chat_id = m.chat_id AND cc.username = ?
      WHERE m.chat_id = ?
        AND (cc.cleared_at IS NULL OR strftime('%Y-%m-%dT%H:%M:%SZ', m.timestamp) > cc.cleared_at)
        AND (m.expires_at IS NULL OR m.expires_at > ?)
      ORDER BY datetime(m.timestamp) DESC, m.id DESC
      LIMIT 1
    `,
    )
    .get(username, chatId, nowIso());
}

function getUnreadCount(chatId: string, username: string): number {
  const row = db
    .prepare(
      `
      SELECT COUNT(*) as count
      FROM messages m
      LEFT JOIN chat_clears cc ON cc.chat_id = m.chat_id AND cc.username = ?
      WHERE m.chat_id = ?
        AND m.sender != ?
        AND m.is_deleted = 0
        AND (cc.cleared_at IS NULL OR strftime('%Y-%m-%dT%H:%M:%SZ', m.timestamp) > cc.cleared_at)
        AND (m.expires_at IS NULL OR m.expires_at > ?)
        AND NOT EXISTS (
          SELECT 1 FROM message_reads mr WHERE mr.message_id = m.id AND mr.username = ?
        )
    `,
    )
    .get(username, chatId, username, nowIso(), username) as any;
  return row ? row.count : 0;
}

function getAuthUser(req: express.Request): any {
  return (req as any).user;
}

const requireAuth: express.RequestHandler = (req, res, next) => {
  const header = req.headers.authorization;
  const token = header?.startsWith("Bearer ") ? header.slice(7) : "";
  if (!token) {
    res.status(401).json({ error: "Não autenticado" });
    return;
  }
  try {
    const payload = jwt.verify(token, JWT_SECRET) as any;
    // Fase 10: token com `sid` de sessão revogada (ou desconhecida) é rejeitado.
    if (isSessionRevoked(payload.sid)) {
      res.status(401).json({ error: "Sessão encerrada. Entre novamente." });
      return;
    }
    const user = db
      .prepare(
        "SELECT id, username, avatar, bio, dob, phone, cover, hide_last_seen, hide_online, is_online, last_seen, role, banned, totp_enabled, preferences FROM users WHERE username = ?",
      )
      .get(payload.username) as any;
    if (!user) throw new Error("User not found");
    if (user.banned) {
      res.status(401).json({ error: "Conta suspensa" });
      return;
    }
    // Heartbeat barato da sessão: só grava se o último visto é antigo.
    if (payload.sid) {
      db.prepare(
        `UPDATE sessions SET last_seen_at = ?
         WHERE id = ? AND (last_seen_at IS NULL OR last_seen_at < ?)`,
      ).run(nowIso(), payload.sid, new Date(Date.now() - 60_000).toISOString());
    }
    (req as any).user = user;
    (req as any).tokenPayload = payload;
    next();
  } catch {
    res.status(401).json({ error: "Sessão inválida" });
  }
};

// Only users with role "admin" can reach the admin panel endpoints.
const requireAdmin: express.RequestHandler = (req, res, next) => {
  const user = getAuthUser(req);
  if (!user || user.role !== "admin") {
    res.status(403).json({ error: "Acesso restrito a administradores" });
    return;
  }
  next();
};

// Older versions used "-" as the DM id separator. Because usernames may contain
// hyphens, two different pairs could end up sharing the same chat id. Migrate
// existing conversations to the collision-free separator before serving them.
try {
  const names = allUsernames();
  const ids = new Set<string>();
  for (const table of ["messages", "chat_clears", "chat_hidden"]) {
    const rows = db
      .prepare(`SELECT DISTINCT chat_id FROM ${table} WHERE chat_id LIKE 'dm-%'`)
      .all() as any[];
    rows.forEach((row) => ids.add(String(row.chat_id)));
  }

  const migrateDmIds = db.transaction(() => {
    for (const oldId of ids) {
      if (oldId.includes("~")) continue;

      const candidates: Array<[string, string]> = [];
      for (let i = 0; i < names.length; i++) {
        for (let j = i + 1; j < names.length; j++) {
          if (legacyDmChatId(names[i], names[j]) === oldId) {
            candidates.push([names[i], names[j]]);
          }
        }
      }

      let pair = candidates.length === 1 ? candidates[0] : undefined;
      if (!pair && candidates.length > 1) {
        const senders = new Set(
          (db.prepare("SELECT DISTINCT sender FROM messages WHERE chat_id = ?").all(oldId) as any[])
            .map((row) => row.sender)
            .filter(Boolean),
        );
        pair = candidates.find(([a, b]) => [...senders].every((s) => s === a || s === b));
      }
      if (!pair) continue;

      const newId = dmChatId(pair[0], pair[1]);
      if (newId === oldId) continue;

      db.prepare("UPDATE messages SET chat_id = ? WHERE chat_id = ?").run(newId, oldId);

      const clears = db
        .prepare("SELECT username, cleared_at FROM chat_clears WHERE chat_id = ?")
        .all(oldId) as any[];
      const insertClear = db.prepare(
        "INSERT OR IGNORE INTO chat_clears (chat_id, username, cleared_at) VALUES (?, ?, ?)",
      );
      clears.forEach((row) => insertClear.run(newId, row.username, row.cleared_at));
      db.prepare("DELETE FROM chat_clears WHERE chat_id = ?").run(oldId);

      const hidden = db
        .prepare("SELECT username, hidden_at FROM chat_hidden WHERE chat_id = ?")
        .all(oldId) as any[];
      const insertHidden = db.prepare(
        "INSERT OR IGNORE INTO chat_hidden (chat_id, username, hidden_at) VALUES (?, ?, ?)",
      );
      hidden.forEach((row) => insertHidden.run(newId, row.username, row.hidden_at));
      db.prepare("DELETE FROM chat_hidden WHERE chat_id = ?").run(oldId);
    }
  });
  migrateDmIds();
} catch (err) {
  console.error("Failed to migrate DM chat ids:", err);
}

// Backfill per-user read receipts for legacy DM messages that are already marked as read.
try {
  const legacyReads = db
    .prepare(
      "SELECT id, chat_id, sender, COALESCE(read_timestamp, timestamp) as ts FROM messages WHERE status = 'read'",
    )
    .all() as any[];
  const insertRead = db.prepare(
    "INSERT OR IGNORE INTO message_reads (message_id, username, read_at) VALUES (?, ?, ?)",
  );
  const backfill = db.transaction(() => {
    for (const msg of legacyReads) {
      if (!String(msg.chat_id || "").startsWith("dm-")) continue;
      for (const participant of getChatParticipants(msg.chat_id)) {
        if (participant !== msg.sender) {
          insertRead.run(msg.id, participant, toIso(msg.ts));
        }
      }
    }
  });
  backfill();
} catch (err) {
  console.error("Failed to backfill read receipts:", err);
}

/* -------------------------------------------------------------------------- */
/* Server                                                                     */
/* -------------------------------------------------------------------------- */

async function startServer() {
  const app = express();
  const server = createServer(app);
  // 127KB de payload basta para mensagens/JSON; evita frames gigantes em /ws.
  const wss = new WebSocketServer({ server, path: "/ws", maxPayload: 128 * 1024 });

  // Produção roda atrás do túnel do Cloudflare (127.0.0.1): confiar em 1 hop
  // de X-Forwarded-For para o rate limit ver o IP real do cliente.
  app.set("trust proxy", 1);
  app.use(express.json({ limit: "128kb" }));
  // Fase 18: contadores HTTP (inclusive os 429 do rate limit) para /api/health.
  app.use("/api", (_req, res, next) => {
    metrics.httpRequests += 1;
    res.on("finish", () => {
      if (res.statusCode >= 400) metrics.httpErrors += 1;
    });
    next();
  });
  // Teto geral por IP: folgado para uso real e testes, mas segura abuso.
  app.use("/api", rateLimit(60_000, 600, "api"));

  // Heartbeat: sockets mortos (rede caiu sem "close") são terminados e o
  // evento "close" dispara a limpeza de presença normalmente.
  const heartbeat = setInterval(() => {
    for (const client of wss.clients) {
      const socket = client as any;
      if (socket.isAlive === false) {
        client.terminate();
        continue;
      }
      socket.isAlive = false;
      client.ping();
    }
  }, 30_000);
  wss.on("close", () => clearInterval(heartbeat));
  app.use(
    "/uploads",
    express.static(uploadDir, {
      setHeaders: (res, filePath) => {
        res.setHeader("X-Content-Type-Options", "nosniff");
        // Documentos (Fase 9): sempre download, nunca exibido inline.
        const base = path.basename(String(filePath));
        if (ATTACHMENT_EXT.test(base)) {
          const clean = base.replace(/^\d{13}-[a-z0-9]{6}-/, "").replace(/["\\]/g, "_");
          res.setHeader("Content-Disposition", `attachment; filename="${clean}"`);
        }
      },
    }),
  );

  const clientMap = new Map<WebSocket, string>();
  // Usernames banidos que já tiveram a presença offline emitida: o close do
  // socket derrubado pelo ban não deve repetir o mesmo evento.
  const wasBanned = new Set<string>();

  // Fase 18: cada frame enviado conta em wsMessagesOut; o fan-out de mensagem
  // do chat também alimenta a latência média (persistir → enviar).
  const recordBroadcast = (startedAt: number) => {
    const ms = Date.now() - startedAt;
    metrics.broadcastCount += 1;
    metrics.broadcastMsSum += ms;
    if (ms > metrics.broadcastMsMax) metrics.broadcastMsMax = ms;
  };

  const sendToUser = (username: string, payload: any) => {
    const data = JSON.stringify(payload);
    for (const [client, user] of clientMap.entries()) {
      if (user === username && client.readyState === WebSocket.OPEN) {
        client.send(data);
        metrics.wsMessagesOut += 1;
      }
    }
  };

  const sendToUsers = (usernames: string[], payload: any) => {
    const targets = new Set(usernames);
    const data = JSON.stringify(payload);
    for (const [client, user] of clientMap.entries()) {
      if (targets.has(user) && client.readyState === WebSocket.OPEN) {
        client.send(data);
        metrics.wsMessagesOut += 1;
      }
    }
  };

  const broadcastAll = (payload: any) => {
    const data = JSON.stringify(payload);
    // Only authenticated sockets receive global events.
    for (const [client] of clientMap.entries()) {
      if (client.readyState === WebSocket.OPEN) {
        client.send(data);
        metrics.wsMessagesOut += 1;
      }
    }
  };

  /* ------------------------- Presença (Fase 17) --------------------------- */
  // O payload é sempre explícito (`isOnline` e `lastSeen` presentes): antes, o
  // evento de conexão mandava `lastSeen: undefined` e o cliente ficava com o
  // valor antigo. Privacidade é aplicada aqui, nunca no cliente.
  const presencePayload = (username: string) => {
    const row = db
      .prepare(
        "SELECT is_online, last_seen, hide_online, hide_last_seen FROM users WHERE username = ?",
      )
      .get(username) as any;
    return {
      userId: username,
      isOnline: row?.hide_online ? false : !!row?.is_online,
      lastSeen: row?.hide_last_seen ? null : row?.last_seen || null,
    };
  };

  // Quem precisa saber da presença: contatos mútuos, membros dos mesmos grupos
  // e quem já trocou DM. Evita broadcastAll (privacidade e tráfego inútil).
  const presenceAudience = (username: string): string[] => {
    const audience = new Set<string>();
    const groups = db
      .prepare("SELECT chat_id FROM chat_members WHERE username = ?")
      .all(username) as any[];
    for (const group of groups) {
      for (const member of groupMembers(group.chat_id)) audience.add(member.username);
    }
    const dms = db
      .prepare("SELECT DISTINCT chat_id FROM messages WHERE chat_id LIKE 'dm-%'")
      .all() as any[];
    for (const dm of dms) {
      const participants = getChatParticipants(dm.chat_id);
      if (participants.includes(username)) participants.forEach((p) => audience.add(p));
    }
    const user = db.prepare("SELECT phone FROM users WHERE username = ?").get(username) as any;
    const owners = db
      .prepare(
        `SELECT DISTINCT owner FROM contacts
         WHERE contact_username = ? OR (? != '' AND contact_phone = ?)`,
      )
      .all(username, user?.phone || "", user?.phone || "") as any[];
    for (const owner of owners) audience.add(owner.owner);
    const saved = db
      .prepare(
        "SELECT DISTINCT contact_username FROM contacts WHERE owner = ? AND contact_username IS NOT NULL",
      )
      .all(username) as any[];
    for (const row of saved) audience.add(row.contact_username);
    audience.delete(username);
    return [...audience];
  };

  const broadcastPresence = (username: string) => {
    if (!username) return;
    sendToUsers(presenceAudience(username), {
      type: "user_status",
      payload: presencePayload(username),
    });
  };

  /* --------------------------- Chat IA (Gemini) ---------------------------- */

  // Responde no chat "gemini" usando a chave do servidor (.env). Sem chave, o
  // bot avisa como configurar — nada é chamado do bundle do client. O
  // histórico recente do chat vira o contexto (a pergunta já foi inserida).
  async function replyAi(): Promise<void> {
    const apiKey = process.env.GEMINI_API_KEY?.trim();
    let reply: string;
    if (!apiKey) {
      reply = "⚠️ Configure a chave GEMINI_API_KEY no .env do servidor para ativar o chat IA.";
    } else {
      try {
        const history = db
          .prepare(
            `SELECT sender, content FROM messages
             WHERE chat_id = 'gemini' AND type = 'text' AND is_deleted = 0
               AND (expires_at IS NULL OR expires_at > ?)
             ORDER BY id DESC LIMIT 20`,
          )
          .all(nowIso()) as any[];
        history.reverse();
        const contents = history.map((m) => ({
          role: m.sender === "Gemini" ? "model" : "user",
          parts: [{ text: m.content }],
        }));
        const res = await fetch(
          `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash:generateContent?key=${apiKey}`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              systemInstruction: {
                parts: [
                  {
                    text: "Você é o Gemini IA, assistente do chat EaE instant. Responda em português do Brasil, de forma curta e útil (até 5 frases), em texto puro sem markdown.",
                  },
                ],
              },
              contents,
            }),
          },
        );
        if (!res.ok) throw new Error(`Gemini ${res.status}`);
        const data: any = await res.json();
        reply =
          data?.candidates?.[0]?.content?.parts
            ?.map((p: any) => p.text)
            .filter(Boolean)
            .join("")
            .trim() || "Não consegui gerar uma resposta. Tente de novo.";
      } catch (err) {
        console.error("Gemini reply failed:", err);
        reply = "Falha ao consultar o Gemini. Tente novamente em instantes.";
      }
    }

    const timestamp = nowIso();
    const info = db
      .prepare(
        "INSERT INTO messages (sender, content, chat_id, type, timestamp, status) VALUES (?, ?, ?, 'text', ?, 'sent')",
      )
      .run("Gemini", reply.slice(0, 5000), AI_CHAT_ID, timestamp);
    db.prepare("UPDATE chats SET last_message = ?, last_timestamp = ? WHERE id = ?").run(
      reply.slice(0, 5000),
      timestamp,
      AI_CHAT_ID,
    );
    db.prepare("DELETE FROM chat_hidden WHERE chat_id = ?").run(AI_CHAT_ID);
    sendToUsers(getChatParticipants(AI_CHAT_ID), {
      type: "chat_message",
      payload: {
        id: info.lastInsertRowid,
        sender: "Gemini",
        content: reply.slice(0, 5000),
        chatId: AI_CHAT_ID,
        type: "text",
        mediaUrl: null,
        thumbnailUrl: null,
        timestamp,
        status: "sent",
        isDeleted: false,
      },
    });
  }

  /* ------------------------------- Auth ---------------------------------- */

  app.post("/api/register", rateLimit(60_000, 15, "register"), (req, res) => {
    const username = String(req.body?.username || "").trim();
    const password = String(req.body?.password || "");
    const rawPhone = String(req.body?.phone || "").trim();

    if (username.length < 2 || username.length > 30) {
      return res.status(400).json({ error: "O usuário deve ter entre 2 e 30 caracteres" });
    }
    if (!/^[\p{L}\p{N} ._-]+$/u.test(username)) {
      return res.status(400).json({ error: "O usuário contém caracteres inválidos" });
    }
    if (password.length < 4) {
      return res.status(400).json({ error: "A senha deve ter pelo menos 4 caracteres" });
    }
    const phone = normalizePhone(rawPhone);
    if (rawPhone && (phone.length < 8 || phone.length > 15)) {
      return res.status(400).json({ error: "Telefone inválido (8 a 15 dígitos)" });
    }

    try {
      const existing = db.prepare("SELECT 1 FROM users WHERE username = ?").get(username);
      if (existing) return res.status(400).json({ error: "Nome de usuário já existe" });

      const hashedPassword = bcrypt.hashSync(password, 10);
      const id = username.toLowerCase().replace(/\s+/g, "-");
      const idExists = db.prepare("SELECT 1 FROM users WHERE id = ?").get(id);
      if (idExists) return res.status(400).json({ error: "Nome de usuário já existe" });

      const avatar = `https://picsum.photos/seed/${encodeURIComponent(id)}/100/100`;
      db.prepare(
        "INSERT INTO users (id, username, password, avatar, bio, phone) VALUES (?, ?, ?, ?, '', ?)",
      ).run(id, username, hashedPassword, avatar, phone || null);

      // Novo usuário entra no chat IA também (membership é por chat_members).
      ensureAiChat();

      const sid = createSession(username, req);
      const token = signToken({ id, username, avatar }, sid);
      const user = { id, username, avatar, bio: "", isOnline: false, lastSeen: null };
      audit(username, "register", { ip: clientIp(req) });

      broadcastAll({ type: "new_user", payload: user });

      // Avisar quem tinha este contato salvo (por username ou telefone) que a
      // conta existe agora — o front mostra "Iniciar conversa".
      const owners = db
        .prepare(
          `SELECT DISTINCT owner FROM contacts
           WHERE (contact_username IS NOT NULL AND contact_username = ?)
              OR (contact_phone IS NOT NULL AND contact_phone != '' AND contact_phone = ?)`,
        )
        .all(username, phone || "")
        .map((r: any) => r.owner)
        .filter((o: string) => o !== username);
      if (owners.length > 0) {
        sendToUsers(owners, { type: "contact_registered", payload: user });
      }

      res.json({ token, user });
    } catch (err) {
      console.error("Register error:", err);
      res.status(400).json({ error: "Não foi possível criar a conta" });
    }
  });

  app.post("/api/login", rateLimit(60_000, 30, "login"), (req, res) => {
    const username = String(req.body?.username || "").trim();
    const password = String(req.body?.password || "");
    const user = db.prepare("SELECT * FROM users WHERE username = ?").get(username) as any;

    if (!user || !bcrypt.compareSync(password, user.password)) {
      audit(username || null, "login_failed", { ip: clientIp(req) });
      return res.status(401).json({ error: "Usuário ou senha inválidos" });
    }
    if (user.banned) {
      audit(username, "login_blocked_banned", { ip: clientIp(req) });
      return res.status(403).json({ error: "Conta suspensa. Contate o administrador." });
    }

    // Fase 10: 2FA ativo → emite um token de curta duração só para a etapa
    // do código; a sessão real só nasce em POST /api/2fa/login.
    if (user.totp_enabled) {
      const twoFactorToken = jwt.sign({ username: user.username, purpose: "2fa" }, JWT_SECRET, {
        expiresIn: "10m",
      });
      audit(username, "login_2fa_pending", { ip: clientIp(req) });
      res.json({ requires2FA: true, twoFactorToken });
      return;
    }

    const sid = createSession(user.username, req);
    const token = signToken({ id: user.id, username: user.username, avatar: user.avatar }, sid);
    audit(user.username, "login", { ip: clientIp(req) });
    res.json({
      token,
      user: {
        id: user.id,
        username: user.username,
        avatar: user.avatar,
        cover: user.cover || null,
        bio: user.bio || "",
        dob: user.dob || null,
        role: user.role || "user",
      },
    });
  });

  // Segunda etapa do login quando o 2FA está ativo: troca o token de curta
  // duração (purpose "2fa") por uma sessão de verdade. Fica ANTES do
  // requireAuth: nesta etapa o usuário ainda não tem sessão nenhuma.
  app.post("/api/2fa/login", rateLimit(60_000, 15, "2fa-login"), (req, res) => {
    const token = String(req.body?.token || "");
    const code = String(req.body?.code || "");
    let payload: any;
    try {
      payload = jwt.verify(token, JWT_SECRET);
    } catch {
      return res.status(401).json({ error: "Sessão de verificação expirada. Entre novamente." });
    }
    if (payload.purpose !== "2fa") {
      return res.status(401).json({ error: "Token de verificação inválido" });
    }
    const user = db.prepare("SELECT * FROM users WHERE username = ?").get(payload.username) as any;
    if (!user || !user.totp_enabled || !user.totp_secret) {
      return res.status(401).json({ error: "2FA não configurado" });
    }
    if (user.banned) {
      return res.status(403).json({ error: "Conta suspensa. Contate o administrador." });
    }
    // 2FA ativo: primeiro tenta o código do autenticador; se falhar, aceita um
    // código de recuperação (uso único) — é o plano B de quem perdeu o aparelho.
    const validTotp = totpVerify(user.totp_secret, code);
    const usedRecovery = validTotp ? false : consumeRecovery(user.username, code);
    if (!validTotp && !usedRecovery) {
      audit(user.username, "login_2fa_failed", { ip: clientIp(req) });
      return res.status(401).json({ error: "Código inválido" });
    }
    if (usedRecovery) {
      audit(user.username, "login_recovery_used", { ip: clientIp(req) });
    }
    const sid = createSession(user.username, req);
    const sessionToken = signToken(
      { id: user.id, username: user.username, avatar: user.avatar },
      sid,
    );
    audit(user.username, "login", { detail: usedRecovery ? "recovery" : "2fa", ip: clientIp(req) });
    res.json({
      token: sessionToken,
      recoveryCodesRemaining: countRecoveryCodes(user.username),
      user: {
        id: user.id,
        username: user.username,
        avatar: user.avatar,
        cover: user.cover || null,
        bio: user.bio || "",
        dob: user.dob || null,
        role: user.role || "user",
      },
    });
  });

  /* ---------------------- App Android (InstantBR) ------------------------ */
  // Fase 4: o APK é gerado por `npm run apk` e fica em dist-android/ (não
  // versionado). Servimos o binário público e um /api/app/info com versão,
  // tamanho e disponibilidade, para o banner "instale o app" decidir o que
  // oferecer. Ambos ficam ANTES do requireAuth de propósito.

  // Fase 18: a versão do APK vem do package.json (fonte única — o
  // scripts/build-apk.sh usa a mesma no nome do arquivo). O app instalado
  // compara a própria versão com esta para oferecer "Atualizar".
  const APK_VERSION = (() => {
    try {
      const pkg = JSON.parse(fs.readFileSync(path.join(__dirname, "package.json"), "utf8"));
      return String(pkg.version || "0.0.0");
    } catch {
      return "0.0.0";
    }
  })();
  const apkFile = path.join(__dirname, "dist-android", `InstantBR-${APK_VERSION}.apk`);

  const apkStat = () => {
    try {
      const st = fs.statSync(apkFile);
      return st.isFile() ? { size: st.size, mtime: st.mtime.toISOString() } : null;
    } catch {
      return null;
    }
  };

  app.get("/app.apk", (_req, res) => {
    const st = apkStat();
    if (!st) {
      return res
        .status(404)
        .type("text/plain")
        .send("APK indisponível neste servidor. Gere com: npm run apk\n");
    }
    res.download(apkFile, `InstantBR-${APK_VERSION}.apk`, (err) => {
      if (err && !res.headersSent) res.status(500).end();
    });
  });

  app.get("/api/app/info", (_req, res) => {
    const st = apkStat();
    res.json({
      platform: "android",
      version: APK_VERSION,
      url: "/app.apk",
      available: !!st,
      size: st ? st.size : 0,
      updatedAt: st ? st.mtime : null,
    });
  });

  // Fase 18: sonda pública mínima (monitoramento/túnel não precisam de token).
  app.get("/api/health", (_req, res) => {
    res.json({
      ok: true,
      version: APK_VERSION,
      startedAt: new Date(metrics.startedAt).toISOString(),
      uptimeSeconds: Math.round(process.uptime()),
    });
  });

  // Every API route below requires a valid token.
  app.use("/api", requireAuth);

  /* --------------------------- Fase 10: sessões -------------------------- */

  app.get("/api/sessions", (req, res) => {
    const me = getAuthUser(req).username;
    const currentSid = (req as any).tokenPayload?.sid;
    const rows = db
      .prepare(
        `SELECT id, device, ip, created_at, last_seen_at, revoked_at
         FROM sessions WHERE username = ?
         ORDER BY COALESCE(last_seen_at, created_at) DESC
         LIMIT 50`,
      )
      .all(me) as any[];
    res.json(
      rows.map((r) => ({
        id: r.id,
        device: r.device || "desconhecido",
        ip: r.ip || "",
        createdAt: r.created_at,
        lastSeenAt: r.last_seen_at,
        current: !!currentSid && r.id === currentSid,
        revoked: !!r.revoked_at,
      })),
    );
  });

  app.delete("/api/sessions/:id", (req, res) => {
    const me = getAuthUser(req).username;
    const id = String(req.params.id || "");
    const row = db.prepare("SELECT username FROM sessions WHERE id = ?").get(id) as any;
    if (!row || row.username !== me) {
      return res.status(404).json({ error: "Sessão não encontrada" });
    }
    db.prepare("UPDATE sessions SET revoked_at = ? WHERE id = ?").run(nowIso(), id);
    // Derruba os sockets abertos desta sessão (a autenticação WS guarda o sid).
    for (const [sock] of clientMap.entries()) {
      if ((sock as any).sid === id) sock.terminate();
    }
    audit(me, "session_revoke", { target: id.slice(0, 8), ip: clientIp(req) });
    res.json({ success: true });
  });

  // Logout: revoga a sessão atual (o JWT deixa de valer na hora) e derruba
  // os sockets dela. Sem `sid` (token legado) é no-op, só audita.
  app.post("/api/logout", (req, res) => {
    const me = getAuthUser(req).username;
    const sid = (req as any).tokenPayload?.sid;
    if (sid) {
      db.prepare(
        "UPDATE sessions SET revoked_at = ? WHERE id = ? AND username = ? AND revoked_at IS NULL",
      ).run(nowIso(), sid, me);
      for (const [sock] of clientMap.entries()) {
        if ((sock as any).sid === sid) sock.terminate();
      }
    }
    audit(me, "logout", { ip: clientIp(req) });
    res.json({ success: true });
  });

  /* ---------------------------- Fase 10: 2FA ----------------------------- */

  app.post("/api/2fa/setup", (req, res) => {
    const me = getAuthUser(req).username;
    const user = db.prepare("SELECT totp_enabled FROM users WHERE username = ?").get(me) as any;
    if (user?.totp_enabled) return res.status(409).json({ error: "O 2FA já está ativo" });
    const secret = base32Encode(randomBytes(20));
    db.prepare("UPDATE users SET totp_secret = ?, totp_enabled = 0 WHERE username = ?").run(
      secret,
      me,
    );
    audit(me, "2fa_setup", { ip: clientIp(req) });
    res.json({
      secret,
      otpauth: `otpauth://totp/ES-CHAT:${encodeURIComponent(me)}?secret=${secret}&issuer=ES-CHAT&algorithm=SHA1&digits=6&period=30`,
    });
  });

  app.post("/api/2fa/confirm", (req, res) => {
    const me = getAuthUser(req).username;
    const code = String(req.body?.code || "");
    const user = db
      .prepare("SELECT totp_secret, totp_enabled FROM users WHERE username = ?")
      .get(me) as any;
    if (!user?.totp_secret) return res.status(400).json({ error: "Ative o 2FA primeiro" });
    if (user.totp_enabled) return res.status(409).json({ error: "O 2FA já está ativo" });
    if (!totpVerify(user.totp_secret, code)) {
      audit(me, "2fa_confirm_failed", { ip: clientIp(req) });
      return res.status(401).json({ error: "Código inválido" });
    }
    db.prepare("UPDATE users SET totp_enabled = 1 WHERE username = ?").run(me);
    audit(me, "2fa_enable", { ip: clientIp(req) });
    res.json({ success: true });
  });

  app.post("/api/2fa/disable", (req, res) => {
    const me = getAuthUser(req).username;
    const code = String(req.body?.code || "");
    const user = db
      .prepare("SELECT totp_secret, totp_enabled FROM users WHERE username = ?")
      .get(me) as any;
    if (!user?.totp_enabled) return res.status(409).json({ error: "O 2FA não está ativo" });
    if (!totpVerify(user.totp_secret || "", code)) {
      audit(me, "2fa_disable_failed", { ip: clientIp(req) });
      return res.status(401).json({ error: "Código inválido" });
    }
    db.prepare("UPDATE users SET totp_enabled = 0, totp_secret = NULL WHERE username = ?").run(me);
    // Sem 2FA não há mais para onde "recuperar": apaga o lote também.
    db.prepare("DELETE FROM recovery_codes WHERE username = ?").run(me);
    audit(me, "2fa_disable", { ip: clientIp(req) });
    res.json({ success: true });
  });

  // Códigos de recuperação: a contagem é pública para o dono, a lista só
  // aparece uma vez (na geração) e regerar exige um código válido do app.
  app.get("/api/2fa/recovery-codes", (req, res) => {
    const me = getAuthUser(req).username;
    const user = db.prepare("SELECT totp_enabled FROM users WHERE username = ?").get(me) as any;
    if (!user?.totp_enabled) return res.status(409).json({ error: "O 2FA não está ativo" });
    res.json({ remaining: countRecoveryCodes(me) });
  });

  app.post("/api/2fa/recovery-codes", rateLimit(60_000, 10, "recovery-gen"), (req, res) => {
    const me = getAuthUser(req).username;
    const code = String(req.body?.code || "");
    const user = db
      .prepare("SELECT totp_secret, totp_enabled FROM users WHERE username = ?")
      .get(me) as any;
    if (!user?.totp_enabled) return res.status(409).json({ error: "O 2FA não está ativo" });
    if (!totpVerify(user.totp_secret || "", code)) {
      audit(me, "2fa_recovery_generate_failed", { ip: clientIp(req) });
      return res.status(401).json({ error: "Código do autenticador inválido" });
    }
    const codes = generateRecoveryCodes(me);
    audit(me, "2fa_recovery_generate", { target: String(codes.length), ip: clientIp(req) });
    res.json({ codes, remaining: codes.length });
  });

  /* ------------------------------- Users --------------------------------- */

  app.get("/api/users", (_req, res) => {
    const users = db
      .prepare(
        "SELECT id, username, avatar, bio, is_online, last_seen, hide_online, hide_last_seen FROM users ORDER BY username COLLATE NOCASE",
      )
      .all() as any[];
    res.json(
      users.map((u) => ({
        id: u.id,
        username: u.username,
        avatar: u.avatar,
        bio: u.bio,
        isOnline: u.hide_online ? false : !!u.is_online,
        lastSeen: u.hide_last_seen ? null : u.last_seen,
      })),
    );
  });

  /* ------------------------------ Chamadas ------------------------------- */

  // Busca de GIFs via Wikimedia Commons (fonte pública, sem chave). Cache
  // em memória por query para não estourar rate limit da Wikimedia.
  const gifCache = new Map<string, { at: number; gifs: any[] }>();
  app.get("/api/gifs", rateLimit(60_000, 30, "gifs"), async (req, res) => {
    const q = String(req.query.q || "")
      .trim()
      .slice(0, 60);
    const key = q.toLowerCase();
    const cached = gifCache.get(key);
    if (cached && Date.now() - cached.at < 10 * 60 * 1000) {
      return res.json({ gifs: cached.gifs });
    }
    try {
      const url =
        "https://commons.wikimedia.org/w/api.php?action=query&generator=search" +
        `&gsrsearch=${encodeURIComponent(`${q} gif`)}&gsrnamespace=6&gsrlimit=24` +
        "&prop=imageinfo&iiprop=url%7Cmime&iiurlwidth=320&format=json";
      const r = await fetch(url, {
        headers: { "User-Agent": "EaE-instant/1.0 (chat app)" },
        signal: AbortSignal.timeout(8000),
      });
      const data: any = await r.json();
      const pages = data?.query?.pages ? Object.values(data.query.pages) : [];
      const gifs = (pages as any[])
        .map((p) => {
          const info = p?.imageinfo?.[0];
          if (!info || info.mime !== "image/gif") return null;
          return { title: p.title, thumb: info.thumburl || info.url, url: info.url };
        })
        .filter(Boolean)
        .slice(0, 24);
      gifCache.set(key, { at: Date.now(), gifs });
      if (gifCache.size > 100) gifCache.delete(gifCache.keys().next().value!);
      res.json({ gifs });
    } catch (err) {
      console.error("GIF search failed:", err);
      res.status(502).json({ error: "Falha ao buscar GIFs" });
    }
  });

  /* --------------------------- Quick replies ----------------------------- */

  // Respostas prontas do usuário (atalho → texto), usadas digitando "/".
  app.get("/api/quick-replies", (req, res) => {
    const me = getAuthUser(req).username;
    const rows = db
      .prepare(
        "SELECT id, shortcut, text, created_at as createdAt FROM quick_replies WHERE username = ? ORDER BY shortcut",
      )
      .all(me) as any[];
    res.json(rows);
  });

  app.post("/api/quick-replies", (req, res) => {
    const me = getAuthUser(req).username;
    const shortcut = String(req.body?.shortcut || "")
      .trim()
      .slice(0, 40);
    const text = String(req.body?.text || "")
      .trim()
      .slice(0, 2000);
    if (!/^\/[a-z0-9_-]{2,39}$/i.test(shortcut)) {
      return res.status(400).json({ error: "Atalho deve começar com / e ter 2+ caracteres" });
    }
    if (!text) return res.status(400).json({ error: "Texto vazio" });
    const count = (
      db.prepare("SELECT COUNT(*) as count FROM quick_replies WHERE username = ?").get(me) as any
    ).count;
    if (count >= 50) return res.status(400).json({ error: "Limite de 50 respostas rápidas" });
    try {
      const info = db
        .prepare("INSERT INTO quick_replies (username, shortcut, text) VALUES (?, ?, ?)")
        .run(me, shortcut, text);
      res.json({ success: true, id: info.lastInsertRowid, shortcut, text });
    } catch {
      res.status(409).json({ error: "Atalho já existe" });
    }
  });

  app.delete("/api/quick-replies/:id", (req, res) => {
    const me = getAuthUser(req).username;
    const id = Number(req.params.id);
    // Number("abc") é NaN: better-sqlite3 rejeita o binding e derrubaria a
    // requisição com 500 em vez de responder 404.
    if (!Number.isInteger(id)) return res.status(404).json({ error: "Resposta não encontrada" });
    const info = db.prepare("DELETE FROM quick_replies WHERE id = ? AND username = ?").run(id, me);
    if (!info.changes) return res.status(404).json({ error: "Resposta não encontrada" });
    res.json({ success: true });
  });

  // Histórico de chamadas do usuário (recebidas e feitas), mais recentes
  // primeiro. `missed` = nunca atendida; `duration` em segundos.
  app.get("/api/calls", (req, res) => {
    const me = (req as any).user!.username;
    const rows = db
      .prepare(
        `SELECT c.id, c.chat_id, c.caller, c.callee, c.kind, c.created_at, c.answered_at, c.ended_at,
                ch.name as chat_name, ch.avatar as chat_avatar
         FROM calls c
         LEFT JOIN chats ch ON ch.id = c.chat_id
         WHERE c.caller = ? OR c.callee = ?
         ORDER BY c.id DESC
         LIMIT 50`,
      )
      .all(me, me) as any[];
    res.json(
      rows.map((r) => {
        const duration =
          r.answered_at && r.ended_at
            ? Math.max(0, Math.round((Date.parse(r.ended_at) - Date.parse(r.answered_at)) / 1000))
            : null;
        return {
          id: r.id,
          chatId: r.chat_id,
          peer: r.caller === me ? r.callee : r.caller,
          direction: r.caller === me ? "out" : "in",
          kind: r.kind === "video" ? "video" : "voice",
          createdAt: r.created_at,
          answeredAt: r.answered_at || null,
          endedAt: r.ended_at || null,
          duration,
          missed: !r.answered_at,
          chatName: r.chat_name || null,
          avatar: r.chat_avatar || null,
        };
      }),
    );
  });

  /* ------------------------------ Contatos ------------------------------- */

  // Lista os contatos salvos do usuário, casados por username ou telefone com
  // contas já registradas (registered=true => dá para iniciar conversa).
  app.get("/api/contacts", (req, res) => {
    const owner = getAuthUser(req).username;
    const rows = db
      .prepare("SELECT * FROM contacts WHERE owner = ? ORDER BY label COLLATE NOCASE")
      .all(owner) as any[];
    const contacts = rows.map((c) => {
      const match = c.contact_username
        ? (db
            .prepare("SELECT username, avatar FROM users WHERE username = ? AND banned = 0")
            .get(c.contact_username) as any)
        : c.contact_phone
          ? (db
              .prepare(
                "SELECT username, avatar FROM users WHERE phone = ? AND phone != '' AND banned = 0",
              )
              .get(c.contact_phone) as any)
          : undefined;
      return {
        id: c.id,
        label: c.label,
        contactUsername: c.contact_username,
        contactPhone: c.contact_phone,
        registered: !!match,
        username: match?.username || null,
        avatar: match?.avatar || null,
      };
    });
    res.json(contacts);
  });

  // Salva um contato por username OU telefone (pelo menos um dos dois).
  app.post("/api/contacts", (req, res) => {
    const owner = getAuthUser(req).username;
    const label = String(req.body?.label || "")
      .trim()
      .slice(0, 60);
    const contactUsername = String(req.body?.username || "").trim();
    const rawPhone = String(req.body?.phone || "").trim();
    const phone = normalizePhone(rawPhone);

    if (!contactUsername && !phone) {
      return res.status(400).json({ error: "Informe o username ou o telefone do contato" });
    }
    if (contactUsername.length > 30) {
      return res.status(400).json({ error: "Username muito longo" });
    }
    if (rawPhone && phone.length < 8) {
      return res.status(400).json({ error: "Telefone inválido (mínimo 8 dígitos)" });
    }

    const dup = db
      .prepare(
        `SELECT 1 FROM contacts WHERE owner = ?
         AND COALESCE(contact_username, '') = COALESCE(?, '')
         AND COALESCE(contact_phone, '') = COALESCE(?, '')`,
      )
      .get(owner, contactUsername || null, phone || null);
    if (dup) return res.status(400).json({ error: "Contato já salvo" });

    const info = db
      .prepare(
        "INSERT INTO contacts (owner, label, contact_username, contact_phone) VALUES (?, ?, ?, ?)",
      )
      .run(owner, label || contactUsername || phone, contactUsername || null, phone || null);

    res.json({ success: true, id: info.lastInsertRowid });
  });

  app.delete("/api/contacts/:id", (req, res) => {
    const owner = getAuthUser(req).username;
    const info = db
      .prepare("DELETE FROM contacts WHERE id = ? AND owner = ?")
      .run(req.params.id, owner);
    if (info.changes === 0) return res.status(404).json({ error: "Contato não encontrado" });
    res.json({ success: true });
  });

  app.get("/api/user/preferences", (req, res) => {
    const user = getAuthUser(req);
    res.json({ preferences: parsePreferences(user.preferences) });
  });

  app.get("/api/user/:username", (req, res) => {
    const user = db
      .prepare(
        "SELECT id, username, avatar, is_online, last_seen, bio, dob, cover, hide_online, hide_last_seen FROM users WHERE username = ?",
      )
      .get(req.params.username) as any;
    if (!user) return res.status(404).json({ error: "Usuário não encontrado" });
    res.json({
      id: user.id,
      username: user.username,
      avatar: user.avatar,
      isOnline: user.hide_online ? false : !!user.is_online,
      lastSeen: user.hide_last_seen ? null : user.last_seen,
      bio: user.bio || "",
      dob: user.dob || null,
      cover: user.cover || null,
    });
  });

  app.put("/api/user", (req, res) => {
    const authUser = getAuthUser(req);
    const { avatar, cover, bio, dob, phone, hideLastSeen, hideOnline } = req.body as {
      avatar?: string;
      cover?: string;
      bio?: string;
      dob?: string | null;
      phone?: string;
      hideLastSeen?: boolean;
      hideOnline?: boolean;
    };
    const current = db
      .prepare("SELECT * FROM users WHERE username = ?")
      .get(authUser.username) as any;
    if (!current) return res.status(404).json({ error: "Usuário não encontrado" });

    const newAvatar = typeof avatar === "string" ? avatar.slice(0, 2000) : current.avatar;
    // Capa: string vazia limpa; URL validada igual ao avatar de grupo.
    let newCover = current.cover;
    if (typeof cover === "string") {
      const v = cover.trim();
      if (v && !/^(https?:\/\/|\/uploads\/)\S+$/i.test(v)) {
        return res.status(400).json({ error: "Imagem de capa inválida" });
      }
      newCover = v || null;
    }
    const newBio = typeof bio === "string" ? bio.slice(0, 200) : current.bio;
    const newDob = typeof dob === "string" ? dob.slice(0, 20) : dob === null ? null : current.dob;
    // Telefone: string normalizada (só dígitos) ou mantém o atual; "" limpa.
    let newPhone = current.phone;
    if (typeof phone === "string") {
      const digits = normalizePhone(phone);
      if (digits && (digits.length < 8 || digits.length > 15)) {
        return res.status(400).json({ error: "Telefone inválido (8 a 15 dígitos)" });
      }
      newPhone = digits || null;
    }
    const newHideLastSeen =
      typeof hideLastSeen === "boolean" ? (hideLastSeen ? 1 : 0) : current.hide_last_seen;
    const newHideOnline =
      typeof hideOnline === "boolean" ? (hideOnline ? 1 : 0) : current.hide_online;

    db.prepare(
      "UPDATE users SET avatar = ?, cover = ?, bio = ?, dob = ?, phone = ?, hide_last_seen = ?, hide_online = ? WHERE username = ?",
    ).run(
      newAvatar,
      newCover,
      newBio,
      newDob,
      newPhone,
      newHideLastSeen,
      newHideOnline,
      authUser.username,
    );

    // Fase 17: mudar a privacidade precisa reemitir a presença na hora; antes,
    // os contatos seguiam vendo "online"/"visto há X" até a próxima conexão.
    if (newHideLastSeen !== current.hide_last_seen || newHideOnline !== current.hide_online) {
      broadcastPresence(authUser.username);
    }

    const updated = db
      .prepare(
        "SELECT id, username, avatar, cover, is_online, last_seen, bio, dob, phone, hide_last_seen, hide_online FROM users WHERE username = ?",
      )
      .get(authUser.username) as any;
    res.json({
      id: updated.id,
      username: updated.username,
      avatar: updated.avatar,
      cover: updated.cover || null,
      isOnline: !!updated.is_online,
      lastSeen: updated.last_seen,
      bio: updated.bio || "",
      dob: updated.dob || null,
      phone: updated.phone || null,
      hideLastSeen: !!updated.hide_last_seen,
      hideOnline: !!updated.hide_online,
    });
  });

  // Troca de senha da própria conta (exige a senha atual).
  app.post("/api/user/password", (req, res) => {
    const authUser = getAuthUser(req);
    const currentPassword = String(req.body?.currentPassword || "");
    const newPassword = String(req.body?.newPassword || "");
    if (newPassword.length < 4) {
      return res.status(400).json({ error: "A nova senha deve ter pelo menos 4 caracteres" });
    }
    const user = db
      .prepare("SELECT password FROM users WHERE username = ?")
      .get(authUser.username) as any;
    if (!user || !bcrypt.compareSync(currentPassword, user.password)) {
      return res.status(401).json({ error: "Senha atual incorreta" });
    }
    db.prepare("UPDATE users SET password = ? WHERE username = ?").run(
      bcrypt.hashSync(newPassword, 10),
      authUser.username,
    );
    // Troca de senha encerra as outras sessões (mantém só a atual) e fica
    // registrada na auditoria.
    const currentSid = (req as any).tokenPayload?.sid;
    db.prepare(
      `UPDATE sessions SET revoked_at = ?
       WHERE username = ? AND revoked_at IS NULL AND id != COALESCE(?, '')`,
    ).run(nowIso(), authUser.username, currentSid || null);
    audit(authUser.username, "password_change", { ip: clientIp(req) });
    res.json({ success: true });
  });

  app.get("/api/ice", (_req, res) => {
    const iceServers: any[] = [
      { urls: "stun:stun.l.google.com:19302" },
      { urls: "stun:stun1.l.google.com:19302" },
    ];
    const turnUrl = process.env.TURN_URL;
    const turnUser = process.env.TURN_USERNAME;
    const turnCred = process.env.TURN_PASSWORD;
    if (turnUrl && turnUser && turnCred) {
      iceServers.push({ urls: turnUrl, username: turnUser, credential: turnCred });
    }
    res.json({ iceServers });
  });

  /* ------------------------------- Status -------------------------------- */

  app.post("/api/status", (req, res) => {
    const username = getAuthUser(req).username;
    const { mediaUrl, type, caption } = req.body as {
      mediaUrl?: string;
      type?: string;
      caption?: string;
    };

    const statusType = ["image", "video", "text"].includes(String(type)) ? String(type) : "image";
    if (statusType !== "text" && !mediaUrl) {
      return res.status(400).json({ error: "Mídia obrigatória para este tipo de status" });
    }
    if (statusType === "text" && !String(caption || "").trim()) {
      return res.status(400).json({ error: "Texto obrigatório para status de texto" });
    }

    const createdAt = nowIso();
    const expiresAt = new Date(Date.now() + 24 * 3600 * 1000).toISOString();
    const media = statusType === "text" ? "" : String(mediaUrl).slice(0, 2000);

    const info = db
      .prepare(
        "INSERT INTO statuses (username, type, media_url, caption, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?)",
      )
      .run(username, statusType, media, String(caption || "").slice(0, 500), createdAt, expiresAt);

    const created = db
      .prepare(
        `
        SELECT s.id, s.username, s.type, s.media_url as mediaUrl, s.caption,
               strftime('%Y-%m-%dT%H:%M:%SZ', s.created_at) as createdAt,
               s.expires_at as expiresAt, u.avatar
        FROM statuses s
        LEFT JOIN users u ON u.username = s.username
        WHERE s.id = ?
      `,
      )
      .get(info.lastInsertRowid as number) as any;

    sendToUsers([...friendsOf(username), username], { type: "new_status", payload: created });
    res.json({ success: true, status: created });
  });

  app.get("/api/status", (req, res) => {
    const viewer = getAuthUser(req).username;
    const friendSet = new Set<string>([viewer, ...friendsOf(viewer)]);

    const statuses = db
      .prepare(
        `
        SELECT s.id, s.username, s.type, s.media_url as mediaUrl, s.caption,
               strftime('%Y-%m-%dT%H:%M:%SZ', s.created_at) as createdAt,
               s.expires_at as expiresAt, u.avatar
        FROM statuses s
        LEFT JOIN users u ON u.username = s.username
        WHERE datetime(s.expires_at) > datetime('now')
        ORDER BY datetime(s.created_at) DESC
      `,
      )
      .all() as any[];

    const ids = statuses.map((s) => s.id);
    const countMap = new Map<number, number>();
    if (ids.length) {
      const placeholders = ids.map(() => "?").join(",");
      const views = db
        .prepare(
          `SELECT status_id, COUNT(*) as count FROM status_views WHERE status_id IN (${placeholders}) GROUP BY status_id`,
        )
        .all(...ids) as any[];
      views.forEach((v) => countMap.set(v.status_id, v.count));
    }

    const viewerSet = new Set<number>(
      (db.prepare("SELECT status_id FROM status_views WHERE viewer = ?").all(viewer) as any[]).map(
        (r) => r.status_id,
      ),
    );

    const visible = statuses
      .filter((s) => friendSet.has(s.username))
      .map((s) => ({
        ...s,
        viewCount: countMap.get(s.id) || 0,
        viewedByViewer: viewerSet.has(s.id),
        visibleToCount: s.username === viewer ? friendSet.size : null,
      }));

    res.json(visible);
  });

  app.post("/api/status/view", (req, res) => {
    const viewer = getAuthUser(req).username;
    const statusId = Number(req.body?.statusId);
    if (!statusId) return res.status(400).json({ error: "statusId obrigatório" });

    const status = db
      .prepare("SELECT id, username FROM statuses WHERE id = ?")
      .get(statusId) as any;
    if (!status) return res.status(404).json({ error: "Status não encontrado" });

    if (status.username !== viewer && !friendsOf(viewer).includes(status.username)) {
      return res.status(403).json({ error: "Acesso negado" });
    }

    try {
      db.prepare(
        "INSERT OR IGNORE INTO status_views (status_id, viewer, viewed_at) VALUES (?, ?, ?)",
      ).run(statusId, viewer, nowIso());
    } catch {
      // Ignore duplicate view.
    }

    const countRow = db
      .prepare("SELECT COUNT(*) as count FROM status_views WHERE status_id = ?")
      .get(statusId) as any;
    res.json({ success: true, viewCount: countRow.count });
  });

  app.get("/api/status/viewers/:id", (req, res) => {
    const id = Number(req.params.id);
    if (!id) return res.status(400).json({ error: "id inválido" });

    const status = db.prepare("SELECT username FROM statuses WHERE id = ?").get(id) as any;
    if (!status) return res.status(404).json({ error: "Status não encontrado" });
    if (status.username !== getAuthUser(req).username) {
      return res.status(403).json({ error: "Acesso negado" });
    }

    const rows = db
      .prepare(
        `
        SELECT sv.viewer as username,
               strftime('%Y-%m-%dT%H:%M:%SZ', sv.viewed_at) as viewedAt,
               u.avatar
        FROM status_views sv
        LEFT JOIN users u ON u.username = sv.viewer
        WHERE sv.status_id = ?
        ORDER BY datetime(sv.viewed_at) DESC
      `,
      )
      .all(id) as any[];
    res.json(rows);
  });

  app.delete("/api/status/:id", (req, res) => {
    const id = Number(req.params.id);
    if (!id) return res.status(400).json({ error: "id inválido" });

    const row = db.prepare("SELECT username, media_url FROM statuses WHERE id = ?").get(id) as any;
    if (!row) return res.status(404).json({ error: "Status não encontrado" });
    if (row.username !== getAuthUser(req).username) {
      return res.status(403).json({ error: "Acesso negado" });
    }

    db.prepare("DELETE FROM status_views WHERE status_id = ?").run(id);
    db.prepare("DELETE FROM statuses WHERE id = ?").run(id);

    if (row.media_url && String(row.media_url).startsWith("/uploads/")) {
      const filePath = path.join(uploadDir, path.basename(String(row.media_url)));
      fs.promises.unlink(filePath).catch(() => {});
    }

    sendToUsers([...friendsOf(row.username), row.username], {
      type: "status_deleted",
      payload: { id },
    });

    res.json({ success: true });
  });

  /* ------------------------------- Uploads -------------------------------- */

  app.post(
    "/api/upload",
    rateLimit(60_000, 60, "upload"),
    upload.single("file"),
    async (req, res) => {
      if (!req.file) return res.status(400).json({ error: "Nenhum arquivo enviado" });
      let url = `/uploads/${req.file.filename}`;
      try {
        // Otimiza imagens rasterizadas: redimensiona para no máx. 1600px e
        // regrava em WebP (muito menor). Se algo falhar, o original é mantido.
        const mt = (req.file.mimetype || "").toLowerCase();
        if (mt === "image/jpeg" || mt === "image/png" || mt === "image/webp") {
          const src = req.file.path;
          const base = src.replace(/\.[A-Za-z0-9]{1,10}$/, "");
          const dst = `${base}.webp`;
          const pipeline = sharp(src)
            .rotate() // respeita EXIF de orientação
            .resize(1600, 1600, { fit: "inside", withoutEnlargement: true })
            .webp({ quality: 80 });
          if (dst === src) {
            // Já é .webp: grava em temporário e renomeia (não dá p/ ler e
            // escrever o mesmo arquivo ao mesmo tempo).
            const tmp = `${src}.opt`;
            await pipeline.toFile(tmp);
            fs.unlinkSync(src);
            fs.renameSync(tmp, dst);
          } else {
            await pipeline.toFile(dst);
            fs.unlinkSync(src);
          }
          url = `/uploads/${path.basename(dst)}`;
        }
      } catch {
        // mantém o arquivo original
      }
      res.json({ url });
    },
  );

  /* -------------------------------- Chats --------------------------------- */

  app.post("/api/chats", (req, res) => {
    const authUser = getAuthUser(req);
    const { id, name, avatar } = req.body as { id?: string; name?: string; avatar?: string };
    if (!id || !name) return res.status(400).json({ error: "id e name obrigatórios" });
    try {
      db.prepare(
        "INSERT INTO chats (id, name, avatar, last_message, last_timestamp, type) VALUES (?, ?, ?, ?, ?, 'group')",
      ).run(id, name, avatar || "", "Grupo criado", nowIso());
      db.prepare("INSERT OR IGNORE INTO chat_members (chat_id, username) VALUES (?, ?)").run(
        id,
        authUser.username,
      );
      res.json({ success: true });
    } catch {
      res.status(400).json({ error: "Chat já existe" });
    }
  });

  app.get("/api/chats", (req, res) => {
    const username = getAuthUser(req).username;

    const hidden = new Set<string>(
      (db.prepare("SELECT chat_id FROM chat_hidden WHERE username = ?").all(username) as any[]).map(
        (r) => r.chat_id,
      ),
    );

    const groupRows = db
      .prepare(
        `
        SELECT c.id, c.name, c.avatar, c.about, c.admins_only_send, c.last_message,
               strftime('%Y-%m-%dT%H:%M:%SZ', c.last_timestamp) as last_timestamp
        FROM chats c
        JOIN chat_members cm ON c.id = cm.chat_id
        WHERE cm.username = ? AND c.id NOT IN ('global','gemini')
        ORDER BY datetime(c.last_timestamp) DESC
      `,
      )
      .all(username) as any[];

    const groupChats = groupRows
      .filter((c) => !hidden.has(c.id))
      .map((c) => {
        const last = getLastVisibleMessage(c.id, username);
        const cleared = !!db
          .prepare("SELECT 1 FROM chat_clears WHERE chat_id = ? AND username = ?")
          .get(c.id, username);
        const memberCount = (
          db
            .prepare("SELECT COUNT(*) as count FROM chat_members WHERE chat_id = ?")
            .get(c.id) as any
        ).count;
        return {
          id: c.id,
          name: c.name,
          avatar: c.avatar,
          about: c.about || "",
          adminsOnlySend: !!c.admins_only_send,
          type: "group",
          isOnline: false,
          memberCount,
          isAdmin: isAdminOf(c.id, username),
          last_message: last
            ? messagePreview(last)
            : cleared
              ? "Nenhuma mensagem"
              : c.last_message || "Grupo criado",
          last_timestamp: last ? last.timestamp : c.last_timestamp,
          unreadCount: getUnreadCount(c.id, username),
        };
      });

    const users = db
      .prepare(
        "SELECT username, avatar, is_online, last_seen, hide_online, hide_last_seen FROM users WHERE username != ?",
      )
      .all(username) as any[];

    const dmChats = users
      .map((u) => {
        const id = dmChatId(username, u.username);
        if (hidden.has(id)) return null;
        const last = getLastVisibleMessage(id, username);
        return {
          id,
          name: u.username,
          avatar: u.avatar,
          type: "dm",
          isOnline: u.hide_online ? false : !!u.is_online,
          lastSeen: u.hide_last_seen ? null : u.last_seen,
          last_message: last ? messagePreview(last) : "Inicie uma conversa",
          last_timestamp: last ? last.timestamp : new Date(0).toISOString(),
          unreadCount: getUnreadCount(id, username),
        };
      })
      .filter(Boolean);

    // Chat IA: entrada própria (não é grupo com UI de grupo nem DM de usuário).
    const aiRow = db
      .prepare("SELECT name, avatar, last_message, last_timestamp FROM chats WHERE id = 'gemini'")
      .get() as any;
    const aiChat = aiRow
      ? (() => {
          const last = getLastVisibleMessage("gemini", username);
          const cleared = !!db
            .prepare("SELECT 1 FROM chat_clears WHERE chat_id = ? AND username = ?")
            .get("gemini", username);
          return {
            id: "gemini",
            name: aiRow.name || "Gemini IA",
            avatar: aiRow.avatar || null,
            type: "dm",
            isOnline: true,
            lastSeen: null,
            last_message: last
              ? messagePreview(last)
              : cleared
                ? "Nenhuma mensagem"
                : aiRow.last_message || "Converse com a IA",
            last_timestamp: last ? last.timestamp : aiRow.last_timestamp,
            unreadCount: getUnreadCount("gemini", username),
          };
        })()
      : null;

    const allChats = [...groupChats, ...(dmChats as any[]), ...(aiChat ? [aiChat] : [])].sort(
      (a, b) => new Date(b.last_timestamp).getTime() - new Date(a.last_timestamp).getTime(),
    );

    res.json(allChats);
  });

  app.post("/api/groups", (req, res) => {
    const creator = getAuthUser(req).username;
    const name = String(req.body?.name || "").trim();
    const requestedMembers = Array.isArray(req.body?.members) ? req.body.members : [];
    if (!name) return res.status(400).json({ error: "Nome do grupo obrigatório" });

    const existingUsers = new Set(allUsernames());
    const members = [
      ...new Set(
        [...requestedMembers, creator]
          .map((m: any) => String(m))
          .filter((m) => existingUsers.has(m)),
      ),
    ];

    const id = `group-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const avatar = `https://picsum.photos/seed/${encodeURIComponent(id)}/100/100`;
    const createdAt = nowIso();
    const inviteCode = randomInvite();

    try {
      const insertGroup = db.transaction(() => {
        db.prepare(
          "INSERT INTO chats (id, name, avatar, last_message, last_timestamp, type, invite_code) VALUES (?, ?, ?, ?, ?, 'group', ?)",
        ).run(id, name, avatar, "Grupo criado", createdAt, inviteCode);
        const insertMember = db.prepare(
          "INSERT OR IGNORE INTO chat_members (chat_id, username, is_admin) VALUES (?, ?, 0)",
        );
        members.forEach((m) => insertMember.run(id, m));
        // The creator administers the group.
        db.prepare("UPDATE chat_members SET is_admin = 1 WHERE chat_id = ? AND username = ?").run(
          id,
          creator,
        );
      });
      insertGroup();

      const newGroup = {
        id,
        name,
        avatar,
        type: "group",
        last_message: "Grupo criado",
        last_timestamp: createdAt,
        members,
        memberCount: members.length,
        isAdmin: true,
        unreadCount: 0,
      };

      sendToUsers(members, { type: "new_group", payload: newGroup });
      res.json({ success: true, group: newGroup });
    } catch (err) {
      console.error("Create group error:", err);
      res.status(500).json({ error: "Falha ao criar grupo" });
    }
  });

  /* --------------------------- Group management --------------------------- */

  const loadGroup = (chatId: string) =>
    db
      .prepare(
        "SELECT id, name, avatar, type, about, admins_only_send, invite_code FROM chats WHERE id = ?",
      )
      .get(chatId) as any;

  // Every group mutation answers with the same event so clients can refresh
  // their member list, counters and admin badges in one place. `extra` carries
  // users that no longer belong to the group but still need the update.
  const notifyGroup = (chatId: string, payload: any, extra: string[] = []) =>
    sendToUsers([...new Set([...getChatParticipants(chatId), ...extra])], payload);

  app.get("/api/groups/:id/members", (req, res) => {
    const username = getAuthUser(req).username;
    const chatId = req.params.id;

    if (!isGroup(chatId) || !isChatParticipant(chatId, username)) {
      return res.status(403).json({ error: "Acesso negado a este grupo" });
    }

    const group = loadGroup(chatId);
    // Grupos antigos podem não ter código: gera sob demanda, uma única vez.
    let inviteCode = group.invite_code as string | null;
    if (!inviteCode) {
      inviteCode = randomInvite();
      db.prepare("UPDATE chats SET invite_code = ? WHERE id = ?").run(inviteCode, chatId);
    }
    res.json({
      id: chatId,
      name: group.name,
      avatar: group.avatar,
      about: group.about || "",
      adminsOnlySend: !!group.admins_only_send,
      inviteCode,
      members: groupMembers(chatId),
      isAdmin: isAdminOf(chatId, username),
    });
  });

  app.post("/api/groups/:id/members", (req, res) => {
    const username = getAuthUser(req).username;
    const chatId = req.params.id;
    const target = String(req.body?.username || "").trim();

    if (!isGroup(chatId) || !isChatParticipant(chatId, username)) {
      return res.status(403).json({ error: "Acesso negado a este grupo" });
    }
    if (!isAdminOf(chatId, username)) {
      return res.status(403).json({ error: "Apenas administradores adicionam participantes" });
    }
    if (!target) return res.status(400).json({ error: "Participante obrigatório" });
    if (!db.prepare("SELECT 1 FROM users WHERE username = ?").get(target)) {
      return res.status(404).json({ error: "Usuário não encontrado" });
    }
    if (isChatParticipant(chatId, target)) {
      return res.status(409).json({ error: "Usuário já está no grupo" });
    }

    db.prepare("INSERT INTO chat_members (chat_id, username, is_admin) VALUES (?, ?, 0)").run(
      chatId,
      target,
    );

    const added = groupMembers(chatId).find((m) => m.username === target);
    const members = groupMembers(chatId);
    notifyGroup(chatId, {
      type: "group_updated",
      payload: { chatId, members, memberCount: members.length },
    });
    res.json({ success: true, member: added, members, memberCount: members.length });
  });

  app.delete("/api/groups/:id/members/:username", (req, res) => {
    const username = getAuthUser(req).username;
    const chatId = req.params.id;
    const target = req.params.username;

    if (!isGroup(chatId) || !isChatParticipant(chatId, username)) {
      return res.status(403).json({ error: "Acesso negado a este grupo" });
    }
    if (username !== target && !isAdminOf(chatId, username)) {
      return res.status(403).json({ error: "Apenas administradores removem participantes" });
    }
    if (!isChatParticipant(chatId, target)) {
      return res.status(404).json({ error: "Participante não encontrado" });
    }

    // Snapshot before the delete: removed members must receive the event too.
    const previous = getChatParticipants(chatId);
    db.prepare("DELETE FROM chat_members WHERE chat_id = ? AND username = ?").run(chatId, target);
    ensureGroupAdmin(chatId);

    const members = groupMembers(chatId);

    if (members.length === 0) {
      // Last member gone: the group disappears with its history.
      db.prepare(
        "DELETE FROM reactions WHERE message_id IN (SELECT id FROM messages WHERE chat_id = ?)",
      ).run(chatId);
      db.prepare(
        "DELETE FROM poll_votes WHERE message_id IN (SELECT id FROM messages WHERE chat_id = ?)",
      ).run(chatId);
      db.prepare(
        "DELETE FROM message_reads WHERE message_id IN (SELECT id FROM messages WHERE chat_id = ?)",
      ).run(chatId);
      db.prepare("DELETE FROM messages WHERE chat_id = ?").run(chatId);
      db.prepare("DELETE FROM chat_clears WHERE chat_id = ?").run(chatId);
      db.prepare("DELETE FROM chat_hidden WHERE chat_id = ?").run(chatId);
      db.prepare("DELETE FROM chats WHERE id = ?").run(chatId);
      sendToUsers(previous, { type: "group_deleted", payload: { chatId } });
      res.json({ success: true, deleted: true });
      return;
    }

    notifyGroup(
      chatId,
      { type: "group_updated", payload: { chatId, members, memberCount: members.length } },
      previous,
    );
    res.json({ success: true, members, memberCount: members.length });
  });

  app.post("/api/groups/:id/leave", (req, res) => {
    const username = getAuthUser(req).username;
    const chatId = req.params.id;

    if (!isGroup(chatId) || !isChatParticipant(chatId, username)) {
      return res.status(403).json({ error: "Acesso negado a este grupo" });
    }

    const previous = getChatParticipants(chatId);
    db.prepare("DELETE FROM chat_members WHERE chat_id = ? AND username = ?").run(chatId, username);
    ensureGroupAdmin(chatId);

    const members = groupMembers(chatId);

    if (members.length === 0) {
      db.prepare(
        "DELETE FROM reactions WHERE message_id IN (SELECT id FROM messages WHERE chat_id = ?)",
      ).run(chatId);
      db.prepare(
        "DELETE FROM poll_votes WHERE message_id IN (SELECT id FROM messages WHERE chat_id = ?)",
      ).run(chatId);
      db.prepare(
        "DELETE FROM message_reads WHERE message_id IN (SELECT id FROM messages WHERE chat_id = ?)",
      ).run(chatId);
      db.prepare("DELETE FROM messages WHERE chat_id = ?").run(chatId);
      db.prepare("DELETE FROM chat_clears WHERE chat_id = ?").run(chatId);
      db.prepare("DELETE FROM chat_hidden WHERE chat_id = ?").run(chatId);
      db.prepare("DELETE FROM chats WHERE id = ?").run(chatId);
      sendToUsers(previous, { type: "group_deleted", payload: { chatId } });
      res.json({ success: true, deleted: true });
      return;
    }

    notifyGroup(
      chatId,
      { type: "group_updated", payload: { chatId, members, memberCount: members.length } },
      previous,
    );
    res.json({ success: true, members, memberCount: members.length });
  });

  app.put("/api/groups/:id", (req, res) => {
    const username = getAuthUser(req).username;
    const chatId = req.params.id;
    const hasName = typeof req.body?.name === "string";
    const name = hasName ? (req.body.name as string).trim() : "";
    const about = typeof req.body?.about === "string" ? (req.body.about as string) : null;
    const avatar = typeof req.body?.avatar === "string" ? (req.body.avatar as string).trim() : null;
    const adminsOnlySend =
      typeof req.body?.adminsOnlySend === "boolean" ? (req.body.adminsOnlySend as boolean) : null;

    if (!isGroup(chatId) || !isChatParticipant(chatId, username)) {
      return res.status(403).json({ error: "Acesso negado a este grupo" });
    }
    if (!isAdminOf(chatId, username)) {
      return res.status(403).json({ error: "Apenas administradores editam o grupo" });
    }
    if (hasName && !name) return res.status(400).json({ error: "Nome obrigatório" });
    if (!hasName && about === null && avatar === null && adminsOnlySend === null) {
      return res.status(400).json({ error: "Nada para atualizar" });
    }
    if (about !== null && about.length > 500) {
      return res.status(400).json({ error: "Descrição muito longa (máx. 500)" });
    }
    // A foto vira <img src>: aceitar só http(s) ou arquivo servido por nós.
    if (avatar !== null && !/^(https?:\/\/|\/uploads\/)\S+$/i.test(avatar)) {
      return res.status(400).json({ error: "Foto inválida" });
    }

    const updates: string[] = [];
    const params: any[] = [];
    const payload: any = { chatId };
    if (hasName) {
      updates.push("name = ?");
      params.push(name.slice(0, 60));
      payload.name = name.slice(0, 60);
    }
    if (about !== null) {
      const value = about.slice(0, 500);
      updates.push("about = ?");
      params.push(value);
      payload.about = value;
    }
    if (avatar !== null) {
      const value = avatar.slice(0, 500);
      updates.push("avatar = ?");
      params.push(value);
      payload.avatar = value;
    }
    if (adminsOnlySend !== null) {
      updates.push("admins_only_send = ?");
      params.push(adminsOnlySend ? 1 : 0);
      payload.adminsOnlySend = adminsOnlySend;
    }
    params.push(chatId);
    db.prepare(`UPDATE chats SET ${updates.join(", ")} WHERE id = ?`).run(...params);

    notifyGroup(chatId, { type: "group_updated", payload });
    res.json({ success: true, ...payload });
  });

  app.post("/api/groups/:id/admin", (req, res) => {
    const username = getAuthUser(req).username;
    const chatId = req.params.id;
    const target = String(req.body?.username || "").trim();
    // `admin: true/false` promove/rebaixa sem tocar nos demais (múltiplos
    // admins). Sem a flag, mantém o comportamento antigo de transferência.
    const promote = typeof req.body?.admin === "boolean" ? (req.body.admin as boolean) : null;

    if (!isGroup(chatId) || !isChatParticipant(chatId, username)) {
      return res.status(403).json({ error: "Acesso negado a este grupo" });
    }
    if (!isAdminOf(chatId, username)) {
      return res.status(403).json({ error: "Apenas administradores gerenciam admins" });
    }
    if (!isChatParticipant(chatId, target)) {
      return res.status(404).json({ error: "Participante não encontrado" });
    }

    if (promote === true) {
      db.prepare("UPDATE chat_members SET is_admin = 1 WHERE chat_id = ? AND username = ?").run(
        chatId,
        target,
      );
    } else if (promote === false) {
      const row = db
        .prepare("SELECT is_admin FROM chat_members WHERE chat_id = ? AND username = ?")
        .get(chatId, target) as any;
      if (row?.is_admin) {
        const adminCount = (
          db
            .prepare(
              "SELECT COUNT(*) as count FROM chat_members WHERE chat_id = ? AND is_admin = 1",
            )
            .get(chatId) as any
        ).count;
        if (adminCount <= 1) {
          return res.status(400).json({ error: "O grupo precisa de pelo menos um administrador" });
        }
        db.prepare("UPDATE chat_members SET is_admin = 0 WHERE chat_id = ? AND username = ?").run(
          chatId,
          target,
        );
      }
    } else {
      const transfer = db.transaction(() => {
        db.prepare("UPDATE chat_members SET is_admin = 0 WHERE chat_id = ?").run(chatId);
        db.prepare("UPDATE chat_members SET is_admin = 1 WHERE chat_id = ? AND username = ?").run(
          chatId,
          target,
        );
      });
      transfer();
    }

    notifyGroup(chatId, {
      type: "group_updated",
      payload: { chatId, members: groupMembers(chatId) },
    });
    res.json({ success: true, admin: target });
  });

  // Entra num grupo pelo link de convite (/?join=<code>).
  app.post("/api/groups/join", (req, res) => {
    const username = getAuthUser(req).username;
    const code = String(req.body?.code || "").trim();
    if (!code) return res.status(400).json({ error: "Código do convite obrigatório" });

    const group = db
      .prepare("SELECT id FROM chats WHERE invite_code = ? AND type = 'group'")
      .get(code) as any;
    if (!group) return res.status(404).json({ error: "Convite inválido" });

    const chatId = group.id as string;
    if (isChatParticipant(chatId, username)) {
      return res.status(409).json({ error: "Você já está neste grupo", chatId });
    }

    db.prepare("INSERT INTO chat_members (chat_id, username, is_admin) VALUES (?, ?, 0)").run(
      chatId,
      username,
    );
    const members = groupMembers(chatId);
    notifyGroup(chatId, {
      type: "group_updated",
      payload: { chatId, members, memberCount: members.length },
    });
    res.json({ success: true, chatId, members, memberCount: members.length });
  });

  // Excluir o grupo para todos os participantes (só administrador).
  app.post("/api/groups/:id/delete", (req, res) => {
    const username = getAuthUser(req).username;
    const chatId = req.params.id;

    if (!isGroup(chatId) || !isChatParticipant(chatId, username)) {
      return res.status(403).json({ error: "Acesso negado a este grupo" });
    }
    if (!isAdminOf(chatId, username)) {
      return res.status(403).json({ error: "Apenas administradores excluem o grupo" });
    }

    const previous = getChatParticipants(chatId);
    const removeGroup = db.transaction(() => {
      db.prepare(
        "DELETE FROM reactions WHERE message_id IN (SELECT id FROM messages WHERE chat_id = ?)",
      ).run(chatId);
      db.prepare(
        "DELETE FROM poll_votes WHERE message_id IN (SELECT id FROM messages WHERE chat_id = ?)",
      ).run(chatId);
      db.prepare(
        "DELETE FROM message_reads WHERE message_id IN (SELECT id FROM messages WHERE chat_id = ?)",
      ).run(chatId);
      db.prepare("DELETE FROM messages WHERE chat_id = ?").run(chatId);
      db.prepare("DELETE FROM chat_clears WHERE chat_id = ?").run(chatId);
      db.prepare("DELETE FROM chat_hidden WHERE chat_id = ?").run(chatId);
      db.prepare("DELETE FROM chat_members WHERE chat_id = ?").run(chatId);
      db.prepare("DELETE FROM chats WHERE id = ?").run(chatId);
    });
    removeGroup();
    sendToUsers(previous, { type: "group_deleted", payload: { chatId } });
    res.json({ success: true, deleted: true });
  });

  // Broadcast: envia a mesma mensagem para várias conversas de uma vez.
  app.post("/api/broadcast", (req, res) => {
    const sender = getAuthUser(req).username;
    const requested: unknown[] = Array.isArray(req.body?.chats) ? req.body.chats : [];
    const chatIds: string[] = [...new Set(requested.map((c) => String(c)))].slice(0, 20);
    const content = String(req.body?.content || "")
      .trim()
      .slice(0, 4000);

    if (!content) return res.status(400).json({ error: "Mensagem obrigatória" });
    if (chatIds.length === 0) {
      return res.status(400).json({ error: "Selecione ao menos uma conversa" });
    }

    const timestamp = nowIso();
    const sent: string[] = [];
    for (const chatId of chatIds) {
      if (!isChatParticipant(chatId, sender)) continue;
      const meta = db
        .prepare("SELECT type, admins_only_send FROM chats WHERE id = ?")
        .get(chatId) as any;
      if (meta?.type === "group" && meta.admins_only_send && !isAdminOf(chatId, sender)) continue;

      const info = db
        .prepare(
          "INSERT INTO messages (sender, content, chat_id, type, timestamp, status) VALUES (?, ?, ?, 'text', ?, 'sent')",
        )
        .run(sender, content, chatId, timestamp);
      db.prepare("UPDATE chats SET last_message = ?, last_timestamp = ? WHERE id = ?").run(
        content.slice(0, 60),
        timestamp,
        chatId,
      );
      db.prepare("DELETE FROM chat_hidden WHERE chat_id = ?").run(chatId);
      sendToUsers(getChatParticipants(chatId), {
        type: "chat_message",
        payload: {
          id: info.lastInsertRowid,
          sender,
          content,
          chatId,
          type: "text",
          mediaUrl: null,
          timestamp,
          status: "sent",
          isDeleted: false,
        },
      });
      sent.push(chatId);
    }

    res.json({ success: true, sent: sent.length, chats: sent });
  });

  /** Linhas cruas do SELECT de mensagens → payload do client (com reações e enquetes). */
  const mapMessageRows = (raw: any[], username: string) => {
    const mappedMessages: any[] = raw.map((m) => ({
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
      pinned: !!m.pinned,
      editedAt: m.editedAt || undefined,
      forwardedFrom: m.forwardedFrom || undefined,
      expiresAt: m.expiresAt || undefined,
      replyTo: m.replyToId
        ? {
            id: m.replyToId,
            sender: m.replyToSender,
            content: m.replyToContent,
            type: m.replyToType,
            thumbnailUrl: m.replyToThumbnail,
          }
        : undefined,
    }));

    const messageIds = mappedMessages.map((m) => m.id);
    if (messageIds.length > 0) {
      const placeholders = messageIds.map(() => "?").join(",");
      const reactions = db
        .prepare(
          `SELECT message_id, user_id as user, emoji FROM reactions WHERE message_id IN (${placeholders})`,
        )
        .all(...messageIds) as any[];
      const reactionsMap = new Map<number, any[]>();
      reactions.forEach((r) => {
        if (!reactionsMap.has(r.message_id)) reactionsMap.set(r.message_id, []);
        reactionsMap.get(r.message_id)!.push({ user: r.user, emoji: r.emoji });
      });
      mappedMessages.forEach((m) => {
        m.reactions = reactionsMap.get(m.id) || [];
      });

      // Enquetes: total de votos por opção + voto do próprio usuário.
      const pollIds = mappedMessages.filter((m) => m.type === "poll").map((m) => m.id);
      if (pollIds.length > 0) {
        const pollPh = pollIds.map(() => "?").join(",");
        const voteRows = db
          .prepare(
            `SELECT message_id, choice, COUNT(*) as count FROM poll_votes
             WHERE message_id IN (${pollPh}) GROUP BY message_id, choice`,
          )
          .all(...pollIds) as any[];
        const mine = db
          .prepare(
            `SELECT message_id, choice FROM poll_votes
             WHERE username = ? AND message_id IN (${pollPh})`,
          )
          .all(username, ...pollIds) as any[];
        const votesMap = new Map<number, { choice: number; count: number }[]>();
        voteRows.forEach((r) => {
          if (!votesMap.has(r.message_id)) votesMap.set(r.message_id, []);
          votesMap.get(r.message_id)!.push({ choice: r.choice, count: r.count });
        });
        const mineMap = new Map<number, number>(mine.map((r) => [r.message_id, r.choice]));
        mappedMessages.forEach((m) => {
          if (m.type !== "poll") return;
          m.votes = votesMap.get(m.id) || [];
          m.myVote = mineMap.has(m.id) ? mineMap.get(m.id) : undefined;
        });
      }
    } else {
      mappedMessages.forEach((m) => {
        m.reactions = [];
      });
    }
    return mappedMessages;
  };

  app.get("/api/messages/:chatId", (req, res) => {
    const username = getAuthUser(req).username;
    const chatId = req.params.chatId;

    if (!isChatParticipant(chatId, username)) {
      return res.status(403).json({ error: "Acesso negado a esta conversa" });
    }

    // Fase 8: paginação — última página por padrão; `?before=<id>` traz as
    // anteriores (mais antigas) e `hasMore` diz se há mais acima.
    const limit = Math.min(Math.max(Number(req.query.limit) || 50, 1), 200);
    const before = Number(req.query.before) || 0;

    const rows = db
      .prepare(
        `
        SELECT
          m.id, m.sender, m.content,
          strftime('%Y-%m-%dT%H:%M:%SZ', m.timestamp) as timestamp,
          m.chat_id as chatId, m.type, m.media_url as mediaUrl, m.thumbnail_url as thumbnailUrl,
          m.status,
          strftime('%Y-%m-%dT%H:%M:%SZ', m.read_timestamp) as readTimestamp,
          m.is_deleted as isDeleted,
          m.pinned,
          strftime('%Y-%m-%dT%H:%M:%SZ', m.edited_at) as editedAt,
          m.forwarded_from as forwardedFrom,
          m.expires_at as expiresAt,
          r.id as replyToId, r.sender as replyToSender, r.content as replyToContent, r.type as replyToType,
          r.thumbnail_url as replyToThumbnail
        FROM messages m
        LEFT JOIN messages r ON m.reply_to_id = r.id
        LEFT JOIN chat_clears cc ON cc.chat_id = m.chat_id AND cc.username = ?
        WHERE m.chat_id = ?
          AND (cc.cleared_at IS NULL OR strftime('%Y-%m-%dT%H:%M:%SZ', m.timestamp) > cc.cleared_at)
          AND (m.expires_at IS NULL OR m.expires_at > ?)
          AND (? = 0 OR m.id < ?)
        ORDER BY m.id DESC
        LIMIT ?
      `,
      )
      .all(username, chatId, nowIso(), before, before, limit + 1) as any[];

    const hasMore = rows.length > limit;
    const messages = (hasMore ? rows.slice(0, limit) : rows).reverse();
    const mappedMessages = mapMessageRows(messages, username);

    res.json({ messages: mappedMessages, hasMore });
  });

  // Fase 8 — busca server-side (FTS5): termos viram frases literais para o
  // MATCH não interpretar caracteres especiais; mesmos filtros do histórico.
  app.get("/api/messages/:chatId/search", (req, res) => {
    const username = getAuthUser(req).username;
    const chatId = req.params.chatId;
    if (!isChatParticipant(chatId, username)) {
      return res.status(403).json({ error: "Acesso negado a esta conversa" });
    }
    const q = String(req.query.q || "").trim();
    const limit = Math.min(Math.max(Number(req.query.limit) || 50, 1), 200);
    if (!q) return res.json({ messages: [] });

    const ftsQuery = q
      .split(/\s+/)
      .map((t) => `"${t.replace(/"/g, '""')}"`)
      .join(" ");

    let rows: any[];
    try {
      rows = db
        .prepare(
          `
          SELECT
            m.id, m.sender, m.content,
            strftime('%Y-%m-%dT%H:%M:%SZ', m.timestamp) as timestamp,
            m.chat_id as chatId, m.type, m.media_url as mediaUrl, m.thumbnail_url as thumbnailUrl,
            m.status,
            strftime('%Y-%m-%dT%H:%M:%SZ', m.read_timestamp) as readTimestamp,
            m.is_deleted as isDeleted,
            m.pinned,
            strftime('%Y-%m-%dT%H:%M:%SZ', m.edited_at) as editedAt,
            m.forwarded_from as forwardedFrom,
            m.expires_at as expiresAt,
            r.id as replyToId, r.sender as replyToSender, r.content as replyToContent, r.type as replyToType,
            r.thumbnail_url as replyToThumbnail
          FROM messages_fts
          JOIN messages m ON m.id = messages_fts.rowid
          LEFT JOIN messages r ON m.reply_to_id = r.id
          LEFT JOIN chat_clears cc ON cc.chat_id = m.chat_id AND cc.username = ?
          WHERE messages_fts MATCH ?
            AND m.chat_id = ?
            AND (cc.cleared_at IS NULL OR strftime('%Y-%m-%dT%H:%M:%SZ', m.timestamp) > cc.cleared_at)
            AND (m.expires_at IS NULL OR m.expires_at > ?)
          ORDER BY m.id DESC
          LIMIT ?
        `,
        )
        .all(username, ftsQuery, chatId, nowIso(), limit) as any[];
    } catch {
      // Sintaxe inválida do MATCH: vazio em vez de 500.
      return res.json({ messages: [] });
    }
    res.json({ messages: mapMessageRows(rows.reverse(), username) });
  });

  /* --------------------------------- Admin -------------------------------- */

  // Quem sou eu (o front usa para descobrir o papel e recarregar o perfil).
  app.get("/api/me", (req, res) => {
    const user = getAuthUser(req);
    res.json({
      id: user.id,
      username: user.username,
      avatar: user.avatar,
      cover: user.cover || null,
      bio: user.bio || "",
      dob: user.dob || null,
      phone: user.phone || null,
      role: user.role || "user",
      isOnline: !!user.is_online,
      lastSeen: user.last_seen || null,
      hideLastSeen: !!user.hide_last_seen,
      hideOnline: !!user.hide_online,
      preferences: parsePreferences(user.preferences),
      twoFactorEnabled: !!user.totp_enabled,
      recoveryCodesRemaining: user.totp_enabled ? countRecoveryCodes(user.username) : 0,
    });
  });

  // Preferências visuais (tema/acento/fonte/densidade/idioma). Ficam na conta
  // para acompanhar o usuário entre navegador e app; validados por whitelist.
  app.put("/api/user/preferences", (req, res) => {
    const authUser = getAuthUser(req);
    if (!req.body || typeof req.body !== "object" || Array.isArray(req.body)) {
      return res.status(400).json({ error: "Preferências inválidas" });
    }
    const next = sanitizePreferences(req.body);
    if (!Object.keys(next).length) {
      return res.status(400).json({ error: "Preferências inválidas" });
    }
    db.prepare("UPDATE users SET preferences = ? WHERE username = ?").run(
      JSON.stringify(next),
      authUser.username,
    );
    res.json({ success: true, preferences: next });
  });

  app.get("/api/admin/stats", requireAdmin, (_req, res) => {
    const count = (sql: string) => (db.prepare(sql).get() as any).count as number;
    let uploadCount = 0;
    let uploadBytes = 0;
    try {
      for (const name of fs.readdirSync(uploadDir)) {
        const st = fs.statSync(path.join(uploadDir, name));
        if (st.isFile()) {
          uploadCount += 1;
          uploadBytes += st.size;
        }
      }
    } catch {}
    res.json({
      users: count("SELECT COUNT(*) count FROM users"),
      online: count("SELECT COUNT(*) count FROM users WHERE is_online = 1"),
      banned: count("SELECT COUNT(*) count FROM users WHERE banned = 1"),
      admins: count("SELECT COUNT(*) count FROM users WHERE role = 'admin'"),
      groups: count("SELECT COUNT(*) count FROM chats"),
      messages: count("SELECT COUNT(*) count FROM messages WHERE is_deleted = 0"),
      deletedMessages: count("SELECT COUNT(*) count FROM messages WHERE is_deleted = 1"),
      activeStatuses: count("SELECT COUNT(*) count FROM statuses"),
      uploadCount,
      uploadBytes,
    });
  });

  // Fase 18: saúde operacional (só admin). Contadores zera no restart.
  app.get("/api/admin/health", requireAdmin, (_req, res) => {
    const count = (sql: string) => (db.prepare(sql).get() as any).count as number;
    let dbSize = 0;
    let walSize = 0;
    try {
      dbSize = fs.statSync(path.join(__dirname, "chat.db")).size;
    } catch {}
    try {
      walSize = fs.statSync(path.join(__dirname, "chat.db-wal")).size;
    } catch {}

    let backupCount = 0;
    let lastBackup: string | null = null;
    try {
      const names = fs
        .readdirSync(path.join(__dirname, "backups"))
        .filter((f) => /^chat-.*\.db$/.test(f))
        .sort();
      backupCount = names.length;
      lastBackup = names.length ? names[names.length - 1] : null;
    } catch {}

    const memory = process.memoryUsage();
    const apk = apkStat();
    res.json({
      ok: true,
      startedAt: new Date(metrics.startedAt).toISOString(),
      uptimeSeconds: Math.round(process.uptime()),
      version: APK_VERSION,
      node: process.version,
      memory: { rss: memory.rss, heapUsed: memory.heapUsed, heapTotal: memory.heapTotal },
      ws: {
        clients: clientMap.size,
        connections: metrics.wsConnections,
        messagesIn: metrics.wsMessagesIn,
        messagesOut: metrics.wsMessagesOut,
      },
      broadcast: {
        count: metrics.broadcastCount,
        avgMs: metrics.broadcastCount
          ? Math.round((metrics.broadcastMsSum / metrics.broadcastCount) * 10) / 10
          : 0,
        maxMs: metrics.broadcastMsMax,
      },
      http: {
        requests: metrics.httpRequests,
        errors: metrics.httpErrors,
        rateLimited: metrics.rateLimited,
      },
      db: {
        size: dbSize,
        walSize,
        users: count("SELECT COUNT(*) count FROM users"),
        messages: count("SELECT COUNT(*) count FROM messages WHERE is_deleted = 0"),
        chats: count("SELECT COUNT(*) count FROM chats"),
      },
      backups: { count: backupCount, last: lastBackup },
      apk: {
        version: APK_VERSION,
        available: !!apk,
        size: apk ? apk.size : 0,
        updatedAt: apk ? apk.mtime : null,
      },
    });
  });

  app.get("/api/admin/users", requireAdmin, (_req, res) => {
    const rows = db
      .prepare(
        `
        SELECT u.username, u.avatar, u.role, u.banned, u.is_online, u.last_seen, u.bio,
               (SELECT COUNT(*) FROM messages m
                 WHERE m.sender = u.username AND m.is_deleted = 0) AS message_count
        FROM users u
        ORDER BY CASE WHEN u.role = 'admin' THEN 0 ELSE 1 END, u.username COLLATE NOCASE
      `,
      )
      .all() as any[];
    res.json(
      rows.map((u) => ({
        username: u.username,
        avatar: u.avatar,
        role: u.role || "user",
        banned: !!u.banned,
        isOnline: !!u.is_online,
        lastSeen: u.last_seen || null,
        bio: u.bio || "",
        messageCount: u.message_count || 0,
      })),
    );
  });

  app.post("/api/admin/users/:username/role", requireAdmin, (req, res) => {
    const target = String(req.params.username || "");
    const me = getAuthUser(req).username;
    const makeAdmin = !!req.body?.admin;
    const existing = db.prepare("SELECT 1 FROM users WHERE username = ?").get(target);
    if (!existing) return res.status(404).json({ error: "Usuário não encontrado" });
    if (target === me && !makeAdmin) {
      return res
        .status(400)
        .json({ error: "Você não pode remover seu próprio acesso administrativo" });
    }
    db.prepare("UPDATE users SET role = ? WHERE username = ?").run(
      makeAdmin ? "admin" : "user",
      target,
    );
    audit(me, makeAdmin ? "admin_promote" : "admin_demote", {
      target,
      ip: clientIp(req),
    });
    res.json({ success: true, role: makeAdmin ? "admin" : "user" });
  });

  app.post("/api/admin/users/:username/ban", requireAdmin, (req, res) => {
    const target = String(req.params.username || "");
    const me = getAuthUser(req).username;
    const banned = !!req.body?.banned;
    const existing = db.prepare("SELECT 1 FROM users WHERE username = ?").get(target);
    if (!existing) return res.status(404).json({ error: "Usuário não encontrado" });
    if (target === me) return res.status(400).json({ error: "Você não pode banir a si mesmo" });

    const lastSeen = nowIso();
    db.prepare("UPDATE users SET banned = ?, is_online = 0, last_seen = ? WHERE username = ?").run(
      banned ? 1 : 0,
      lastSeen,
      target,
    );
    // Derruba os sockets ativos: o handler de close reemite a presença offline.
    for (const [sock, name] of clientMap.entries()) {
      if (name === target) sock.terminate();
    }
    if (banned) {
      // Emite a presença já com is_online=0/last_seen atual e marca para o
      // handler de close não duplicar o evento.
      wasBanned.add(target);
      broadcastPresence(target);
    }
    audit(me, banned ? "user_ban" : "user_unban", { target, ip: clientIp(req) });
    res.json({ success: true, banned });
  });

  app.post("/api/admin/users/:username/password", requireAdmin, (req, res) => {
    const target = String(req.params.username || "");
    const password = String(req.body?.password || "");
    if (password.length < 4) {
      return res.status(400).json({ error: "A senha deve ter pelo menos 4 caracteres" });
    }
    const existing = db.prepare("SELECT 1 FROM users WHERE username = ?").get(target);
    if (!existing) return res.status(404).json({ error: "Usuário não encontrado" });
    db.prepare("UPDATE users SET password = ? WHERE username = ?").run(
      bcrypt.hashSync(password, 10),
      target,
    );
    audit(getAuthUser(req).username, "admin_password_reset", {
      target,
      ip: clientIp(req),
    });
    res.json({ success: true });
  });

  // Exclusão definitiva de conta (LGPD/administração). Diferente do ban, que
  // só bloqueia o login: aqui some tudo — mensagens, grupos, DMs, contatos,
  // sessões, códigos de recuperação, status e chamadas. Admins precisam ser
  // rebaixados antes (evita apagar o último admin por engano).
  app.delete("/api/admin/users/:username", requireAdmin, (req, res) => {
    const target = String(req.params.username || "");
    const me = getAuthUser(req).username;
    const row = db.prepare("SELECT username, role FROM users WHERE username = ?").get(target) as
      { username: string; role: string } | undefined;
    if (!row) return res.status(404).json({ error: "Usuário não encontrado" });
    if (target === me) {
      return res.status(400).json({ error: "Você não pode excluir a própria conta" });
    }
    if (row.role === "admin") {
      return res.status(400).json({ error: "Rebaixe o administrador antes de excluí-lo" });
    }

    const affectedChats = new Set<string>();
    const updatedGroups: { chatId: string; previous: string[]; members: any[] }[] = [];
    const deletedGroups: { chatId: string; previous: string[] }[] = [];

    const purgeChatRows = (chatId: string) => {
      db.prepare(
        "DELETE FROM reactions WHERE message_id IN (SELECT id FROM messages WHERE chat_id = ?)",
      ).run(chatId);
      db.prepare(
        "DELETE FROM poll_votes WHERE message_id IN (SELECT id FROM messages WHERE chat_id = ?)",
      ).run(chatId);
      db.prepare(
        "DELETE FROM message_reads WHERE message_id IN (SELECT id FROM messages WHERE chat_id = ?)",
      ).run(chatId);
      db.prepare("DELETE FROM messages WHERE chat_id = ?").run(chatId);
      db.prepare("DELETE FROM chat_clears WHERE chat_id = ?").run(chatId);
      db.prepare("DELETE FROM chat_hidden WHERE chat_id = ?").run(chatId);
      db.prepare("DELETE FROM chats WHERE id = ?").run(chatId);
    };

    db.transaction(() => {
      // Grupos: sai de todos (redistribui admin se era o único); grupos que
      // ficarem vazios desaparecem com o histórico.
      const groups = db
        .prepare("SELECT chat_id FROM chat_members WHERE username = ?")
        .all(target) as any[];
      for (const { chat_id } of groups) {
        const previous = getChatParticipants(chat_id);
        db.prepare("DELETE FROM chat_members WHERE chat_id = ? AND username = ?").run(
          chat_id,
          target,
        );
        ensureGroupAdmin(chat_id);
        const members = groupMembers(chat_id);
        if (members.length === 0) {
          purgeChatRows(chat_id);
          deletedGroups.push({ chatId: chat_id, previous });
        } else {
          updatedGroups.push({ chatId: chat_id, previous, members });
        }
        affectedChats.add(chat_id);
      }

      // Conversas diretas com o usuário somem dos dois lados.
      for (const chatId of chatIdsFor(target)) {
        if (isGroup(chatId)) continue;
        purgeChatRows(chatId);
        affectedChats.add(chatId);
      }

      // Mensagens enviadas por ele em qualquer conversa.
      const sentIn = db
        .prepare("SELECT DISTINCT chat_id FROM messages WHERE sender = ?")
        .all(target) as any[];
      for (const { chat_id } of sentIn) affectedChats.add(chat_id);
      db.prepare(
        "DELETE FROM reactions WHERE message_id IN (SELECT id FROM messages WHERE sender = ?)",
      ).run(target);
      db.prepare(
        "DELETE FROM poll_votes WHERE message_id IN (SELECT id FROM messages WHERE sender = ?)",
      ).run(target);
      db.prepare(
        "DELETE FROM message_reads WHERE message_id IN (SELECT id FROM messages WHERE sender = ?)",
      ).run(target);
      db.prepare("DELETE FROM messages WHERE sender = ?").run(target);

      // Referências e dados pessoais.
      db.prepare("DELETE FROM reactions WHERE user_id = ?").run(target);
      db.prepare("DELETE FROM poll_votes WHERE username = ?").run(target);
      db.prepare("DELETE FROM message_reads WHERE username = ?").run(target);
      db.prepare("DELETE FROM contacts WHERE owner = ? OR contact_username = ?").run(
        target,
        target,
      );
      db.prepare("DELETE FROM chat_clears WHERE username = ?").run(target);
      db.prepare("DELETE FROM chat_hidden WHERE username = ?").run(target);
      db.prepare("DELETE FROM calls WHERE caller = ? OR callee = ?").run(target, target);
      db.prepare("DELETE FROM sessions WHERE username = ?").run(target);
      db.prepare("DELETE FROM recovery_codes WHERE username = ?").run(target);
      db.prepare("DELETE FROM quick_replies WHERE username = ?").run(target);
      db.prepare(
        `DELETE FROM status_views WHERE viewer = ?
         OR status_id IN (SELECT id FROM statuses WHERE username = ?)`,
      ).run(target, target);
      db.prepare("DELETE FROM statuses WHERE username = ?").run(target);
      db.prepare("DELETE FROM chat_members WHERE username = ?").run(target);
      db.prepare("DELETE FROM users WHERE username = ?").run(target);

      // Preview das conversas que perderam a última mensagem.
      for (const chatId of affectedChats) {
        const last = db
          .prepare(
            `SELECT content, type, is_deleted FROM messages
             WHERE chat_id = ? AND (expires_at IS NULL OR expires_at > ?)
             ORDER BY datetime(timestamp) DESC, id DESC LIMIT 1`,
          )
          .get(chatId, nowIso()) as any;
        db.prepare("UPDATE chats SET last_message = ? WHERE id = ?").run(
          last ? messagePreview(last) : "",
          chatId,
        );
      }
    })();

    // Derruba sockets ativos antes de avisar os clientes.
    for (const [sock, name] of clientMap.entries()) {
      if (name === target) sock.terminate();
    }
    for (const g of updatedGroups) {
      notifyGroup(
        g.chatId,
        {
          type: "group_updated",
          payload: { chatId: g.chatId, members: g.members, memberCount: g.members.length },
        },
        g.previous,
      );
    }
    for (const g of deletedGroups) {
      sendToUsers(g.previous, { type: "group_deleted", payload: { chatId: g.chatId } });
    }
    broadcastAll({
      type: "user_deleted",
      payload: { username: target, chatIds: [...affectedChats] },
    });
    audit(me, "user_delete", { target, ip: clientIp(req) });
    res.json({ success: true, deleted: target });
  });

  app.get("/api/admin/messages", requireAdmin, (_req, res) => {
    const rows = db
      .prepare(
        `
        SELECT m.id, m.sender, m.chat_id, m.content, m.type, m.media_url, m.timestamp,
               CASE WHEN m.chat_id LIKE 'dm-%' THEN m.chat_id ELSE COALESCE(c.name, m.chat_id) END AS chat_name
        FROM messages m
        LEFT JOIN chats c ON c.id = m.chat_id
        WHERE m.is_deleted = 0
        ORDER BY m.id DESC
        LIMIT 50
      `,
      )
      .all() as any[];
    res.json(
      rows.map((m) => ({
        id: m.id,
        sender: m.sender,
        chatId: m.chat_id,
        chatName: m.chat_name,
        content: m.content,
        type: m.type,
        mediaUrl: m.media_url,
        timestamp: m.timestamp,
      })),
    );
  });

  app.delete("/api/admin/messages/:id", requireAdmin, (req, res) => {
    const id = Number(req.params.id);
    const msg = db.prepare("SELECT id, chat_id FROM messages WHERE id = ?").get(id) as any;
    if (!msg) return res.status(404).json({ error: "Mensagem não encontrada" });
    db.prepare("UPDATE messages SET is_deleted = 1, content = '' WHERE id = ?").run(id);
    db.prepare("DELETE FROM reactions WHERE message_id = ?").run(id);
    db.prepare("DELETE FROM poll_votes WHERE message_id = ?").run(id);
    db.prepare("DELETE FROM message_reads WHERE message_id = ?").run(id);
    // Se era a última visível, o preview da lista muda junto (mesmo fluxo do
    // delete manual via WebSocket).
    const last = db
      .prepare(
        `SELECT content, type, is_deleted FROM messages
         WHERE chat_id = ? AND (expires_at IS NULL OR expires_at > ?)
         ORDER BY datetime(timestamp) DESC, id DESC LIMIT 1`,
      )
      .get(msg.chat_id, nowIso()) as any;
    const lastMessage = last ? messagePreview(last) : "";
    db.prepare("UPDATE chats SET last_message = ? WHERE id = ?").run(lastMessage, msg.chat_id);
    sendToUsers(getChatParticipants(msg.chat_id), {
      type: "delete_message",
      payload: { messageId: id, chatId: msg.chat_id, lastMessage },
    });
    audit(getAuthUser(req).username, "admin_message_delete", {
      target: `#${id}`,
      detail: msg.chat_id,
      ip: clientIp(req),
    });
    res.json({ success: true });
  });

  /* --------------------------- Fase 10: auditoria ------------------------ */

  app.get("/api/audit", requireAdmin, (req, res) => {
    const limit = Math.min(Math.max(Number(req.query.limit) || 50, 1), 100);
    const before = Number(req.query.before) || 0;
    const rows = db
      .prepare(
        `SELECT id, actor, action, target, detail, ip, created_at
         FROM audit_log
         WHERE (? = 0 OR id < ?)
         ORDER BY id DESC
         LIMIT ?`,
      )
      .all(before, before, limit) as any[];
    res.json(
      rows.map((r) => ({
        id: r.id,
        actor: r.actor,
        action: r.action,
        target: r.target,
        detail: r.detail,
        ip: r.ip,
        createdAt: r.created_at,
      })),
    );
  });

  /* --------------------------- Fase 10: backups -------------------------- */

  const backupDir = path.join(__dirname, "backups");
  const BACKUP_NAME = /^chat-\d{4}-\d{2}-\d{2}-\d{2}-\d{2}-\d{2}\.db$/;

  app.post("/api/backup", requireAdmin, async (req, res) => {
    try {
      if (!fs.existsSync(backupDir)) fs.mkdirSync(backupDir, { recursive: true });
      const name = `chat-${nowIso().replace(/[:T]/g, "-").slice(0, 19)}.db`;
      // db.backup() faz cópia consistente mesmo com WAL ativo.
      await db.backup(path.join(backupDir, name));
      // Mantém só os 7 backups mais recentes.
      const files = fs
        .readdirSync(backupDir)
        .filter((f) => BACKUP_NAME.test(f))
        .sort();
      while (files.length > 7) {
        const old = files.shift();
        if (old) fs.unlinkSync(path.join(backupDir, old));
      }
      audit(getAuthUser(req).username, "backup_create", {
        target: name,
        ip: clientIp(req),
      });
      res.json({ success: true, name });
    } catch (err) {
      console.error("Backup error:", err);
      res.status(500).json({ error: "Não foi possível gerar o backup" });
    }
  });

  app.get("/api/backups", requireAdmin, (_req, res) => {
    if (!fs.existsSync(backupDir)) return res.json([]);
    const rows = fs
      .readdirSync(backupDir)
      .filter((f) => BACKUP_NAME.test(f))
      .map((f) => {
        const st = fs.statSync(path.join(backupDir, f));
        return { name: f, size: st.size, createdAt: st.mtime.toISOString() };
      })
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    res.json(rows);
  });

  app.get("/api/backups/:name", requireAdmin, (req, res) => {
    const name = String(req.params.name || "");
    if (!BACKUP_NAME.test(name)) return res.status(400).json({ error: "Nome inválido" });
    const file = path.join(backupDir, name);
    if (!fs.existsSync(file)) return res.status(404).json({ error: "Backup não encontrado" });
    audit(getAuthUser(req).username, "backup_download", {
      target: name,
      ip: clientIp(req),
    });
    res.download(file, name);
  });

  /* ------------------------------ WebSocket ------------------------------- */

  wss.on("connection", (ws) => {
    metrics.wsConnections += 1;
    // Marca vivo no handshake; o heartbeat global cai o socket se o ping não
    // for respondido (rede morta sem fechamento limpo).
    (ws as any).isAlive = true;
    ws.on("pong", () => {
      (ws as any).isAlive = true;
    });
    ws.on("error", (err) => {
      console.error("WebSocket error:", err);
    });

    ws.on("message", (data) => {
      metrics.wsMessagesIn += 1;
      try {
        const message = JSON.parse(data.toString());
        const sender = clientMap.get(ws);

        if (message.type === "user_online") {
          const token = String(message.payload?.token || "");
          let username = "";
          let sid: string | undefined;
          try {
            const payload = jwt.verify(token, JWT_SECRET) as any;
            username = String(payload?.username || "");
            sid = typeof payload?.sid === "string" ? payload.sid : undefined;
          } catch {
            ws.send(JSON.stringify({ type: "auth_error", payload: { error: "Sessão inválida" } }));
            return;
          }

          // Fase 10: sessão revogada não mantém socket aberto.
          if (isSessionRevoked(sid)) {
            ws.send(JSON.stringify({ type: "auth_error", payload: { error: "Sessão encerrada" } }));
            return;
          }
          (ws as any).sid = sid;

          const account = db
            .prepare("SELECT banned FROM users WHERE username = ?")
            .get(username) as any;
          if (!username || !account) {
            ws.send(JSON.stringify({ type: "auth_error", payload: { error: "Sessão inválida" } }));
            return;
          }
          if (account.banned) {
            ws.send(JSON.stringify({ type: "auth_error", payload: { error: "Conta suspensa" } }));
            return;
          }

          if (clientMap.get(ws) === username) return;

          const wasOnline = [...clientMap.values()].includes(username);
          clientMap.set(ws, username);

          if (!wasOnline) {
            db.prepare("UPDATE users SET is_online = 1 WHERE username = ?").run(username);

            // Mark pending messages as delivered for this user.
            const chatIds = chatIdsFor(username);
            if (chatIds.length) {
              const placeholders = chatIds.map(() => "?").join(",");
              const pending = db
                .prepare(
                  `SELECT DISTINCT chat_id FROM messages WHERE chat_id IN (${placeholders}) AND status = 'sent' AND sender != ?`,
                )
                .all(...chatIds, username) as any[];

              db.prepare(
                `UPDATE messages SET status = 'delivered' WHERE chat_id IN (${placeholders}) AND status = 'sent' AND sender != ?`,
              ).run(...chatIds, username);

              pending.forEach((row) => {
                sendToUsers(getChatParticipants(row.chat_id), {
                  type: "messages_delivered",
                  payload: { chatId: row.chat_id, userId: username },
                });
              });
            }

            // Presença mascarada pelas preferências de privacidade do usuário.
            broadcastPresence(username);
          }

          return;
        }

        if (!sender) return;

        if (message.type === "chat_message") {
          // Fase 18: latência do caminho receber → persistir → fan-out.
          const receivedAt = Date.now();
          const payload = message.payload || {};
          const chatId = String(payload.chatId || "");
          if (!chatId || !isChatParticipant(chatId, sender)) return;

          // "Só admins enviam": grupo travado para membros comuns.
          const chatMeta = db
            .prepare("SELECT type, admins_only_send FROM chats WHERE id = ?")
            .get(chatId) as any;
          if (
            chatMeta?.type === "group" &&
            chatMeta.admins_only_send &&
            !isAdminOf(chatId, sender)
          ) {
            return;
          }

          const allowedTypes = ["text", "image", "audio", "location", "video", "poll", "file"];
          const type = allowedTypes.includes(payload.type) ? payload.type : "text";
          let content = typeof payload.content === "string" ? payload.content.slice(0, 5000) : "";
          const mediaUrl =
            typeof payload.mediaUrl === "string" ? payload.mediaUrl.slice(0, 2000) : null;
          if (type === "text" && !content.trim()) return;
          if (type === "location" && !content.trim() && !mediaUrl) return;
          if (type !== "text" && type !== "location" && type !== "poll" && !mediaUrl) return;
          // Documento (Fase 9): content é o nome do arquivo exibido no balão.
          // O nome vem do cliente — sem separadores de caminho, aspas ou controle.
          if (type === "file") {
            content = content
              .replace(/[\\"/\x00-\x1f]/g, "_")
              .trim()
              .slice(0, 200);
            if (!content) content = "arquivo";
          }
          // Localização vira <a href> no cliente: aceitar apenas http(s) para
          // bloquear javascript:/data: e outros esquemas perigosos.
          if (
            type === "location" &&
            content.trim() &&
            !/^https?:\/\/[^\s<>"']+$/i.test(content.trim())
          ) {
            return;
          }
          // Enquete: content é JSON {q, opts:[...]}. Recusar se malformada ou
          // fora dos limites (2-6 opções, textos curtos).
          if (type === "poll") {
            try {
              const poll = JSON.parse(content);
              const opts = Array.isArray(poll?.opts) ? poll.opts : null;
              if (
                typeof poll?.q !== "string" ||
                !poll.q.trim() ||
                poll.q.length > 300 ||
                !opts ||
                opts.length < 2 ||
                opts.length > 6 ||
                opts.some((o: any) => typeof o !== "string" || !o.trim() || o.length > 120)
              ) {
                return;
              }
            } catch {
              return;
            }
          }

          // Mensagem efêmera: TTL escolhido pelo cliente (whitelist em segundos:
          // 1m, 5m, 30m, 1h, 2h, 3h, 6h, 12h, 24h). Valor fora da whitelist ou
          // ausente → default de 24h (compatível com clientes antigos que mandam
          // só `ephemeral: true`). O sweep apaga e notifica todo mundo.
          const EPHEMERAL_TTLS = [60, 300, 1800, 3600, 7200, 10800, 21600, 43200, 86400];
          let expiresAt: string | null = null;
          if (payload.ephemeral === true) {
            const ttl =
              typeof payload.ephemeralTtl === "number" &&
              EPHEMERAL_TTLS.includes(payload.ephemeralTtl)
                ? payload.ephemeralTtl
                : 86400;
            expiresAt = new Date(Date.now() + ttl * 1000).toISOString();
          }

          let replyToId: number | null = null;
          if (payload.replyToId) {
            const replyMsg = db
              .prepare(
                "SELECT id, sender, content, type, thumbnail_url, chat_id FROM messages WHERE id = ?",
              )
              .get(Number(payload.replyToId)) as any;
            if (replyMsg && replyMsg.chat_id === chatId) {
              replyToId = replyMsg.id;
            }
          }

          // Atribuição de encaminhamento: username de origem (validado/comprido
          // no servidor — nunca confiar no payload cru do cliente).
          let forwardedFrom: string | null = null;
          if (typeof payload.forwardedFrom === "string") {
            const from = payload.forwardedFrom.trim().slice(0, 64);
            if (from) forwardedFrom = from;
          }

          const timestamp = nowIso();
          const info = db
            .prepare(
              "INSERT INTO messages (sender, content, chat_id, type, media_url, reply_to_id, thumbnail_url, forwarded_from, timestamp, status, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'sent', ?)",
            )
            .run(
              sender,
              content,
              chatId,
              type,
              mediaUrl,
              replyToId,
              typeof payload.thumbnailUrl === "string" ? payload.thumbnailUrl.slice(0, 2000) : null,
              forwardedFrom,
              timestamp,
              expiresAt,
            );

          db.prepare("UPDATE chats SET last_message = ?, last_timestamp = ? WHERE id = ?").run(
            messagePreview({ type, content, is_deleted: 0 }),
            timestamp,
            chatId,
          );

          // A new message makes a previously deleted DM chat visible again.
          db.prepare("DELETE FROM chat_hidden WHERE chat_id = ?").run(chatId);

          let replyTo: any;
          if (replyToId) {
            const replyMsg = db
              .prepare("SELECT id, sender, content, type, thumbnail_url FROM messages WHERE id = ?")
              .get(replyToId) as any;
            if (replyMsg) {
              replyTo = {
                id: replyMsg.id,
                sender: replyMsg.sender,
                content: replyMsg.content,
                type: replyMsg.type,
                thumbnailUrl: replyMsg.thumbnail_url,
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
              type,
              mediaUrl,
              thumbnailUrl: payload.thumbnailUrl || null,
              timestamp,
              status: "sent",
              isDeleted: false,
              replyTo,
              forwardedFrom: forwardedFrom || undefined,
              expiresAt: expiresAt || undefined,
              votes: type === "poll" ? [] : undefined,
            },
          };

          sendToUsers(getChatParticipants(chatId), broadcastMessage);
          recordBroadcast(receivedAt);

          // Chat IA: a mensagem do usuário já foi entregue; agora o servidor
          // pergunta ao Gemini e devolve a resposta como se fosse do bot.
          if (chatId === AI_CHAT_ID) void replyAi();

          // Menções @usuario em grupos: avisa diretamente quem foi citado
          // (o broadcast acima já entregou a mensagem; este evento é o gatilho
          // de notificação/highlight para o mencionado).
          if (chatMeta?.type === "group" && type === "text") {
            // @all/@todos (só administrador): avisa todo o grupo de uma vez.
            const wantsAll = /(^|\s)@(all|todos)(?![A-Za-z0-9_])/i.test(String(content));
            if (wantsAll && isAdminOf(chatId, sender)) {
              const members = db
                .prepare("SELECT username FROM chat_members WHERE chat_id = ?")
                .all(chatId) as any[];
              const targets = members.map((m) => m.username).filter((u) => u !== sender);
              sendToUsers(targets, {
                type: "message_mentioned",
                payload: { chatId, messageId: info.lastInsertRowid, by: sender, all: true },
              });
            } else {
              const mentioned = new Set<string>();
              for (const m of String(content).matchAll(/@([A-Za-z0-9_]{3,})/g)) {
                mentioned.add(m[1]);
              }
              if (mentioned.size > 0) {
                const members = db
                  .prepare("SELECT username FROM chat_members WHERE chat_id = ?")
                  .all(chatId) as any[];
                const targets = members
                  .map((m) => m.username)
                  .filter((u) => u !== sender && mentioned.has(u));
                sendToUsers(targets, {
                  type: "message_mentioned",
                  payload: { chatId, messageId: info.lastInsertRowid, by: sender },
                });
              }
            }
          }
          return;
        }

        if (message.type === "user_typing") {
          const { chatId, isTyping } = message.payload || {};
          if (!chatId || !isChatParticipant(String(chatId), sender)) return;
          const recipients = getChatParticipants(String(chatId)).filter((u) => u !== sender);
          sendToUsers(recipients, {
            type: "user_typing",
            payload: { chatId, userId: sender, isTyping: !!isTyping },
          });
          return;
        }

        if (message.type === "messages_delivered") {
          const { chatId, messageId } = message.payload || {};
          if (!chatId || !isChatParticipant(String(chatId), sender)) return;

          if (messageId) {
            db.prepare(
              "UPDATE messages SET status = 'delivered' WHERE id = ? AND chat_id = ? AND sender != ? AND status = 'sent'",
            ).run(Number(messageId), String(chatId), sender);
          } else {
            db.prepare(
              "UPDATE messages SET status = 'delivered' WHERE chat_id = ? AND sender != ? AND status = 'sent'",
            ).run(String(chatId), sender);
          }

          sendToUsers(getChatParticipants(String(chatId)), {
            type: "messages_delivered",
            payload: { chatId, userId: sender, messageId },
          });
          return;
        }

        if (message.type === "messages_read") {
          const { chatId } = message.payload || {};
          if (!chatId || !isChatParticipant(String(chatId), sender)) return;

          const readTimestamp = nowIso();
          const unread = db
            .prepare("SELECT id FROM messages WHERE chat_id = ? AND sender != ?")
            .all(String(chatId), sender) as any[];
          const insertRead = db.prepare(
            "INSERT OR IGNORE INTO message_reads (message_id, username, read_at) VALUES (?, ?, ?)",
          );
          const markRead = db.transaction(() => {
            unread.forEach((m) => insertRead.run(m.id, sender, readTimestamp));
          });
          markRead();

          db.prepare(
            "UPDATE messages SET status = 'read', read_timestamp = ? WHERE chat_id = ? AND sender != ? AND status != 'read'",
          ).run(readTimestamp, String(chatId), sender);

          sendToUsers(getChatParticipants(String(chatId)), {
            type: "messages_read",
            payload: {
              chatId,
              userId: sender,
              readTimestamp,
              messageIds: unread.map((m) => m.id),
            },
          });
          return;
        }

        if (message.type === "delete_message") {
          const messageId = Number(message.payload?.messageId);
          if (!messageId) return;
          const msg = db
            .prepare("SELECT id, sender, chat_id FROM messages WHERE id = ?")
            .get(messageId) as any;
          if (!msg || msg.sender !== sender) return;

          db.prepare("UPDATE messages SET is_deleted = 1, content = '' WHERE id = ?").run(
            messageId,
          );
          db.prepare("DELETE FROM reactions WHERE message_id = ?").run(messageId);
          db.prepare("DELETE FROM poll_votes WHERE message_id = ?").run(messageId);
          db.prepare("DELETE FROM message_reads WHERE message_id = ?").run(messageId);

          // Se era a última visível, o preview da lista muda junto.
          const last = db
            .prepare(
              `SELECT content, type, is_deleted FROM messages
               WHERE chat_id = ? AND (expires_at IS NULL OR expires_at > ?)
               ORDER BY datetime(timestamp) DESC, id DESC LIMIT 1`,
            )
            .get(msg.chat_id, nowIso()) as any;
          const lastMessage = last ? messagePreview(last) : "";
          db.prepare("UPDATE chats SET last_message = ? WHERE id = ?").run(
            lastMessage,
            msg.chat_id,
          );

          sendToUsers(getChatParticipants(msg.chat_id), {
            type: "delete_message",
            payload: { messageId, chatId: msg.chat_id, lastMessage },
          });
          return;
        }

        if (message.type === "edit_message") {
          const messageId = Number(message.payload?.messageId);
          const content = String(message.payload?.content ?? "").trim();
          if (!messageId || !content || content.length > 4096) return;
          const msg = db
            .prepare("SELECT id, sender, chat_id, type, is_deleted FROM messages WHERE id = ?")
            .get(messageId) as any;
          // Só o autor pode editar, só texto (não mídia apagada) e só se participa.
          if (!msg || msg.sender !== sender || msg.type !== "text" || msg.is_deleted) return;
          if (!isChatParticipant(msg.chat_id, sender)) return;

          const editedAt = nowIso();
          db.prepare("UPDATE messages SET content = ?, edited_at = ? WHERE id = ?").run(
            content,
            editedAt,
            messageId,
          );

          sendToUsers(getChatParticipants(msg.chat_id), {
            type: "message_edited",
            payload: { messageId, chatId: msg.chat_id, content, editedAt },
          });
          return;
        }

        if (message.type === "pin_message") {
          const messageId = Number(message.payload?.messageId);
          const pinned = !!message.payload?.pinned;
          if (!messageId) return;
          const msg = db
            .prepare("SELECT id, chat_id, is_deleted FROM messages WHERE id = ?")
            .get(messageId) as any;
          if (!msg || msg.is_deleted || !isChatParticipant(msg.chat_id, sender)) return;

          db.prepare("UPDATE messages SET pinned = ? WHERE id = ?").run(pinned ? 1 : 0, messageId);

          sendToUsers(getChatParticipants(msg.chat_id), {
            type: "message_pinned",
            payload: { messageId, chatId: msg.chat_id, pinned },
          });
          return;
        }

        if (message.type === "poll_vote") {
          const messageId = Number(message.payload?.messageId);
          const choice = Number(message.payload?.choice);
          if (!messageId || !Number.isInteger(choice)) return;
          const msg = db
            .prepare("SELECT id, chat_id, type, content, is_deleted FROM messages WHERE id = ?")
            .get(messageId) as any;
          if (
            !msg ||
            msg.is_deleted ||
            msg.type !== "poll" ||
            !isChatParticipant(msg.chat_id, sender)
          ) {
            return;
          }
          let optCount = 0;
          try {
            optCount = (JSON.parse(msg.content)?.opts?.length as number) || 0;
          } catch {
            return;
          }
          if (choice < 0 || choice >= optCount) return;

          // Um voto por usuário; trocar de opção atualiza (upsert).
          db.prepare(
            `INSERT INTO poll_votes (message_id, username, choice) VALUES (?, ?, ?)
             ON CONFLICT(message_id, username) DO UPDATE SET choice = excluded.choice`,
          ).run(messageId, sender, choice);

          const votes = db
            .prepare(
              "SELECT choice, COUNT(*) as count FROM poll_votes WHERE message_id = ? GROUP BY choice",
            )
            .all(messageId) as { choice: number; count: number }[];

          sendToUsers(getChatParticipants(msg.chat_id), {
            type: "poll_updated",
            payload: { messageId, chatId: msg.chat_id, votes, votedBy: sender, choice },
          });
          return;
        }

        if (message.type === "add_reaction") {
          const messageId = Number(message.payload?.messageId);
          const emoji = String(message.payload?.emoji || "").slice(0, 16);
          if (!messageId || !emoji) return;
          const msg = db.prepare("SELECT chat_id FROM messages WHERE id = ?").get(messageId) as any;
          if (!msg || !isChatParticipant(msg.chat_id, sender)) return;

          try {
            db.prepare(
              "INSERT INTO reactions (message_id, user_id, emoji, timestamp) VALUES (?, ?, ?, ?)",
            ).run(messageId, sender, emoji, nowIso());
            sendToUsers(getChatParticipants(msg.chat_id), {
              type: "add_reaction",
              payload: { messageId, chatId: msg.chat_id, emoji, userId: sender },
            });
          } catch {
            // Ignore duplicate reactions.
          }
          return;
        }

        if (message.type === "remove_reaction") {
          const messageId = Number(message.payload?.messageId);
          const emoji = String(message.payload?.emoji || "").slice(0, 16);
          if (!messageId || !emoji) return;
          const msg = db.prepare("SELECT chat_id FROM messages WHERE id = ?").get(messageId) as any;
          if (!msg || !isChatParticipant(msg.chat_id, sender)) return;

          db.prepare(
            "DELETE FROM reactions WHERE message_id = ? AND user_id = ? AND emoji = ?",
          ).run(messageId, sender, emoji);
          sendToUsers(getChatParticipants(msg.chat_id), {
            type: "remove_reaction",
            payload: { messageId, chatId: msg.chat_id, emoji, userId: sender },
          });
          return;
        }

        if (message.type === "clear_chat") {
          const chatId = String(message.payload?.chatId || "");
          if (!chatId || !isChatParticipant(chatId, sender)) return;

          db.prepare(
            "INSERT INTO chat_clears (chat_id, username, cleared_at) VALUES (?, ?, ?) ON CONFLICT(chat_id, username) DO UPDATE SET cleared_at = excluded.cleared_at",
          ).run(chatId, sender, nowIso());

          sendToUser(sender, { type: "clear_chat", payload: { chatId } });
          return;
        }

        if (message.type === "delete_chat") {
          const chatId = String(message.payload?.chatId || "");
          if (!chatId || !isChatParticipant(chatId, sender)) return;

          if (chatId === AI_CHAT_ID) {
            // Chat IA é permanente (todo usuário é membro). Remover a
            // membership aqui descartaria em silêncio as mensagens do usuário
            // para sempre, então "apagar" limpa só o histórico dele.
            db.prepare(
              "INSERT INTO chat_clears (chat_id, username, cleared_at) VALUES (?, ?, ?) ON CONFLICT(chat_id, username) DO UPDATE SET cleared_at = excluded.cleared_at",
            ).run(chatId, sender, nowIso());
            sendToUser(sender, { type: "clear_chat", payload: { chatId } });
            return;
          }

          if (chatId.startsWith("dm-")) {
            db.prepare(
              "INSERT INTO chat_hidden (chat_id, username, hidden_at) VALUES (?, ?, ?) ON CONFLICT(chat_id, username) DO UPDATE SET hidden_at = excluded.hidden_at",
            ).run(chatId, sender, nowIso());
          } else {
            // "Apagar conversa" num grupo = sair dele. Snapshot antes da mutação
            // para quem acabou de sair também receber a atualização (padrão do
            // projeto) e garantir que sempre sobe um administrador.
            const previous = getChatParticipants(chatId);
            db.prepare("DELETE FROM chat_members WHERE chat_id = ? AND username = ?").run(
              chatId,
              sender,
            );
            ensureGroupAdmin(chatId);
            const remaining = db
              .prepare("SELECT COUNT(*) as count FROM chat_members WHERE chat_id = ?")
              .get(chatId) as any;
            if (!remaining?.count) {
              db.prepare(
                "DELETE FROM reactions WHERE message_id IN (SELECT id FROM messages WHERE chat_id = ?)",
              ).run(chatId);
              db.prepare(
                "DELETE FROM poll_votes WHERE message_id IN (SELECT id FROM messages WHERE chat_id = ?)",
              ).run(chatId);
              db.prepare(
                "DELETE FROM message_reads WHERE message_id IN (SELECT id FROM messages WHERE chat_id = ?)",
              ).run(chatId);
              db.prepare("DELETE FROM messages WHERE chat_id = ?").run(chatId);
              db.prepare("DELETE FROM chat_clears WHERE chat_id = ?").run(chatId);
              db.prepare("DELETE FROM chat_hidden WHERE chat_id = ?").run(chatId);
              db.prepare("DELETE FROM chats WHERE id = ?").run(chatId);
              sendToUsers(previous, { type: "group_deleted", payload: { chatId } });
            } else {
              const members = groupMembers(chatId);
              notifyGroup(
                chatId,
                {
                  type: "group_updated",
                  payload: { chatId, members, memberCount: members.length },
                },
                previous,
              );
            }
          }

          sendToUser(sender, { type: "delete_chat", payload: { chatId } });
          return;
        }

        if (
          message.type === "start_call" ||
          message.type === "accept_call" ||
          message.type === "ice_candidate" ||
          message.type === "media_state" ||
          message.type === "end_call"
        ) {
          const target = String(message.payload?.to || "");
          if (!target || target === sender) return;
          if (!db.prepare("SELECT 1 FROM users WHERE username = ?").get(target)) return;

          const callChatId = String(message.payload?.chatId || "");
          if (callChatId) {
            if (!isChatParticipant(callChatId, sender) || !isChatParticipant(callChatId, target)) {
              return;
            }
          }

          // Histórico de chamadas: registra início, atendimento e fim.
          if (callChatId) {
            const now = nowIso();
            if (message.type === "start_call") {
              db.prepare(
                "INSERT INTO calls (chat_id, caller, callee, kind, created_at) VALUES (?, ?, ?, ?, ?)",
              ).run(
                callChatId,
                sender,
                target,
                message.payload?.kind === "video" ? "video" : "voice",
                now,
              );
            } else if (message.type === "accept_call") {
              db.prepare(
                "UPDATE calls SET answered_at = ? WHERE chat_id = ? AND caller = ? AND callee = ? AND answered_at IS NULL",
              ).run(now, callChatId, target, sender);
            } else if (message.type === "end_call") {
              db.prepare(
                "UPDATE calls SET ended_at = ? WHERE chat_id = ? AND ((caller = ? AND callee = ?) OR (caller = ? AND callee = ?)) AND ended_at IS NULL",
              ).run(now, callChatId, sender, target, target, sender);
            }
          }

          sendToUser(target, {
            ...message,
            payload: { ...message.payload, from: sender },
          });
          return;
        }
      } catch (err) {
        console.error("Error processing WebSocket message:", err);
      }
    });

    ws.on("close", () => {
      const userId = clientMap.get(ws);
      if (!userId) return;
      clientMap.delete(ws);

      const stillOnline = [...clientMap.values()].includes(userId);
      if (!stillOnline) {
        const lastSeen = nowIso();
        db.prepare("UPDATE users SET is_online = 0, last_seen = ? WHERE username = ?").run(
          lastSeen,
          userId,
        );
        if (wasBanned.has(userId)) {
          // Ban já emitiu a presença offline; evita evento duplicado.
          wasBanned.delete(userId);
        } else {
          broadcastPresence(userId);
        }
      }
    });
  });

  /* ------------------------------- Errors --------------------------------- */

  app.use((err: any, _req: express.Request, res: express.Response, next: express.NextFunction) => {
    if (!err) return next();
    if (err instanceof multer.MulterError) {
      const message =
        err.code === "LIMIT_FILE_SIZE"
          ? "Arquivo muito grande (máximo de 50MB)"
          : "Falha no upload";
      return res.status(400).json({ error: message });
    }
    console.error("Request error:", err);
    // Nunca expor err.message ao cliente: pode vazar detalhes internos
    // (SyntaxError do body parser, stack de bibliotecas etc.).
    const publicMessage =
      err.message === "Tipo de arquivo não permitido" ? err.message : "Erro na requisição";
    res.status(400).json({ error: publicMessage });
  });

  /* ------------------------------- Frontend -------------------------------- */

  if (process.env.NODE_ENV !== "production") {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    app.use(express.static(path.join(__dirname, "dist")));
    app.get("*", (_req, res) => {
      res.sendFile(path.join(__dirname, "dist", "index.html"));
    });
  }

  const PORT = Number(process.env.PORT) || 3000;
  const HOST = process.env.HOST || "::";
  server.on("error", (err: any) => {
    if (err?.code === "EADDRINUSE") {
      console.error(`A porta ${PORT} já está em uso. Defina PORT com outra porta.`);
    } else {
      console.error("Server error:", err);
    }
    process.exit(1);
  });

  server.listen(PORT, HOST, () => {
    console.log(`Server running on http://${HOST}:${PORT}`);
  });

  // Periodic job to clean up expired statuses and ephemeral messages.
  setInterval(
    () => {
      try {
        const expired = db
          .prepare("SELECT id FROM statuses WHERE datetime(expires_at) <= datetime('now')")
          .all() as any[];
        if (expired.length) {
          const ids = expired.map((e) => e.id);
          const placeholders = ids.map(() => "?").join(",");
          db.prepare(`DELETE FROM status_views WHERE status_id IN (${placeholders})`).run(...ids);
          db.prepare(`DELETE FROM statuses WHERE id IN (${placeholders})`).run(...ids);
          console.log(`Cleaned ${ids.length} expired statuses`);
        }

        // Mensagens efémeras: apaga e avisa todo mundo para sumir da UI.
        const now = nowIso();
        const eph = db
          .prepare(
            "SELECT id, chat_id FROM messages WHERE expires_at IS NOT NULL AND expires_at <= ?",
          )
          .all(now) as any[];
        const byChat = new Map<string, number[]>();
        for (const m of eph) {
          db.prepare("DELETE FROM poll_votes WHERE message_id = ?").run(m.id);
          db.prepare("DELETE FROM reactions WHERE message_id = ?").run(m.id);
          db.prepare("DELETE FROM message_reads WHERE message_id = ?").run(m.id);
          db.prepare("DELETE FROM messages WHERE id = ?").run(m.id);
          const ids = byChat.get(m.chat_id) || [];
          ids.push(m.id);
          byChat.set(m.chat_id, ids);
        }
        // A efêmera pode ser a última da conversa: recalcula o preview da
        // lista e manda junto no delete para o cliente atualizar na hora
        // (senão o texto apagado fica até o próximo refresh).
        for (const [chatId, ids] of byChat) {
          const participants = getChatParticipants(chatId);
          const last = db
            .prepare(
              `SELECT content, type, is_deleted FROM messages
               WHERE chat_id = ? AND (expires_at IS NULL OR expires_at > ?)
               ORDER BY datetime(timestamp) DESC, id DESC LIMIT 1`,
            )
            .get(chatId, now) as any;
          const lastMessage = last ? messagePreview(last) : "";
          db.prepare("UPDATE chats SET last_message = ? WHERE id = ?").run(lastMessage, chatId);
          for (const id of ids) {
            sendToUsers(participants, {
              type: "delete_message",
              payload: { messageId: id, chatId, lastMessage },
            });
          }
        }
        if (eph.length) console.log(`Cleaned ${eph.length} ephemeral messages`);
      } catch (err) {
        console.error("Cleanup job failed:", err);
      }
    },
    5 * 60 * 1000,
  );

  const shutdown = () => {
    console.log("Shutting down...");
    clearInterval(heartbeat);
    wss.close();
    server.close(() => {
      try {
        db.close();
      } catch {}
      process.exit(0);
    });
  };
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
}

startServer();

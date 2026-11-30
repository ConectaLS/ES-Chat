import { useEffect, useState } from "react";
import {
  Activity,
  Ban,
  BarChart3,
  Database,
  Download,
  FileText,
  HardDrive,
  KeyRound,
  MessageSquare,
  Plus,
  RefreshCw,
  ScrollText,
  Shield,
  ShieldCheck,
  ShieldOff,
  Timer,
  Trash2,
  Users,
  Wifi,
  X,
} from "lucide-react";

import { apiFetch } from "./lib/api";
import { formatBytes, formatSP } from "./lib/format";
import { cn } from "./lib/utils";

// Painel exclusivo do usuário com role "admin" (botão na sidebar + endpoints
// /api/admin/* no servidor). Carregado sob demanda (React.lazy) para não
// pesar o bundle inicial.
export default function AdminPanel({ onClose }: { onClose: () => void }) {
  const [tab, setTab] = useState<"overview" | "users" | "messages" | "security" | "health">(
    "overview",
  );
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

  // Fase 18: saúde operacional (contadores em memória do servidor).
  const [health, setHealth] = useState<any>(null);

  const loadHealth = () => {
    apiFetch("/api/admin/health")
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => setHealth(d))
      .catch(() => {});
  };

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
      user_delete: "Conta excluída",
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

  // Fase 18: saúde com auto-refresh enquanto a aba estiver aberta.
  useEffect(() => {
    if (tab !== "health") return;
    loadHealth();
    const timer = setInterval(loadHealth, 15_000);
    return () => clearInterval(timer);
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

  const deleteUser = (u: any) => {
    if (u.role === "admin") {
      setError("Rebaixe o administrador antes de excluí-lo.");
      return;
    }
    if (
      !window.confirm(
        `EXCLUIR ${u.username} DEFINITIVAMENTE?\n\nIsso apaga mensagens, grupos, contatos, ` +
          `sessões, status e chamadas. Não há como desfazer.`,
      )
    )
      return;
    setBusy(true);
    setError("");
    apiFetch(`/api/admin/users/${encodeURIComponent(u.username)}`, { method: "DELETE" })
      .then((r) => (r.ok ? null : r.json().then((d) => Promise.reject(d))))
      .then(() => loadAll())
      .catch((d: any) => setError(d?.error || "Falha ao excluir usuário"))
      .finally(() => setBusy(false));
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

  // Fase 18: helpers de apresentação da aba Saúde.
  const uptimeLabel = (seconds: number) => {
    const total = Math.max(0, Math.floor(seconds || 0));
    const days = Math.floor(total / 86_400);
    const hours = Math.floor((total % 86_400) / 3600);
    const minutes = Math.floor((total % 3600) / 60);
    if (days) return `${days}d ${hours}h`;
    if (hours) return `${hours}h ${minutes}min`;
    return `${minutes}min ${total % 60}s`;
  };

  const metricCard = (icon: React.ReactNode, label: string, value: React.ReactNode) => (
    <div className="bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-xl p-3">
      <div className="flex items-center gap-1.5 text-[11px] text-gray-500 dark:text-gray-400 mb-1">
        {icon}
        <span className="truncate">{label}</span>
      </div>
      <div className="text-lg font-bold text-gray-800 dark:text-gray-100 truncate">{value}</div>
    </div>
  );

  const infoPanel = (title: string, icon: React.ReactNode, rows: [string, React.ReactNode][]) => (
    <div className="bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-xl p-4">
      <p className="flex items-center gap-1.5 text-sm font-semibold text-gray-700 dark:text-gray-200 mb-3">
        {icon}
        {title}
      </p>
      <dl className="space-y-1.5 text-xs">
        {rows.map(([label, value], i) => (
          <div key={`${label}-${i}`} className="flex items-center justify-between gap-3">
            <dt className="text-gray-500 dark:text-gray-400">{label}</dt>
            <dd className="font-medium text-gray-700 dark:text-gray-200 text-right truncate">
              {value}
            </dd>
          </div>
        ))}
      </dl>
    </div>
  );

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
          {tabBtn("health", "Saúde", <Activity size={16} />)}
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
                        <button
                          onClick={() => deleteUser(u)}
                          disabled={busy || u.role === "admin"}
                          title={
                            u.role === "admin"
                              ? "Rebaixe o admin antes de excluir"
                              : "Excluir conta definitivamente"
                          }
                          className="p-1.5 rounded hover:bg-red-50 dark:hover:bg-red-950/40 text-red-500 disabled:opacity-40"
                        >
                          <Trash2 size={16} />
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

        {tab === "health" && (
          <div className="space-y-3">
            <div className="flex items-center justify-between gap-3">
              <p className="text-xs text-gray-500 dark:text-gray-400">
                Contadores desde o último restart · atualiza a cada 15 s
              </p>
              <button
                onClick={loadHealth}
                disabled={busy}
                className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 text-xs font-semibold text-gray-600 dark:text-gray-300 hover:bg-gray-50 dark:hover:bg-gray-700 transition-colors disabled:opacity-50"
              >
                <RefreshCw size={14} />
                Atualizar
              </button>
            </div>

            {!health ? (
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
                {Array.from({ length: 4 }).map((_, i) => (
                  <div
                    key={i}
                    className="bg-white/60 dark:bg-gray-800/60 border border-gray-200 dark:border-gray-700 rounded-xl p-4 h-[76px] animate-pulse"
                  />
                ))}
              </div>
            ) : (
              <>
                <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
                  {metricCard(<Timer size={13} />, "Uptime", uptimeLabel(health.uptimeSeconds))}
                  {metricCard(<Wifi size={13} />, "Sockets agora", health.ws.clients)}
                  {metricCard(
                    <Activity size={13} />,
                    "Latência média",
                    `${health.broadcast.avgMs} ms`,
                  )}
                  {metricCard(<ShieldOff size={13} />, "Erros HTTP", health.http.errors)}
                </div>

                <div className="grid md:grid-cols-2 gap-3">
                  {infoPanel("Processo", <Activity size={16} className="text-emerald-600" />, [
                    ["Versão", health.version],
                    ["Node", health.node],
                    ["Iniciado em", formatSP(health.startedAt, "dd/MM/yy HH:mm")],
                    ["Memória (RSS)", formatBytes(health.memory.rss)],
                    [
                      "Heap",
                      `${formatBytes(health.memory.heapUsed)} / ${formatBytes(health.memory.heapTotal)}`,
                    ],
                  ])}
                  {infoPanel("WebSocket", <Wifi size={16} className="text-emerald-600" />, [
                    ["Conectados agora", health.ws.clients],
                    ["Conexões desde o start", health.ws.connections],
                    ["Mensagens recebidas", health.ws.messagesIn],
                    ["Mensagens enviadas", health.ws.messagesOut],
                    ["Fan-outs de chat", health.broadcast.count],
                    ["Pior latência", `${health.broadcast.maxMs} ms`],
                  ])}
                  {infoPanel("HTTP", <Activity size={16} className="text-emerald-600" />, [
                    ["Requisições /api", health.http.requests],
                    ["Respostas ≥ 400", health.http.errors],
                    ["Bloqueios 429", health.http.rateLimited],
                  ])}
                  {infoPanel(
                    "Banco de dados",
                    <Database size={16} className="text-emerald-600" />,
                    [
                      ["chat.db", formatBytes(health.db.size)],
                      ["WAL", formatBytes(health.db.walSize)],
                      ["Usuários", health.db.users],
                      ["Mensagens", health.db.messages],
                      ["Conversas", health.db.chats],
                      ["Backups", health.backups.count],
                      ["Último backup", health.backups.last || "nenhum"],
                    ],
                  )}
                  {infoPanel(
                    "APK publicado",
                    <HardDrive size={16} className="text-emerald-600" />,
                    [
                      ["Versão", `v${health.apk.version}`],
                      ["Disponível", health.apk.available ? "sim" : "não"],
                      ["Tamanho", formatBytes(health.apk.size)],
                      [
                        "Publicado em",
                        health.apk.updatedAt
                          ? formatSP(health.apk.updatedAt, "dd/MM/yy HH:mm")
                          : "—",
                      ],
                    ],
                  )}
                </div>
              </>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

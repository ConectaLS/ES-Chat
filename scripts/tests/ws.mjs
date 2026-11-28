// Verifies that group mutations reach every member over the WebSocket.
import WebSocket from "/home/ls/Desktop/ES-CHAT/node_modules/ws/index.js";

const BASE = process.env.BASE_URL || "http://127.0.0.1:80";
let failures = 0;
const check = (label, ok, detail = "") => {
  console.log(`${ok ? "PASS" : "FAIL"}  ${label}${detail ? ` -> ${detail}` : ""}`);
  if (!ok) failures++;
};

const req = async (path, { method = "GET", token, body } = {}) => {
  const res = await fetch(`${BASE}${path}`, {
    method,
    headers: {
      "Content-Type": "application/json",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  let data = null;
  try {
    data = await res.json();
  } catch {}
  return { status: res.status, data };
};

const suffix = Date.now().toString(36);
const users = ["ws_admin", "ws_member", "ws_guest"].map((n) => `${n}_${suffix}`);
const tokens = {};

const login = async (username, password) => {
  let r = await req("/api/login", { method: "POST", body: { username, password } });
  if (r.status !== 200)
    r = await req("/api/register", { method: "POST", body: { username, password } });
  if (r.status !== 200) throw new Error(`auth ${username} ${r.status}`);
  return r.data.token;
};

const connect = (token) =>
  new Promise((resolve, reject) => {
    const ws = new WebSocket(process.env.WS_URL || "ws://127.0.0.1:80/ws");
    const events = [];
    const timer = setTimeout(() => reject(new Error("ws timeout")), 8000);
    ws.on("open", () => {
      ws.send(JSON.stringify({ type: "user_online", payload: { token } }));
      setTimeout(() => resolve({ ws, events }), 300);
    });
    ws.on("message", (raw) => {
      try {
        events.push(JSON.parse(raw.toString()));
      } catch {}
    });
    ws.on("error", (err) => {
      clearTimeout(timer);
      reject(err);
    });
  });

const waitFor = (events, type, ms = 4000) =>
  new Promise((resolve) => {
    const start = Date.now();
    const tick = () => {
      const found = events.find((e) => e.type === type);
      if (found) return resolve(found);
      if (Date.now() - start > ms) return resolve(null);
      setTimeout(tick, 50);
    };
    tick();
  });

const main = async () => {
  for (const u of users) tokens[u] = await login(u, "senha-teste-123");
  const [admin, member, guest] = users;

  const created = await req("/api/groups", {
    method: "POST",
    token: tokens[admin],
    body: { name: `WS Grupo ${suffix}`, members: [member] },
  });
  const groupId = created.data.group.id;

  const adminWs = await connect(tokens[admin]);
  const memberWs = await connect(tokens[member]);

  // 1. member is notified when someone new joins
  await req(`/api/groups/${groupId}/members`, {
    method: "POST",
    token: tokens[admin],
    body: { username: guest },
  });
  let ev = await waitFor(memberWs.events, "group_updated");
  check(
    "membro recebe group_updated ao adicionar",
    !!ev && ev.payload.chatId === groupId && ev.payload.memberCount === 3,
    JSON.stringify(ev && ev.payload),
  );

  // 2. rename propagates
  memberWs.events.length = 0;
  await req(`/api/groups/${groupId}`, {
    method: "PUT",
    token: tokens[admin],
    body: { name: `WS Ok ${suffix}` },
  });
  ev = await waitFor(memberWs.events, "group_updated");
  check(
    "membro recebe group_updated ao renomear",
    !!ev && ev.payload.name?.startsWith("WS Ok"),
    JSON.stringify(ev && ev.payload),
  );

  // 3. admin transfer propagates
  memberWs.events.length = 0;
  await req(`/api/groups/${groupId}/admin`, {
    method: "POST",
    token: tokens[admin],
    body: { username: member },
  });
  ev = await waitFor(memberWs.events, "group_updated");
  const newAdminFlag = ev?.payload?.members?.find((m) => m.username === member)?.isAdmin;
  check(
    "membro recebe group_updated na transferência de admin",
    !!ev && newAdminFlag === true,
    JSON.stringify(ev && ev.payload),
  );

  // 4. a removed user gets the event too (they no longer belong to the group)
  const guestWs = await connect(tokens[guest]);
  memberWs.events.length = 0;
  await req(`/api/groups/${groupId}/members/${guest}`, { method: "DELETE", token: tokens[member] });
  ev = await waitFor(guestWs.events, "group_updated");
  check(
    "usuário removido recebe group_updated",
    !!ev && ev.payload.memberCount === 2,
    JSON.stringify(ev && ev.payload),
  );

  // 5. leaving notifies everyone else
  guestWs.events.length = 0;
  memberWs.events.length = 0;
  await req(`/api/groups/${groupId}/leave`, { method: "POST", token: tokens[admin] });
  ev = await waitFor(memberWs.events, "group_updated");
  check(
    "membro restante recebe group_updated ao sair do admin",
    !!ev && ev.payload.memberCount === 1,
    JSON.stringify(ev && ev.payload),
  );

  // 6. last member leaving deletes the group for everyone
  memberWs.events.length = 0;
  await req(`/api/groups/${groupId}/leave`, { method: "POST", token: tokens[member] });
  ev = await waitFor(memberWs.events, "group_deleted");
  check(
    "group_deleted entregue ao último membro",
    !!ev && ev.payload.chatId === groupId,
    JSON.stringify(ev && ev.payload),
  );

  adminWs.ws.close();
  memberWs.ws.close();
  guestWs.ws.close();

  console.log(failures === 0 ? "\nTODOS OS TESTES WS PASSARAM" : `\n${failures} FALHA(S)`);
  process.exit(failures === 0 ? 0 : 1);
};

main().catch((err) => {
  console.error("ERRO:", err);
  process.exit(1);
});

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

  // 7. chat_message roundtrip entre membros
  const msgGroup = await req("/api/groups", {
    method: "POST",
    token: tokens[admin],
    body: { name: `WS Msg ${suffix}`, members: [member] },
  });
  const msgGroupId = msgGroup.data.group.id;

  memberWs.events.length = 0;
  adminWs.ws.send(
    JSON.stringify({
      type: "chat_message",
      payload: { chatId: msgGroupId, content: "olá ws", type: "text" },
    }),
  );
  ev = await waitFor(memberWs.events, "chat_message");
  check(
    "chat_message entregue ao membro",
    !!ev && ev.payload.content === "olá ws" && ev.payload.sender === admin,
    JSON.stringify(ev && ev.payload),
  );

  // 8. location com esquema perigoso é rejeitada no servidor
  memberWs.events.length = 0;
  adminWs.ws.send(
    JSON.stringify({
      type: "chat_message",
      payload: { chatId: msgGroupId, content: "javascript:alert(1)", type: "location" },
    }),
  );
  await new Promise((r) => setTimeout(r, 400));
  check(
    "location javascript: é rejeitada",
    !memberWs.events.find((e) => e.type === "chat_message"),
    JSON.stringify(memberWs.events.map((e) => e.type)),
  );

  // 9. location http(s) válida passa
  adminWs.ws.send(
    JSON.stringify({
      type: "chat_message",
      payload: {
        chatId: msgGroupId,
        content: "https://www.google.com/maps?q=1,2",
        type: "location",
      },
    }),
  );
  ev = await waitFor(memberWs.events, "chat_message");
  check(
    "location http(s) é aceita",
    !!ev && ev.payload.type === "location",
    JSON.stringify(ev && ev.payload),
  );

  // 10. read receipt volta para o autor
  memberWs.events.length = 0;
  adminWs.events.length = 0;
  memberWs.ws.send(JSON.stringify({ type: "messages_read", payload: { chatId: msgGroupId } }));
  ev = await waitFor(adminWs.events, "messages_read");
  check(
    "messages_read entregue ao autor",
    !!ev && ev.payload.chatId === msgGroupId && ev.payload.userId === member,
    JSON.stringify(ev && ev.payload),
  );

  // 11. contato salvo por telefone recebe contact_registered no registro
  memberWs.events.length = 0;
  const wsPhoneDigits = "118" + Date.now().toString().slice(-8);
  const savedPhone = await req("/api/contacts", {
    method: "POST",
    token: tokens[member],
    body: { label: "Novato", phone: `55${wsPhoneDigits}` },
  });
  check(
    "member salva contato por telefone (WS)",
    savedPhone.status === 200,
    String(savedPhone.status),
  );
  const newUserWs = `ws_new_${suffix}`;
  await req("/api/register", {
    method: "POST",
    body: { username: newUserWs, password: "senha-teste-123", phone: wsPhoneDigits },
  });
  ev = await waitFor(memberWs.events, "contact_registered");
  check(
    "contact_registered entregue a quem salvou o telefone",
    !!ev && ev.payload.username === newUserWs,
    JSON.stringify(ev && ev.payload),
  );

  // 12. edição de mensagem própria propaga message_edited
  memberWs.events.length = 0;
  adminWs.events.length = 0;
  adminWs.ws.send(
    JSON.stringify({
      type: "chat_message",
      payload: { chatId: msgGroupId, content: "texto original", type: "text" },
    }),
  );
  ev = await waitFor(memberWs.events, "chat_message");
  const editableId = ev?.payload?.id;
  check("mensagem para edição entregue", !!editableId, JSON.stringify(ev && ev.payload));

  adminWs.ws.send(
    JSON.stringify({
      type: "edit_message",
      payload: { messageId: editableId, chatId: msgGroupId, content: "texto editado" },
    }),
  );
  ev = await waitFor(memberWs.events, "message_edited");
  check(
    "message_edited entregue ao membro",
    !!ev && ev.payload.messageId === editableId && ev.payload.content === "texto editado",
    JSON.stringify(ev && ev.payload),
  );

  // 13. editar mensagem de outro usuário é ignorado
  memberWs.events.length = 0;
  memberWs.ws.send(
    JSON.stringify({
      type: "edit_message",
      payload: { messageId: editableId, chatId: msgGroupId, content: "intruso" },
    }),
  );
  await new Promise((r) => setTimeout(r, 400));
  check(
    "edição por não-autor é ignorada",
    !memberWs.events.find((e) => e.type === "message_edited"),
    JSON.stringify(memberWs.events.map((e) => e.type)),
  );

  // 14. fixar e desafixar propaga message_pinned
  memberWs.events.length = 0;
  adminWs.ws.send(
    JSON.stringify({
      type: "pin_message",
      payload: { messageId: editableId, chatId: msgGroupId, pinned: true },
    }),
  );
  ev = await waitFor(memberWs.events, "message_pinned");
  check(
    "message_pinned entregue ao membro",
    !!ev && ev.payload.messageId === editableId && ev.payload.pinned === true,
    JSON.stringify(ev && ev.payload),
  );

  memberWs.events.length = 0;
  adminWs.ws.send(
    JSON.stringify({
      type: "pin_message",
      payload: { messageId: editableId, chatId: msgGroupId, pinned: false },
    }),
  );
  ev = await waitFor(memberWs.events, "message_pinned");
  check(
    "message_pinned (desafixar) entregue",
    !!ev && ev.payload.pinned === false,
    JSON.stringify(ev && ev.payload),
  );

  // 15. menção @usuario em grupo dispara message_mentioned só para o citado
  memberWs.events.length = 0;
  adminWs.events.length = 0;
  adminWs.ws.send(
    JSON.stringify({
      type: "chat_message",
      payload: { chatId: msgGroupId, content: `oi @${member} olha isso`, type: "text" },
    }),
  );
  ev = await waitFor(memberWs.events, "message_mentioned");
  check(
    "message_mentioned entregue ao citado",
    !!ev && ev.payload.by === admin && ev.payload.chatId === msgGroupId,
    JSON.stringify(ev && ev.payload),
  );
  check(
    "message_mentioned não vai para quem não foi citado",
    !adminWs.events.find((e) => e.type === "message_mentioned"),
    JSON.stringify(adminWs.events.map((e) => e.type)),
  );

  // 16. mensagem encaminhada carrega a atribuição forwardedFrom
  memberWs.events.length = 0;
  adminWs.ws.send(
    JSON.stringify({
      type: "chat_message",
      payload: {
        chatId: msgGroupId,
        content: "encaminhado",
        type: "text",
        forwardedFrom: "origem_x",
      },
    }),
  );
  ev = await waitFor(memberWs.events, "chat_message");
  check(
    "encaminhada entrega com forwardedFrom",
    !!ev && ev.payload.forwardedFrom === "origem_x",
    JSON.stringify(ev && ev.payload),
  );

  // 17. grupo travado ("só admins enviam"): mensagem do membro não circula
  const lockRes = await req(`/api/groups/${msgGroupId}`, {
    method: "PUT",
    token: tokens[admin],
    body: { adminsOnlySend: true },
  });
  check("F3: PUT trava o grupo", lockRes.status === 200, String(lockRes.status));

  memberWs.events.length = 0;
  adminWs.events.length = 0;
  memberWs.ws.send(
    JSON.stringify({
      type: "chat_message",
      payload: { chatId: msgGroupId, content: "vou tentar mesmo assim", type: "text" },
    }),
  );
  await new Promise((r) => setTimeout(r, 400));
  check(
    "F3: mensagem de membro comum não chega quando travado",
    !memberWs.events.find((e) => e.type === "chat_message") &&
      !adminWs.events.find((e) => e.type === "chat_message"),
    JSON.stringify(memberWs.events.map((e) => e.type)),
  );

  adminWs.ws.send(
    JSON.stringify({
      type: "chat_message",
      payload: { chatId: msgGroupId, content: "admin pode", type: "text" },
    }),
  );
  ev = await waitFor(memberWs.events, "chat_message");
  check(
    "F3: admin continua enviando com o grupo travado",
    !!ev && ev.payload.content === "admin pode",
    JSON.stringify(ev && ev.payload),
  );

  const unlockRes = await req(`/api/groups/${msgGroupId}`, {
    method: "PUT",
    token: tokens[admin],
    body: { adminsOnlySend: false },
  });
  check("F3: PUT destrava o grupo", unlockRes.status === 200, String(unlockRes.status));

  // 18. @todos (só admin dispara) entrega menção "all" para os membros
  memberWs.events.length = 0;
  adminWs.events.length = 0;
  adminWs.ws.send(
    JSON.stringify({
      type: "chat_message",
      payload: { chatId: msgGroupId, content: "@todos atenção geral", type: "text" },
    }),
  );
  ev = await waitFor(memberWs.events, "message_mentioned");
  check(
    "F3: @todos de admin menciona o membro com all=true",
    !!ev && ev.payload.all === true && ev.payload.by === admin,
    JSON.stringify(ev && ev.payload),
  );

  memberWs.events.length = 0;
  adminWs.events.length = 0;
  memberWs.ws.send(
    JSON.stringify({
      type: "chat_message",
      payload: { chatId: msgGroupId, content: "@todos sou eu", type: "text" },
    }),
  );
  await new Promise((r) => setTimeout(r, 400));
  check(
    "F3: @todos de não-admin não gera menção",
    !adminWs.events.find((e) => e.type === "message_mentioned"),
    JSON.stringify(adminWs.events.map((e) => e.type)),
  );

  // 19. promover segundo admin: group_updated chega com 2 admins
  adminWs.events.length = 0;
  const promo = await req(`/api/groups/${msgGroupId}/admin`, {
    method: "POST",
    token: tokens[admin],
    body: { username: member, admin: true },
  });
  check("F3: promove membro a admin (REST)", promo.status === 200, String(promo.status));
  ev = await waitFor(adminWs.events, "group_updated");
  const adminCount =
    ev && Array.isArray(ev.payload.members)
      ? ev.payload.members.filter((m) => m.isAdmin).length
      : 0;
  check(
    "F3: group_updated com 2 administradores",
    adminCount === 2,
    JSON.stringify(ev && ev.payload.members),
  );

  // 20. start_call (voz) é relayado ao outro lado com kind
  memberWs.events.length = 0;
  adminWs.ws.send(
    JSON.stringify({
      type: "start_call",
      payload: { chatId: msgGroupId, from: admin, to: member, kind: "voice", offer: { sdp: "x" } },
    }),
  );
  ev = await waitFor(memberWs.events, "start_call");
  check(
    "F4: start_call entregue com kind voice",
    !!ev && ev.payload.kind === "voice" && ev.payload.from === admin,
    JSON.stringify(ev && ev.payload),
  );

  // 21. accept_call volta para o chamador
  adminWs.events.length = 0;
  memberWs.ws.send(
    JSON.stringify({
      type: "accept_call",
      payload: { chatId: msgGroupId, from: member, to: admin, answer: { sdp: "y" } },
    }),
  );
  ev = await waitFor(adminWs.events, "accept_call");
  check(
    "F4: accept_call entregue ao chamador",
    !!ev && ev.payload.from === member,
    JSON.stringify(ev && ev.payload),
  );

  // 22. end_call encerra nos dois sentidos
  adminWs.events.length = 0;
  memberWs.ws.send(
    JSON.stringify({ type: "end_call", payload: { chatId: msgGroupId, from: member, to: admin } }),
  );
  ev = await waitFor(adminWs.events, "end_call");
  check(
    "F4: end_call entregue ao chamador",
    !!ev && ev.payload.from === member,
    JSON.stringify(ev && ev.payload),
  );

  // 23. start_call de não-participante do chat é bloqueado
  adminWs.events.length = 0;
  guestWs.ws.send(
    JSON.stringify({
      type: "start_call",
      payload: { chatId: msgGroupId, from: guest, to: admin, kind: "voice" },
    }),
  );
  await new Promise((r) => setTimeout(r, 400));
  check(
    "F4: start_call de não-participante bloqueado",
    !adminWs.events.find((e) => e.type === "start_call"),
    JSON.stringify(adminWs.events.map((e) => e.type)),
  );

  // 24. histórico de chamadas via REST (linhas gravadas pelo relay)
  const callsRes = await req("/api/calls", { token: tokens[admin] });
  check(
    "F4: GET /api/calls devolve histórico",
    callsRes.status === 200 &&
      Array.isArray(callsRes.data) &&
      callsRes.data.some((c) => c.chatId === msgGroupId && c.kind === "voice"),
    JSON.stringify({ status: callsRes.status, n: callsRes.data?.length }),
  );

  // 25. start_call de grupo preserva o roster de participantes
  memberWs.events.length = 0;
  adminWs.ws.send(
    JSON.stringify({
      type: "start_call",
      payload: {
        chatId: msgGroupId,
        from: admin,
        to: member,
        kind: "video",
        offer: { sdp: "group" },
        participants: [admin, member, guest],
      },
    }),
  );
  ev = await waitFor(memberWs.events, "start_call");
  check(
    "F4: start_call de grupo entrega participants",
    !!ev &&
      Array.isArray(ev.payload.participants) &&
      ev.payload.participants.length === 3 &&
      ev.payload.kind === "video",
    JSON.stringify(ev && ev.payload.participants),
  );

  // F6. enquete: mensagem do tipo poll chega e o voto propaga poll_updated
  memberWs.events.length = 0;
  adminWs.ws.send(
    JSON.stringify({
      type: "chat_message",
      payload: {
        chatId: msgGroupId,
        type: "poll",
        content: JSON.stringify({ q: "Prefere café?", opts: ["Sim", "Não"] }),
      },
    }),
  );
  ev = await waitFor(memberWs.events, "chat_message");
  const pollId = ev?.payload?.id;
  check(
    "F6: poll entregue com votes []",
    !!ev &&
      ev.payload.type === "poll" &&
      Array.isArray(ev.payload.votes) &&
      ev.payload.votes.length === 0,
    JSON.stringify(ev && ev.payload),
  );

  memberWs.events.length = 0;
  adminWs.events.length = 0;
  adminWs.ws.send(JSON.stringify({ type: "poll_vote", payload: { messageId: pollId, choice: 1 } }));
  ev = await waitFor(memberWs.events, "poll_updated");
  check(
    "F6: poll_updated chega com o voto contado",
    !!ev &&
      ev.payload.messageId === pollId &&
      ev.payload.votedBy === admin &&
      Array.isArray(ev.payload.votes) &&
      ev.payload.votes.some((v) => v.choice === 1 && v.count === 1),
    JSON.stringify(ev && ev.payload),
  );

  // voto fora da faixa de opções é ignorado
  memberWs.events.length = 0;
  adminWs.events.length = 0;
  adminWs.ws.send(
    JSON.stringify({ type: "poll_vote", payload: { messageId: pollId, choice: 99 } }),
  );
  await new Promise((r) => setTimeout(r, 400));
  check(
    "F6: poll_vote fora do intervalo é ignorado",
    !adminWs.events.find((e) => e.type === "poll_updated"),
    JSON.stringify(adminWs.events.map((e) => e.type)),
  );

  // enquete malformada é recusada (não vira chat_message)
  memberWs.events.length = 0;
  adminWs.ws.send(
    JSON.stringify({
      type: "chat_message",
      payload: { chatId: msgGroupId, type: "poll", content: "não é json" },
    }),
  );
  await new Promise((r) => setTimeout(r, 400));
  check(
    "F6: poll malformada é recusada",
    !memberWs.events.find((e) => e.type === "chat_message"),
    JSON.stringify(memberWs.events.map((e) => e.type)),
  );

  // F6. mensagem efêmera nasce com expiresAt
  memberWs.events.length = 0;
  adminWs.ws.send(
    JSON.stringify({
      type: "chat_message",
      payload: { chatId: msgGroupId, content: "some daqui a 24h", type: "text", ephemeral: true },
    }),
  );
  ev = await waitFor(memberWs.events, "chat_message");
  check(
    "F6: efêmera entregue com expiresAt futuro",
    !!ev &&
      typeof ev.payload.expiresAt === "string" &&
      Date.parse(ev.payload.expiresAt) > Date.now(),
    JSON.stringify(ev && ev.payload && ev.payload.expiresAt),
  );

  // F6. TTL escolhido pelo cliente (1 min) é respeitado no expiresAt
  memberWs.events.length = 0;
  const beforeTtl = Date.now();
  adminWs.ws.send(
    JSON.stringify({
      type: "chat_message",
      payload: {
        chatId: msgGroupId,
        content: "some em 1 minuto",
        type: "text",
        ephemeral: true,
        ephemeralTtl: 60,
      },
    }),
  );
  ev = await waitFor(memberWs.events, "chat_message");
  const ttlMs = ev ? Date.parse(ev.payload.expiresAt) - beforeTtl : -1;
  check(
    "F6: ephemeralTtl=60 gera expiresAt ~1 min",
    !!ev && ttlMs > 50_000 && ttlMs < 70_000,
    JSON.stringify({ ttlMs, expiresAt: ev && ev.payload.expiresAt }),
  );

  // F6. TTL fora da whitelist cai no default de 24h
  memberWs.events.length = 0;
  const beforeDefault = Date.now();
  adminWs.ws.send(
    JSON.stringify({
      type: "chat_message",
      payload: {
        chatId: msgGroupId,
        content: "ttl inválido",
        type: "text",
        ephemeral: true,
        ephemeralTtl: 42,
      },
    }),
  );
  ev = await waitFor(memberWs.events, "chat_message");
  const defMs = ev ? Date.parse(ev.payload.expiresAt) - beforeDefault : -1;
  check(
    "F6: ephemeralTtl inválido cai no default de 24h",
    !!ev && defMs > 86_000_000 && defMs < 87_000_000,
    JSON.stringify({ defMs }),
  );

  // F6. apagar o chat da IA limpa o histórico e não quebra a participação
  memberWs.events.length = 0;
  memberWs.ws.send(JSON.stringify({ type: "delete_chat", payload: { chatId: "gemini" } }));
  ev = await waitFor(memberWs.events, "clear_chat");
  check(
    "F6: delete_chat no gemini responde clear_chat (não delete_chat)",
    !!ev && ev.payload.chatId === "gemini",
    JSON.stringify(ev && ev.payload),
  );

  memberWs.events.length = 0;
  memberWs.ws.send(
    JSON.stringify({
      type: "chat_message",
      payload: { chatId: "gemini", content: "continuo podendo falar com a IA", type: "text" },
    }),
  );
  ev = await waitFor(memberWs.events, "chat_message");
  check(
    "F6: mensagens no gemini seguem funcionando após apagar",
    !!ev && ev.payload.chatId === "gemini" && ev.payload.sender === member,
    JSON.stringify(ev && ev.payload),
  );
  // O reply do bot (sem chave vem o aviso) entra no chat compartilhado: guarda
  // o id para apagar junto na limpeza e não sujar o histórico real.
  const f6AiReply = await waitFor(
    memberWs.events.filter((e) => e.type === "chat_message" && e.payload?.sender === "Gemini"),
    "chat_message",
    6000,
  );
  const f6AiReplyId = f6AiReply?.payload?.id;

  // F7. reconexão: derruba o socket, religa e confirma que o broadcast volta
  // a chegar (o cliente reflete isso com a fila + refreshChats no onopen).
  const f7Group = await req("/api/groups", {
    method: "POST",
    token: tokens[admin],
    body: { name: `WS Reconnect ${suffix}`, members: [guest] },
  });
  const f7GroupId = f7Group.data.group.id;
  guestWs.ws.close();
  await new Promise((r) => setTimeout(r, 300));
  let guest2 = null;
  try {
    guest2 = await connect(tokens[guest]);
  } catch {}
  check(
    "F7: reconexão do socket autentica de novo",
    !!guest2 && !!guest2.ws,
    guest2 ? "" : "connect falhou",
  );

  if (guest2) {
    adminWs.events.length = 0;
    guest2.events.length = 0;
    adminWs.ws.send(
      JSON.stringify({
        type: "chat_message",
        payload: { chatId: f7GroupId, content: "pós reconexão", type: "text" },
      }),
    );
    ev = await waitFor(guest2.events, "chat_message");
    check(
      "F7: cliente reconectado recebe o broadcast",
      !!ev && ev.payload.content === "pós reconexão" && ev.payload.chatId === f7GroupId,
      JSON.stringify(ev && ev.payload && ev.payload.content),
    );
    // a conexão original do admin segue viva (a remoção do grupo é via REST)
    await req(`/api/groups/${f7GroupId}/leave`, { method: "POST", token: tokens[guest] });
    await req(`/api/groups/${f7GroupId}/leave`, { method: "POST", token: tokens[admin] });
    guest2.ws.close();
  }

  // F9. Documento chega como `file` com o nome saneado; legenda de mídia
  // chega no `content` da imagem.
  adminWs.events.length = 0;
  memberWs.events.length = 0;
  adminWs.ws.send(
    JSON.stringify({
      type: "chat_message",
      payload: {
        chatId: msgGroupId,
        content: "../../notas f9.pdf",
        type: "file",
        mediaUrl: "/uploads/f9.pdf",
      },
    }),
  );
  let f9ev = await waitFor(memberWs.events, "chat_message");
  check(
    "F9: mensagem file entregue com nome saneado",
    !!f9ev &&
      f9ev.payload.type === "file" &&
      f9ev.payload.content === ".._.._notas f9.pdf" &&
      f9ev.payload.mediaUrl === "/uploads/f9.pdf",
    JSON.stringify(f9ev && { t: f9ev.payload.type, c: f9ev.payload.content }),
  );

  adminWs.events.length = 0;
  memberWs.events.length = 0;
  adminWs.ws.send(
    JSON.stringify({
      type: "chat_message",
      payload: {
        chatId: msgGroupId,
        content: "legenda da foto f9",
        type: "image",
        mediaUrl: "/uploads/f9.webp",
      },
    }),
  );
  f9ev = await waitFor(memberWs.events, "chat_message");
  check(
    "F9: legenda chega no content da imagem",
    !!f9ev && f9ev.payload.type === "image" && f9ev.payload.content === "legenda da foto f9",
    JSON.stringify(f9ev && { t: f9ev.payload.type, c: f9ev.payload.content }),
  );

  /* ---------------- F17: presença respeita a privacidade ---------------- */
  try {
    const mark = memberWs.events.length;
    const upd = await req("/api/user", {
      method: "PUT",
      token: tokens[admin],
      body: { hideOnline: true, hideLastSeen: true },
    });
    const pres = await waitFor(memberWs.events.slice(mark), "user_status", 3000);
    check(
      "F17: ocultar presença reemite user_status mascarado",
      upd.status === 200 &&
        !!pres &&
        pres.payload.userId === admin &&
        pres.payload.isOnline === false &&
        pres.payload.lastSeen === null,
      JSON.stringify(pres && pres.payload),
    );
    // Volta a presença visível para não afetar o restante da suíte.
    await req("/api/user", {
      method: "PUT",
      token: tokens[admin],
      body: { hideOnline: false, hideLastSeen: false },
    });
  } catch (err) {
    check("F17: presença mascarada", false, err.message);
  }

  // limpa o grupo de mensagens
  await req(`/api/groups/${msgGroupId}/leave`, { method: "POST", token: tokens[member] });
  await req(`/api/groups/${msgGroupId}/leave`, { method: "POST", token: tokens[admin] });

  adminWs.ws.close();
  memberWs.ws.close();
  guestWs.ws.close();

  // Limpa os usuários criados pela suíte: o banco fica só com contas reais.
  try {
    const { default: Database } = await import("better-sqlite3");
    const db = new Database("chat.db");
    const testUsers = [...users, `ws_new_${suffix}`];
    const inC = testUsers.map(() => "?").join(",");
    if (f6AiReplyId) {
      db.prepare("DELETE FROM reactions WHERE message_id = ?").run(f6AiReplyId);
      db.prepare("DELETE FROM message_reads WHERE message_id = ?").run(f6AiReplyId);
      db.prepare("DELETE FROM messages WHERE id = ?").run(f6AiReplyId);
    }
    db.prepare(`DELETE FROM quick_replies WHERE username IN (${inC})`).run(...testUsers);
    db.prepare(`DELETE FROM chat_clears WHERE username IN (${inC})`).run(...testUsers);
    db.prepare(
      `DELETE FROM poll_votes WHERE message_id IN (SELECT id FROM messages WHERE sender IN (${inC}))`,
    ).run(...testUsers);
    db.prepare(`DELETE FROM reactions WHERE user_id IN (${inC})`).run(...testUsers);
    db.prepare(
      `DELETE FROM reactions WHERE message_id IN (SELECT id FROM messages WHERE sender IN (${inC}))`,
    ).run(...testUsers);
    db.prepare(
      `DELETE FROM message_reads WHERE message_id IN (SELECT id FROM messages WHERE sender IN (${inC}))`,
    ).run(...testUsers);
    db.prepare(`DELETE FROM messages WHERE sender IN (${inC})`).run(...testUsers);
    db.prepare(`DELETE FROM message_reads WHERE username IN (${inC})`).run(...testUsers);
    db.prepare(`DELETE FROM chat_members WHERE username IN (${inC})`).run(...testUsers);
    db.prepare(`DELETE FROM contacts WHERE owner IN (${inC})`).run(...testUsers);
    db.prepare(`DELETE FROM calls WHERE caller IN (${inC}) OR callee IN (${inC})`).run(
      ...testUsers,
      ...testUsers,
    );
    db.prepare(`DELETE FROM users WHERE username IN (${inC})`).run(...testUsers);
    db.close();
    console.log(`Limpeza: ${testUsers.length} usuários de teste removidos.`);
  } catch (err) {
    console.error("Limpeza de usuários de teste falhou:", err.message);
  }

  console.log(failures === 0 ? "\nTODOS OS TESTES WS PASSARAM" : `\n${failures} FALHA(S)`);
  process.exit(failures === 0 ? 0 : 1);
};

main().catch((err) => {
  console.error("ERRO:", err);
  process.exit(1);
});

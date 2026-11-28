// End-to-end test for the group management API.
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
const users = ["g_admin", "g_member", "g_guest"].map((n) => `${n}_${suffix}`);
const tokens = {};

const login = async (username, password) => {
  let r = await req("/api/login", { method: "POST", body: { username, password } });
  if (r.status !== 200) {
    r = await req("/api/register", { method: "POST", body: { username, password } });
  }
  if (r.status !== 200)
    throw new Error(`auth failed for ${username}: ${r.status} ${JSON.stringify(r.data)}`);
  return r.data.token;
};

const main = async () => {
  for (const u of users) tokens[u] = await login(u, "senha-teste-123");
  const [admin, member, guest] = users;

  // --- create -------------------------------------------------------------
  const created = await req("/api/groups", {
    method: "POST",
    token: tokens[admin],
    body: { name: `Grupo Teste ${suffix}`, members: [member] },
  });
  check(
    "criar grupo",
    created.status === 200 && created.data.success,
    JSON.stringify(created.data),
  );
  const groupId = created.data?.group?.id;
  if (!groupId) throw new Error("sem group id");
  check("criador vira admin", created.data.group.isAdmin === true);
  check(
    "memberCount inicial",
    created.data.group.memberCount === 2,
    String(created.data.group.memberCount),
  );

  // --- list chats ---------------------------------------------------------
  const chatsAdmin = await req("/api/chats", { token: tokens[admin] });
  const chatRow = (chatsAdmin.data || []).find((c) => c.id === groupId);
  check(
    "grupo aparece na lista com memberCount/isAdmin",
    !!chatRow && chatRow.memberCount === 2 && chatRow.isAdmin === true,
    JSON.stringify(chatRow && { memberCount: chatRow.memberCount, isAdmin: chatRow.isAdmin }),
  );

  const chatsMember = await req("/api/chats", { token: tokens[member] });
  const memberRow = (chatsMember.data || []).find((c) => c.id === groupId);
  check(
    "não-admin vê isAdmin=false",
    !!memberRow && memberRow.isAdmin === false,
    JSON.stringify(memberRow && { isAdmin: memberRow.isAdmin }),
  );

  // --- members ------------------------------------------------------------
  const members = await req(`/api/groups/${groupId}/members`, { token: tokens[member] });
  check(
    "listar membros",
    members.status === 200 && members.data.members?.length === 2,
    JSON.stringify(
      members.data?.members?.map((m) => `${m.username}:${m.isAdmin ? "admin" : "member"}`),
    ),
  );
  check("admin aparece primeiro", members.data.members?.[0]?.username === admin);

  // --- permissions --------------------------------------------------------
  const forbidden = await req(`/api/groups/${groupId}/members`, {
    method: "POST",
    token: tokens[member],
    body: { username: guest },
  });
  check("não-admin não adiciona", forbidden.status === 403, String(forbidden.status));

  const renamedByMember = await req(`/api/groups/${groupId}`, {
    method: "PUT",
    token: tokens[member],
    body: { name: "Hackeado" },
  });
  check("não-admin não renomeia", renamedByMember.status === 403, String(renamedByMember.status));

  // --- admin actions ------------------------------------------------------
  const added = await req(`/api/groups/${groupId}/members`, {
    method: "POST",
    token: tokens[admin],
    body: { username: guest },
  });
  check(
    "admin adiciona participante",
    added.status === 200 && added.data.memberCount === 3,
    JSON.stringify(added.data),
  );

  const dup = await req(`/api/groups/${groupId}/members`, {
    method: "POST",
    token: tokens[admin],
    body: { username: guest },
  });
  check("duplicado rejeitado", dup.status === 409, String(dup.status));

  const renamed = await req(`/api/groups/${groupId}`, {
    method: "PUT",
    token: tokens[admin],
    body: { name: `Renomeado ${suffix}` },
  });
  check(
    "admin renomeia",
    renamed.status === 200 && renamed.data.name?.includes("Renomeado"),
    JSON.stringify(renamed.data),
  );

  const transfer = await req(`/api/groups/${groupId}/admin`, {
    method: "POST",
    token: tokens[admin],
    body: { username: member },
  });
  check(
    "transferir admin",
    transfer.status === 200 && transfer.data.admin === member,
    JSON.stringify(transfer.data),
  );

  const afterTransfer = await req(`/api/groups/${groupId}/members`, { token: tokens[member] });
  check(
    "novo admin é o member",
    afterTransfer.data.isAdmin === true &&
      afterTransfer.data.members.find((m) => m.username === member)?.isAdmin === true,
  );
  check(
    "antigo admin perdeu admin",
    afterTransfer.data.members.find((m) => m.username === admin)?.isAdmin === false,
  );

  const oldAdminRename = await req(`/api/groups/${groupId}`, {
    method: "PUT",
    token: tokens[admin],
    body: { name: "De novo" },
  });
  check(
    "antigo admin não renomeia mais",
    oldAdminRename.status === 403,
    String(oldAdminRename.status),
  );

  // --- removal / leave ----------------------------------------------------
  const removed = await req(`/api/groups/${groupId}/members/${guest}`, {
    method: "DELETE",
    token: tokens[member],
  });
  check(
    "novo admin remove participante",
    removed.status === 200 && removed.data.memberCount === 2,
    JSON.stringify(removed.data),
  );

  const selfRemove = await req(`/api/groups/${groupId}/members/${member}`, {
    method: "DELETE",
    token: tokens[admin],
  });
  check("não-admin não remove admin", selfRemove.status === 403, String(selfRemove.status));

  const leaveAdmin = await req(`/api/groups/${groupId}/leave`, {
    method: "POST",
    token: tokens[member],
  });
  check(
    "admin sai e admin é redistribuído",
    leaveAdmin.status === 200 && leaveAdmin.data.memberCount === 1,
    JSON.stringify(leaveAdmin.data),
  );

  const remaining = await req(`/api/groups/${groupId}/members`, { token: tokens[admin] });
  check(
    "restante virou admin",
    remaining.data.members?.[0]?.username === admin &&
      remaining.data.members?.[0]?.isAdmin === true,
    JSON.stringify(remaining.data),
  );

  const leaveLast = await req(`/api/groups/${groupId}/leave`, {
    method: "POST",
    token: tokens[admin],
  });
  check(
    "último membro sai => grupo apagado",
    leaveLast.status === 200 && leaveLast.data.deleted === true,
    JSON.stringify(leaveLast.data),
  );

  const chatsAfter = await req("/api/chats", { token: tokens[admin] });
  check("grupo sumiu da lista", !(chatsAfter.data || []).some((c) => c.id === groupId));

  const ghost = await req(`/api/groups/${groupId}/members`, { token: tokens[admin] });
  check("grupo inexistente nega acesso", ghost.status === 403, String(ghost.status));

  // --- auth / sessão -------------------------------------------------------
  const noAuth = await req("/api/chats");
  check("sem token => 401", noAuth.status === 401, String(noAuth.status));

  const badLogin = await req("/api/login", {
    method: "POST",
    body: { username: admin, password: "senha-errada" },
  });
  check("senha errada => 401", badLogin.status === 401, String(badLogin.status));

  const badToken = await req("/api/chats", { token: "token-invalido" });
  check("token inválido => 401", badToken.status === 401, String(badToken.status));

  const me = await req("/api/me", { token: tokens[admin] });
  check(
    "/api/me devolve perfil com role",
    me.status === 200 && me.data.role === "user" && me.data.username === admin,
    JSON.stringify({ role: me.data?.role }),
  );

  const adminDenied = await req("/api/admin/stats", { token: tokens[admin] });
  check("não-admin não acessa /api/admin", adminDenied.status === 403, String(adminDenied.status));

  const shortRegister = await req("/api/register", {
    method: "POST",
    body: { username: "x", password: "123" },
  });
  check("registro inválido => 400", shortRegister.status === 400, String(shortRegister.status));

  // --- mensagens (REST) ----------------------------------------------------
  const msgGroup = await req("/api/groups", {
    method: "POST",
    token: tokens[admin],
    body: { name: `Msg Grupo ${suffix}`, members: [member] },
  });
  const msgGroupId = msgGroup.data?.group?.id;
  check("grupo dedicado a mensagens criado", !!msgGroupId, JSON.stringify(msgGroup.data));

  const listMsgs = await req(`/api/messages/${msgGroupId}`, { token: tokens[admin] });
  check(
    "GET /api/messages => array",
    listMsgs.status === 200 && Array.isArray(listMsgs.data),
    String(listMsgs.status),
  );

  const outsiderMsgs = await req(`/api/messages/${msgGroupId}`, { token: tokens[guest] });
  check(
    "fora do grupo => 403 nas mensagens",
    outsiderMsgs.status === 403,
    String(outsiderMsgs.status),
  );

  await req(`/api/groups/${msgGroupId}/leave`, { method: "POST", token: tokens[member] });
  const leaveMsgGroup = await req(`/api/groups/${msgGroupId}/leave`, {
    method: "POST",
    token: tokens[admin],
  });
  check(
    "grupo de mensagens apagado no fim",
    leaveMsgGroup.status === 200 && leaveMsgGroup.data.deleted === true,
    JSON.stringify(leaveMsgGroup.data),
  );

  console.log(failures === 0 ? "\nTODOS OS TESTES PASSARAM" : `\n${failures} FALHA(S)`);
  process.exit(failures === 0 ? 0 : 1);
};

main().catch((err) => {
  console.error("ERRO:", err);
  process.exit(1);
});

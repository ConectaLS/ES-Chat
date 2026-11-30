// End-to-end test for the group management API.
import { createHmac } from "node:crypto";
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

// Upload multipart (F9): mesmo formato do form do app (campo "file").
const uploadReq = async (path, filename, mime, buffer, token) => {
  const fd = new FormData();
  fd.append("file", new Blob([buffer], { type: mime }), filename);
  const res = await fetch(`${BASE}${path}`, {
    method: "POST",
    headers: token ? { Authorization: `Bearer ${token}` } : {},
    body: fd,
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

  // --- Fase 11: testes E2E por papel — todos os endpoints admin ------------
  const adminBattery = [
    ["GET", "/api/admin/users", undefined],
    ["POST", `/api/admin/users/${member}/role`, { role: "user" }],
    ["POST", `/api/admin/users/${member}/ban`, { banned: true }],
    ["POST", `/api/admin/users/${member}/password`, { newPassword: "x" }],
    ["GET", "/api/admin/messages", undefined],
    ["DELETE", "/api/admin/messages/1", undefined],
    ["DELETE", `/api/admin/users/${guest}`, undefined],
    ["GET", "/api/admin/health", undefined],
  ];
  for (const [method, url, body] of adminBattery) {
    const r = await req(url, { method, token: tokens[admin], body });
    check(
      `F11: ${method} ${url.split("?")[0]} negado p/ não-admin => 403`,
      r.status === 403,
      String(r.status),
    );
  }
  const adminNoToken = await req("/api/admin/users");
  check(
    "F11: /api/admin/users sem token => 401",
    adminNoToken.status === 401,
    String(adminNoToken.status),
  );

  const shortRegister = await req("/api/register", {
    method: "POST",
    body: { username: "x", password: "123" },
  });
  check("registro inválido => 400", shortRegister.status === 400, String(shortRegister.status));

  // --- contatos salvos -----------------------------------------------------
  const addContact = await req("/api/contacts", {
    method: "POST",
    token: tokens[admin],
    body: { label: "Amigo", username: member },
  });
  check(
    "salvar contato por username",
    addContact.status === 200 && !!addContact.data.id,
    JSON.stringify(addContact.data),
  );

  const dupContact = await req("/api/contacts", {
    method: "POST",
    token: tokens[admin],
    body: { username: member },
  });
  check("contato duplicado => 400", dupContact.status === 400, String(dupContact.status));

  const emptyContact = await req("/api/contacts", {
    method: "POST",
    token: tokens[admin],
    body: { label: "vazio" },
  });
  check(
    "contato sem username/phone => 400",
    emptyContact.status === 400,
    String(emptyContact.status),
  );

  const listContacts = await req("/api/contacts", { token: tokens[admin] });
  const matched = (listContacts.data || []).find((c) => c.contactUsername === member);
  check(
    "contato registrado casado (registered=true)",
    listContacts.status === 200 && matched?.registered === true && matched?.username === member,
    JSON.stringify(matched),
  );

  // Contato por telefone: registra usuário novo com phone e vê o casamento.
  // Telefone único por execução para não colidir com resíduos de testes antigos.
  const phoneDigits = "119" + Date.now().toString().slice(-8);
  const phoneUser = `g_phone_${suffix}`;
  const savedByPhone = await req("/api/contacts", {
    method: "POST",
    token: tokens[member],
    body: { label: "Telefone Teste", phone: `55${phoneDigits}` },
  });
  check("salvar contato por telefone", savedByPhone.status === 200, String(savedByPhone.status));

  const regWithPhone = await req("/api/register", {
    method: "POST",
    body: { username: phoneUser, password: "senha-teste-123", phone: phoneDigits },
  });
  check("registro com telefone", regWithPhone.status === 200, JSON.stringify(regWithPhone.data));

  const listAfterReg = await req("/api/contacts", { token: tokens[member] });
  const phoneMatch = (listAfterReg.data || []).find((c) => c.contactPhone === phoneDigits);
  check(
    "contato por telefone casa após registro (55 normalizado)",
    phoneMatch?.registered === true && phoneMatch?.username === phoneUser,
    JSON.stringify(phoneMatch),
  );

  const delContact = await req(`/api/contacts/${addContact.data.id}`, {
    method: "DELETE",
    token: tokens[admin],
  });
  check("remover contato", delContact.status === 200, String(delContact.status));

  const delForeign = await req(`/api/contacts/${savedByPhone.data.id}`, {
    method: "DELETE",
    token: tokens[admin],
  });
  check(
    "não remove contato de outro usuário => 404",
    delForeign.status === 404,
    String(delForeign.status),
  );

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
    "GET /api/messages => {messages, hasMore}",
    listMsgs.status === 200 &&
      Array.isArray(listMsgs.data?.messages) &&
      typeof listMsgs.data?.hasMore === "boolean",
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

  // --- upload (otimização sharp + bloqueio de tipo) ------------------------
  const png1x1 = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
    "base64",
  );
  const fd = new FormData();
  fd.append("file", new Blob([png1x1], { type: "image/png" }), "pixel.png");
  const upRes = await fetch(`${BASE}/api/upload`, {
    method: "POST",
    headers: { Authorization: `Bearer ${tokens[admin]}` },
    body: fd,
  });
  const upData = await upRes.json().catch(() => null);
  check(
    "upload png aceito e convertido para .webp",
    upRes.status === 200 && /\.webp$/.test(upData?.url || ""),
    JSON.stringify(upData),
  );

  const fdHtml = new FormData();
  fdHtml.append("file", new Blob(["<h1>x</h1>"], { type: "text/html" }), "x.html");
  const upHtml = await fetch(`${BASE}/api/upload`, {
    method: "POST",
    headers: { Authorization: `Bearer ${tokens[admin]}` },
    body: fdHtml,
  });
  check("upload html => 400", upHtml.status === 400, String(upHtml.status));

  // --- Fase 3: convite, descrição, foto, permissões, broadcast, exclusão ---
  const f3 = await req("/api/groups", {
    method: "POST",
    token: tokens[admin],
    body: { name: `F3 Grupo ${suffix}`, members: [member] },
  });
  const f3Id = f3.data?.group?.id;
  check("F3: grupo criado", !!f3Id, JSON.stringify(f3.data));

  const f3Info = await req(`/api/groups/${f3Id}/members`, { token: tokens[admin] });
  check(
    "F3: members devolve inviteCode/about/adminsOnlySend",
    f3Info.status === 200 &&
      !!f3Info.data.inviteCode &&
      f3Info.data.about === "" &&
      f3Info.data.adminsOnlySend === false,
    JSON.stringify({
      inviteCode: f3Info.data?.inviteCode,
      about: f3Info.data?.about,
      adminsOnlySend: f3Info.data?.adminsOnlySend,
    }),
  );

  const putAbout = await req(`/api/groups/${f3Id}`, {
    method: "PUT",
    token: tokens[admin],
    body: { about: "Descrição do grupo F3" },
  });
  check(
    "F3: PUT about persiste",
    putAbout.status === 200 && putAbout.data.about === "Descrição do grupo F3",
    JSON.stringify(putAbout.data),
  );

  const putAvatarBad = await req(`/api/groups/${f3Id}`, {
    method: "PUT",
    token: tokens[admin],
    body: { avatar: "javascript:alert(1)" },
  });
  check("F3: avatar javascript: => 400", putAvatarBad.status === 400, String(putAvatarBad.status));

  const putAvatarOk = await req(`/api/groups/${f3Id}`, {
    method: "PUT",
    token: tokens[admin],
    body: { avatar: "https://example.com/g.png" },
  });
  check(
    "F3: avatar https => 200",
    putAvatarOk.status === 200 && putAvatarOk.data.avatar === "https://example.com/g.png",
    JSON.stringify(putAvatarOk.data),
  );

  const putNoAdmin = await req(`/api/groups/${f3Id}`, {
    method: "PUT",
    token: tokens[member],
    body: { about: "hack" },
  });
  check("F3: não-admin PUT => 403", putNoAdmin.status === 403, String(putNoAdmin.status));

  const putLock = await req(`/api/groups/${f3Id}`, {
    method: "PUT",
    token: tokens[admin],
    body: { adminsOnlySend: true },
  });
  check(
    "F3: travar só-admins-enviam",
    putLock.status === 200 && putLock.data.adminsOnlySend === true,
    JSON.stringify(putLock.data),
  );

  const joinOk = await req("/api/groups/join", {
    method: "POST",
    token: tokens[guest],
    body: { code: f3Info.data.inviteCode },
  });
  check(
    "F3: join por convite",
    joinOk.status === 200 && joinOk.data.chatId === f3Id,
    JSON.stringify(joinOk.data),
  );

  const joinAgain = await req("/api/groups/join", {
    method: "POST",
    token: tokens[guest],
    body: { code: f3Info.data.inviteCode },
  });
  check("F3: join duplicado => 409", joinAgain.status === 409, String(joinAgain.status));

  const joinBad = await req("/api/groups/join", {
    method: "POST",
    token: tokens[guest],
    body: { code: "nao-existe" },
  });
  check("F3: convite inválido => 404", joinBad.status === 404, String(joinBad.status));

  const promote = await req(`/api/groups/${f3Id}/admin`, {
    method: "POST",
    token: tokens[admin],
    body: { username: member, admin: true },
  });
  check("F3: promover 2º admin", promote.status === 200, String(promote.status));

  const demote = await req(`/api/groups/${f3Id}/admin`, {
    method: "POST",
    token: tokens[admin],
    body: { username: member, admin: false },
  });
  check("F3: rebaixar admin", demote.status === 200, String(demote.status));

  const demoteLast = await req(`/api/groups/${f3Id}/admin`, {
    method: "POST",
    token: tokens[admin],
    body: { username: admin, admin: false },
  });
  check(
    "F3: último admin não sai do cargo => 400",
    demoteLast.status === 400,
    String(demoteLast.status),
  );

  const bc = await req("/api/broadcast", {
    method: "POST",
    token: tokens[admin],
    body: { chats: [f3Id], content: "olá broadcast" },
  });
  check("F3: broadcast sent=1", bc.status === 200 && bc.data.sent === 1, JSON.stringify(bc.data));

  const bcMsgs = await req(`/api/messages/${f3Id}`, { token: tokens[member] });
  check(
    "F3: broadcast entregue nas mensagens",
    (bcMsgs.data?.messages || []).some((m) => m.content === "olá broadcast"),
    String(bcMsgs.status),
  );

  const bcEmpty = await req("/api/broadcast", {
    method: "POST",
    token: tokens[admin],
    body: { chats: [f3Id], content: "   " },
  });
  check("F3: broadcast vazio => 400", bcEmpty.status === 400, String(bcEmpty.status));

  const bcOut = await req("/api/broadcast", {
    method: "POST",
    token: tokens[guest],
    body: { chats: ["group-inexistente"], content: "x" },
  });
  check(
    "F3: broadcast sem participação => sent 0",
    bcOut.status === 200 && bcOut.data.sent === 0,
    JSON.stringify(bcOut.data),
  );

  const delNoAdmin = await req(`/api/groups/${f3Id}/delete`, {
    method: "POST",
    token: tokens[member],
  });
  check("F3: delete por não-admin => 403", delNoAdmin.status === 403, String(delNoAdmin.status));

  const delOk = await req(`/api/groups/${f3Id}/delete`, {
    method: "POST",
    token: tokens[admin],
  });
  check(
    "F3: delete por admin",
    delOk.status === 200 && delOk.data.deleted === true,
    JSON.stringify(delOk.data),
  );

  const afterDel = await req(`/api/groups/${f3Id}/members`, { token: tokens[admin] });
  check("F3: grupo excluído => 403", afterDel.status === 403, String(afterDel.status));

  // --- Fase 5: perfil (capa/dob), privacidade, senha e status de texto ----
  const f5Put = await req("/api/user", {
    method: "PUT",
    token: tokens[admin],
    body: {
      cover: "https://example.com/capa.png",
      dob: "1995-07-20",
      hideLastSeen: true,
      hideOnline: true,
    },
  });
  check(
    "F5: PUT /api/user salva capa/dob/privacidade",
    f5Put.status === 200 &&
      f5Put.data.cover === "https://example.com/capa.png" &&
      f5Put.data.dob === "1995-07-20" &&
      f5Put.data.hideLastSeen === true &&
      f5Put.data.hideOnline === true,
    JSON.stringify({
      cover: f5Put.data?.cover,
      dob: f5Put.data?.dob,
      hideLastSeen: f5Put.data?.hideLastSeen,
    }),
  );

  const f5BadCover = await req("/api/user", {
    method: "PUT",
    token: tokens[admin],
    body: { cover: "javascript:alert(1)" },
  });
  check("F5: capa javascript: => 400", f5BadCover.status === 400, String(f5BadCover.status));

  const f5Me = await req("/api/me", { token: tokens[admin] });
  check(
    "F5: /api/me devolve capa e privacidade",
    f5Me.status === 200 &&
      f5Me.data.cover === "https://example.com/capa.png" &&
      f5Me.data.hideLastSeen === true &&
      f5Me.data.hideOnline === true,
    JSON.stringify({ cover: f5Me.data?.cover }),
  );

  const f5Profile = await req(`/api/user/${admin}`, { token: tokens[member] });
  check(
    "F5: perfil alheio oculta lastSeen (privacidade)",
    f5Profile.status === 200 && f5Profile.data.lastSeen === null,
    JSON.stringify({ lastSeen: f5Profile.data?.lastSeen }),
  );

  const f5PwBad = await req("/api/user/password", {
    method: "POST",
    token: tokens[admin],
    body: { currentPassword: "errada", newPassword: "nova-senha-1" },
  });
  check(
    "F5: troca de senha com atual errada => 401",
    f5PwBad.status === 401,
    String(f5PwBad.status),
  );

  const f5PwShort = await req("/api/user/password", {
    method: "POST",
    token: tokens[admin],
    body: { currentPassword: "senha-teste-123", newPassword: "123" },
  });
  check("F5: nova senha curt => 400", f5PwShort.status === 400, String(f5PwShort.status));

  const f5PwOk = await req("/api/user/password", {
    method: "POST",
    token: tokens[admin],
    body: { currentPassword: "senha-teste-123", newPassword: "senha-nova-999" },
  });
  check(
    "F5: troca de senha ok",
    f5PwOk.status === 200 && f5PwOk.data.success === true,
    String(f5PwOk.status),
  );

  const f5LoginNew = await req("/api/login", {
    method: "POST",
    body: { username: admin, password: "senha-nova-999" },
  });
  check("F5: login com a senha nova", f5LoginNew.status === 200, String(f5LoginNew.status));

  const f5LoginOld = await req("/api/login", {
    method: "POST",
    body: { username: admin, password: "senha-teste-123" },
  });
  check("F5: senha antiga recusada", f5LoginOld.status === 401, String(f5LoginOld.status));

  const f5Status = await req("/api/status", {
    method: "POST",
    token: tokens[admin],
    body: { type: "text", caption: "status de texto f5" },
  });
  check(
    "F5: status de texto criado",
    f5Status.status === 200 && f5Status.data.status?.type === "text",
    JSON.stringify(f5Status.data),
  );

  const f5StatusList = await req("/api/status", { token: tokens[admin] });
  check(
    "F5: status de texto aparece na lista",
    (f5StatusList.data || []).some((s) => s.caption === "status de texto f5"),
    String(f5StatusList.status),
  );

  if (f5Status.data?.status?.id) {
    const f5Del = await req(`/api/status/${f5Status.data.status.id}`, {
      method: "DELETE",
      token: tokens[admin],
    });
    check("F5: status de texto apagado", f5Del.status === 200, String(f5Del.status));
  }

  // --- F6: chat IA, respostas rápidas, enquete e efêmeras -------------------
  const f6Chats = await req("/api/chats", { token: tokens[member] });
  const f6Ai = (f6Chats.data || []).find((c) => c.id === "gemini");
  check(
    "F6: chat IA na lista (dm, online, sem duplicar como grupo)",
    !!f6Ai && f6Ai.type === "dm" && f6Ai.isOnline === true,
    JSON.stringify(f6Ai && { type: f6Ai.type, isOnline: f6Ai.isOnline }),
  );
  check(
    "F6: chat IA não aparece duas vezes",
    (f6Chats.data || []).filter((c) => c.id === "gemini").length === 1,
    String((f6Chats.data || []).filter((c) => c.id === "gemini").length),
  );

  const f6AiMsgs = await req("/api/messages/gemini", { token: tokens[member] });
  check(
    "F6: GET /api/messages/gemini => 200 (é participante)",
    f6AiMsgs.status === 200 && Array.isArray(f6AiMsgs.data?.messages),
    String(f6AiMsgs.status),
  );

  // Respostas rápidas: CRUD completo + limites.
  const f6QrBad = await req("/api/quick-replies", {
    method: "POST",
    token: tokens[member],
    body: { shortcut: "sem-barra", text: "oi" },
  });
  check("F6: atalho sem / => 400", f6QrBad.status === 400, String(f6QrBad.status));

  const f6QrEmpty = await req("/api/quick-replies", {
    method: "POST",
    token: tokens[member],
    body: { shortcut: "/vazio", text: "   " },
  });
  check("F6: texto vazio => 400", f6QrEmpty.status === 400, String(f6QrEmpty.status));

  const f6Qr1 = await req("/api/quick-replies", {
    method: "POST",
    token: tokens[member],
    body: { shortcut: "/abracos", text: "Um abraço!" },
  });
  check(
    "F6: criar resposta rápida",
    f6Qr1.status === 200 && f6Qr1.data.success === true,
    JSON.stringify(f6Qr1.data),
  );

  const f6QrDup = await req("/api/quick-replies", {
    method: "POST",
    token: tokens[member],
    body: { shortcut: "/abracos", text: "Outro texto" },
  });
  check("F6: atalho duplicado => 409", f6QrDup.status === 409, String(f6QrDup.status));

  const f6QrList = await req("/api/quick-replies", { token: tokens[member] });
  check(
    "F6: listagem devolve o atalho criado",
    f6QrList.status === 200 &&
      (f6QrList.data || []).some((q) => q.shortcut === "/abracos" && q.text === "Um abraço!"),
    JSON.stringify(f6QrList.data),
  );

  const f6QrOther = await req("/api/quick-replies", { token: tokens[admin] });
  check(
    "F6: atalhos são por usuário",
    !(f6QrOther.data || []).some((q) => q.shortcut === "/abracos"),
    JSON.stringify(f6QrOther.data),
  );

  const f6QrDelNaN = await req("/api/quick-replies/abc", {
    method: "DELETE",
    token: tokens[member],
  });
  check(
    "F6: DELETE id não-numérico => 404 (não 500)",
    f6QrDelNaN.status === 404,
    String(f6QrDelNaN.status),
  );

  const f6QrDelForeign = await req(`/api/quick-replies/${f6Qr1.data?.id || 0}`, {
    method: "DELETE",
    token: tokens[admin],
  });
  check(
    "F6: não apaga resposta rápida de outro => 404",
    f6QrDelForeign.status === 404,
    String(f6QrDelForeign.status),
  );

  const f6QrDel = await req(`/api/quick-replies/${f6Qr1.data?.id || 0}`, {
    method: "DELETE",
    token: tokens[member],
  });
  check("F6: apagar resposta rápida", f6QrDel.status === 200, String(f6QrDel.status));

  // GIFs exigem autenticação.
  const f6GifsNoAuth = await req("/api/gifs?q=cat");
  check("F6: /api/gifs sem token => 401", f6GifsNoAuth.status === 401, String(f6GifsNoAuth.status));

  // Efêmera: mensagem vencida não aparece no histórico.
  try {
    const { default: Database } = await import("better-sqlite3");
    const f6db = new Database("chat.db");
    const f6Info = f6db
      .prepare(
        "INSERT INTO messages (sender, content, chat_id, type, timestamp, expires_at) VALUES (?, ?, 'gemini', 'text', ?, ?)",
      )
      .run(
        member,
        "efemera-que-ja-venceu",
        new Date(Date.now() - 7200000).toISOString(),
        new Date(Date.now() - 3600000).toISOString(),
      );
    const f6Id = Number(f6Info.lastInsertRowid);
    const f6Alive = f6db
      .prepare(
        "INSERT INTO messages (sender, content, chat_id, type, timestamp, expires_at) VALUES (?, ?, 'gemini', 'text', ?, ?)",
      )
      .run(
        member,
        "efemera-viva",
        new Date().toISOString(),
        new Date(Date.now() + 3600000).toISOString(),
      );
    const f6AliveId = Number(f6Alive.lastInsertRowid);

    const f6Hist = await req("/api/messages/gemini", { token: tokens[member] });
    const f6Contents = (f6Hist.data?.messages || []).map((m) => m.content);
    check(
      "F6: efêmera vencida fora do histórico",
      !f6Contents.includes("efemera-que-ja-venceu"),
      JSON.stringify(f6Contents.slice(-4)),
    );
    const f6AliveMsg = (f6Hist.data?.messages || []).find((m) => m.id === f6AliveId);
    check(
      "F6: efêmera viva aparece com expiresAt",
      !!f6AliveMsg && typeof f6AliveMsg.expiresAt === "string",
      JSON.stringify(f6AliveMsg && f6AliveMsg.expiresAt),
    );

    f6db.prepare("DELETE FROM poll_votes WHERE message_id IN (?, ?)").run(f6Id, f6AliveId);
    f6db.prepare("DELETE FROM reactions WHERE message_id IN (?, ?)").run(f6Id, f6AliveId);
    f6db.prepare("DELETE FROM messages WHERE id IN (?, ?)").run(f6Id, f6AliveId);
    f6db.close();
  } catch (err) {
    check("F6: teste de efêmeras", false, err.message);
  }

  // F8. Paginação + busca server-side (FTS5). Grupo próprio e auto-limpado.
  try {
    const { default: Database } = await import("better-sqlite3");
    const f8Group = await req("/api/groups", {
      method: "POST",
      token: tokens[admin],
      body: { name: `F8 Pagina ${suffix}`, members: [member] },
    });
    const f8Id = f8Group.data?.group?.id;
    const f8db = new Database("chat.db");
    const f8Ins = f8db.prepare(
      "INSERT INTO messages (chat_id, sender, content, timestamp, type) VALUES (?, ?, ?, ?, 'text')",
    );
    const f8Ids = [];
    for (let i = 1; i <= 5; i++) {
      const r = f8Ins.run(f8Id, admin, `f8-pag-${i}`, new Date().toISOString());
      f8Ids.push(Number(r.lastInsertRowid));
    }
    const f8Token = `f8busca-${suffix}`;
    const f8SearchRow = f8Ins.run(
      f8Id,
      admin,
      `mensagem com ${f8Token} unica para encontrar`,
      new Date().toISOString(),
    );
    const f8SearchId = Number(f8SearchRow.lastInsertRowid);
    f8Ids.push(f8SearchId);
    f8db.close();

    // página inicial: as duas mais recentes (ordem ASC cronológica) + hasMore
    const f8Page1 = await req(`/api/messages/${f8Id}?limit=2`, { token: tokens[admin] });
    check(
      "F8: limit=2 devolve as 2 mais recentes com hasMore",
      f8Page1.status === 200 &&
        f8Page1.data.messages.length === 2 &&
        f8Page1.data.hasMore === true &&
        f8Page1.data.messages[1].id === f8SearchId &&
        f8Page1.data.messages[0].content === "f8-pag-5",
      JSON.stringify({
        status: f8Page1.status,
        len: f8Page1.data.messages?.length,
        hasMore: f8Page1.data.hasMore,
        first: f8Page1.data.messages?.[0]?.content,
        second: f8Page1.data.messages?.[1]?.content,
      }),
    );

    // before=<id> anda para trás sem repetir (volta em ASC, idades menores)
    const f8BeforeId = f8Page1.data.messages[0].id;
    const f8Page2 = await req(`/api/messages/${f8Id}?limit=3&before=${f8BeforeId}`, {
      token: tokens[admin],
    });
    check(
      "F8: before pagina para mensagens mais antigas",
      f8Page2.status === 200 &&
        f8Page2.data.messages.length === 3 &&
        f8Page2.data.messages.every((m) => m.id < f8BeforeId) &&
        f8Page2.data.messages.map((m) => m.content).join(",") === "f8-pag-2,f8-pag-3,f8-pag-4" &&
        f8Page2.data.hasMore === true,
      JSON.stringify({
        status: f8Page2.status,
        contents: f8Page2.data.messages?.map((m) => m.content),
        hasMore: f8Page2.data.hasMore,
      }),
    );

    // busca: encontra o token único
    const f8S = await req(`/api/messages/${f8Id}/search?q=${encodeURIComponent(f8Token)}`, {
      token: tokens[admin],
    });
    check(
      "F8: busca FTS encontra a mensagem",
      f8S.status === 200 &&
        f8S.data.messages.length === 1 &&
        f8S.data.messages[0].id === f8SearchId,
      JSON.stringify({ status: f8S.status, ids: f8S.data.messages?.map((m) => m.id) }),
    );

    // busca sem resultado devolve lista vazia (não erro)
    const f8Miss = await req(
      `/api/messages/${f8Id}/search?q=${encodeURIComponent(`zzznaoexiste${suffix}`)}`,
      { token: tokens[admin] },
    );
    check(
      "F8: busca sem resultado => lista vazia",
      f8Miss.status === 200 &&
        Array.isArray(f8Miss.data.messages) &&
        f8Miss.data.messages.length === 0,
      JSON.stringify({ status: f8Miss.status, len: f8Miss.data.messages?.length }),
    );

    // quem não participa não busca
    const f8403 = await req(`/api/messages/${f8Id}/search?q=${encodeURIComponent(f8Token)}`, {
      token: tokens[guest],
    });
    check("F8: busca sem participação => 403", f8403.status === 403, String(f8403.status));

    // limpa as linhas e o grupo (últimos members saem → grupo deletado)
    const f8db2 = new Database("chat.db");
    const in8 = f8Ids.map(() => "?").join(",");
    f8db2.prepare(`DELETE FROM poll_votes WHERE message_id IN (${in8})`).run(...f8Ids);
    f8db2.prepare(`DELETE FROM reactions WHERE message_id IN (${in8})`).run(...f8Ids);
    f8db2.prepare(`DELETE FROM message_reads WHERE message_id IN (${in8})`).run(...f8Ids);
    f8db2.prepare(`DELETE FROM messages WHERE id IN (${in8})`).run(...f8Ids);
    f8db2.close();
    await req(`/api/groups/${f8Id}/leave`, { method: "POST", token: tokens[member] });
    await req(`/api/groups/${f8Id}/leave`, { method: "POST", token: tokens[admin] });
  } catch (err) {
    check("F8: paginação e busca", false, err.message);
  }

  // F9. Documentos (upload de PDF/doc + mensagem `file`) e legenda de mídia.
  try {
    const pdf = await uploadReq(
      "/api/upload",
      "relatorio.pdf",
      "application/pdf",
      Buffer.from("%PDF-1.4 teste f9"),
      tokens[admin],
    );
    check(
      "F9: upload de PDF aceito",
      pdf.status === 200 && pdf.data?.url?.endsWith(".pdf"),
      JSON.stringify(pdf.data || pdf.status),
    );

    const html = await uploadReq(
      "/api/upload",
      "pagina.html",
      "text/html",
      Buffer.from("<script>alert(1)</script>"),
      tokens[admin],
    );
    check("F9: upload de HTML recusado => 400", html.status === 400, String(html.status));

    if (pdf.status === 200 && pdf.data?.url) {
      const served = await fetch(`${BASE}${pdf.data.url}`);
      const cd = served.headers.get("content-disposition") || "";
      check(
        "F9: PDF servido como download (attachment)",
        served.status === 200 && cd.startsWith("attachment"),
        `${served.status} ${cd}`,
      );
    }

    // Mensagem `file` gravada e devolvida com o nome saneado no servidor.
    const { default: Database } = await import("better-sqlite3");
    const f9Group = await req("/api/groups", {
      method: "POST",
      token: tokens[admin],
      body: { name: `F9 Docs ${suffix}`, members: [member] },
    });
    const f9Id = f9Group.data?.group?.id;
    const f9db = new Database("chat.db");
    f9db
      .prepare(
        "INSERT INTO messages (chat_id, sender, content, timestamp, type, media_url) VALUES (?, ?, ?, ?, 'file', ?)",
      )
      .run(
        f9Id,
        admin,
        "..\\..\\notas f9.pdf",
        new Date().toISOString(),
        pdf.status === 200 ? pdf.data.url : "/uploads/x.pdf",
      );
    f9db.close();

    const f9Msgs = await req(`/api/messages/${f9Id}?limit=5`, { token: tokens[admin] });
    const f9File = (f9Msgs.data?.messages || []).find((m) => m.type === "file");
    check(
      "F9: mensagem file aparece no histórico",
      !!f9File && f9File.mediaUrl?.endsWith(".pdf"),
      JSON.stringify(f9File && { type: f9File.type, mediaUrl: f9File.mediaUrl }),
    );

    const f9Chats = await req("/api/chats", { token: tokens[admin] });
    const f9Chat = (Array.isArray(f9Chats.data) ? f9Chats.data : []).find((c) => c.id === f9Id);
    check(
      "F9: preview da lista vira 📎 para arquivo",
      !!f9Chat && String(f9Chat.last_message).startsWith("📎"),
      String(f9Chat?.last_message),
    );

    await req(`/api/groups/${f9Id}/leave`, { method: "POST", token: tokens[member] });
    await req(`/api/groups/${f9Id}/leave`, { method: "POST", token: tokens[admin] });
  } catch (err) {
    check("F9: documentos", false, err.message);
  }

  /* ---------------- Fase 10: sessões por dispositivo + 2FA ---------------- */
  try {
    // TOTP (RFC 6238) reimplementado aqui para validar o caminho do servidor.
    const B32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
    const b32decode = (s) => {
      const clean = String(s)
        .toUpperCase()
        .replace(/[^A-Z2-7]/g, "");
      let bits = 0;
      let value = 0;
      const out = [];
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
    const totpKey = (key, counter) => {
      const buf = Buffer.alloc(8);
      buf.writeBigUInt64BE(BigInt(counter));
      const hmac = createHmac("sha1", key).update(buf).digest();
      const off = hmac[hmac.length - 1] & 0x0f;
      const bin =
        ((hmac[off] & 0x7f) << 24) | (hmac[off + 1] << 16) | (hmac[off + 2] << 8) | hmac[off + 3];
      return String(bin % 1000000).padStart(6, "0");
    };
    const slot = () => Math.floor(Date.now() / 30000);
    const goodCode = (secret) => totpKey(b32decode(secret), slot());
    // Código de outra chave: garantidamente inválido (só colidiria ~2x em 10^6).
    const badCode = () => totpKey(Buffer.alloc(20, 7), slot());

    // --- sessões por dispositivo ------------------------------------------
    const ses = await req("/api/sessions", { token: tokens[guest] });
    check(
      "F10: lista de sessões é um array com a atual",
      ses.status === 200 && Array.isArray(ses.data) && ses.data.some((s) => s.current),
      JSON.stringify(ses.data && ses.data.length),
    );

    // --- ativação do 2FA ---------------------------------------------------
    const setup = await req("/api/2fa/setup", { method: "POST", token: tokens[guest] });
    check(
      "F10: setup 2FA devolve segredo base32 + otpauth",
      setup.status === 200 && /^[A-Z2-7]{32}$/.test(setup.data?.secret || ""),
      JSON.stringify(setup.data || setup.status),
    );
    const secret = setup.data?.secret;
    if (!secret) throw new Error("sem segredo TOTP");

    const confirmFail = await req("/api/2fa/confirm", {
      method: "POST",
      token: tokens[guest],
      body: { code: badCode() },
    });
    check(
      "F10: código errado não ativa o 2FA",
      confirmFail.status === 401,
      String(confirmFail.status),
    );

    const confirmOk = await req("/api/2fa/confirm", {
      method: "POST",
      token: tokens[guest],
      body: { code: goodCode(secret) },
    });
    check(
      "F10: 2FA ativado com o código correto",
      confirmOk.status === 200 && confirmOk.data?.success === true,
      JSON.stringify(confirmOk.data || confirmOk.status),
    );

    // --- login com segunda etapa ------------------------------------------
    const rel = await req("/api/login", {
      method: "POST",
      body: { username: guest, password: "senha-teste-123" },
    });
    check(
      "F10: login com 2FA devolve requires2FA + token temporário",
      rel.status === 200 && rel.data?.requires2FA === true && !!rel.data?.twoFactorToken,
      JSON.stringify({
        status: rel.status,
        ...rel.data,
        twoFactorToken: !!rel.data?.twoFactorToken,
      }),
    );

    const secondFail = await req("/api/2fa/login", {
      method: "POST",
      body: { token: rel.data?.twoFactorToken, code: badCode() },
    });
    check(
      "F10: segunda etapa rejeita código errado",
      secondFail.status === 401,
      String(secondFail.status),
    );

    const second = await req("/api/2fa/login", {
      method: "POST",
      body: { token: rel.data?.twoFactorToken, code: goodCode(secret) },
    });
    check(
      "F10: segunda etapa entrega token de sessão",
      second.status === 200 && !!second.data?.token,
      JSON.stringify({ status: second.status, error: second.data?.error }),
    );

    // --- desativação -------------------------------------------------------
    const dis = await req("/api/2fa/disable", {
      method: "POST",
      token: tokens[guest],
      body: { code: goodCode(secret) },
    });
    check(
      "F10: 2FA desativado com o código",
      dis.status === 200 && dis.data?.success === true,
      JSON.stringify(dis.data || dis.status),
    );
    const rel2 = await req("/api/login", {
      method: "POST",
      body: { username: guest, password: "senha-teste-123" },
    });
    check(
      "F10: sem 2FA o login volta a entregar token direto",
      rel2.status === 200 && !!rel2.data?.token && !rel2.data?.requires2FA,
      JSON.stringify({ status: rel2.status, requires2FA: rel2.data?.requires2FA }),
    );

    // --- auditoria + permissões -------------------------------------------
    const auditAsUser = await req("/api/audit", { token: tokens[guest] });
    check(
      "F10: /api/audit exige papel admin",
      auditAsUser.status === 403,
      String(auditAsUser.status),
    );
    const backupAsUser = await req("/api/backups", { token: tokens[guest] });
    check(
      "F10: /api/backups exige papel admin",
      backupAsUser.status === 403,
      String(backupAsUser.status),
    );

    // O host não-admin não consegue promover a si mesmo (antes do logout,
    // senão o token já estaria revogado e o teste mediria 401 em vez de 403).
    const selfPromote = await req(`/api/admin/users/${guest}/role`, {
      method: "POST",
      token: tokens[guest],
      body: { admin: true },
    });
    check(
      "F10: usuário comum não promove a admin",
      selfPromote.status === 403,
      String(selfPromote.status),
    );

    // --- logout revoga a sessão -------------------------------------------
    const out = await req("/api/logout", { method: "POST", token: tokens[guest] });
    check(
      "F10: logout revoga a sessão atual",
      out.status === 200 && out.data?.success === true,
      JSON.stringify(out.data || out.status),
    );
    const after = await req("/api/sessions", { token: tokens[guest] });
    check("F10: token revogado passa a valer 401", after.status === 401, String(after.status));
  } catch (err) {
    check("F10: segurança (sessões/2FA)", false, err.message);
  }

  /* ---------------- Fase 12: códigos de recuperação do 2FA ---------------- */
  try {
    // O bloco F10 fecha o escopo dos helpers TOTP: redeclara o mínimo aqui.
    const B32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
    const b32decode = (s) => {
      const clean = String(s)
        .toUpperCase()
        .replace(/[^A-Z2-7]/g, "");
      let bits = 0;
      let value = 0;
      const out = [];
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
    const totpKey = (key, counter) => {
      const buf = Buffer.alloc(8);
      buf.writeBigUInt64BE(BigInt(counter));
      const hmac = createHmac("sha1", key).update(buf).digest();
      const off = hmac[hmac.length - 1] & 0x0f;
      const bin =
        ((hmac[off] & 0x7f) << 24) | (hmac[off + 1] << 16) | (hmac[off + 2] << 8) | hmac[off + 3];
      return String(bin % 1000000).padStart(6, "0");
    };
    const slot = () => Math.floor(Date.now() / 30000);
    const goodCode = (secret) => totpKey(b32decode(secret), slot());
    const badCode = () => totpKey(Buffer.alloc(20, 7), slot());

    // O F10 terminou com logout: o token antigo do convidado já foi revogado.
    const fresh = await req("/api/login", {
      method: "POST",
      body: { username: guest, password: "senha-teste-123" },
    });
    const guestToken = fresh.data?.token;
    if (!guestToken) throw new Error(`novo login falhou: ${JSON.stringify(fresh.data)}`);

    const setup = await req("/api/2fa/setup", { method: "POST", token: guestToken });
    const secret = setup.data?.secret;
    if (!secret) throw new Error(`sem segredo TOTP: ${JSON.stringify(setup.data)}`);
    const confirm = await req("/api/2fa/confirm", {
      method: "POST",
      token: guestToken,
      body: { code: goodCode(secret) },
    });
    if (confirm.status !== 200) throw new Error(`2FA não reativou: ${confirm.status}`);

    const genBad = await req("/api/2fa/recovery-codes", {
      method: "POST",
      token: guestToken,
      body: { code: badCode() },
    });
    check(
      "F12: gerar códigos exige código válido do app => 401",
      genBad.status === 401,
      String(genBad.status),
    );

    const gen = await req("/api/2fa/recovery-codes", {
      method: "POST",
      token: guestToken,
      body: { code: goodCode(secret) },
    });
    const codes = gen.data?.codes;
    check(
      "F12: gera 10 códigos no formato XXXX-XXXX",
      gen.status === 200 &&
        Array.isArray(codes) &&
        codes.length === 10 &&
        codes.every((c) => /^[A-Z2-9]{4}-[A-Z2-9]{4}$/.test(c)),
      JSON.stringify({ status: gen.status, n: codes?.length, first: codes?.[0] }),
    );
    if (!Array.isArray(codes) || codes.length < 1) throw new Error("sem códigos gerados");

    const list = await req("/api/2fa/recovery-codes", { token: guestToken });
    check(
      "F12: contagem devolve 10 restantes",
      list.status === 200 && list.data?.remaining === 10,
      JSON.stringify(list.data || list.status),
    );

    const rel = await req("/api/login", {
      method: "POST",
      body: { username: guest, password: "senha-teste-123" },
    });
    const step = await req("/api/2fa/login", {
      method: "POST",
      body: { token: rel.data?.twoFactorToken, code: codes[0] },
    });
    check(
      "F12: código de recupência libera o login",
      step.status === 200 && !!step.data?.token,
      JSON.stringify({ status: step.status, error: step.data?.error }),
    );

    const rel2 = await req("/api/login", {
      method: "POST",
      body: { username: guest, password: "senha-teste-123" },
    });
    const reuse = await req("/api/2fa/login", {
      method: "POST",
      body: { token: rel2.data?.twoFactorToken, code: codes[0] },
    });
    check(
      "F12: código de recupência já usado => 401",
      reuse.status === 401,
      JSON.stringify({ status: reuse.status, error: reuse.data?.error }),
    );

    const list2 = await req("/api/2fa/recovery-codes", { token: guestToken });
    check(
      "F12: saldo cai para 9 após o uso",
      list2.status === 200 && list2.data?.remaining === 9,
      JSON.stringify(list2.data || list2.status),
    );

    const dis = await req("/api/2fa/disable", {
      method: "POST",
      token: guestToken,
      body: { code: goodCode(secret) },
    });
    const list3 = await req("/api/2fa/recovery-codes", { token: guestToken });
    check(
      "F12: desativar o 2FA apaga os códigos (409)",
      dis.status === 200 && list3.status === 409,
      JSON.stringify({ dis: dis.status, list: list3.status }),
    );
  } catch (err) {
    check("F12: códigos de recuperação", false, err.message);
  }

  /* ---------------- Fase 4: aplicativo Android (InstantBR) ---------------- */
  try {
    // Rota é pública (antes do requireAuth): o banner precisa consultar sem token.
    const info = await req("/api/app/info");
    check(
      "F4: /api/app/info público e descreve o APK",
      info.status === 200 &&
        info.data?.platform === "android" &&
        info.data?.url === "/app.apk" &&
        typeof info.data?.version === "string" &&
        typeof info.data?.size === "number",
      JSON.stringify(info.data || info.status),
    );
    check(
      "F4: /api/app/info reporta o APK disponível",
      info.data?.available === true,
      `${JSON.stringify(info.data || info.status)} (rode: npm run apk)`,
    );

    const apk = await fetch(`${BASE}/app.apk`);
    const cd = apk.headers.get("content-disposition") || "";
    const len = Number(apk.headers.get("content-length") || 0);
    check(
      "F4: GET /app.apk entrega o arquivo (200 + attachment)",
      apk.status === 200 && cd.includes("attachment") && /\.apk"/i.test(cd) && len > 0,
      JSON.stringify({ status: apk.status, cd, len }),
    );
    // Aborta depois dos headers: não precisa baixar os ~3,4 MB.
    await apk.body?.cancel();
  } catch (err) {
    check("F4: app Android", false, err.message);
  }

  /* ---------------- F13: administração — excluir conta do sistema --------- */
  try {
    // Não existe admin global fixo na suíte: promove o `guest` direto no
    // banco só para exercitar o endpoint e restaura o papel no final.
    const { default: Database } = await import("better-sqlite3");
    const db = new Database("chat.db");
    db.prepare("UPDATE users SET role = 'admin' WHERE username = ?").run(guest);
    // O fluxo de 2FA revoga sessões ao desativar: renova o token já como admin.
    const relogin = await req("/api/login", {
      method: "POST",
      body: { username: guest, password: "senha-teste-123" },
    });
    const adminToken = relogin.data?.token;
    check("F13: admin reloga com o novo papel", !!adminToken, String(relogin.status));

    const victim = `del_${suffix}`;
    const regVictim = await req("/api/register", {
      method: "POST",
      body: { username: victim, password: "senha-teste-123" },
    });
    check("F13: conta descartável criada", regVictim.status === 200, String(regVictim.status));

    const selfDel = await req(`/api/admin/users/${guest}`, {
      method: "DELETE",
      token: adminToken,
    });
    check(
      "F13: admin não exclui a própria conta => 400",
      selfDel.status === 400,
      String(selfDel.status),
    );

    const del = await req(`/api/admin/users/${victim}`, {
      method: "DELETE",
      token: adminToken,
    });
    check("F13: admin exclui conta => 200", del.status === 200, String(del.status));

    const list = await req("/api/admin/users", { token: adminToken });
    check(
      "F13: conta excluída some da lista",
      list.status === 200 && !list.data.some((u) => u.username === victim),
      JSON.stringify(list.status),
    );
    const loginVictim = await req("/api/login", {
      method: "POST",
      body: { username: victim, password: "senha-teste-123" },
    });
    check(
      "F13: login da conta excluída => 401",
      loginVictim.status === 401,
      String(loginVictim.status),
    );

    const protectedAdmin = `adm_${suffix}`;
    await req("/api/register", {
      method: "POST",
      body: { username: protectedAdmin, password: "senha-teste-123" },
    });
    db.prepare("UPDATE users SET role = 'admin' WHERE username = ?").run(protectedAdmin);
    const delAdmin = await req(`/api/admin/users/${protectedAdmin}`, {
      method: "DELETE",
      token: adminToken,
    });
    check(
      "F13: admin protegido não é excluído => 400",
      delAdmin.status === 400,
      String(delAdmin.status),
    );
    db.prepare("UPDATE users SET role = 'user' WHERE username IN (?, ?)").run(
      protectedAdmin,
      guest,
    );
    db.prepare("DELETE FROM users WHERE username = ?").run(protectedAdmin);
  } catch (err) {
    check("F13: exclusão de conta pelo admin", false, err.message);
  }

  /* ---------------- F18: saúde operacional (público + admin) -------------- */
  try {
    const publicHealth = await req("/api/health");
    check(
      "F18: /api/health público responde ok",
      publicHealth.status === 200 &&
        publicHealth.data?.ok === true &&
        typeof publicHealth.data?.uptimeSeconds === "number" &&
        typeof publicHealth.data?.version === "string",
      JSON.stringify(publicHealth.data || publicHealth.status),
    );

    // Mesmo fluxo do F13: promove o guest direto no banco e reloga para pegar
    // um token com role admin (o 2FA revoga sessões antigas).
    const { default: Database } = await import("better-sqlite3");
    const db = new Database("chat.db");
    db.prepare("UPDATE users SET role = 'admin' WHERE username = ?").run(guest);
    const relogin = await req("/api/login", {
      method: "POST",
      body: { username: guest, password: "senha-teste-123" },
    });
    const adminToken = relogin.data?.token;
    const health = await req("/api/admin/health", { token: adminToken });
    check(
      "F18: /api/admin/health devolve métricas completas",
      health.status === 200 &&
        health.data?.ok === true &&
        typeof health.data?.ws?.clients === "number" &&
        typeof health.data?.ws?.messagesIn === "number" &&
        typeof health.data?.ws?.messagesOut === "number" &&
        typeof health.data?.broadcast?.avgMs === "number" &&
        typeof health.data?.http?.requests === "number" &&
        typeof health.data?.http?.rateLimited === "number" &&
        typeof health.data?.db?.size === "number" &&
        typeof health.data?.memory?.rss === "number" &&
        typeof health.data?.apk?.version === "string",
      JSON.stringify(health.data || health.status),
    );
    db.prepare("UPDATE users SET role = 'user' WHERE username = ?").run(guest);
  } catch (err) {
    check("F18: saúde operacional", false, err.message);
  }

  /* ---------------- F17: preferências de aparência/idioma ---------------- */
  try {
    const lg = await req("/api/login", {
      method: "POST",
      body: { username: guest, password: "senha-teste-123" },
    });
    const token = lg.data?.token;
    const emptyPrefs = await req("/api/user/preferences", { token });
    check(
      "F17: GET /api/user/preferences responde para o próprio usuário",
      emptyPrefs.status === 200 && "preferences" in (emptyPrefs.data || {}),
      JSON.stringify(emptyPrefs.data || emptyPrefs.status),
    );

    const wanted = {
      theme: "dark",
      accent: "blue",
      fontSize: "lg",
      density: "compact",
      language: "en",
    };
    const put = await req("/api/user/preferences", { method: "PUT", token, body: wanted });
    check(
      "F17: PUT salva e devolve as preferências",
      put.status === 200 &&
        put.data?.preferences?.theme === "dark" &&
        put.data?.preferences?.accent === "blue" &&
        put.data?.preferences?.language === "en",
      JSON.stringify(put.data || put.status),
    );

    const reread = await req("/api/user/preferences", { token });
    check(
      "F17: preferências persistem na releitura",
      reread.data?.preferences?.density === "compact" &&
        reread.data?.preferences?.fontSize === "lg",
      JSON.stringify(reread.data || reread.status),
    );

    const invalid = await req("/api/user/preferences", {
      method: "PUT",
      token,
      body: { theme: "neon", accent: "xyz", language: "it" },
    });
    check(
      "F17: valores fora da whitelist => 400",
      invalid.status === 400,
      JSON.stringify(invalid.data || invalid.status),
    );

    const me = await req("/api/me", { token });
    check(
      "F17: /api/me devolve as preferências",
      me.status === 200 && me.data?.preferences?.accent === "blue",
      JSON.stringify(me.data?.preferences || me.status),
    );
  } catch (err) {
    check("F17: preferências de aparência", false, err.message);
  }

  console.log(failures === 0 ? "\nTODOS OS TESTES PASSARAM" : `\n${failures} FALHA(S)`);

  // Limpa os usuários criados pela suíte: o banco fica só com contas reais.
  try {
    const { default: Database } = await import("better-sqlite3");
    const db = new Database("chat.db");
    const testUsers = [...users, phoneUser];
    const inC = testUsers.map(() => "?").join(",");
    db.prepare(`DELETE FROM reactions WHERE user_id IN (${inC})`).run(...testUsers);
    db.prepare(`DELETE FROM quick_replies WHERE username IN (${inC})`).run(...testUsers);
    db.prepare(`DELETE FROM chat_clears WHERE username IN (${inC})`).run(...testUsers);
    db.prepare(
      `DELETE FROM reactions WHERE message_id IN (SELECT id FROM messages WHERE sender IN (${inC}))`,
    ).run(...testUsers);
    db.prepare(
      `DELETE FROM message_reads WHERE message_id IN (SELECT id FROM messages WHERE sender IN (${inC}))`,
    ).run(...testUsers);
    db.prepare(
      `DELETE FROM poll_votes WHERE message_id IN (SELECT id FROM messages WHERE sender IN (${inC}))`,
    ).run(...testUsers);
    db.prepare(`DELETE FROM messages WHERE sender IN (${inC})`).run(...testUsers);
    db.prepare(`DELETE FROM message_reads WHERE username IN (${inC})`).run(...testUsers);
    db.prepare(`DELETE FROM chat_members WHERE username IN (${inC})`).run(...testUsers);
    db.prepare(`DELETE FROM contacts WHERE owner IN (${inC})`).run(...testUsers);
    // Fase 10/12: rastros de sessão/auditoria/códigos criados pela suíte.
    db.prepare(`DELETE FROM sessions WHERE username IN (${inC})`).run(...testUsers);
    db.prepare(`DELETE FROM audit_log WHERE actor IN (${inC})`).run(...testUsers);
    db.prepare(`DELETE FROM recovery_codes WHERE username IN (${inC})`).run(...testUsers);
    db.prepare(`DELETE FROM users WHERE username IN (${inC})`).run(...testUsers);
    db.close();
    console.log(`Limpeza: ${testUsers.length} usuários de teste removidos.`);
  } catch (err) {
    console.error("Limpeza de usuários de teste falhou:", err.message);
  }

  process.exit(failures === 0 ? 0 : 1);
};

main().catch((err) => {
  console.error("ERRO:", err);
  process.exit(1);
});

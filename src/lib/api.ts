// Wrapper de fetch autenticado com o JWT salvo no login. Fica num módulo
// separado para ser compartilhado por componentes carregados sob demanda
// (painel admin, etc.) sem importar o App inteiro.
let authRedirecting = false;

export const apiFetch = (input: RequestInfo | URL, init?: RequestInit) => {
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

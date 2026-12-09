"use client";

import type { UsuarioSessao } from "@/types/estoque";

const CHAVE_STORAGE_TOKEN = "newgenst_session_token";
const CHAVE_STORAGE_USUARIO = "newgenst_session_user";

type GlobalComSessao = typeof globalThis & {
  __newgenstTokenGlobal?: string;
  __newgenstUsuarioGlobal?: UsuarioSessao | null;
};

function getGlobalSessao(): GlobalComSessao {
  return globalThis as GlobalComSessao;
}

export function salvarTokenSessaoCliente(token: string): void {
  const limpo = (token || "").trim();
  getGlobalSessao().__newgenstTokenGlobal = limpo;

  if (typeof window !== "undefined") {
    try {
      if (limpo) {
        window.sessionStorage.setItem(CHAVE_STORAGE_TOKEN, limpo);
      } else {
        window.sessionStorage.removeItem(CHAVE_STORAGE_TOKEN);
      }
    } catch {
      // sessionStorage indisponível em iframe restrito
    }

    try {
      if (limpo) {
        window.localStorage.setItem(CHAVE_STORAGE_TOKEN, limpo);
      } else {
        window.localStorage.removeItem(CHAVE_STORAGE_TOKEN);
      }
    } catch {
      // localStorage indisponível em iframe restrito
    }
  }
}

export function salvarUsuarioSessaoCliente(
  usuario: UsuarioSessao | null
): void {
  getGlobalSessao().__newgenstUsuarioGlobal = usuario;

  if (typeof window !== "undefined") {
    const serializado = usuario ? JSON.stringify(usuario) : "";
    try {
      if (serializado) {
        window.sessionStorage.setItem(CHAVE_STORAGE_USUARIO, serializado);
      } else {
        window.sessionStorage.removeItem(CHAVE_STORAGE_USUARIO);
      }
    } catch {
      // silencioso
    }

    try {
      if (serializado) {
        window.localStorage.setItem(CHAVE_STORAGE_USUARIO, serializado);
      } else {
        window.localStorage.removeItem(CHAVE_STORAGE_USUARIO);
      }
    } catch {
      // silencioso
    }
  }
}

export function obterTokenSessaoCliente(): string {
  const emGlobal = getGlobalSessao().__newgenstTokenGlobal;
  if (emGlobal) return emGlobal;

  if (typeof window !== "undefined") {
    try {
      const emSession = window.sessionStorage.getItem(CHAVE_STORAGE_TOKEN);
      if (emSession) {
        getGlobalSessao().__newgenstTokenGlobal = emSession;
        return emSession;
      }
    } catch {
      // silencioso
    }

    try {
      const emLocal = window.localStorage.getItem(CHAVE_STORAGE_TOKEN);
      if (emLocal) {
        getGlobalSessao().__newgenstTokenGlobal = emLocal;
        return emLocal;
      }
    } catch {
      // silencioso
    }
  }

  return "";
}

export function obterUsuarioSessaoCliente(): UsuarioSessao | null {
  const emGlobal = getGlobalSessao().__newgenstUsuarioGlobal;
  if (emGlobal) return emGlobal;

  if (typeof window !== "undefined") {
    for (const storage of [
      () => window.sessionStorage,
      () => window.localStorage,
    ]) {
      try {
        const bruto = storage().getItem(CHAVE_STORAGE_USUARIO);
        if (bruto) {
          const parsed = JSON.parse(bruto) as UsuarioSessao;
          if (parsed?.id && parsed?.nome) {
            getGlobalSessao().__newgenstUsuarioGlobal = parsed;
            return parsed;
          }
        }
      } catch {
        // silencioso
      }
    }
  }

  return null;
}

export function limparTokenSessaoCliente(): void {
  salvarTokenSessaoCliente("");
  salvarUsuarioSessaoCliente(null);
}

/**
 * Envia o token criptografado AES-256-GCM simultaneamente via:
 * 1) Query param `?_st=<token>` (nunca filtrado por proxies reversos/iframes)
 * 2) Campo JSON `__sessionToken` em requisições com body JSON
 * 3) Cabeçalhos `Authorization: Bearer` e `X-NewGenST-Token`
 * 4) Cookie HttpOnly `credentials: "include"`
 */
export async function apiFetch(
  input: string,
  init: RequestInit = {}
): Promise<Response> {
  const token = obterTokenSessaoCliente();
  const headersObj = new Headers(init.headers || {});

  let urlFinal = input;
  let bodyFinal = init.body;

  if (token) {
    if (!headersObj.has("Authorization")) {
      headersObj.set("Authorization", `Bearer ${token}`);
    }
    headersObj.set("X-NewGenST-Token", token);

    // Anexa _st=<token> na URL para GET/POST/PUT/PATCH/DELETE
    const separador = urlFinal.includes("?") ? "&" : "?";
    urlFinal = `${urlFinal}${separador}_st=${encodeURIComponent(token)}`;

    // Se o corpo for JSON objeto, injeta __sessionToken criptografado dentro do JSON
    if (typeof bodyFinal === "string" && bodyFinal.trim().startsWith("{")) {
      try {
        const parsed = JSON.parse(bodyFinal) as Record<string, unknown>;
        if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
          parsed.__sessionToken = token;
          bodyFinal = JSON.stringify(parsed);
        }
      } catch {
        // mantém body original
      }
    }
  }

  return fetch(urlFinal, {
    ...init,
    body: bodyFinal,
    headers: headersObj,
    credentials: "include",
  });
}

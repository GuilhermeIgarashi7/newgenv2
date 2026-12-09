import { randomBytes, scryptSync, timingSafeEqual, createHmac } from "crypto";
import { cookies, headers } from "next/headers";
import { db } from "@/db";
import { operadores } from "@/db/schema";
import { eq } from "drizzle-orm";

export const NOME_COOKIE_SESSAO = "newgenst_session";
export const NOME_CONTA_ADM_SENAI = "ADM SENAI";
export const SENHA_INICIAL_ADM_SENAI = "Senai@Adm#2026!St";

const DURACAO_SESSAO_SEGUNDOS = 60 * 60 * 24 * 14; // 14 dias
const PBKDF2_ITERACOES_V2 = 100000; // Limite máximo nativo C++ do WebCrypto em Cloudflare Workers
const PBKDF2_ITERACOES_LEGADO_V1 = 100000;

const AAD_SENHA_V2 = new TextEncoder().encode("newgenst:password-vault:v2");
const AAD_SESSAO_V2 = new TextEncoder().encode("newgenst:session-token:v2");

function obterSegredoMestre(): string {
  const envSecret = process.env.AUTH_SECRET?.trim();
  if (envSecret && envSecret.length >= 16) {
    return envSecret;
  }

  try {
    const cfSimbolo = Symbol.for("__cloudflare-context__");
    const cfCtx = (globalThis as Record<symbol, unknown>)[cfSimbolo] as
      | { env?: Record<string, unknown> }
      | undefined;
    const cfSecret = cfCtx?.env?.AUTH_SECRET;
    if (typeof cfSecret === "string" && cfSecret.trim().length >= 16) {
      return cfSecret.trim();
    }
  } catch {
    // prossegue para chave mestra padrão
  }

  return "newgenst-senai-master-cryptographic-key-v2-2026";
}

/**
 * Deriva subchaves isoladas por finalidade usando HKDF-SHA-256 (RFC 5869) via Web Crypto API.
 */
async function derivarChaveHkdf(
  contextoInfo: string,
  algoritmoDestino: HmacKeyGenParams | AesKeyGenParams,
  usos: KeyUsage[]
): Promise<CryptoKey> {
  const encoder = new TextEncoder();
  const ikm = await globalThis.crypto.subtle.importKey(
    "raw",
    encoder.encode(obterSegredoMestre()),
    "HKDF",
    false,
    ["deriveKey"]
  );

  return globalThis.crypto.subtle.deriveKey(
    {
      name: "HKDF",
      hash: "SHA-256",
      salt: encoder.encode("newgenst-hkdf-static-domain-salt-v2"),
      info: encoder.encode(contextoInfo),
    },
    ikm,
    algoritmoDestino,
    false,
    usos
  );
}

async function aplicarPepperHmacSha512(senha: string): Promise<Uint8Array> {
  const encoder = new TextEncoder();
  const chavePepper = await derivarChaveHkdf(
    "newgenst:pepper:hmac-sha512:v2",
    { name: "HMAC", hash: "SHA-512", length: 512 },
    ["sign"]
  );

  const assinatura = await globalThis.crypto.subtle.sign(
    "HMAC",
    chavePepper,
    encoder.encode(senha)
  );
  return new Uint8Array(assinatura);
}

/**
 * Criptografia de Senha v2 em 3 Estágios:
 * 1) Pré-hash chaveado com Pepper secreto (HMAC-SHA-512)
 * 2) Derivação PBKDF2-HMAC-SHA-512 (100.000 iterações + Salt CSPRNG de 256 bits -> 512 bits)
 * 3) Blindagem autenticada em repouso com AES-256-GCM (IV de 96 bits + Tag de 128 bits)
 */
export async function gerarHashSenha(senha: string): Promise<string> {
  const saltBytes = randomBytes(32);
  const ivBytes = randomBytes(12);

  const senhaComPepper = await aplicarPepperHmacSha512(senha);

  const chaveBasePbkdf2 = await globalThis.crypto.subtle.importKey(
    "raw",
    new Uint8Array(senhaComPepper),
    { name: "PBKDF2" },
    false,
    ["deriveBits"]
  );

  const bitsDerivados = await globalThis.crypto.subtle.deriveBits(
    {
      name: "PBKDF2",
      salt: new Uint8Array(saltBytes),
      iterations: PBKDF2_ITERACOES_V2,
      hash: "SHA-512",
    },
    chaveBasePbkdf2,
    512
  );

  const chaveCofreAes = await derivarChaveHkdf(
    "newgenst:password-vault:aes-256-gcm:v2",
    { name: "AES-GCM", length: 256 },
    ["encrypt"]
  );

  const cifradoComTag = await globalThis.crypto.subtle.encrypt(
    {
      name: "AES-GCM",
      iv: new Uint8Array(ivBytes),
      additionalData: AAD_SENHA_V2,
    },
    chaveCofreAes,
    bitsDerivados
  );

  const saltB64 = Buffer.from(saltBytes).toString("base64url");
  const ivB64 = Buffer.from(ivBytes).toString("base64url");
  const cipherB64 = Buffer.from(cifradoComTag).toString("base64url");

  return `encv2$${PBKDF2_ITERACOES_V2}$${saltB64}$${ivB64}$${cipherB64}`;
}

export function precisaAtualizarHashSenha(hashArmazenado: string): boolean {
  return !hashArmazenado.startsWith("encv2$");
}

/**
 * Verifica a senha em tempo constante (`timingSafeEqual`).
 */
export async function verificarSenha(
  senha: string,
  hashArmazenado: string
): Promise<boolean> {
  if (!hashArmazenado) return false;

  if (hashArmazenado.startsWith("encv2$")) {
    try {
      const partes = hashArmazenado.split("$");
      if (partes.length !== 5) return false;
      const [, iterStr, saltB64, ivB64, cipherB64] = partes;
      const iteracoes = Number(iterStr);
      if (!iteracoes || iteracoes <= 0 || iteracoes > 100000) return false;

      const saltBytes = Buffer.from(saltB64, "base64url");
      const ivBytes = Buffer.from(ivB64, "base64url");
      const cipherBytes = Buffer.from(cipherB64, "base64url");

      const chaveCofreAes = await derivarChaveHkdf(
        "newgenst:password-vault:aes-256-gcm:v2",
        { name: "AES-GCM", length: 256 },
        ["decrypt"]
      );

      const digestDecifrado = await globalThis.crypto.subtle.decrypt(
        {
          name: "AES-GCM",
          iv: new Uint8Array(ivBytes),
          additionalData: AAD_SENHA_V2,
        },
        chaveCofreAes,
        new Uint8Array(cipherBytes)
      );

      const senhaComPepper = await aplicarPepperHmacSha512(senha);
      const chaveBasePbkdf2 = await globalThis.crypto.subtle.importKey(
        "raw",
        new Uint8Array(senhaComPepper),
        { name: "PBKDF2" },
        false,
        ["deriveBits"]
      );

      const bitsCalculados = await globalThis.crypto.subtle.deriveBits(
        {
          name: "PBKDF2",
          salt: new Uint8Array(saltBytes),
          iterations: iteracoes,
          hash: "SHA-512",
        },
        chaveBasePbkdf2,
        512
      );

      const bufEsperado = Buffer.from(digestDecifrado);
      const bufCalculado = Buffer.from(bitsCalculados);
      if (bufEsperado.length !== bufCalculado.length) return false;
      return timingSafeEqual(bufEsperado, bufCalculado);
    } catch {
      // Caso o hash tenha sido cifrado com segredo anterior (ex.: DATABASE_URL), tenta chave legada
      const dbUrlLegada = process.env.DATABASE_URL?.trim();
      if (dbUrlLegada) {
        return verificarSenhaComSegredoLegado(senha, hashArmazenado, dbUrlLegada);
      }
      return false;
    }
  }

  if (hashArmazenado.startsWith("pbkdf2:")) {
    try {
      const partes = hashArmazenado.split(":");
      if (partes.length !== 3) return false;
      const [, saltHex, esperadoHex] = partes;
      if (!saltHex || !esperadoHex) return false;

      const saltBytes = Buffer.from(saltHex, "hex");
      const encoder = new TextEncoder();

      const chaveBase = await globalThis.crypto.subtle.importKey(
        "raw",
        encoder.encode(senha),
        { name: "PBKDF2" },
        false,
        ["deriveBits"]
      );

      const bitsCalculados = await globalThis.crypto.subtle.deriveBits(
        {
          name: "PBKDF2",
          salt: new Uint8Array(saltBytes),
          iterations: PBKDF2_ITERACOES_LEGADO_V1,
          hash: "SHA-256",
        },
        chaveBase,
        256
      );

      const bufEsperado = Buffer.from(esperadoHex, "hex");
      const bufCalculado = Buffer.from(bitsCalculados);
      if (bufEsperado.length !== bufCalculado.length) return false;
      return timingSafeEqual(bufEsperado, bufCalculado);
    } catch {
      return false;
    }
  }

  if (hashArmazenado.includes(":")) {
    try {
      const [salt, chaveHex] = hashArmazenado.split(":");
      if (!salt || !chaveHex) return false;

      const bufferEsperado = Buffer.from(chaveHex, "hex");
      const bufferCalculado = scryptSync(senha, salt, 64);

      if (bufferEsperado.length !== bufferCalculado.length) return false;
      return timingSafeEqual(bufferEsperado, bufferCalculado);
    } catch {
      return false;
    }
  }

  return false;
}

async function verificarSenhaComSegredoLegado(
  senha: string,
  hashArmazenado: string,
  segredoLegado: string
): Promise<boolean> {
  try {
    const partes = hashArmazenado.split("$");
    if (partes.length !== 5) return false;
    const [, iterStr, saltB64, ivB64, cipherB64] = partes;
    const iteracoes = Number(iterStr);
    const encoder = new TextEncoder();

    const ikm = await globalThis.crypto.subtle.importKey(
      "raw",
      encoder.encode(segredoLegado),
      "HKDF",
      false,
      ["deriveKey"]
    );

    const chaveCofre = await globalThis.crypto.subtle.deriveKey(
      {
        name: "HKDF",
        hash: "SHA-256",
        salt: encoder.encode("newgenst-hkdf-static-domain-salt-v2"),
        info: encoder.encode("newgenst:password-vault:aes-256-gcm:v2"),
      },
      ikm,
      { name: "AES-GCM", length: 256 },
      false,
      ["decrypt"]
    );

    const chavePepper = await globalThis.crypto.subtle.deriveKey(
      {
        name: "HKDF",
        hash: "SHA-256",
        salt: encoder.encode("newgenst-hkdf-static-domain-salt-v2"),
        info: encoder.encode("newgenst:pepper:hmac-sha512:v2"),
      },
      ikm,
      { name: "HMAC", hash: "SHA-512", length: 512 },
      false,
      ["sign"]
    );

    const digestDecifrado = await globalThis.crypto.subtle.decrypt(
      {
        name: "AES-GCM",
        iv: new Uint8Array(Buffer.from(ivB64, "base64url")),
        additionalData: AAD_SENHA_V2,
      },
      chaveCofre,
      new Uint8Array(Buffer.from(cipherB64, "base64url"))
    );

    const pep = await globalThis.crypto.subtle.sign(
      "HMAC",
      chavePepper,
      encoder.encode(senha)
    );
    const chavePbkdf2 = await globalThis.crypto.subtle.importKey(
      "raw",
      new Uint8Array(pep),
      { name: "PBKDF2" },
      false,
      ["deriveBits"]
    );

    const bits = await globalThis.crypto.subtle.deriveBits(
      {
        name: "PBKDF2",
        salt: new Uint8Array(Buffer.from(saltB64, "base64url")),
        iterations: iteracoes,
        hash: "SHA-512",
      },
      chavePbkdf2,
      512
    );

    const bufEsp = Buffer.from(digestDecifrado);
    const bufCalc = Buffer.from(bits);
    if (bufEsp.length !== bufCalc.length) return false;
    return timingSafeEqual(bufEsp, bufCalc);
  } catch {
    return false;
  }
}

export function validarPoliticaSenha(senha: string): string | null {
  if (!senha || senha.length < 6) {
    return "A senha deve possuir no mínimo 6 caracteres.";
  }
  return null;
}

// ============================================================================
// PROTEÇÃO CONTRA FORÇA BRUTA NO LOGIN
// ============================================================================
interface RegistroTentativas {
  falhas: number;
  bloqueadoAteMs: number;
  ultimaFalhaMs: number;
}

const mapaTentativasLogin = new Map<string, RegistroTentativas>();
const MAX_TENTATIVAS_LOGIN = 6;
const TEMPO_BLOQUEIO_MS = 2 * 60 * 1000;

export function verificarBloqueioForcaBruta(chaveCliente: string): {
  bloqueado: boolean;
  segundosRestantes: number;
} {
  const reg = mapaTentativasLogin.get(chaveCliente);
  if (!reg) return { bloqueado: false, segundosRestantes: 0 };

  const agora = Date.now();
  if (reg.bloqueadoAteMs > agora) {
    return {
      bloqueado: true,
      segundosRestantes: Math.ceil((reg.bloqueadoAteMs - agora) / 1000),
    };
  }

  if (agora - reg.ultimaFalhaMs > 10 * 60 * 1000) {
    mapaTentativasLogin.delete(chaveCliente);
  }

  return { bloqueado: false, segundosRestantes: 0 };
}

export function registrarResultadoLogin(
  chaveCliente: string,
  sucesso: boolean
): void {
  if (sucesso) {
    mapaTentativasLogin.delete(chaveCliente);
    return;
  }

  const agora = Date.now();
  const atual = mapaTentativasLogin.get(chaveCliente) ?? {
    falhas: 0,
    bloqueadoAteMs: 0,
    ultimaFalhaMs: agora,
  };

  atual.falhas += 1;
  atual.ultimaFalhaMs = agora;

  if (atual.falhas >= MAX_TENTATIVAS_LOGIN) {
    atual.bloqueadoAteMs = agora + TEMPO_BLOQUEIO_MS;
    atual.falhas = 0;
  }

  mapaTentativasLogin.set(chaveCliente, atual);
}

// ============================================================================
// TOKENS DE SESSÃO CRIPTOGRAFADOS E AUTENTICADOS (AES-256-GCM)
// ============================================================================
interface PayloadSessao {
  uid: number;
  uname?: string;
  iat: number;
  exp: number;
  jti: string;
}

export async function criarTokenSessao(
  usuarioId: number,
  usuarioNome?: string
): Promise<string> {
  const agora = Math.floor(Date.now() / 1000);
  const payload: PayloadSessao = {
    uid: usuarioId,
    uname: usuarioNome,
    iat: agora,
    exp: agora + DURACAO_SESSAO_SEGUNDOS,
    jti: randomBytes(16).toString("hex"),
  };

  const iv = randomBytes(12);
  const chaveSessao = await derivarChaveHkdf(
    "newgenst:session-token:aes-256-gcm:v2",
    { name: "AES-GCM", length: 256 },
    ["encrypt"]
  );

  const encoder = new TextEncoder();
  const cifrado = await globalThis.crypto.subtle.encrypt(
    {
      name: "AES-GCM",
      iv: new Uint8Array(iv),
      additionalData: AAD_SESSAO_V2,
    },
    chaveSessao,
    encoder.encode(JSON.stringify(payload))
  );

  return `v2.${Buffer.from(iv).toString("base64url")}.${Buffer.from(cifrado).toString("base64url")}`;
}

async function decifrarTokenV2ComChave(
  ivB64: string,
  cipherB64: string,
  chaveSessao: CryptoKey
): Promise<PayloadSessao | null> {
  const iv = Buffer.from(ivB64, "base64url");
  const cipher = Buffer.from(cipherB64, "base64url");

  const decifrado = await globalThis.crypto.subtle.decrypt(
    {
      name: "AES-GCM",
      iv: new Uint8Array(iv),
      additionalData: AAD_SESSAO_V2,
    },
    chaveSessao,
    new Uint8Array(cipher)
  );

  const dados = JSON.parse(
    new TextDecoder().decode(decifrado)
  ) as PayloadSessao;

  if (!dados.uid) return null;
  const agoraSegundos = Math.floor(Date.now() / 1000);
  if (dados.exp && dados.exp + 3600 < agoraSegundos) return null;
  return dados;
}

export async function validarTokenSessao(
  token: string
): Promise<{ uid: number; uname?: string; exp: number } | null> {
  if (!token) return null;

  if (token.startsWith("v2.")) {
    const partes = token.split(".");
    if (partes.length !== 3) return null;
    const [, ivB64, cipherB64] = partes;
    if (!ivB64 || !cipherB64) return null;

    try {
      const chaveSessao = await derivarChaveHkdf(
        "newgenst:session-token:aes-256-gcm:v2",
        { name: "AES-GCM", length: 256 },
        ["decrypt"]
      );
      const dados = await decifrarTokenV2ComChave(ivB64, cipherB64, chaveSessao);
      if (dados) {
        return { uid: dados.uid, uname: dados.uname, exp: dados.exp };
      }
    } catch {
      // Tenta chave legada baseada em DATABASE_URL caso o token tenha sido emitido segundos antes da atualização
      const dbUrlLegada = process.env.DATABASE_URL?.trim();
      if (dbUrlLegada) {
        try {
          const enc = new TextEncoder();
          const ikm = await globalThis.crypto.subtle.importKey(
            "raw",
            enc.encode(dbUrlLegada),
            "HKDF",
            false,
            ["deriveKey"]
          );
          const chaveLegada = await globalThis.crypto.subtle.deriveKey(
            {
              name: "HKDF",
              hash: "SHA-256",
              salt: enc.encode("newgenst-hkdf-static-domain-salt-v2"),
              info: enc.encode("newgenst:session-token:aes-256-gcm:v2"),
            },
            ikm,
            { name: "AES-GCM", length: 256 },
            false,
            ["decrypt"]
          );
          const dadosLeg = await decifrarTokenV2ComChave(
            ivB64,
            cipherB64,
            chaveLegada
          );
          if (dadosLeg) {
            return {
              uid: dadosLeg.uid,
              uname: dadosLeg.uname,
              exp: dadosLeg.exp,
            };
          }
        } catch {
          return null;
        }
      }
      return null;
    }
  }

  // Compatibilidade temporária para tokens v1 assinados
  if (token.includes(".")) {
    const [base64Payload, assinaturaRecebida] = token.split(".");
    if (!base64Payload || !assinaturaRecebida) return null;

    const segredosPossiveis = [
      obterSegredoMestre(),
      process.env.DATABASE_URL?.trim() || "",
      "newgenst-chave-assinatura-sessao-2026",
    ].filter(Boolean);

    for (const seg of segredosPossiveis) {
      try {
        const assinaturaEsperada = createHmac("sha256", seg)
          .update(base64Payload)
          .digest("base64url");

        const bufRec = Buffer.from(assinaturaRecebida);
        const bufEsp = Buffer.from(assinaturaEsperada);
        if (
          bufRec.length === bufEsp.length &&
          timingSafeEqual(bufRec, bufEsp)
        ) {
          const dados = JSON.parse(
            Buffer.from(base64Payload, "base64url").toString("utf-8")
          ) as { uid?: number; exp?: number };

          if (dados.uid && dados.exp) {
            const agoraSegundos = Math.floor(Date.now() / 1000);
            if (dados.exp + 3600 >= agoraSegundos) {
              return { uid: dados.uid, exp: dados.exp };
            }
          }
        }
      } catch {
        // tenta próximo
      }
    }
  }

  return null;
}

export interface UsuarioAutenticado {
  id: number;
  nome: string;
  cargo: string;
  codigoAcesso: string;
  isAdmin: boolean;
  isRootAdmin: boolean;
}

function normalizarNomeComparacao(valor: string): string {
  return valor
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .trim()
    .toUpperCase();
}

export function ehNomeAdmSenai(nome: string): boolean {
  return normalizarNomeComparacao(nome) === NOME_CONTA_ADM_SENAI;
}

export function podeGerenciarProdutos(
  usuario?: { isAdmin?: boolean; isRootAdmin?: boolean } | null
): boolean {
  return Boolean(usuario && (usuario.isRootAdmin || usuario.isAdmin));
}

export function podeAcessarAbaUsuarios(
  usuario?: { isRootAdmin?: boolean } | null
): boolean {
  return Boolean(usuario && usuario.isRootAdmin);
}

/**
 * Valida o token criptografado AES-256-GCM recebido por QUALQUER canal disponível:
 * 1) `tokenExtraBody` (`body.__sessionToken` em requisições JSON)
 * 2) Query parameter `?_st=<token>` na URL da requisição (imune a proxies que removem headers/cookies)
 * 3) Cabeçalhos `Authorization: Bearer` e `X-NewGenST-Token`
 * 4) Cookie `HttpOnly` `newgenst_session`
 */
export async function obterUsuarioAutenticado(
  request?: Request | null,
  tokenExtraBody?: string | null
): Promise<UsuarioAutenticado | null> {
  try {
    const candidatos: string[] = [];

    if (typeof tokenExtraBody === "string" && tokenExtraBody.trim()) {
      candidatos.push(tokenExtraBody.trim());
    }

    if (request) {
      try {
        const urlObj = new URL(request.url);
        const tokenQuery = urlObj.searchParams.get("_st")?.trim();
        if (tokenQuery) candidatos.push(tokenQuery);
      } catch {
        // URL relativa ou inválida
      }

      const reqAuth = request.headers.get("authorization") || "";
      if (reqAuth.startsWith("Bearer ")) {
        candidatos.push(reqAuth.slice(7).trim());
      }
      const reqCustom = request.headers.get("x-newgenst-token")?.trim();
      if (reqCustom) candidatos.push(reqCustom);
    }

    const headerStore = await headers();
    const authHeader = headerStore.get("authorization") || "";
    if (authHeader.startsWith("Bearer ")) {
      candidatos.push(authHeader.slice(7).trim());
    }
    const tokenCustom = headerStore.get("x-newgenst-token")?.trim();
    if (tokenCustom) {
      candidatos.push(tokenCustom);
    }

    const cookieStore = await cookies();
    const tokenCookie = cookieStore.get(NOME_COOKIE_SESSAO)?.value?.trim();
    if (tokenCookie) {
      candidatos.push(tokenCookie);
    }

    // Remove duplicados preservando ordem de prioridade
    const unicos = Array.from(new Set(candidatos.filter(Boolean)));
    if (unicos.length === 0) return null;

    for (const candidato of unicos) {
      const validado = await validarTokenSessao(candidato);
      if (!validado) continue;

      let [op] = await db
        .select({
          id: operadores.id,
          nome: operadores.nome,
          cargo: operadores.cargo,
          codigoAcesso: operadores.codigoAcesso,
          isAdmin: operadores.isAdmin,
          ativo: operadores.ativo,
        })
        .from(operadores)
        .where(eq(operadores.id, validado.uid));

      // Se o banco tiver sido recriado e o ID mudou, localiza pelo nome autenticado dentro do AES-256-GCM
      if (!op && validado.uname) {
        const alvoUpper = normalizarNomeComparacao(validado.uname);
        const todos = await db
          .select({
            id: operadores.id,
            nome: operadores.nome,
            cargo: operadores.cargo,
            codigoAcesso: operadores.codigoAcesso,
            isAdmin: operadores.isAdmin,
            ativo: operadores.ativo,
          })
          .from(operadores);
        const encontrado = todos.find(
          (item) => normalizarNomeComparacao(item.nome) === alvoUpper
        );
        if (encontrado) {
          op = encontrado;
        }
      }

      if (op && op.ativo) {
        const ehRoot = ehNomeAdmSenai(op.nome);
        return {
          id: op.id,
          nome: op.nome,
          cargo: op.cargo,
          codigoAcesso: op.codigoAcesso,
          isAdmin: Boolean(op.isAdmin) || ehRoot,
          isRootAdmin: ehRoot,
        };
      }
    }

    return null;
  } catch {
    return null;
  }
}

export async function obterOpcoesCookieSessao() {
  let ehHttps = process.env.NODE_ENV === "production";
  try {
    const h = await headers();
    const proto = h.get("x-forwarded-proto");
    if (proto) {
      ehHttps = proto.includes("https");
    }
  } catch {
    // mantém padrão
  }

  return {
    httpOnly: true,
    sameSite: ehHttps ? ("none" as const) : ("lax" as const),
    path: "/",
    maxAge: DURACAO_SESSAO_SEGUNDOS,
    secure: ehHttps,
    ...(ehHttps ? { partitioned: true } : {}),
  };
}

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

  // Tenta ler também do contexto Cloudflare Workers caso definido como Secret lá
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
    // prossegue para derivação padrão
  }

  return (
    process.env.DATABASE_URL?.trim() ||
    "newgenst-senai-master-cryptographic-key-v2-2026"
  );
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
 *
 * Formato armazenado: `encv2$100000$<saltB64Url>$<ivB64Url>$<cipherB64Url>`
 */
export async function gerarHashSenha(senha: string): Promise<string> {
  const saltBytes = randomBytes(32); // 256 bits CSPRNG
  const ivBytes = randomBytes(12); // 96 bits GCM IV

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
 * Suporta o formato atual `encv2$...` (AES-256-GCM + PBKDF2-SHA-512 + Pepper)
 * e mantém compatibilidade de migração com formatos anteriores (`pbkdf2:...` e `scrypt`).
 */
export async function verificarSenha(
  senha: string,
  hashArmazenado: string
): Promise<boolean> {
  if (!hashArmazenado) return false;

  // 1. Formato v2: AES-256-GCM + PBKDF2-HMAC-SHA-512 + Pepper HMAC-SHA-512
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
      return false;
    }
  }

  // 2. Formato legado v1: `pbkdf2:<saltHex>:<hex>`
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

  // 3. Formato legado v0: `<saltHex>:<scryptHex>`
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

/**
 * Valida requisitos mínimos de complexidade para senhas novas.
 */
export function validarPoliticaSenha(senha: string): string | null {
  if (!senha || senha.length < 6) {
    return "A senha deve possuir no mínimo 6 caracteres.";
  }
  return null;
}

// ============================================================================
// PROTEÇÃO CONTRA FORÇA BRUTA NO LOGIN (Rate-Limit em Memória por Usuário/IP)
// ============================================================================
interface RegistroTentativas {
  falhas: number;
  bloqueadoAteMs: number;
  ultimaFalhaMs: number;
}

const mapaTentativasLogin = new Map<string, RegistroTentativas>();
const MAX_TENTATIVAS_LOGIN = 6;
const TEMPO_BLOQUEIO_MS = 2 * 60 * 1000; // 2 minutos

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
  iat: number;
  exp: number;
  jti: string;
}

/**
 * Gera um token de sessão opaco e criptografado com AES-256-GCM:
 * `v2.<ivBase64Url>.<ciphertextComTagBase64Url>`
 */
export async function criarTokenSessao(usuarioId: number): Promise<string> {
  const agora = Math.floor(Date.now() / 1000);
  const payload: PayloadSessao = {
    uid: usuarioId,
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

export async function validarTokenSessao(
  token: string
): Promise<{ uid: number; exp: number } | null> {
  if (!token) return null;

  // Token criptografado v2 (`v2.<iv>.<cipher>`)
  if (token.startsWith("v2.")) {
    const partes = token.split(".");
    if (partes.length !== 3) return null;
    const [, ivB64, cipherB64] = partes;
    if (!ivB64 || !cipherB64) return null;

    try {
      const iv = Buffer.from(ivB64, "base64url");
      const cipher = Buffer.from(cipherB64, "base64url");

      const chaveSessao = await derivarChaveHkdf(
        "newgenst:session-token:aes-256-gcm:v2",
        { name: "AES-GCM", length: 256 },
        ["decrypt"]
      );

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
      return { uid: dados.uid, exp: dados.exp };
    } catch {
      return null;
    }
  }

  // Compatibilidade temporária de leitura para tokens v1 assinados (`<payloadB64>.<hmac>`)
  if (token.includes(".")) {
    const [base64Payload, assinaturaRecebida] = token.split(".");
    if (!base64Payload || !assinaturaRecebida) return null;

    try {
      const assinaturaEsperada = createHmac("sha256", obterSegredoMestre())
        .update(base64Payload)
        .digest("base64url");

      const bufRec = Buffer.from(assinaturaRecebida);
      const bufEsp = Buffer.from(assinaturaEsperada);
      if (
        bufRec.length !== bufEsp.length ||
        !timingSafeEqual(bufRec, bufEsp)
      ) {
        return null;
      }

      const dados = JSON.parse(
        Buffer.from(base64Payload, "base64url").toString("utf-8")
      ) as { uid?: number; exp?: number };

      if (!dados.uid || !dados.exp) return null;
      const agoraSegundos = Math.floor(Date.now() / 1000);
      if (dados.exp + 3600 < agoraSegundos) return null;
      return { uid: dados.uid, exp: dados.exp };
    } catch {
      return null;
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
}

export function ehNomeAdmSenai(nome: string): boolean {
  return (
    nome
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .trim()
      .toUpperCase() === NOME_CONTA_ADM_SENAI
  );
}

/**
 * Obtém o usuário autenticado exigindo OBRIGATORIAMENTE um token criptográfico válido
 * (`Authorization: Bearer`, `X-NewGenST-Token` ou cookie `HttpOnly` `newgenst_session`).
 * Nenhum cabeçalho em texto puro sem assinatura/cifra é aceito.
 */
export async function obterUsuarioAutenticado(): Promise<UsuarioAutenticado | null> {
  try {
    const headerStore = await headers();
    const authHeader = headerStore.get("authorization") || "";
    const tokenBearer = authHeader.startsWith("Bearer ")
      ? authHeader.slice(7).trim()
      : "";
    const tokenCustom = headerStore.get("x-newgenst-token")?.trim() || "";

    const cookieStore = await cookies();
    const tokenCookie = cookieStore.get(NOME_COOKIE_SESSAO)?.value || "";

    const candidatosToken = [tokenBearer, tokenCustom, tokenCookie].filter(
      Boolean
    );

    for (const candidato of candidatosToken) {
      const validado = await validarTokenSessao(candidato);
      if (validado) {
        const [op] = await db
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

        if (op && op.ativo) {
          return {
            id: op.id,
            nome: op.nome,
            cargo: op.cargo,
            codigoAcesso: op.codigoAcesso,
            isAdmin: Boolean(op.isAdmin) || ehNomeAdmSenai(op.nome),
          };
        }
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

import {
  drizzle as drizzlePg,
  type NodePgDatabase,
} from "drizzle-orm/node-postgres";
import { drizzle as drizzleNeon } from "drizzle-orm/neon-serverless";
import { Pool as PgPool } from "pg";
import { Pool as NeonPool } from "@neondatabase/serverless";
import * as schema from "./schema";

type DatabaseInstance = NodePgDatabase<typeof schema>;

interface CloudflareRequestContext {
  env?: Record<string, unknown>;
  ctx?: {
    waitUntil?: (promise: Promise<unknown>) => void;
  };
  __newgenstDb?: DatabaseInstance;
}

const globalForDb = globalThis as typeof globalThis & {
  __arenaNextJsPostgresqlPool?: PgPool;
  __arenaNextJsDrizzleDb?: DatabaseInstance;
};

export class ErroConfiguracaoBanco extends Error {
  codigo: string;
  constructor(mensagem: string, codigo = "DB_CONFIG_MISSING") {
    super(mensagem);
    this.name = "ErroConfiguracaoBanco";
    this.codigo = codigo;
  }
}

function ehCloudflareWorkers(): boolean {
  return (
    typeof navigator !== "undefined" &&
    navigator.userAgent === "Cloudflare-Workers"
  );
}

function obterContextoCloudflare(): CloudflareRequestContext | undefined {
  try {
    const simbolo = Symbol.for("__cloudflare-context__");
    return (globalThis as Record<symbol, unknown>)[simbolo] as
      | CloudflareRequestContext
      | undefined;
  } catch {
    return undefined;
  }
}

/**
 * Limpa erros comuns de cópia/colagem na variável DATABASE_URL
 * (aspas ao redor, prefixo `DATABASE_URL=`, espaços) e remove `channel_binding`
 * quando executado em Cloudflare Workers para evitar falha SASL SCRAM-SHA-256-PLUS.
 */
function normalizarDatabaseUrl(urlBruta: string, noWorkers: boolean): string {
  let limpa = urlBruta.trim();

  if (/^[A-Z0-9_]+\s*=/.test(limpa)) {
    limpa = limpa.replace(/^[A-Z0-9_]+\s*=\s*/, "").trim();
  }

  if (
    (limpa.startsWith('"') && limpa.endsWith('"')) ||
    (limpa.startsWith("'") && limpa.endsWith("'"))
  ) {
    limpa = limpa.slice(1, -1).trim();
  }

  if (noWorkers) {
    try {
      const parsed = new URL(limpa);
      // Em Cloudflare Workers (`pg-cloudflare`), `channel_binding=require` falha
      // porque o socket gerenciado pelo runtime não expõe `getPeerCertificate()`.
      if (parsed.searchParams.has("channel_binding")) {
        parsed.searchParams.delete("channel_binding");
      }
      if (parsed.searchParams.get("sslmode") === "verify-full") {
        parsed.searchParams.set("sslmode", "require");
      }
      limpa = parsed.toString();
    } catch {
      // Mantém string original caso não seja parseável por new URL
    }
  }

  return limpa;
}

function obterDatabaseUrl(): string {
  const noWorkers = ehCloudflareWorkers();
  const cfCtx = obterContextoCloudflare();
  const cfEnv = cfCtx?.env ?? {};

  // 1. Procura variáveis de texto em process.env ou no env do Worker
  const chavesPossiveis = [
    "DATABASE_URL",
    "POSTGRES_URL",
    "NEON_DATABASE_URL",
    "DB_URL",
  ];

  for (const chave of chavesPossiveis) {
    const valorEnv = process.env[chave];
    if (typeof valorEnv === "string" && valorEnv.trim()) {
      return normalizarDatabaseUrl(valorEnv, noWorkers);
    }
    const valorCf = cfEnv[chave];
    if (typeof valorCf === "string" && valorCf.trim()) {
      return normalizarDatabaseUrl(valorCf, noWorkers);
    }
  }

  // 2. Suporte automático a bindings do Cloudflare Hyperdrive (ex.: env.HYPERDRIVE.connectionString)
  for (const valor of Object.values(cfEnv)) {
    if (
      valor &&
      typeof valor === "object" &&
      "connectionString" in valor &&
      typeof (valor as { connectionString?: unknown }).connectionString ===
        "string"
    ) {
      const conn = (
        valor as { connectionString: string }
      ).connectionString.trim();
      if (conn) {
        return normalizarDatabaseUrl(conn, noWorkers);
      }
    }
  }

  throw new ErroConfiguracaoBanco(
    "Banco de dados não configurado (variável DATABASE_URL ausente). No painel da Cloudflare, abra o seu Worker → Settings → Variables and Secrets → Add → crie a variável DATABASE_URL com a URL postgresql://... do seu banco Neon ou Supabase.",
    "DB_URL_AUSENTE"
  );
}

function ehHostNeon(connectionString: string): boolean {
  try {
    const u = new URL(connectionString);
    return u.hostname.endsWith(".neon.tech");
  } catch {
    return connectionString.includes(".neon.tech");
  }
}

function criarDbCloudflareWorkers(): DatabaseInstance {
  const connectionString = obterDatabaseUrl();

  // Para bancos Neon em Cloudflare Workers (especialmente no plano gratuito sem Hyperdrive),
  // o driver WebSocket `@neondatabase/serverless` evita limites de TCP/STARTTLS e suporta transações.
  if (ehHostNeon(connectionString)) {
    const neonPool = new NeonPool({
      connectionString,
      max: 2,
      connectionTimeoutMillis: 10000,
    });
    // Cast seguro: NeonDatabase e NodePgDatabase compartilham a mesma API de queries/transações
    return drizzleNeon(neonPool, { schema }) as unknown as DatabaseInstance;
  }

  const pgPool = new PgPool({
    connectionString,
    max: 2,
    maxUses: 1,
    connectionTimeoutMillis: 10000,
  });

  return drizzlePg(pgPool, { schema });
}

function getDbInstance(): DatabaseInstance {
  if (ehCloudflareWorkers()) {
    const cfCtx = obterContextoCloudflare();
    // Reutiliza uma única instância durante a mesma requisição HTTP no Worker
    if (cfCtx) {
      if (!cfCtx.__newgenstDb) {
        cfCtx.__newgenstDb = criarDbCloudflareWorkers();
      }
      return cfCtx.__newgenstDb;
    }
    return criarDbCloudflareWorkers();
  }

  if (!globalForDb.__arenaNextJsDrizzleDb) {
    const connectionString = obterDatabaseUrl();
    if (!globalForDb.__arenaNextJsPostgresqlPool) {
      globalForDb.__arenaNextJsPostgresqlPool = new PgPool({
        connectionString,
      });
    }
    globalForDb.__arenaNextJsDrizzleDb = drizzlePg(
      globalForDb.__arenaNextJsPostgresqlPool,
      { schema }
    );
  }

  return globalForDb.__arenaNextJsDrizzleDb;
}

export const db = new Proxy({} as DatabaseInstance, {
  get(_target, prop, receiver) {
    const instancia = getDbInstance();
    const valor = Reflect.get(instancia, prop, receiver);
    return typeof valor === "function" ? valor.bind(instancia) : valor;
  },
});

/**
 * Converte erros de banco/configuração em mensagens seguras e claras em português,
 * sem vazar senhas ou URLs de conexão.
 */
export function diagnosticarErroBanco(error: unknown): string {
  if (error instanceof ErroConfiguracaoBanco) {
    return error.message;
  }

  const msg =
    error instanceof Error ? error.message : String(error ?? "Erro desconhecido");

  if (msg.includes("DATABASE_URL")) {
    return "Variável DATABASE_URL não configurada em Settings → Variables and Secrets no painel da Cloudflare.";
  }
  if (
    msg.includes("password authentication failed") ||
    msg.includes("28P01")
  ) {
    return "Falha de autenticação no banco PostgreSQL: verifique usuário e senha na variável DATABASE_URL.";
  }
  if (
    msg.includes("ENOTFOUND") ||
    msg.includes("getaddrinfo") ||
    msg.includes("Invalid URL")
  ) {
    return "A URL em DATABASE_URL parece inválida ou o host do banco não foi encontrado. Copie a Connection String exata (postgresql://...) sem aspas.";
  }
  if (msg.includes("SCRAM-SHA-256-PLUS")) {
    return "Falha de negociação TLS/SASL com o PostgreSQL. Remova '&channel_binding=require' da sua DATABASE_URL.";
  }

  // Remove qualquer trecho que possa conter credenciais antes de retornar
  const msgSemCredenciais = msg.replace(
    /postgres(?:ql)?:\/\/[^\s"']+/gi,
    "postgresql://***"
  );
  return `Falha na comunicação com o banco de dados: ${msgSemCredenciais}`;
}

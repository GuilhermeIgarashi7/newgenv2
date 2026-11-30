import {
  drizzle as drizzlePg,
  type NodePgDatabase,
} from "drizzle-orm/node-postgres";
import { drizzle as drizzleNeon } from "drizzle-orm/neon-serverless";
import { Pool as PgPool } from "pg";
import { Pool as NeonPool } from "@neondatabase/serverless";
import * as schema from "./schema";

type DatabaseInstance = NodePgDatabase<typeof schema>;

interface DurableObjectStubLike {
  fetch: (input: string | URL | Request, init?: RequestInit) => Promise<Response>;
}

interface DurableObjectNamespaceLike {
  idFromName: (name: string) => unknown;
  get: (id: unknown) => DurableObjectStubLike;
}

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
      if (parsed.searchParams.has("channel_binding")) {
        parsed.searchParams.delete("channel_binding");
      }
      if (parsed.searchParams.get("sslmode") === "verify-full") {
        parsed.searchParams.set("sslmode", "require");
      }
      limpa = parsed.toString();
    } catch {
      // mantém string original
    }
  }

  return limpa;
}

function procurarDatabaseUrlOpcional(): string | null {
  const noWorkers = ehCloudflareWorkers();
  const cfCtx = obterContextoCloudflare();
  const cfEnv = cfCtx?.env ?? {};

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

  return null;
}

function ehHostNeon(connectionString: string): boolean {
  try {
    const u = new URL(connectionString);
    return u.hostname.endsWith(".neon.tech");
  } catch {
    return connectionString.includes(".neon.tech");
  }
}

/**
 * Cliente compatível com `drizzle-orm/node-postgres` que executa todas as queries e transações
 * no banco SQLite persistente nativo do Cloudflare Durable Object (`env.NEWGENST_DB`),
 * permitindo que o site funcione 100% sem precisar configurar DATABASE_URL externa!
 */
class ClientePoolDurableObject {
  private stub: DurableObjectStubLike;

  constructor(stub: DurableObjectStubLike) {
    this.stub = stub;
  }

  async query(
    queryTextOrConfig:
      | string
      | { text: string; values?: unknown[]; rowMode?: string },
    values?: unknown[]
  ): Promise<{ rows: unknown[]; rowCount: number }> {
    const sqlText =
      typeof queryTextOrConfig === "string"
        ? queryTextOrConfig
        : queryTextOrConfig.text;
    const params =
      values ??
      (typeof queryTextOrConfig === "object"
        ? queryTextOrConfig.values
        : undefined) ??
      [];
    const rowMode =
      typeof queryTextOrConfig === "object" &&
      queryTextOrConfig.rowMode === "array"
        ? "array"
        : "object";

    const resp = await this.stub.fetch("https://newgenst-do.internal/query", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ sql: sqlText, params, rowMode }),
    });

    const json = (await resp.json()) as {
      rows?: unknown[];
      rowCount?: number;
      error?: string;
    };

    if (!resp.ok) {
      throw new Error(json.error || "Erro ao executar SQL no banco Cloudflare.");
    }

    return {
      rows: json.rows ?? [],
      rowCount: json.rowCount ?? 0,
    };
  }

  async connect() {
    return {
      query: (
        queryTextOrConfig:
          | string
          | { text: string; values?: unknown[]; rowMode?: string },
        values?: unknown[]
      ) => this.query(queryTextOrConfig, values),
      release: () => {},
    };
  }
}

function obterBindingDurableObject(): DurableObjectNamespaceLike | null {
  const cfCtx = obterContextoCloudflare();
  const candidato = cfCtx?.env?.NEWGENST_DB;
  if (
    candidato &&
    typeof candidato === "object" &&
    "idFromName" in candidato &&
    "get" in candidato
  ) {
    return candidato as DurableObjectNamespaceLike;
  }
  return null;
}

function criarDbCloudflareWorkers(): DatabaseInstance {
  const connectionString = procurarDatabaseUrlOpcional();

  // 1. Se o usuário configurou um PostgreSQL externo (Neon / Supabase / Hyperdrive), usa ele:
  if (connectionString) {
    if (ehHostNeon(connectionString)) {
      const neonPool = new NeonPool({
        connectionString,
        max: 2,
        connectionTimeoutMillis: 10000,
      });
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

  // 2. Caso contrário, usa automaticamente o Banco Persistente Integrado da própria Cloudflare (NEWGENST_DB)!
  const doNamespace = obterBindingDurableObject();
  if (doNamespace) {
    const idGlobal = doNamespace.idFromName("newgenst-banco-principal-v1");
    const stub = doNamespace.get(idGlobal);
    const poolVirtual = new ClientePoolDurableObject(stub);
    return drizzlePg(poolVirtual as unknown as PgPool, { schema });
  }

  throw new ErroConfiguracaoBanco(
    "Nenhum banco encontrado. Faça um novo deploy com o wrangler.jsonc atualizado (que ativa o banco integrado automático da Cloudflare) ou configure DATABASE_URL nas variáveis do Worker.",
    "DB_URL_AUSENTE"
  );
}

function getDbInstance(): DatabaseInstance {
  if (ehCloudflareWorkers()) {
    const cfCtx = obterContextoCloudflare();
    if (cfCtx) {
      if (!cfCtx.__newgenstDb) {
        cfCtx.__newgenstDb = criarDbCloudflareWorkers();
      }
      return cfCtx.__newgenstDb;
    }
    return criarDbCloudflareWorkers();
  }

  if (!globalForDb.__arenaNextJsDrizzleDb) {
    const connectionString = procurarDatabaseUrlOpcional();
    if (!connectionString) {
      throw new ErroConfiguracaoBanco(
        "DATABASE_URL é obrigatória no ambiente Node.js local.",
        "DB_URL_AUSENTE"
      );
    }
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

export function diagnosticarErroBanco(error: unknown): string {
  if (error instanceof ErroConfiguracaoBanco) {
    return error.message;
  }

  const msg =
    error instanceof Error
      ? error.message
      : String(error ?? "Erro desconhecido");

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
    return "A URL em DATABASE_URL parece inválida. Remova a variável DATABASE_URL incorreta para usar o banco integrado automático da Cloudflare ou corrija o link.";
  }

  const msgSemCredenciais = msg.replace(
    /postgres(?:ql)?:\/\/[^\s"']+/gi,
    "postgresql://***"
  );
  return `Falha na comunicação com o banco de dados: ${msgSemCredenciais}`;
}

/**
 * Durable Object com banco SQLite persistente nativo do Cloudflare Workers (Plano Gratuito — new_sqlite_classes).
 * Permite que o NewGenST funcione 100% online na Cloudflare mesmo sem configurar DATABASE_URL externa!
 */

export interface DurableObjectStateLike {
  storage: {
    sql: {
      exec: (
        query: string,
        ...bindings: unknown[]
      ) => {
        columnNames: string[];
        raw: () => IterableIterator<unknown[]>;
        toArray: () => Record<string, unknown>[];
      };
    };
    transactionSync: <T>(closure: () => T) => T;
  };
}

interface SqlStatementPayload {
  sql: string;
  params?: unknown[];
  rowMode?: "array" | "object";
}

const COLUNAS_BOOLEANAS = new Set(["controla_lote", "ativo", "is_admin"]);

/**
 * Defaults das colunas do schema para traduzir `INSERT INTO "tabela" (...) VALUES (default, $1, ...)`
 * gerado pelo dialeto PostgreSQL do Drizzle para valores explícitos aceitos pelo SQLite.
 */
const DEFAULTS_POR_TABELA: Record<
  string,
  Record<string, () => string | number | null>
> = {
  bancos_itens: {
    id: () => null,
    codigo_barras: () => "",
    foto: () => "",
    unidade: () => "un",
    estoque_minimo: () => 0,
    controla_lote: () => 0,
    quantidade: () => 0,
    sequencial_atual: () => 0,
    criado_em: () => new Date().toISOString(),
    atualizado_em: () => new Date().toISOString(),
  },
  itens_individuais: {
    id: () => null,
    quantidade: () => 1,
    lote: () => "",
    data_fabricacao: () => "",
    data_validade: () => "",
    localizacao: () => "",
    status: () => "DISPONIVEL",
    portador_atual: () => "",
    destino_atual: () => "",
    retirado_em: () => null,
    devolvido_em: () => null,
    observacao: () => "",
    criado_em: () => new Date().toISOString(),
    baixado_em: () => null,
  },
  retiradas_dispositivos: {
    id: () => null,
    data_hora_retirada: () => new Date().toISOString(),
    previsao_devolucao: () => null,
    data_hora_devolucao: () => null,
    local_armazenamento_devolucao: () => "",
    condicao_devolucao: () => "",
    observacao: () => "",
    operador_retirada: () => "Operador Padrão",
    operador_devolucao: () => "",
    status: () => "EM_USO",
  },
  movimentacoes: {
    id: () => null,
    item_individual_id: () => null,
    codigo_individual_ref: () => "",
    observacao: () => "",
    operador: () => "Operador Padrão",
    data: () => new Date().toISOString(),
  },
  confirmacoes_etapas: {
    id: () => null,
    detalhes: () => "",
    banco_item_id: () => null,
    operador: () => "Operador Padrão",
    confirmado_em: () => new Date().toISOString(),
  },
  operadores: {
    id: () => null,
    senha_hash: () => "",
    cargo: () => "Almoxarife",
    is_admin: () => 0,
    ativo: () => 1,
    criado_em: () => new Date().toISOString(),
  },
};

function normalizarParametroSqlite(valor: unknown): unknown {
  if (typeof valor === "boolean") return valor ? 1 : 0;
  if (valor instanceof Date) {
    return valor.toISOString().replace("T", " ").replace("Z", "");
  }
  if (
    typeof valor === "string" &&
    /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/.test(valor)
  ) {
    return valor.replace("T", " ").replace("Z", "");
  }
  if (valor === undefined) return null;
  return valor;
}

/**
 * Converte `INSERT INTO "tabela" ("col1", "col2", ...) VALUES (default, $1, ...), ...`
 * substituindo tokens `default` (exclusivos do Postgres) pelos defaults reais do schema.
 */
function reescreverInsertComDefault(
  sqlOriginal: string,
  pgParams: unknown[]
): { sql: string; params: unknown[] } | null {
  const matchCabecalho = sqlOriginal.match(
    /^insert\s+into\s+"?(\w+)"?\s*\(([^)]+)\)\s*values\s*/i
  );
  if (!matchCabecalho) return null;

  const nomeTabela = matchCabecalho[1].toLowerCase();
  const colunas = matchCabecalho[2]
    .split(",")
    .map((c) => c.replace(/"/g, "").trim().toLowerCase());

  const defaultsTabela = DEFAULTS_POR_TABELA[nomeTabela] ?? {};
  const resto = sqlOriginal.slice(matchCabecalho[0].length);

  // Separa a parte das tuplas `(...), (...)` de eventual sufixo `returning ...`
  const idxReturning = resto.search(/\breturning\b/i);
  const blocoTuplas =
    idxReturning >= 0 ? resto.slice(0, idxReturning).trim() : resto.trim();
  const sufixoReturning = idxReturning >= 0 ? " " + resto.slice(idxReturning) : "";

  // Extrai cada tupla top-level `(...)`
  const tuplasTexto: string[] = [];
  let nivel = 0;
  let inicioTupla = -1;
  let emStringSimples = false;

  for (let i = 0; i < blocoTuplas.length; i++) {
    const ch = blocoTuplas[i];
    if (ch === "'" && blocoTuplas[i - 1] !== "\\") {
      emStringSimples = !emStringSimples;
      continue;
    }
    if (emStringSimples) continue;

    if (ch === "(") {
      if (nivel === 0) inicioTupla = i + 1;
      nivel++;
    } else if (ch === ")") {
      nivel--;
      if (nivel === 0 && inicioTupla >= 0) {
        tuplasTexto.push(blocoTuplas.slice(inicioTupla, i));
        inicioTupla = -1;
      }
    }
  }

  if (tuplasTexto.length === 0) return null;

  const paramsFinais: unknown[] = [];
  const tuplasConvertidas: string[] = [];

  for (const tupla of tuplasTexto) {
    // Divide os itens da tupla por vírgula no nível raiz
    const itens: string[] = [];
    let atual = "";
    let nivInterno = 0;
    let emStr = false;

    for (let i = 0; i < tupla.length; i++) {
      const c = tupla[i];
      if (c === "'" && tupla[i - 1] !== "\\") emStr = !emStr;
      if (!emStr) {
        if (c === "(") nivInterno++;
        else if (c === ")") nivInterno--;
        else if (c === "," && nivInterno === 0) {
          itens.push(atual.trim());
          atual = "";
          continue;
        }
      }
      atual += c;
    }
    if (atual.trim()) itens.push(atual.trim());

    const placeholdersTupla = itens.map((token, colIdx) => {
      const colNome = colunas[colIdx] || "";
      if (/^default$/i.test(token)) {
        const fabrica = defaultsTabela[colNome];
        paramsFinais.push(fabrica ? fabrica() : null);
        return "?";
      }
      const mParam = token.match(/^\$(\d+)$/);
      if (mParam) {
        const pIdx = Number(mParam[1]) - 1;
        paramsFinais.push(normalizarParametroSqlite(pgParams[pIdx]));
        return "?";
      }
      // Caso haja parâmetros dentro de expressão
      return token.replace(/\$(\d+)/g, (_m, nStr) => {
        const pIdx = Number(nStr) - 1;
        paramsFinais.push(normalizarParametroSqlite(pgParams[pIdx]));
        return "?";
      });
    });

    tuplasConvertidas.push(`(${placeholdersTupla.join(", ")})`);
  }

  // Converte também quaisquer parâmetros que existissem no sufixo (raro em INSERT RETURNING)
  const sufixoConvertido = sufixoReturning.replace(/\$(\d+)/g, (_m, nStr) => {
    const pIdx = Number(nStr) - 1;
    paramsFinais.push(normalizarParametroSqlite(pgParams[pIdx]));
    return "?";
  });

  return {
    sql: `${matchCabecalho[0]}${tuplasConvertidas.join(", ")}${sufixoConvertido}`,
    params: paramsFinais,
  };
}

/**
 * Converte SQL parametrizado do Drizzle PostgreSQL (`$1, $2...`) e DDL
 * para o motor SQLite nativo do Cloudflare Durable Object.
 */
function traduzirPgParaSqlite(
  pgSql: string,
  pgParams: unknown[] = []
): { sql: string; params: unknown[]; ignorarExecucao?: boolean } {
  const aparado = pgSql.trim();

  if (
    /^(begin|commit|rollback|savepoint\s+\w+|release\s+savepoint\s+\w+|rollback\s+to\s+savepoint\s+\w+)(\s*;)?$/i.test(
      aparado
    )
  ) {
    return { sql: "SELECT 1", params: [], ignorarExecucao: true };
  }

  if (/^ALTER\s+TABLE\s+\w+\s+ALTER\s+COLUMN\b/i.test(aparado)) {
    return { sql: "SELECT 1", params: [], ignorarExecucao: true };
  }

  if (/^insert\s+into\b/i.test(aparado) && /\bdefault\b/i.test(aparado)) {
    const reescrito = reescreverInsertComDefault(aparado, pgParams);
    if (reescrito) {
      return reescrito;
    }
  }

  const novosParams: unknown[] = [];

  let sqlConvertido = aparado.replace(/\$(\d+)/g, (_match, indiceStr) => {
    const idx = Number(indiceStr) - 1;
    novosParams.push(normalizarParametroSqlite(pgParams[idx]));
    return "?";
  });

  sqlConvertido = sqlConvertido
    .replace(/\bSERIAL\s+PRIMARY\s+KEY\b/gi, "INTEGER PRIMARY KEY AUTOINCREMENT")
    .replace(/\bDOUBLE\s+PRECISION\b/gi, "REAL")
    .replace(/\bVARCHAR\s*\(\d+\)/gi, "TEXT")
    .replace(/\bTIMESTAMP\b/gi, "TEXT")
    .replace(/\bDEFAULT\s+now\(\)/gi, "DEFAULT (datetime('now'))")
    .replace(/\bnow\(\)/gi, "datetime('now')")
    .replace(/\bDEFAULT\s+false\b/gi, "DEFAULT 0")
    .replace(/\bDEFAULT\s+true\b/gi, "DEFAULT 1");

  return { sql: sqlConvertido, params: novosParams };
}

function normalizarValorColuna(nomeColuna: string, valor: unknown): unknown {
  if (valor === null || valor === undefined) return null;
  const colLower = nomeColuna.toLowerCase();

  if (COLUNAS_BOOLEANAS.has(colLower)) {
    if (typeof valor === "boolean") return valor;
    return Number(valor) === 1 || String(valor).toLowerCase() === "true";
  }

  if (colLower === "count" || colLower.startsWith("count(")) {
    return Number(valor);
  }

  if (
    typeof valor === "string" &&
    /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/.test(valor)
  ) {
    return valor.replace("T", " ").replace("Z", "");
  }

  return valor;
}

export class NewGenSTSqliteDO {
  private state: DurableObjectStateLike;

  constructor(state: DurableObjectStateLike) {
    this.state = state;
    this.state.storage.sql.exec("PRAGMA foreign_keys = ON;");
  }

  private aplicarAlterAddColumnSeNecessario(sqlBruto: string): boolean {
    const aparado = sqlBruto.trim().replace(/;$/, "");
    const matchTabela = aparado.match(
      /^ALTER\s+TABLE\s+"?(\w+)"?\s+([\s\S]+)$/i
    );
    if (
      !matchTabela ||
      !/ADD\s+COLUMN\s+IF\s+NOT\s+EXISTS/i.test(matchTabela[2])
    ) {
      return false;
    }

    const tabela = matchTabela[1];
    const resto = matchTabela[2];

    const infoCursor = this.state.storage.sql.exec(
      `PRAGMA table_info("${tabela}");`
    );
    const colunasExistentes = new Set(
      infoCursor.toArray().map((r) => String(r.name ?? "").toLowerCase())
    );

    const clausulas = resto
      .split(/,\s*(?=ADD\s+COLUMN\s+IF\s+NOT\s+EXISTS)/i)
      .map((c) => c.trim())
      .filter(Boolean);

    for (const clausula of clausulas) {
      const mCol = clausula.match(
        /^ADD\s+COLUMN\s+IF\s+NOT\s+EXISTS\s+"?(\w+)"?\s+([\s\S]+)$/i
      );
      if (!mCol) continue;
      const nomeCol = mCol[1];
      if (colunasExistentes.has(nomeCol.toLowerCase())) continue;

      const defSqlite = mCol[2]
        .replace(/\bDOUBLE\s+PRECISION\b/gi, "REAL")
        .replace(/\bVARCHAR\s*\(\d+\)/gi, "TEXT")
        .replace(/\bTIMESTAMP\b/gi, "TEXT")
        .replace(/\bBOOLEAN\b/gi, "INTEGER")
        .replace(/\bDEFAULT\s+false\b/gi, "DEFAULT 0")
        .replace(/\bDEFAULT\s+true\b/gi, "DEFAULT 1");

      this.state.storage.sql.exec(
        `ALTER TABLE "${tabela}" ADD COLUMN "${nomeCol}" ${defSqlite};`
      );
      colunasExistentes.add(nomeCol.toLowerCase());
    }

    return true;
  }

  private executarUnica(stmt: SqlStatementPayload) {
    if (this.aplicarAlterAddColumnSeNecessario(stmt.sql)) {
      return { rows: [], rowCount: 0 };
    }

    const traduzido = traduzirPgParaSqlite(stmt.sql, stmt.params ?? []);
    if (traduzido.ignorarExecucao) {
      return { rows: [], rowCount: 0 };
    }

    const cursor = this.state.storage.sql.exec(
      traduzido.sql,
      ...traduzido.params
    );
    const colNames = cursor.columnNames || [];

    if (stmt.rowMode === "array") {
      const linhasArray: unknown[][] = [];
      for (const rawRow of cursor.raw()) {
        linhasArray.push(
          rawRow.map((val, idx) =>
            normalizarValorColuna(colNames[idx] || "", val)
          )
        );
      }
      return { rows: linhasArray, rowCount: linhasArray.length };
    }

    const linhasObj = cursor.toArray().map((obj) => {
      const novo: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(obj)) {
        novo[k] = normalizarValorColuna(k, v);
      }
      return novo;
    });

    return { rows: linhasObj, rowCount: linhasObj.length };
  }

  async fetch(request: Request): Promise<Response> {
    try {
      const url = new URL(request.url);

      if (url.pathname === "/query" && request.method === "POST") {
        const body = (await request.json()) as SqlStatementPayload;
        const resultado = this.executarUnica(body);
        return Response.json(resultado);
      }

      if (url.pathname === "/transaction" && request.method === "POST") {
        const body = (await request.json()) as {
          statements: SqlStatementPayload[];
        };
        const resultados = this.state.storage.transactionSync(() =>
          (body.statements || []).map((st) => this.executarUnica(st))
        );
        return Response.json({ results: resultados });
      }

      return Response.json({ ok: true });
    } catch (error) {
      const message =
        error instanceof Error ? error.message : String(error ?? "Erro SQL DO");
      return Response.json({ error: message }, { status: 500 });
    }
  }
}

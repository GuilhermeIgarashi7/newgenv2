import { NextRequest, NextResponse } from "next/server";
import { db } from "@/db";
import { confirmacoesEtapas, operadores } from "@/db/schema";
import { asc, eq } from "drizzle-orm";
import { garantirDadosIniciais } from "@/lib/seed-estoque";
import {
  ehNomeAdmSenai,
  gerarHashSenha,
  obterUsuarioAutenticado,
  validarPoliticaSenha,
  verificarSenha,
} from "@/lib/auth";

export const dynamic = "force-dynamic";

function normalizarIdentificador(valor: string): string {
  return valor
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .trim()
    .toLowerCase();
}

export async function GET() {
  try {
    await garantirDadosIniciais();
    const usuarioLogado = await obterUsuarioAutenticado();
    if (!usuarioLogado) {
      return NextResponse.json(
        { error: "Não autenticado." },
        { status: 401 }
      );
    }

    const listaBruta = await db
      .select({
        id: operadores.id,
        nome: operadores.nome,
        cargo: operadores.cargo,
        codigoAcesso: operadores.codigoAcesso,
        isAdmin: operadores.isAdmin,
        ativo: operadores.ativo,
        criadoEm: operadores.criadoEm,
      })
      .from(operadores)
      .orderBy(asc(operadores.nome));

    const lista = listaBruta.map((op) => ({
      ...op,
      isAdmin: Boolean(op.isAdmin) || ehNomeAdmSenai(op.nome),
    }));

    return NextResponse.json({ operadores: lista });
  } catch (error) {
    console.error("Erro em GET /api/operadores:", error);
    return NextResponse.json(
      { error: "Erro ao listar usuários." },
      { status: 500 }
    );
  }
}

export async function POST(request: NextRequest) {
  try {
    await garantirDadosIniciais();
    const usuarioLogado = await obterUsuarioAutenticado();

    if (!usuarioLogado) {
      return NextResponse.json(
        { error: "Sessão inválida. Faça login novamente." },
        { status: 401 }
      );
    }

    // RESTRIÇÃO DE SEGURANÇA: Somente ADM SENAI (ou administrador autorizado) pode criar contas!
    if (!usuarioLogado.isAdmin) {
      return NextResponse.json(
        {
          error:
            "Acesso negado: somente o ADM SENAI possui permissão para criar novos usuários.",
        },
        { status: 403 }
      );
    }

    const body = await request.json();
    const nome = String(body.nome ?? "").trim();
    const senha = String(body.senha ?? "");
    const cargo = String(body.cargo ?? "Operador").trim() || "Operador";
    const concederAdmin = Boolean(body.isAdmin);

    if (!nome) {
      return NextResponse.json(
        { error: "Informe o nome do novo usuário." },
        { status: 400 }
      );
    }

    const erroSenha = validarPoliticaSenha(senha);
    if (erroSenha) {
      return NextResponse.json({ error: erroSenha }, { status: 400 });
    }

    const existentes = await db.select().from(operadores);
    const chave = normalizarIdentificador(nome);

    if (existentes.some((e) => normalizarIdentificador(e.nome) === chave)) {
      return NextResponse.json(
        { error: `Já existe um usuário com o nome "${nome}".` },
        { status: 400 }
      );
    }

    let numCodigo = 101 + existentes.length;
    const usados = new Set(
      existentes.map((e) => e.codigoAcesso.toUpperCase())
    );
    const prefixo = concederAdmin ? "ADM" : "OP";
    let codigoAcesso = `${prefixo}-${numCodigo}`;
    while (usados.has(codigoAcesso.toUpperCase())) {
      numCodigo++;
      codigoAcesso = `${prefixo}-${numCodigo}`;
    }

    const senhaHash = await gerarHashSenha(senha);
    const [novo] = await db
      .insert(operadores)
      .values({
        nome,
        senhaHash,
        cargo,
        codigoAcesso,
        isAdmin: concederAdmin,
        ativo: true,
      })
      .returning({
        id: operadores.id,
        nome: operadores.nome,
        cargo: operadores.cargo,
        codigoAcesso: operadores.codigoAcesso,
        isAdmin: operadores.isAdmin,
        ativo: operadores.ativo,
        criadoEm: operadores.criadoEm,
      });

    await db.insert(confirmacoesEtapas).values({
      etapaOrigem: "SEGURANÇA",
      etapaDestino: "CADASTRO DE USUÁRIO",
      acao: `Novo usuário "${nome}" criado pelo administrador`,
      detalhes: `Código: ${codigoAcesso} | Cargo: ${cargo} | Perfil: ${concederAdmin ? "Administrador" : "Operador"} | Criptografia: AES-256-GCM + PBKDF2-SHA-512`,
      operador: usuarioLogado.nome,
    });

    return NextResponse.json({ operador: novo }, { status: 201 });
  } catch (error) {
    console.error("Erro em POST /api/operadores:", error);
    return NextResponse.json(
      { error: "Erro ao cadastrar usuário." },
      { status: 500 }
    );
  }
}

export async function PATCH(request: NextRequest) {
  try {
    await garantirDadosIniciais();
    const usuarioLogado = await obterUsuarioAutenticado();
    if (!usuarioLogado) {
      return NextResponse.json({ error: "Não autenticado." }, { status: 401 });
    }

    const body = await request.json();
    const idAlvo = Number(body.id || usuarioLogado.id);
    const alterandoOutroUsuario = idAlvo !== usuarioLogado.id;

    // Apenas ADM SENAI pode gerenciar status/senha/permissão de outros usuários
    if (
      alterandoOutroUsuario ||
      typeof body.ativo === "boolean" ||
      typeof body.isAdmin === "boolean"
    ) {
      if (!usuarioLogado.isAdmin) {
        return NextResponse.json(
          {
            error:
              "Acesso negado: somente o ADM SENAI pode gerenciar contas de outros usuários.",
          },
          { status: 403 }
        );
      }
    }

    const [alvo] = await db
      .select()
      .from(operadores)
      .where(eq(operadores.id, idAlvo));

    if (!alvo) {
      return NextResponse.json(
        { error: "Usuário não encontrado." },
        { status: 404 }
      );
    }

    // Trava de segurança: a conta principal ADM SENAI jamais pode ser desativada ou rebaixada
    if (ehNomeAdmSenai(alvo.nome)) {
      if (body.ativo === false || body.isAdmin === false) {
        return NextResponse.json(
          {
            error:
              "Operação bloqueada: a conta principal ADM SENAI não pode ser desativada nem perder privilégio administrativo.",
          },
          { status: 400 }
        );
      }
    }

    const camposAtualizar: Partial<typeof operadores.$inferInsert> = {};

    if (typeof body.ativo === "boolean") {
      camposAtualizar.ativo = body.ativo;
    }

    if (typeof body.isAdmin === "boolean" && !ehNomeAdmSenai(alvo.nome)) {
      camposAtualizar.isAdmin = body.isAdmin;
    }

    if (typeof body.novaSenha === "string" && body.novaSenha.length > 0) {
      const erroPolitica = validarPoliticaSenha(body.novaSenha);
      if (erroPolitica) {
        return NextResponse.json({ error: erroPolitica }, { status: 400 });
      }

      // Se o próprio operador comum estiver trocando a sua senha, exige informar a senha atual
      if (!usuarioLogado.isAdmin) {
        const senhaAtualInformada = String(body.senhaAtual ?? "");
        const confereAtual = await verificarSenha(
          senhaAtualInformada,
          alvo.senhaHash
        );
        if (!confereAtual) {
          return NextResponse.json(
            { error: "A senha atual informada está incorreta." },
            { status: 400 }
          );
        }
      }

      camposAtualizar.senhaHash = await gerarHashSenha(body.novaSenha);
    }

    if (Object.keys(camposAtualizar).length === 0) {
      return NextResponse.json(
        { error: "Nenhuma alteração informada." },
        { status: 400 }
      );
    }

    const [atualizado] = await db
      .update(operadores)
      .set(camposAtualizar)
      .where(eq(operadores.id, idAlvo))
      .returning({
        id: operadores.id,
        nome: operadores.nome,
        cargo: operadores.cargo,
        codigoAcesso: operadores.codigoAcesso,
        isAdmin: operadores.isAdmin,
        ativo: operadores.ativo,
        criadoEm: operadores.criadoEm,
      });

    return NextResponse.json({
      operador: {
        ...atualizado,
        isAdmin: Boolean(atualizado.isAdmin) || ehNomeAdmSenai(atualizado.nome),
      },
    });
  } catch (error) {
    console.error("Erro em PATCH /api/operadores:", error);
    return NextResponse.json(
      { error: "Erro ao atualizar usuário." },
      { status: 500 }
    );
  }
}

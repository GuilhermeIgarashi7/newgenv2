import { NextRequest, NextResponse } from "next/server";
import { db } from "@/db";
import { confirmacoesEtapas, operadores } from "@/db/schema";
import { asc, eq } from "drizzle-orm";
import { garantirDadosIniciais } from "@/lib/seed-estoque";
import {
  ehNomeAdmSenai,
  gerarHashSenha,
  obterUsuarioAutenticado,
  podeAcessarAbaUsuarios,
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

export async function GET(request: NextRequest) {
  try {
    await garantirDadosIniciais();
    const usuarioLogado = await obterUsuarioAutenticado(request);
    if (!usuarioLogado) {
      return NextResponse.json(
        { error: "Não autenticado." },
        { status: 401 }
      );
    }

    // BLOQUEIO ESTRITO: Somente ADM SENAI tem acesso à aba e listagem de usuários!
    if (!podeAcessarAbaUsuarios(usuarioLogado)) {
      return NextResponse.json(
        {
          error:
            "Acesso bloqueado: somente a conta ADM SENAI possui permissão para acessar a gestão de usuários.",
        },
        { status: 403 }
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

    const lista = listaBruta.map((op) => {
      const root = ehNomeAdmSenai(op.nome);
      return {
        ...op,
        isAdmin: Boolean(op.isAdmin) || root,
        isRootAdmin: root,
      };
    });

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
    const body = await request.json().catch(() => ({}));
    const usuarioLogado = await obterUsuarioAutenticado(
      request,
      typeof body.__sessionToken === "string" ? body.__sessionToken : null
    );

    if (!usuarioLogado) {
      return NextResponse.json(
        { error: "Sessão inválida. Faça login novamente." },
        { status: 401 }
      );
    }

    // EXCLUSIVO DO ADM SENAI (usuários com tag ADM não criam contas)
    if (!podeAcessarAbaUsuarios(usuarioLogado)) {
      return NextResponse.json(
        {
          error:
            "Acesso bloqueado: somente o ADM SENAI possui permissão para criar novos usuários e atribuir tags.",
        },
        { status: 403 }
      );
    }
    const nome = String(body.nome ?? "").trim();
    const senha = String(body.senha ?? "");
    const cargo = String(body.cargo ?? "Operador").trim() || "Operador";
    const concederTagAdm = Boolean(body.isAdmin);

    if (!nome) {
      return NextResponse.json(
        { error: "Informe o nome do novo usuário." },
        { status: 400 }
      );
    }

    if (ehNomeAdmSenai(nome)) {
      return NextResponse.json(
        { error: 'O nome "ADM SENAI" é reservado à conta mestre do sistema.' },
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
    const prefixo = concederTagAdm ? "ADM" : "OP";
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
        isAdmin: concederTagAdm,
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
      etapaOrigem: "PERMISSÕES",
      etapaDestino: "CADASTRO DE USUÁRIO",
      acao: `Usuário "${nome}" criado pelo ADM SENAI`,
      detalhes: `Código: ${codigoAcesso} | Cargo: ${cargo} | Tag: ${concederTagAdm ? "ADM (pode alterar/deletar produtos)" : "Sem tag (apenas retirar/dar baixa)"}`,
      operador: usuarioLogado.nome,
    });

    return NextResponse.json(
      { operador: { ...novo, isRootAdmin: false } },
      { status: 201 }
    );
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
    const body = await request.json().catch(() => ({}));
    const usuarioLogado = await obterUsuarioAutenticado(
      request,
      typeof body.__sessionToken === "string" ? body.__sessionToken : null
    );
    if (!usuarioLogado) {
      return NextResponse.json({ error: "Não autenticado." }, { status: 401 });
    }
    const idAlvo = Number(body.id || usuarioLogado.id);
    const alterandoOutroUsuario = idAlvo !== usuarioLogado.id;

    // Apenas ADM SENAI (`isRootAdmin`) pode gerenciar outros usuários, bloquear ou atribuir/remover a tag ADM!
    if (
      alterandoOutroUsuario ||
      typeof body.ativo === "boolean" ||
      typeof body.isAdmin === "boolean"
    ) {
      if (!podeAcessarAbaUsuarios(usuarioLogado)) {
        return NextResponse.json(
          {
            error:
              "Acesso bloqueado: somente o ADM SENAI pode gerenciar contas e designar a tag ADM.",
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

    if (ehNomeAdmSenai(alvo.nome)) {
      if (body.ativo === false || body.isAdmin === false) {
        return NextResponse.json(
          {
            error:
              "Operação bloqueada: a conta principal ADM SENAI não pode ser desativada nem perder acesso total.",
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

      if (!podeAcessarAbaUsuarios(usuarioLogado)) {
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

    if (typeof body.isAdmin === "boolean" && !ehNomeAdmSenai(alvo.nome)) {
      await db.insert(confirmacoesEtapas).values({
        etapaOrigem: "PERMISSÕES",
        etapaDestino: "TAG ADM",
        acao: body.isAdmin
          ? `Tag ADM concedida para "${atualizado.nome}"`
          : `Tag ADM removida de "${atualizado.nome}"`,
        detalhes: body.isAdmin
          ? "Autorizado a criar, dar entrada, alterar e deletar produtos (sem acesso à aba Usuários)."
          : "Retornou ao perfil padrão: permissão apenas para retirar e dar baixas nos produtos.",
        operador: usuarioLogado.nome,
      });
    }

    const root = ehNomeAdmSenai(atualizado.nome);
    return NextResponse.json({
      operador: {
        ...atualizado,
        isAdmin: Boolean(atualizado.isAdmin) || root,
        isRootAdmin: root,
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

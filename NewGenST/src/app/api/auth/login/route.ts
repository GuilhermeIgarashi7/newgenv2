import { NextRequest, NextResponse } from "next/server";
import { db, diagnosticarErroBanco } from "@/db";
import { operadores } from "@/db/schema";
import { eq } from "drizzle-orm";
import { garantirDadosIniciais } from "@/lib/seed-estoque";
import {
  criarTokenSessao,
  ehNomeAdmSenai,
  gerarHashSenha,
  NOME_COOKIE_SESSAO,
  obterOpcoesCookieSessao,
  precisaAtualizarHashSenha,
  registrarResultadoLogin,
  verificarBloqueioForcaBruta,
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

export async function POST(request: NextRequest) {
  try {
    await garantirDadosIniciais();
    const body = await request.json();

    const nomeInformado = String(body.nome ?? "").trim();
    const senhaInformada = String(body.senha ?? "");

    if (!nomeInformado || !senhaInformada) {
      return NextResponse.json(
        { error: "Informe o nome de usuário e a senha." },
        { status: 400 }
      );
    }

    const ipCliente =
      request.headers.get("cf-connecting-ip") ||
      request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
      "ip-local";
    const chaveBusca = normalizarIdentificador(nomeInformado);
    const chaveRateLimit = `${ipCliente}:${chaveBusca}`;

    const bloqueio = verificarBloqueioForcaBruta(chaveRateLimit);
    if (bloqueio.bloqueado) {
      return NextResponse.json(
        {
          error: `Muitas tentativas incorretas. Aguarde ${bloqueio.segundosRestantes}s antes de tentar novamente.`,
        },
        { status: 429 }
      );
    }

    const todosOperadores = await db.select().from(operadores);

    const candidato = todosOperadores.find(
      (op) =>
        normalizarIdentificador(op.nome) === chaveBusca ||
        op.codigoAcesso.trim().toLowerCase() === nomeInformado.toLowerCase()
    );

    const senhaCorreta = candidato
      ? await verificarSenha(senhaInformada, candidato.senhaHash)
      : false;

    if (!candidato || !senhaCorreta) {
      registrarResultadoLogin(chaveRateLimit, false);
      return NextResponse.json(
        { error: "Nome de usuário ou senha incorretos." },
        { status: 401 }
      );
    }

    if (!candidato.ativo) {
      return NextResponse.json(
        {
          error:
            "Este usuário está bloqueado/desativado. Contate o ADM SENAI.",
        },
        { status: 403 }
      );
    }

    registrarResultadoLogin(chaveRateLimit, true);

    // Atualiza automaticamente hashes legados para o cofre AES-256-GCM + PBKDF2-SHA-512
    if (precisaAtualizarHashSenha(candidato.senhaHash)) {
      const novoHashCriptografado = await gerarHashSenha(senhaInformada);
      await db
        .update(operadores)
        .set({ senhaHash: novoHashCriptografado })
        .where(eq(operadores.id, candidato.id));
    }

    const token = await criarTokenSessao(candidato.id, candidato.nome);
    const opcoesCookie = await obterOpcoesCookieSessao();
    const ehRoot = ehNomeAdmSenai(candidato.nome);
    const usuario = {
      id: candidato.id,
      nome: candidato.nome,
      cargo: candidato.cargo,
      codigoAcesso: candidato.codigoAcesso,
      isAdmin: Boolean(candidato.isAdmin) || ehRoot,
      isRootAdmin: ehRoot,
    };

    const resposta = NextResponse.json({ usuario, token });
    resposta.cookies.set(NOME_COOKIE_SESSAO, token, opcoesCookie);
    return resposta;
  } catch (error) {
    console.error("Erro em POST /api/auth/login:", error);
    return NextResponse.json(
      { error: diagnosticarErroBanco(error) },
      { status: 500 }
    );
  }
}

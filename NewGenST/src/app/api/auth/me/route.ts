import { NextRequest, NextResponse } from "next/server";
import { diagnosticarErroBanco } from "@/db";
import { garantirDadosIniciais } from "@/lib/seed-estoque";
import {
  criarTokenSessao,
  NOME_COOKIE_SESSAO,
  obterOpcoesCookieSessao,
  obterUsuarioAutenticado,
} from "@/lib/auth";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  try {
    await garantirDadosIniciais();
    const usuario = await obterUsuarioAutenticado(request);

    if (!usuario) {
      return NextResponse.json({
        autenticado: false,
        usuario: null,
        token: null,
        avisoBanco: null,
      });
    }

    const tokenRenovado = await criarTokenSessao(usuario.id, usuario.nome);
    const opcoesCookie = await obterOpcoesCookieSessao();

    const resposta = NextResponse.json({
      autenticado: true,
      usuario,
      token: tokenRenovado,
      avisoBanco: null,
    });
    resposta.cookies.set(NOME_COOKIE_SESSAO, tokenRenovado, opcoesCookie);
    return resposta;
  } catch (error) {
    console.error("Erro em GET /api/auth/me:", error);
    return NextResponse.json({
      autenticado: false,
      usuario: null,
      token: null,
      avisoBanco: diagnosticarErroBanco(error),
    });
  }
}

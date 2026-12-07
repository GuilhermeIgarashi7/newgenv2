import { NextResponse } from "next/server";
import { obterUsuarioAutenticado } from "@/lib/auth";

export const dynamic = "force-dynamic";

/**
 * O auto-cadastro público foi desativado por segurança.
 * Somente o administrador autenticado (ADM SENAI) pode criar novos usuários via /api/operadores.
 */
export async function POST() {
  const usuario = await obterUsuarioAutenticado();
  if (!usuario || !usuario.isAdmin) {
    return NextResponse.json(
      {
        error:
          "Cadastro público bloqueado por segurança. Somente o ADM SENAI possui permissão para criar novos usuários.",
      },
      { status: 403 }
    );
  }

  return NextResponse.json(
    {
      error:
        "Utilize a aba Usuários logado como ADM SENAI para cadastrar novas contas.",
    },
    { status: 400 }
  );
}

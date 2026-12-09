import { NextRequest, NextResponse } from "next/server";
import { obterUsuarioAutenticado } from "@/lib/auth";

export const dynamic = "force-dynamic";

export async function POST(request: NextRequest) {
  const usuario = await obterUsuarioAutenticado(request);
  if (!usuario || !usuario.isRootAdmin) {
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

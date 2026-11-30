import { db, diagnosticarErroBanco } from "@/db";
import { sql } from "drizzle-orm";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    await db.execute(sql`select 1`);
    return Response.json({ ok: true });
  } catch (error) {
    return Response.json(
      { ok: false, mensagem: diagnosticarErroBanco(error) },
      { status: 500 }
    );
  }
}

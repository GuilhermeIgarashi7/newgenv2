# NewGenST — Gestão Inteligente de Estoque & Rastreamento de Dispositivos

Sistema fullstack de controle de estoque por **código de barras individual**, autenticação por **nome e senha** e controle de **retiradas/devoluções com data, hora e localização**.

---

## Deploy Zero-Config na Cloudflare Workers (`npx wrangler deploy`)

O **NewGenST** já conta com um **Banco de Dados Persistente Integrado** na própria Cloudflare (`NewGenSTSqliteDO` via SQLite Durable Objects no Plano Gratuito), além de `"keep_vars": true` no `wrangler.jsonc`:

1. Suba os arquivos atualizados para a raiz do seu repositório no GitHub (`git add . && git commit -m "Ativa banco integrado Cloudflare" && git push`).
2. Na Cloudflare Workers, basta deixar rodar o deploy automático (`npx wrangler deploy`) — **não é obrigatório configurar `DATABASE_URL`!** O banco integrado será criado e populado automaticamente no primeiro acesso.
3. *(Opcional)* Se você quiser usar um banco PostgreSQL externo (Neon ou Supabase), basta adicionar `DATABASE_URL` em **Settings → Variables and Secrets** do seu Worker; o `"keep_vars": true` garante que a Cloudflare nunca apague suas variáveis em novos deploys.

---

## Rodando localmente

```bash
npm install
npm run dev
```
Acesse `http://localhost:3000`.

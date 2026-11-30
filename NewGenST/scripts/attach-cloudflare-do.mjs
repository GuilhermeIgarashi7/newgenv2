import fs from "node:fs";
import path from "node:path";
import { build } from "esbuild";

const workerPath = path.resolve(".open-next/worker.js");
const doSourcePath = path.resolve("src/cloudflare/sqlite-do.ts");
const doBundlePath = path.resolve(".open-next/newgenst-sqlite-do.mjs");

if (!fs.existsSync(workerPath)) {
  console.error("Erro: .open-next/worker.js não encontrado após o build.");
  process.exit(1);
}

await build({
  entryPoints: [doSourcePath],
  bundle: true,
  format: "esm",
  target: "esnext",
  outfile: doBundlePath,
});

const workerAtual = fs.readFileSync(workerPath, "utf8");
const linhaExport = 'export { NewGenSTSqliteDO } from "./newgenst-sqlite-do.mjs";';

if (!workerAtual.includes("NewGenSTSqliteDO")) {
  fs.writeFileSync(workerPath, `${workerAtual}\n${linhaExport}\n`, "utf8");
  console.log("✓ NewGenSTSqliteDO anexado com sucesso em .open-next/worker.js");
}

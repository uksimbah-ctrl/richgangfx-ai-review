import { copyFileSync, existsSync } from "node:fs";
import { join } from "node:path";

const libs = ".vercel/output/functions/__server.func/_libs";
if (!existsSync(libs)) process.exit(0);

const src = "node_modules/@electric-sql/pglite/dist";
for (const file of ["pglite.data", "pglite.wasm", "initdb.wasm"]) {
  copyFileSync(join(src, file), join(libs, file));
}

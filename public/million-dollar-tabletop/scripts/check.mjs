import { readdir } from "node:fs/promises";
import { spawnSync } from "node:child_process";
const paths = ["server.mjs"];
for (const directory of ["src", "server", "tests", "scripts"])
  for (const file of await readdir(
    new URL("../" + directory + "/", import.meta.url),
  ))
    if (/\.(m?js)$/.test(file)) paths.push(directory + "/" + file);
for (const file of paths) {
  const result = spawnSync(process.execPath, ["--check", file], {
    stdio: "inherit",
  });
  if (result.status !== 0) process.exit(result.status || 1);
}
console.log(`已检查${paths.length}个JavaScript模块，语法均通过。`);

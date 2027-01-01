import { execFileSync } from "node:child_process";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { RELEASE } from "../public/million-dollar-tabletop/src/release.js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const git = (repo, ...args) => execFileSync("git", args, {cwd: repo, encoding: "utf8", windowsHide: true, stdio: ["ignore", "pipe", "pipe"]}).trim();
function parts(version) {
  if (!/^(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)$/.test(version)) throw new Error("版本应为 主版本.次版本，例如 2.1");
  return version.split(".").map(BigInt);
}
export function compareVersions(a, b) {
  const x = parts(a), y = parts(b);
  return x[0] === y[0] ? (x[1] > y[1] ? 1 : x[1] < y[1] ? -1 : 0) : x[0] > y[0] ? 1 : -1;
}
export function listReleases(repo = root) {
  return git(repo,"tag","--list","v*").split("\n").filter(tag => /^v(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)$/.test(tag)).sort((a,b) => compareVersions(b.slice(1),a.slice(1)));
}
export function planRollback(repo, tag) {
  if (!/^v(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)$/.test(tag)) throw new Error("只接受明确的版本标签，例如 v2.0");
  if (git(repo,"status","--porcelain")) throw new Error("存在未提交文件，请先提交或保存后再回退。");
  const branch = git(repo,"branch","--show-current");
  if (!branch) throw new Error("请先切换到明确的工作分支再回退。");
  let target;
  try {
    target = git(repo,"rev-parse","--verify",`refs/tags/${tag}^{commit}`);
    git(repo,"merge-base","--is-ancestor",target,"HEAD");
  } catch {throw new Error("版本标签不存在，或不属于当前分支历史。");}
  const head = git(repo,"rev-parse","HEAD");
  const files = git(repo,"diff","--name-status","HEAD",target,"--").split("\n").filter(Boolean);
  if (!files.length) throw new Error("当前代码已与目标版本相同，无需回退。");
  return {tag, target, head, branch, files};
}
export async function rollback(repo, tag, {apply = false} = {}) {
  const plan = planRollback(repo,tag);
  if (!apply) return {...plan, applied: false};
  // 仅恢复版本跟踪的代码。忽略的 data、密钥及运行日志不在恢复范围内。
  git(repo,"restore",`--source=refs/tags/${tag}`,"--staged","--worktree","--",".");
  git(repo,"commit","-m",`revert: 恢复 ${tag} 发布代码`);
  return {...plan, applied: true, commit: git(repo,"rev-parse","HEAD")};
}
export async function checkRelease(repo = root) {
  parts(RELEASE.version);
  if (RELEASE.tag !== "v"+RELEASE.version) throw new Error("版本标签与显示版本不一致");
  for (const file of ["package.json","public/million-dollar-tabletop/package.json"]) {
    const pkg = JSON.parse(await readFile(path.join(repo,file),"utf8"));
    if (pkg.version !== RELEASE.version+".0") throw new Error(file+" 的版本不一致");
  }
  return RELEASE;
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const [command = "list", tag, flag] = process.argv.slice(2);
    if (command === "check") console.log(await checkRelease());
    else if (command === "list") console.log(listReleases().join("\n") || "尚无发布标签");
    else if (command === "rollback" && (!flag || flag === "--apply")) {
      const result = await rollback(root,tag,{apply:flag === "--apply"});
      console.log(JSON.stringify(result,null,2));
      console.log(result.applied ? "已创建恢复提交，尚未推送。检查后正常推送即可部署。" : "仅预览，未修改文件。确认后追加 --apply 创建恢复提交。");
    } else throw new Error("用法：node scripts/releases.mjs list | check | rollback v2.0 [--apply]");
  } catch (error) {console.error(error.message); process.exitCode = 1;}
}

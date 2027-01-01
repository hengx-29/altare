import assert from "node:assert/strict";
import test from "node:test";
import { mkdtemp, readFile, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { RELEASE } from "../public/million-dollar-tabletop/src/release.js";
import { compareVersions, listReleases, planRollback, rollback } from "../scripts/releases.mjs";

test("版本显示与两个包一致，小版本按整数递增", async () => {
  assert.equal(RELEASE.version,"3.1");
  assert.equal(RELEASE.tag,"v3.1");
  assert.equal(RELEASE.previous,"v3.0");
  for(const file of ["../package.json","../public/million-dollar-tabletop/package.json"]) {
    const pkg=JSON.parse(await readFile(new URL(file,import.meta.url),"utf8"));
    assert.equal(pkg.version,RELEASE.version+".0");
  }
  assert.ok(compareVersions("2.10","2.9")>0);
  assert.ok(compareVersions("3.0","2.99")>0);
  assert.throws(()=>compareVersions("2.01","2.1"));
  assert.throws(()=>compareVersions("2x1","2.1"),/版本应为/);
});

test("回退默认仅预览，执行创建恢复提交，保留运行数据及原提交", async () => {
  const repo=await mkdtemp(path.join(tmpdir(),"altare-release-"));
  const git=(...args)=>execFileSync("git",args,{cwd:repo,encoding:"utf8",windowsHide:true}).trim();
  try {
    git("init","-b","main");git("config","user.name","Release Test");git("config","user.email","release@example.invalid");
    await writeFile(path.join(repo,"app.txt"),"old");
    await writeFile(path.join(repo,".gitignore"),"runtime.txt\n");
    git("add",".");git("commit","-m","baseline");git("tag","-a","v2.0","-m","stable");
    await writeFile(path.join(repo,"app.txt"),"new");
    await writeFile(path.join(repo,"new.txt"),"new file");
    git("add",".");git("commit","-m","next");git("tag","-a","v2.1","-m","next release");
    git("tag","v2x1");
    assert.deepEqual(listReleases(repo),["v2.1","v2.0"]);
    assert.throws(()=>planRollback(repo,"v2x1"),/版本标签/);
    await writeFile(path.join(repo,"runtime.txt"),"keep running data");
    const before=git("rev-parse","HEAD");
    const preview=await rollback(repo,"v2.0");
    assert.equal(preview.applied,false);assert.equal(git("rev-parse","HEAD"),before);
    assert.equal(await readFile(path.join(repo,"app.txt"),"utf8"),"new");
    assert.ok(planRollback(repo,"v2.0").files.some(f=>f.includes("app.txt")));
    assert.throws(()=>planRollback(repo,"main"),/版本标签/);
    assert.throws(()=>planRollback(repo,"v9.9"),/版本标签/);
    const applied=await rollback(repo,"v2.0",{apply:true});
    assert.equal(applied.applied,true);
    assert.equal(git("rev-parse","HEAD^"),before);
    assert.equal(await readFile(path.join(repo,"app.txt"),"utf8"),"old");
    assert.equal(await readFile(path.join(repo,"runtime.txt"),"utf8"),"keep running data");
    assert.equal(git("diff","v2.0","HEAD","--stat"),"");
    assert.equal(git("status","--porcelain"),"");
    await writeFile(path.join(repo,"app.txt"),"unsaved");
    assert.throws(()=>planRollback(repo,"v2.1"),/未提交/);
  } finally {await rm(repo,{recursive:true,force:true});}
});

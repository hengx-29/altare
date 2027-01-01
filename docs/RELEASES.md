# 版本与回退

显示采用“主版本.次版本”：小功能和修复递增次版本（2.1 → 2.2），大改版递增主版本并清零次版本（2.9 → 3.0）。2.10 是第十次小迭代，版本号不按小数计算。Node 包保留三段格式，例如 2.1.0。

版本显示来源：`public/million-dollar-tabletop/src/release.js`，更新时同步根目录与桌游的 package.json，执行 `npm run release:check` 核对。每次发布记录 CHANGELOG.md，检查通过并提交后创建同名附注标签，例如 `git tag -a v2.1 -m "v2.1 牌桌流程优化"`。正常推送 main 和指定标签，不移动旧标签。

## 查看与回退

不熟悉命令时直接告诉维护者“回退到 v2.0”，即可使用对应标签恢复。工具命令从仓库根目录运行：

```powershell
npm run release:list
node scripts/releases.mjs rollback v2.0
```

第二条仅预览目标提交及受影响文件，不改代码、不影响线上。确认后：

```powershell
node scripts/releases.mjs rollback v2.0 --apply
git push origin main
```

必须处于期望发布的分支且工作区干净。工具创建一个恢复代码的提交，保留当前和过去所有提交，不使用强制推送，不自动发布。若在功能分支执行，应先检查恢复提交并合回 main，再推送。不要发布未经检查的恢复提交。

标签保存整个仓库代码，因此回退会恢复管理后台及所有项目的已跟踪代码；忽略的 data、密钥、日志保持不变。恢复至旧版本可能移除新版本才有的回退工具，可通过正常 Git 操作或请维护者继续处理。线上需要重新部署才生效，服务重启后已有联机房间需要重建。

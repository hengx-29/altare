# 文件空投 v3.1 实现计划

> 用户已批准设计、实施与发布；当前会话使用 executing-plans 亲自执行，最终一次独立整分支审查。

**目标：** /upload 提供独立空投码保护的文件传输，手动保留与删除。
**架构：** 主服务精确保留 upload 路由；独立流式存储与 HTTP 模块；原生页面使用 XHR 进度、Cookie 会话和定时刷新。
**技术栈：** Node.js 24、原生 JS/CSS，无新依赖。
**规格：** ../specs/2027-01-01-file-airdrop-design.md

## 文件与接口

- lib/airdrop-store.mjs：openAirdropStore(dataDir, options)，持久化箱、码摘要、文件；createBox/join/list/upload/downloadInfo/remove/removeBox，随机内部文件名、原子索引、配额与中断清理。
- upload/http.mjs：openAirdrop({dataDir, now, publicOrigin, options}) 返回 handle(req,res,url)、close()；资产白名单、创建／加入／会话／退出、上传／下载／删除文件及箱。
- upload/index.html、styles.css、app.js：创建／加入、码复制、多文件串行进度、取消、拖放、刷新、删除与退出。
- lib/manager-app.mjs、manager.mjs：生命周期与容量选项；lib/public-projects.mjs、lib/game-catalog.mjs：保留 upload 名称，静态同名游戏别名。
- hub/index.html、public/index.html：大厅空投入口；server.mjs 的纯静态模式不提供上传服务，入口解释需使用 npm start。
- test/airdrop.test.mjs、test/airdrop-client.test.mjs、test/api.test.mjs：存储／真实 HTTP／VM 前端及接入边界；版本元数据、README、CHANGELOG、VALIDATION。

## 全局约束与审查重点

- 默认每文件 500 MiB，全站合计 5 GiB，100 箱、每箱 500 文件；文件无自动过期，重部署依赖持久数据目录。
- 不读取真实 data、密钥或启动日志；不重启现有本地服务；不启动浏览器。
- 授权前不能访问文件，跨箱 ID 不可读取／删除；下载附件不执行用户内容；文件名、编码和路径不可越界。
- 并发流不能超额，中断／失败／索引错误应释放临时文件和配额；删除箱不得与上传交错留下孤儿文件。
- 空投码不在 URL／Cookie／文件路径泄漏；会话与管理登录独立；来源校验和限流覆盖匿名入口。
- 页面刷新不清空队列、进度或当前文件选择；迟到响应不覆盖已退出或切换的箱；删除需确认。
- 重启恢复已完成文件与箱，清理未完成文件；持久化错误不能把损坏索引当空数据覆盖。

## Task 1：存储与 HTTP

- [x] 先写存储与真实 HTTP 测试：建箱／加入、中文同名文件、隔离、附件、删除、重启、超限／并发／中断、来源／限流；运行确认模块缺失 RED。
- [x] 实现存储、HTTP 与管理器接入，复用数据目录安全检查，预期针对性测试全部 GREEN。
- [x] 提交 feat: 新增空投码文件传输服务。

## Task 2：页面与发布

- [x] 先写 VM 测试：创建／加入、上传进度和取消、多文件失败处理、退出后忽略旧响应、刷新与删除；版本 3.1/v3.1/previous v3.0，运行 RED。
- [x] 实现页面、大厅入口、保留名称与静态降级、容量说明、版本和文档，预期针对性 GREEN。
- [x] 完整 npm test、语法与版本检查、HTTP、差异检查；最终一次整分支审查，重要问题单轮 RED→GREEN 修复。
- [x] 提交、快进合并 main、合并后完整验证、v3.0 回退预览；准备 v3.1 标签发布。

## 执行账本

- 基线 main/v3.0 ab5b861，用户批准设计并明确发布 v3.1。
- Pre-flight: HTTP 只消费存储 DTO 与流接口；页面只消费 upload API；保留路径同时覆盖管理／静态目录，避免游戏同名冲突。
- Ruling: 延续现有分支隔离与当前会话实现方式，不迁移或中断本地服务 — 避免影响正在使用的项目；代价是共享工作区隔离弱于独立 worktree。
- Ruling: 纯静态 npm run start:site 显示上传工具需要主服务的说明，不建立第二份独立上传存储 — 用户部署使用 npm start，两个写入服务会增加数据竞争；代价是纯静态模式不能上传。
- Task 1: complete — 7 项存储／真实 HTTP 测试和 1 项管理器接入测试通过。初始缺模块、根路由 404、删除箱与迟到上传竞态分别观察 RED→GREEN；索引失败清理、并发配额、重启与中断清理均经真实磁盘验证。
- Task 2 progress: 客户端模块缺失、3.1 版本和保留路径测试 RED→GREEN；8 项存储／HTTP、4 项真实前端 VM、管理器接入与 3 项目录测试通过。补充跨标签页身份绑定测试，观察错误上传 201→修复后 409。完整 npm test → 185 pass, 0 fail；全部改动模块语法、release:check 和 git diff --check 通过。
- Final review: 独立整分支审查完成，Critical 0、Important 2、Minor 0；未实机验证和部署卷检查属于明确验收边界，没有搁置的软件行为裁决。
- Final triage: 两项 Important 均接受并纳入同轮修复：迟到删除响应清除新箱 Cookie；无脚本时加入表单默认 GET 泄漏码。退出接口同样撤销服务端会话而不发清 Cookie，覆盖相同迟到响应风险。
- Final: fixed 迟到删除／退出响应破坏新连接 — 两项真实 HTTP 延迟响应测试均从新箱 state 401 RED→200 GREEN，旧会话仍 401；suite 188/188。
- Final: fixed 脚本不可用时空投码进入 URL — 原生表单 POST 静态回归 RED→GREEN；suite 188/188。
- Task 2: complete — 空投定向测试 15/15；修复后完整 npm test 188/188；语法、版本、差异检查通过。隔离主服务首页、空投页面／脚本／样式 HTTP 200，中文文件上传下载字节一致；未触碰现有本地服务。
- Release gate: 已快进合并 main；合并后完整 npm test 188/188。干净树执行 rollback v3.0 仅预览，applied=false，HEAD 与工作树均未变化。v3.0 远端标签对象及目标仍与基线一致。
- Publication: 本记录随 v3.1 发布；随后创建 annotated v3.1，原子推送 main 与标签，并在交付前核对远端两者指向同一提交。线上平台部署及持久卷状态未核验，不等同于代码推送验收。
- Decisions for handoff: 沿用当前隔离分支而非额外 worktree（共享工作区隔离较弱）；纯静态模式仅显示主服务说明（纯静态模式不能上传）。所有重要发现已修复，无延后 Minor。

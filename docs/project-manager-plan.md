# 多项目管理实现计划

目标：实现 docs/project-manager-design.md 中的完整后台，沿用 Node.js 24 和零依赖 npm 工作流。

## 文件与接口

- lib/project-store.mjs：配置校验、默认配置和串行原子持久化。
- lib/project-logs.mjs：有界日志、轮转、历史恢复。
- lib/project-manager.mjs：CRUD、项目状态、独立进程、生命周期与批量操作。
- lib/manager-app.mjs：createApplication({ rootDir, dataDir, token })，HTTP API、鉴权和管理页面。
- manager.mjs：监听端口与退出清理。
- dashboard/index.html、styles.css、app.js：管理界面。
- test/manager.test.mjs：真实进程集成测试与持久化/隔离/进程树验证。
- test/api.test.mjs：HTTP 契约、鉴权、异常响应。
- package.json、README.md、.gitignore：启动入口、说明与运行数据排除。

## 审查重点

1. 同一项目并发操作不能产生重复进程，跨项目操作互不等待。
2. npm/脚本产生的子进程在停止或重启后不能残留并占用端口。
3. 单个项目配置错误、启动超时或异常退出不能终止后台和其他项目。
4. 并发配置写入或进程重启后不能丢失配置，损坏文件不能被静默覆盖。
5. 外部页面不能驱动管理 API 执行命令，非本地监听必须鉴权。

## 任务

- [x] 1. 编写真实进程与持久化测试，运行确认功能尚不存在而失败。
- [x] 2. 实现配置存储、日志与进程生命周期，测试增删改查、持久化、端口探测、失败隔离、批量、并发和清理。
- [x] 3. 编写 API 测试后实现 HTTP 路由、令牌验证、输入与来源校验、主入口。
- [x] 4. 实现完整管理界面，包括配置表单、筛选、批量操作、状态、日志和逐项反馈。
- [x] 5. 更新 npm 配置与使用说明，运行完整测试，启动服务，使用模拟页面连接真实后台验证操作并进行独立审查。

## 进度

保留 server.mjs + public/index.html 独立服务。管理入口由 manager.mjs 提供，默认项目始终自动运行，应用配置及运行数据不上传至 GitHub。

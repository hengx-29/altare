# 几猫 HTML 服务

使用 Node.js 24，为 `public` 目录中的 HTML 和资源文件提供 HTTP 服务，无需额外构建。

## 安装与启动

在项目根目录执行：

```sh
npm install
npm start
```

默认访问 <http://localhost:3000>。首页为 `public/index.html`，已从提供的 `几猫国产3A大作_V1.html` 复制而来。

以后更新页面时，替换 `public/index.html` 即可；额外的图片、样式或脚本放入 `public`，保持 HTML 中引用的相对路径。

## 服务器部署

上传整个项目，在 `package.json` 所在目录运行安装和启动命令。运行环境选择 Node.js 24。

- 安装命令：`npm install`
- 启动命令：`npm start`
- 默认监听地址：`0.0.0.0`
- 默认端口：`3000`，自动读取部署平台提供的 `PORT` 环境变量
- 静态文件目录：`public`
- 无需填写构建命令或配置构建产物目录

如平台未提供端口，需将平台的应用端口设置为 `3000`。自己的服务器需放行该端口，或将域名通过反向代理转发到该端口。

自定义端口示例：

```powershell
# Windows PowerShell
$env:PORT = '8080'
npm start
```

```sh
# Linux / macOS
PORT=8080 npm start
```

也可以通过环境变量 `HOST` 修改监听地址。服务直接读取进程环境变量。

## 检查服务

```sh
npm test
```

检查首页、UTF-8 中文路径、静态资源、HEAD 请求以及文件访问边界。

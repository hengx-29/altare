@echo off
chcp 65001 >nul
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 (
  echo 请先安装 Node.js 20 或更高版本，再双击此文件。
  pause
  exit /b 1
)
echo 请在浏览器打开 http://127.0.0.1:5173/play.html
node server.mjs
pause

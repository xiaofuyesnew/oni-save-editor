@echo off
chcp 65001 >nul
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 (
  echo 请先安装 Node.js 22 或更新版本。
  pause
  exit /b 1
)
if not exist "node_modules\oni-save-parser\package.json" (
  call npm.cmd install
  if errorlevel 1 (
    pause
    exit /b 1
  )
)
echo 请在浏览器打开 http://127.0.0.1:3180
call npm.cmd start
pause

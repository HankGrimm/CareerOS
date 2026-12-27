@echo off
setlocal
cd /d "%~dp0"
node -e "process.exit(+process.versions.node.split('.')[0] >= 22 ? 0 : 1)" >nul 2>&1
if errorlevel 1 (
  echo Install Node.js 22 or 24 LTS from https://nodejs.org/ and reopen this file.
  pause
  exit /b 1
)
if not exist ".env.local" if not exist ".env" (
  node -e "const fs=require('node:fs');fs.writeFileSync('.env.local',fs.readFileSync('.env.example','utf8').replace('change-me-to-a-long-random-string',require('node:crypto').randomBytes(32).toString('hex')),{flag:'wx'})"
  if errorlevel 1 goto failed
)
if not exist "node_modules\.bin\next.cmd" (
  echo Installing CareerOS dependencies. The first run may take several minutes.
  call npm.cmd ci --no-audit --no-fund
  if errorlevel 1 goto failed
)
if not exist "node_modules\.prisma\client\index.js" (
  call node node_modules\prisma\build\index.js generate
  if errorlevel 1 goto failed
)
echo When the server is ready, open http://127.0.0.1:3000/campus
echo Keep this window open to sync. Press Ctrl+C to stop.
call npm.cmd run dev -- --hostname 127.0.0.1 --port 3000
if errorlevel 1 goto failed
exit /b 0
:failed
echo Startup failed. See the error above and CAMPUS-LIVE.md.
pause
exit /b 1

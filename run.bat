@echo off
rem pi-remote launcher: the phone bridge is a pi EXTENSION (~/.pi/agent/extensions/pi-remote.ts)
rem that runs inside the TUI process, so phone messages show up live in this session.
rem Optional arg pins the session: run.bat C:\path\to\session.jsonl  OR  run.bat 01a24840
rem
rem The bridge is token-protected. Treat the token like an SSH key: whoever holds
rem it can drive this agent, including running shell commands on this PC.
setlocal
if not "%~1"=="" set PI_SESSION=%~1

rem Same token the extension and server.mjs read: env wins, then the file.
set "TOKFILE=%USERPROFILE%\.pi\agent\pi-remote-token"
if defined PI_REMOTE_TOKEN (
  set "TOKEN=%PI_REMOTE_TOKEN%"
) else (
  if not exist "%TOKFILE%" powershell -NoProfile -ExecutionPolicy Bypass -Command "$p=$env:TOKFILE; $d=Split-Path $p; if(-not(Test-Path $d)){New-Item -ItemType Directory -Force -Path $d | Out-Null}; $b=New-Object byte[] 16; [System.Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($b); (-join ($b | ForEach-Object { $_.ToString('x2') })) | Set-Content -NoNewline -Encoding ascii $p"
  set /p TOKEN=<"%TOKFILE%"
)

start "pi-remote" cmd /k pi %*
rem When launched from start-llamacpp-qwen4-tuned-with-web.cmd the browser
rem is already handled there; PI_REMOTE_NOWEB=1 skips the duplicate open.
if defined PI_REMOTE_NOWEB goto :done
ping -n 3 127.0.0.1 >nul
start "" "http://localhost:8420/?token=%TOKEN%"
:done

echo.
echo   pi-remote token : %TOKEN%
echo   on this PC      : http://localhost:8420/?token=%TOKEN%
echo   from the phone  : http://YOUR-PC-IP:8420/?token=%TOKEN%
echo.
echo   The phone only needs that URL once; it then sets a cookie.
echo   Set PI_REMOTE_HOST=127.0.0.1 to keep port 8420 off the LAN entirely.
echo.
endlocal

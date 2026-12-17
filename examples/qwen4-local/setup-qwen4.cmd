@echo off
setlocal
REM Download the Qwen4 GGUF files and install the adaptive Appello launcher.
REM Pass -SkipDownload, -SkipLauncher, -UseCurl, or -Force through to the
REM PowerShell script, e.g.:  setup-qwen4.cmd -SkipDownload -Force
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0setup-qwen4.ps1" %*
set "RC=%ERRORLEVEL%"
echo.
pause
exit /b %RC%

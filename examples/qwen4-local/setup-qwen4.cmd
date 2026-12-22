@echo off
setlocal
REM Download the Swift-Qwen4-35B-A3B LiberShift GGUF files and install the
REM 256K MTP Vision Appello launcher.
REM Pass -SkipDownload, -SkipLauncher, -UseCurl, or -Force through to the
REM PowerShell script, e.g.:  setup-qwen4.cmd -SkipDownload -Force
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0setup-qwen4.ps1" %*
set "RC=%ERRORLEVEL%"
echo.
pause
exit /b %RC%

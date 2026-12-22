@echo off
setlocal EnableDelayedExpansion
REM ===================================================================
REM  Appello managed Qwen4 launcher -- Swift-Qwen4-35B-A3B LiberShift
REM  256K context + vision (mmproj) + MTP drafting (Q3_K_M MACaQ-R)
REM
REM  OpenAI-compatible endpoint: http://127.0.0.1:35598/v1
REM  Model alias: Swift-Qwen4-35B-A3B-256K-MTP-Vision
REM  Runs llama-server in router mode with qwen4-256k-mtp.ini so the
REM  built-in llama.cpp provider discovers the model via GET /v1/models.
REM ===================================================================

if not defined LLAMACPP set "LLAMACPP=__LLAMACPP__"
if not defined MODELDIR set "MODELDIR=__MODELDIR__"
if not defined PORT set "PORT=35598"
if not defined PRESET set "PRESET=%~dp0qwen4-256k-mtp.ini"
set "MODEL=%MODELDIR%\Swift-Qwen4-35B-A3B-LiberShift-MACaQ-R-Q3_K_M.gguf"
set "MMPROJ=%MODELDIR%\mmproj-Swift-Qwen4-35B-A3B-LiberShift-F16.gguf"
set "LLAMA=%LLAMACPP%\llama-server.exe"

if not exist "%LLAMA%" ( echo llama-server.exe not found in "%LLAMACPP%". & echo Run setup-qwen4.ps1 or set LLAMACPP to a CUDA llama.cpp build. & exit /b 3 )
if not exist "%LLAMACPP%\ggml-cuda.dll" ( echo llama.cpp in "%LLAMACPP%" is not a CUDA build ^(ggml-cuda.dll missing^). & echo Run setup-qwen4.ps1 -ForceLlamaCpp or set LLAMACPP to a CUDA build. & exit /b 6 )
dir /b /a-d "%LLAMACPP%\cudart64_*.dll" >nul 2>&1
if errorlevel 1 ( echo CUDA runtime DLLs are missing in "%LLAMACPP%". & echo Run setup-qwen4.ps1 -ForceLlamaCpp to reinstall the CUDA build. & exit /b 6 )
if not exist "%MODEL%"  ( echo Model not found: "%MODEL%"  & exit /b 4 )
if not exist "%MMPROJ%" ( echo mmproj not found: "%MMPROJ%" & exit /b 4 )
if not exist "%PRESET%" ( echo Preset not found: "%PRESET%" & exit /b 5 )

REM If an older llama-server is already listening on the port, stop it first.
for /f "tokens=5" %%a in ('netstat -ano ^| findstr /r /c:":%PORT% .*LISTENING"') do set "OLDPID=%%a"
if defined OLDPID (
  set "OLDIMG="
  for /f "tokens=1 delims=," %%n in ('tasklist /fi "PID eq !OLDPID!" /fo csv /nh 2^>nul') do set "OLDIMG=%%~n"
  if /i "!OLDIMG!"=="llama-server.exe" (
    echo Stopping existing llama-server ^(pid !OLDPID!^)...
    taskkill /f /t /pid !OLDPID! >nul 2>&1
    ping -n 3 127.0.0.1 >nul
  ) else (
    echo Port %PORT% is in use by "!OLDIMG!" ^(pid !OLDPID!^).
    exit /b 2
  )
)

echo Starting Swift-Qwen4-35B-A3B 256K MTP Vision on http://127.0.0.1:%PORT%/v1
echo   model  : %MODEL%
echo   llama  : %LLAMA%
echo   preset : %PRESET%

REM Router mode (no -m) is required for Pi/Appello's built-in llama.cpp
REM provider to discover the model via GET /v1/models. The preset carries the
REM 256K + vision + MTP settings and the model alias. start opens the console
REM in its own window, /wait keeps this launcher job alive so unticking it
REM kills the tree.
start "Qwen4 256K MTP Vision" /wait "%LLAMA%" ^
  --models-preset "%PRESET%" ^
  --host 127.0.0.1 ^
  --port %PORT%

endlocal

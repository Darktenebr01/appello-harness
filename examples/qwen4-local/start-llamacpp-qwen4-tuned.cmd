@echo off
setlocal EnableDelayedExpansion
REM ===================================================================
REM  Qwen4-35B-A3B -- ADAPTIVE launcher
REM
REM  Example configuration from the Appello Harness repository. It expects
REM  llama.cpp, the three Qwen4 GGUF files and shim.js; see README.md in this
REM  folder for download and install instructions.
REM
REM  ADAPTIVE PROFILE
REM    qwen4-profile.ps1 detects the GPU/VRAM every time this launcher starts
REM    and fills CTX, NCMOE, GPULAYERS, VISION, SPEC, DRAFTS, BATCH and UBATCH
REM    unless the variable is already defined. A 24 GB NVIDIA card still gets
REM    the tuned NCMOE=8 / 64K / q8_0 / MTP profile; 12 GB cards use more CPU
REM    MoE layers, a smaller context and no MTP, and smaller cards fall back
REM    further. Set NCMOE, CTX, etc. before launch (or in a wrapper .cmd) to
REM    force a value. APPELLO_QWEN4_NO_DETECT=1 disables the adaptive step.
REM
REM  USAGE
REM    double-click                              vision on  (mmproj)
REM    start-llamacpp-qwen4-tuned.cmd text       text only  (no mmproj)
REM    start-llamacpp-qwen4-tuned.cmd vision     same as double-click
REM    start-llamacpp-qwen4-tuned.cmd help       print usage
REM
REM  WHAT CHANGED vs the originals
REM    1. NCMOE defaults to 8 as a tuned starting point for a 24 GB NVIDIA
REM       card: this model file is 33.5 GB and sits near 22.3 GB of VRAM
REM       with 8 layers off the card. The full non-PLE footprint is above
REM       24 GB, so NCMOE=0 can spill into shared memory and collapse decode.
REM       NCMOE=6 is a speed lever on some cards (about 23.4 GB, OOM risk).
REM    2. KV defaults to q8_0, which is what your 22.3 GB measurement was
REM       taken with. f16 is worth one A/B at 64K because it is the cache
REM       that hits the fast sparse-attention kernel on NVIDIA, but it costs
REM       another 0.65 GB and you are close to the ceiling.
REM    3. Drafts 2 to 1. With experts in RAM, one draft is usually the sweet
REM       spot. Two or more can also crash some driver combinations.
REM    4. reasoning-format deepseek to auto, and the 6000-token budget is
REM       OFF by default (REASON=0). Qwen4's native default is effort=high.
REM       If you turn the budget back on, the canned "Okay, I have enough
REM       information" message is gone: the budget alone ends the thinking
REM       block, without injecting text into the model's own output.
REM    5. --load-mode none is applied only when NCMOE is above 0. That
REM       clears the "tensor overrides to CPU with mmap enabled" warning.
REM    6. taskkill /im llama-server.exe (which killed every llama-server
REM       on the box) replaced with kill-by-port: only the child bound to
REM       the internal port is stopped.
REM
REM  ROLLBACK KNOBS -- set these before launching, or from a wrapper .cmd
REM    set "NCMOE=2"       NCMOE=0 ran out of VRAM
REM    set "KV=q8_0"       you need the extra 0.65 GB back
REM    set "DRAFTS=2"      one draft underperforms on your workloads
REM    set "SPEC=0"        disable MTP entirely, for A/B testing
REM    set "REASON=6000"   put the hard thinking cap back
REM    set "CTX=49152"     softer fallback than touching NCMOE
REM    set "UBATCH=1024"   prefill lever, if VRAM allows
REM    set "FIT=1"         pass --fit off (see note at the bottom)
REM ===================================================================

REM Paths can be overridden from the environment or by editing the defaults.
REM setup-qwen4.ps1 writes the chosen paths into its copy of this launcher.
if not defined LLAMACPP set "LLAMACPP=%USERPROFILE%\llamacpp"
if not defined MODELDIR set "MODELDIR=%USERPROFILE%\models\qwen4-35b-a3b"
if not defined SHIMJS set "SHIMJS=%~dp0shim.js"
set "MODEL=!MODELDIR!\Qwen4-35B-A3B-Uncensored-Q4_K_M.gguf"
set "MMPROJ=!MODELDIR!\mmproj-Qwen4-35B-A3B-Uncensored-BF16.gguf"
set "MTPFILE=!MODELDIR!\mtp-Qwen4-35B-A3B-Uncensored-Q4_K_M.gguf"

REM ---------------- mode from the first argument ---------------------
if /i "%~1"=="text"   set "VISION=0"
if /i "%~1"=="vision" set "VISION=1"
if /i "%~1"=="profile" set "PROFILE_ONLY=1"
if /i "%~1"=="help"   goto :usage
if /i "%~1"=="?"      goto :usage

REM ---------------- adaptive profile ----------------------------------
REM Load the VRAM-aware defaults before the static fallback defaults below.
REM The profile script only emits variables that are not already defined,
REM so environment overrides and the text/vision argument win.
if not defined APPELLO_QWEN4_NO_DETECT (
  set "QWEN4_PROFILE_TMP=%TEMP%\appello-qwen4-profile-%RANDOM%-%RANDOM%.cmd"
  if exist "%~dp0qwen4-profile.ps1" (
    powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0qwen4-profile.ps1" -EmitCmd -OutFile "!QWEN4_PROFILE_TMP!" 2>nul
    if exist "!QWEN4_PROFILE_TMP!" call "!QWEN4_PROFILE_TMP!"
  ) else (
    echo   warning: qwen4-profile.ps1 not found beside this launcher; using static defaults.
  )
  if exist "!QWEN4_PROFILE_TMP!" del "!QWEN4_PROFILE_TMP!" >nul 2>&1
)

REM ---------------- knobs (environment overrides win) ----------------
if not defined PORT     set "PORT=11434"
if not defined CTX      set "CTX=65536"
if not defined NCMOE    set "NCMOE=8"
if not defined GPULAYERS set "GPULAYERS=99"
if not defined KV       set "KV=q8_0"
if not defined DRAFTS   set "DRAFTS=1"
if not defined SPEC     set "SPEC=1"
if not defined VISION   set "VISION=1"
if not defined BATCH    set "BATCH=2048"
if not defined UBATCH   set "UBATCH=512"
if not defined SHIM     set "SHIM=1"
if not defined CRAM     set "CRAM=1024"
if not defined NPRE     set "NPRE=32000"
if not defined REASON   set "REASON=0"
if not defined LOADMODE set "LOADMODE=lazy"
if not defined THREADS  set "THREADS=0"
if not defined FIT      set "FIT=0"
if not defined IMGMIN   set "IMGMIN=1024"
if not defined IMGMAX   set "IMGMAX=1024"
if not defined LOG      set "LOG=%TEMP%\appello-llama-server-qwen4-tuned.log"

if defined PROFILE_ONLY (
  echo Qwen4 adaptive profile
  if defined QWEN4_PROFILE_NOTE echo   !QWEN4_PROFILE_NOTE!
  echo   CTX=!CTX!  NCMOE=!NCMOE!  GPULAYERS=!GPULAYERS!  KV=!KV!  DRAFTS=!DRAFTS!  SPEC=!SPEC!  VISION=!VISION!  BATCH=!BATCH!  UBATCH=!UBATCH!
  exit /b 0
)

set /a INTERNAL=%PORT%+1

if not exist "%LLAMACPP%\llama-server.exe" ( echo llama.cpp not found at %LLAMACPP% & echo Put a llama.cpp Windows build there or set LLAMACPP. & pause & exit /b 3 )
if not exist "%MODEL%" ( echo Model not found: %MODEL% & echo Run examples\qwen4-local\setup-qwen4.ps1 from the Appello Harness repo, or set MODELDIR. & pause & exit /b 4 )
if "!SHIM!"=="1" if not exist "%SHIMJS%" ( echo Shim not found: %SHIMJS% & echo Copy shim.js beside this .cmd, or set SHIMJS. & pause & exit /b 6 )
if "!SPEC!"=="1" if not exist "%MTPFILE%" ( echo MTP head not found: %MTPFILE% & pause & exit /b 7 )
if "!VISION!"=="1" if not exist "%MMPROJ%" ( echo mmproj not found: %MMPROJ% & pause & exit /b 8 )

REM The shim is the only thing on %PORT%. Without node, the model loads on
REM INTERNAL and every Ollama-dialect client gets ECONNREFUSED forever.
if "!SHIM!"=="1" (
  where node >nul 2>&1
  if errorlevel 1 (
    echo.
    echo Node.js not found on PATH -- the shim on %PORT% needs it.
    echo Either put node on PATH, or launch with  set "SHIM=0"  and point
    echo your client at http://127.0.0.1:%INTERNAL%/v1 instead.
    echo.
    pause
    exit /b 9
  )
)

REM Port %PORT% holds the shim. A shim still there means its window is gone or
REM hidden (started by a script, minimised, closed with X): clear it, because
REM otherwise you get told "already running" with no window to close. Anything
REM that is NOT a shim is somebody else's server and we refuse to touch it.
call :freepublicport
if defined BLOCKED (
  echo.
  echo Port %PORT% is held by something that is not a pi-remote shim.
  echo Stop it ^(Ollama?^) and run this again.
  pause
  exit /b 2
)

REM Nothing on the public port but something on INTERNAL means a previous
REM window was closed with the X, orphaning its server. Clear only that.
call :killorphan

netstat -ano | findstr /r /c:":%PORT% .*LISTENING" >nul
if not errorlevel 1 (
  echo Port %PORT% is already in use -- close the other server first.
  echo.
  echo Something else is listening on %PORT% ^(Ollama?^). Stop it and try again.
  pause
  exit /b 2
)

REM ---------------- flag assembly -------------------------------------
set "COMMON=--alias qwen4-35b-a3b-uncensored --host 127.0.0.1 --port %INTERNAL%"
set "COMMON=!COMMON! --ctx-size %CTX% --parallel 1 --no-context-shift"
set "COMMON=!COMMON! --n-gpu-layers %GPULAYERS%"
if !NCMOE! gtr 0 set "COMMON=!COMMON! --n-cpu-moe %NCMOE%"
set "COMMON=!COMMON! --batch-size %BATCH% --ubatch-size %UBATCH%"
set "COMMON=!COMMON! --flash-attn on --cache-type-k %KV% --cache-type-v %KV%"
set "COMMON=!COMMON! --jinja --reasoning-format auto"
if !REASON! gtr 0 set "COMMON=!COMMON! --reasoning-budget %REASON%"
set "COMMON=!COMMON! --keep -1 --cache-ram %CRAM% --ctx-checkpoints 0"
set "COMMON=!COMMON! --predict %NPRE% --temp 1.0 --top-k 20 --top-p 0.95"
set "COMMON=!COMMON! --min-p 0.0 --presence-penalty 0.0"
if "!SPEC!"=="1" set "COMMON=!COMMON! --spec-type draft-mtp -md %MTPFILE% --spec-draft-n-max %DRAFTS%"
if !THREADS! gtr 0 set "COMMON=!COMMON! --threads %THREADS%"
REM lazy  = mmap + read the big per-layer table from disk on demand (low RAM)
REM mmap  = mmap everything (default llama.cpp behaviour)
REM none  = load CPU tensors into private memory (high RAM; caused paging)
if !NCMOE! gtr 0 if /i "!LOADMODE!"=="lazy" set "COMMON=!COMMON! --lazy-mode on"
if /i "!LOADMODE!"=="none" set "COMMON=!COMMON! --load-mode none"
if "!FIT!"=="1" set "COMMON=!COMMON! --fit off"

set "MMARG="
if "!VISION!"=="1" set "MMARG=--mmproj %MMPROJ% --image-min-tokens %IMGMIN% --image-max-tokens %IMGMAX%"

echo Starting Qwen4-35B-A3B  [ADAPTIVE launcher]
if defined QWEN4_PROFILE_NOTE echo   profile : !QWEN4_PROFILE_NOTE!
if "!VISION!"=="1" (echo   mode    : vision + text) else (echo   mode    : text only)
echo   model   : 33.5 GB Q4_K_M   context %CTX%   n-cpu-moe !NCMOE!
echo   cache   : KV %KV%   drafts !DRAFTS!   MTP !SPEC!   reason-budget !REASON!
if "!SHIM!"=="1" (
  echo   public  : http://127.0.0.1:%PORT%/   ^(Ollama /api + OpenAI /v1^)
  echo   internal: http://127.0.0.1:%INTERNAL%/ ^(llama-server^)
) else (
  echo   public  : http://127.0.0.1:%PORT%/   ^(llama-server direct, /v1 only^)
)
echo   log     : %LOG%
echo.
echo   Watch the log for "using device CUDA0" and the buffer sizes. If the
echo   model spills or the card OOMs, relaunch with:  set "NCMOE=2"
echo.

if "!SHIM!"=="0" (
  "%LLAMACPP%\llama-server.exe" --model "%MODEL%" !MMARG! --log-file "%LOG%" !COMMON!
  goto :eof
)

REM ---- start inference in its own window, wait for health ----
start "llama-server" /min "%LLAMACPP%\llama-server.exe" --model "%MODEL%" !MMARG! --log-file "%LOG%" !COMMON!

set /a tries=0
:wait
REM ping instead of timeout: timeout refuses to run when stdin is not a console
REM ("Input redirection is not supported"), which turned this loop into 90
REM instant failures and killed the server before it finished loading.
ping -n 3 127.0.0.1 >nul
curl.exe -s -f -o nul "http://127.0.0.1:%INTERNAL%/health"
if not errorlevel 1 goto ready
set /a tries+=1
if !tries! lss 90 goto wait
echo llama-server did not become ready; see %LOG%
pause
call :stopmine
exit /b 5

:ready
echo.
echo   model  : http://127.0.0.1:%INTERNAL%/   ^(up^)
echo   shim   : http://127.0.0.1:%PORT%/   ^(starting now^)
echo.
echo   KEEP THIS WINDOW OPEN. Ctrl+C stops the shim and the model together.
echo   Closing it with the X leaves llama-server orphaned on port %INTERNAL%,
echo   and your client then sits on ECONNREFUSED against %PORT% forever.
echo.
REM Remember the server THIS window started, so shutdown kills only ours.
call :capturepid
set "SHIM_PORT=%PORT%"
set "LLAMA_PORT=%INTERNAL%"
node "%SHIMJS%"
echo.
echo   shim exited. If your client was showing ECONNREFUSED, node's own
echo   error is directly above this line. Stopping llama-server in 5 s.
ping -n 6 127.0.0.1 >nul
call :stopmine

endlocal
goto :eof


REM ---------------------------------------------------------------
REM Port holder on the public port. A node.exe there is our own shim,
REM abandoned by a window that is gone or hidden - clear it instead of
REM refusing with "already running" and no window to close.
REM ---------------------------------------------------------------
:freepublicport
set "BLOCKED="
set "PUB_PID="
for /f "tokens=5" %%a in ('netstat -ano ^| findstr /r /c:":%PORT% .*LISTENING"') do set "PUB_PID=%%a"
if not defined PUB_PID goto :eof
set "PUB_IMG="
for /f "tokens=1 delims=," %%n in ('tasklist /fi "PID eq !PUB_PID!" /fo csv /nh 2^>nul') do set "PUB_IMG=%%~n"
if /i "!PUB_IMG!"=="node.exe" (
  echo   port %PORT% was held by an abandoned shim ^(pid !PUB_PID!^) -- clearing it
  taskkill /f /pid !PUB_PID! >nul 2>&1
  ping -n 3 127.0.0.1 >nul
  goto :eof
)
echo   port %PORT% is held by !PUB_IMG! ^(pid !PUB_PID!^)
set "BLOCKED=1"
goto :eof

REM ---------------------------------------------------------------
REM Process lifecycle. The old code killed "whatever is on the
REM internal port", so a stale window's cleanup killed a NEW
REM window's server, and two windows destroyed each other. Now a
REM window only ever kills the server it started itself, and an
REM orphan is cleared only when no launcher is alive to own it.
REM ---------------------------------------------------------------
:killorphan
set "ORPH="
for /f "tokens=5" %%a in ('netstat -ano ^| findstr /r /c:":!INTERNAL! .*LISTENING"') do set "ORPH=%%a"
if defined ORPH (
  echo   clearing orphaned llama-server on port !INTERNAL! ^(pid !ORPH!^)
  taskkill /f /pid !ORPH! >nul 2>&1
  ping -n 3 127.0.0.1 >nul
)
goto :eof

:capturepid
set "MY_PID="
for /f "tokens=5" %%a in ('netstat -ano ^| findstr /r /c:":!INTERNAL! .*LISTENING"') do set "MY_PID=%%a"
goto :eof

:stopmine
if defined MY_PID (
  echo   stopping our llama-server ^(pid !MY_PID!^)
  taskkill /f /pid !MY_PID! >nul 2>&1
  set "MY_PID="
  ping -n 2 127.0.0.1 >nul
)
goto :eof


:usage
echo.
echo   start-llamacpp-qwen4-tuned.cmd [text^|vision^|profile^|help]
echo.
echo   The GPU/VRAM profile is chosen on every start. 24 GB NVIDIA:
echo       NCMOE=8  KV=q8_0  DRAFTS=1  CTX=65536  REASON=0  VISION=1
echo   12 GB cards use more CPU MoE layers and no MTP; smaller cards step down.
echo   Override any of them in the environment before launching, e.g.
echo       set "NCMOE=2" ^&^& start-llamacpp-qwen4-tuned.cmd
echo   Set APPELLO_QWEN4_NO_DETECT=1 to skip the adaptive profile.
echo   Use "profile" to print the detected settings without starting the model.
echo.
echo   Notes
echo     --fit off is NOT passed by default. Some newer builds enable fit
echo     automatically and it can abort back to CPU when n-gpu-layers is
echo     pinned to 99. Only set FIT=1 if you see that behaviour in the log.
echo.
echo     Reasoning effort is left at the model default ^(high^). To force a
echo     level from the client, send chat_template_kwargs:
echo         {"reasoning_effort": "low"}
echo.
echo     Non-thinking sampling per the Qwen4 model card is
echo     temp 0.7 / top_p 0.80 / top_k 20 / presence 1.5.
echo.
echo     If you set NCMOE above 0 and the server refuses --load-mode none,
echo     launch with  set "LOADMODE=off"  to drop that flag.
echo.
endlocal
exit /b 0

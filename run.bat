@echo off
chcp 65001 >nul
cd /d "%~dp0"
title hwpRo
rem hwpRo 실행 파일. 최신 코드를 받고, 필요하면 설치·빌드한 뒤, 서버를 새로 켜고 브라우저로 연다
rem setlocal을 쓰지 않는다. 새 run.bat으로 다시 시작할 때 OLD 값을 넘겨야 하기 때문이다

if /i "%~1"=="--updated" goto :main
rem 코드는 app 폴더에 있다(2026-12-17 정리). 여기부터는 app 에서 설치·빌드·실행한다
cd /d "%~dp0app"
where git >nul 2>nul
if errorlevel 1 goto :main
rem 코드는 app 폴더에 있다(2026-12-17 정리). 여기부터는 app 에서 설치·빌드·실행한다
cd /d "%~dp0app"

rem 최신 코드 받기와 다시 시작을 한 블록으로 묶는다. 블록은 실행 전에 통째로 읽히므로, git pull로 이 파일이 바뀌어도 안전하다
(
  echo [0/4] 최신 코드를 받습니다...
  for /f %%h in ('git rev-parse HEAD 2^>nul') do set "OLD=%%h"
  rem 받을 때 git 자동 정리 gc 를 끈다. OneDrive가 .git 폴더를 잡고 있으면 정리가 빈 폴더를 못 지워 try again y/n 질문에서 멈췄다 2026-11-06
  rem GIT_ASK_YESNO=false 는 그래도 묻는 경우 기다리지 않고 아니요로 넘어가게 한다. Git for Windows 기능
  set "GIT_ASK_YESNO=false"
  git -c gc.auto=0 pull --ff-only || echo      최신 코드를 받지 못했습니다. 지금 있는 코드로 계속합니다.
  "%~f0" --updated
)

:main
rem 코드는 app 폴더에 있다(2026-12-17 정리). 여기부터는 app 에서 설치·빌드·실행한다
cd /d "%~dp0app"
if not defined HWPRO_WORK_DIR if exist "D:\work_hwpRo\data\" set "HWPRO_WORK_DIR=D:\work_hwpRo\data"
if not defined HWPRO_WORK_DIR set "HWPRO_WORK_DIR=D:\work_hwpRo"
set "DOCS=%HWPRO_WORK_DIR%\hwpRo-docs"
set "URL=http://127.0.0.1:8787/"
rem 회원 출입구. 같은 네트워크(사무실)의 다른 PC가 이 포트로 접속한다 (사용자 결정 2026-10-28). 끄려면 환경 변수 HWPRO_LAN_PORT=off
if not defined HWPRO_LAN_PORT set "HWPRO_LAN_PORT=8788"

echo ============================================================
echo  hwpRo
echo  문서 폴더  %DOCS%
echo  주소       %URL%
echo  회원 주소  "hwpRo 서버" 창에 표시 (포트 %HWPRO_LAN_PORT%)
echo ============================================================

where node >nul 2>nul
if errorlevel 1 goto :no_node
rem 보안 결함이 고쳐진 Node.js인지 확인한다 (Node2Shell 등, 2026-10-21 보안 업데이트)
node scripts\check-node.mjs
if errorlevel 1 (
  echo            아무 키나 누르면 이번만 그대로 실행합니다. 되도록 먼저 업데이트하세요.
  pause >nul
)

set "NEED_INSTALL="
if not exist "node_modules\" set "NEED_INSTALL=1"
if not exist "vendor\rhwp\rhwp-studio\node_modules\" set "NEED_INSTALL=1"
if defined OLD (
  git diff --quiet %OLD% HEAD -- package-lock.json vendor/rhwp/rhwp-studio/package-lock.json || set "NEED_INSTALL=1"
)
if defined NEED_INSTALL (
  echo [1/4] 필요한 파일을 설치합니다. 몇 분 걸릴 수 있습니다...
  call npm.cmd install --no-audit --no-fund
  if errorlevel 1 goto :fail
)

rem 이미 켜져 있는 서버는 끄고 새 버전으로 다시 켠다
curl.exe -s -o nul -m 2 "%URL%api/health"
if errorlevel 1 goto :build
echo      켜져 있는 hwpRo 서버를 끄고 새로 켭니다...
curl.exe -s -o nul -m 5 -X POST -H "X-HwpRo: 1" "%URL%api/shutdown"
for /l %%i in (1,1,10) do (
  curl.exe -s -o nul -m 1 "%URL%api/health" || goto :build
  timeout /t 1 /nobreak >nul
)
echo.
echo [안내] 예전 서버가 꺼지지 않았습니다. "hwpRo 서버" 창을 직접 닫은 뒤 아무 키나 누르세요.
pause
curl.exe -s -o nul -m 2 "%URL%api/health"
if not errorlevel 1 goto :fail

:build
rem 소스가 지난번 빌드 이후 바뀌었을 때만 빌드한다. 무조건 다시 빌드하려면 환경 변수 HWPRO_FORCE_BUILD=1
echo [2/4] 화면 빌드가 필요한지 확인합니다...
node scripts\build-if-changed.mjs
if errorlevel 1 goto :fail

echo [3/4] 문서 폴더를 확인합니다...
if not exist "%DOCS%\" mkdir "%DOCS%"
dir /s /b "%DOCS%\*.hwp*" >nul 2>nul
if errorlevel 1 call :samples

echo [4/4] 서버를 켭니다. 새로 뜨는 "hwpRo 서버" 창을 닫으면 hwpRo가 꺼집니다.
start "hwpRo 서버" cmd /c "npm.cmd run server || pause"

for /l %%i in (1,1,60) do (
  curl.exe -s -o nul -m 2 "%URL%api/health" && goto :open
  timeout /t 1 /nobreak >nul
)
echo [오류] 60초가 지나도 서버가 응답하지 않습니다. "hwpRo 서버" 창의 메시지를 확인하세요.
goto :fail

:samples
echo      문서 폴더가 비어 있어서 시험용 샘플 문서 3개를 samples 폴더에 넣습니다.
mkdir "%DOCS%\samples" 2>nul
copy /y "fixtures\samples\footnote-01.hwp" "%DOCS%\samples\" >nul
copy /y "fixtures\samples\hwp-img-001.hwp" "%DOCS%\samples\" >nul
copy /y "fixtures\samples\HWP5-nopassword-123456.hwpx" "%DOCS%\samples\" >nul
exit /b 0

:open
echo 브라우저를 엽니다  %URL%
start "" "%URL%"
timeout /t 3 >nul
exit /b 0

:no_node
echo [오류] Node.js를 찾을 수 없습니다. https://nodejs.org 에서 LTS 버전을 설치한 뒤 다시 실행하세요.
pause
exit /b 1

:fail
echo.
echo [오류] 위의 메시지를 확인하세요. 이 창의 내용을 복사해 알려 주시면 해결해 드립니다.
pause
exit /b 1

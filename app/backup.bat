@echo off
chcp 65001 >nul
cd /d "%~dp0"
title hwpRo 백업
rem 작업 폴더의 문서·회원 자료를 지금 한 벌 백업하고, 3일 넘은 백업은 지운다(최근 3벌은 남김). 서버가 켜져 있어도 된다 (deepRFP backup.bat과 같은 방식)

if not defined HWPRO_WORK_DIR if exist "D:\work_hwpRo\data\" set "HWPRO_WORK_DIR=D:\work_hwpRo\data"
if not defined HWPRO_WORK_DIR set "HWPRO_WORK_DIR=D:\work_hwpRo"

where node >nul 2>nul
if errorlevel 1 (
  echo [오류] Node.js를 찾을 수 없습니다. https://nodejs.org 에서 LTS 버전을 설치한 뒤 다시 실행하세요.
  pause
  exit /b 1
)

echo.
echo   작업 폴더  %HWPRO_WORK_DIR%
node scripts\backup.mjs
if errorlevel 1 (
  echo.
  echo   백업하지 못했습니다. 위의 메시지를 확인하세요.
  pause
  exit /b 1
)
echo.
pause
exit /b 0

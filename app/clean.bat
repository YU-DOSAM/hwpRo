@echo off
chcp 65001 >nul
cd /d "%~dp0"
title hwpRo 작업 폴더 정리
rem 작업 폴더에서 필요 없는 것(임시 파일, hwpRo가 쓰지 않는 파일, 시험용 샘플, 없어진 문서의 백업, 오래된 휴지통)을
rem 종류별로 보여 주고 Y를 고른 것만 정리한다. 먼저 한 벌 백업하고, 지우지 않고 trash 폴더로 옮겨 되살릴 수 있게 한다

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
echo.
node scripts\clean-workdir.mjs
if errorlevel 1 (
  echo.
  echo   정리하지 못했습니다. 위의 메시지를 확인하세요.
  pause
  exit /b 1
)
echo.
pause
exit /b 0

@echo off
chcp 65001 >nul
title hwpRo 작업 폴더 정리
rem 작업 폴더(이 파일이 있는 폴더, 예: D:\work_hwpRo) 정리 — hwpRo 저장소의 scripts\clean-workdir.mjs 로 정리한다
rem (clean.bat·설치판 시작 메뉴 '작업 폴더 정리'와 같은 규칙). 정리할 것을 종류별로 보여 주고 Y 를 고른 것만 한다.
rem 먼저 한 벌 백업하고, 지우지 않을 것은 trash 폴더로 옮겨 되살릴 수 있다. 원본: hwpRo 저장소 app\scripts\clean-work.bat
set "W=%~dp0"
set "HWPRO_WORK_DIR=%W:~0,-1%"
rem 개발 PC 는 서버 자료가 data 폴더에 있다(2026-12-30)
if exist "%W%data\" set "HWPRO_WORK_DIR=%W%data"
if not defined HWPRO_REPO set "HWPRO_REPO=%USERPROFILE%\OneDrive\문서\App\hwpRo"
rem 코드는 저장소의 app 폴더에 있다(2026-12-17 정리). HWPRO_REPO 에 app 폴더를 적어도 된다
if exist "%HWPRO_REPO%\app\scripts\clean-workdir.mjs" set "HWPRO_REPO=%HWPRO_REPO%\app"
if not exist "%HWPRO_REPO%\scripts\clean-workdir.mjs" (
  echo [오류] hwpRo 저장소를 찾지 못했습니다: %HWPRO_REPO%
  echo        다른 곳에 있으면 환경 변수 HWPRO_REPO 에 그 폴더를 적으세요.
  pause
  exit /b 1
)
where node >nul 2>nul
if errorlevel 1 (
  echo [오류] Node.js 를 찾을 수 없습니다.
  pause
  exit /b 1
)
echo.
echo   작업 폴더  %HWPRO_WORK_DIR%
echo.
node "%HWPRO_REPO%\scripts\clean-workdir.mjs"
echo.
pause

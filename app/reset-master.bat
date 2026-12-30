@echo off
chcp 65001 >nul
cd /d "%~dp0"
title hwpRo 마스터 비밀번호 재설정
rem 마스터 비밀번호를 잊었을 때 더블클릭한다. 켜져 있는 서버를 끄고 새 비밀번호를 정한다. 회원 목록은 그대로다

if not defined HWPRO_WORK_DIR if exist "D:\work_hwpRo\data\" set "HWPRO_WORK_DIR=D:\work_hwpRo\data"
if not defined HWPRO_WORK_DIR set "HWPRO_WORK_DIR=D:\work_hwpRo"

where node >nul 2>nul
if errorlevel 1 (
  echo [오류] Node.js를 찾을 수 없습니다. https://nodejs.org 에서 LTS 버전을 설치한 뒤 다시 실행하세요.
  pause
  exit /b 1
)

node server\src\reset-master.ts
echo.
pause

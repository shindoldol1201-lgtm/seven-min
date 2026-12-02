@echo off
chcp 65001 >nul
cd /d "%~dp0"
if not exist node_modules (
  echo 처음 실행: 필요한 파일을 설치합니다...
  call npm install
)
echo.
echo 게임 서버를 켭니다. 이 창을 닫으면 서버와 링크가 꺼집니다.
echo.
set ONLINE=1
start "" http://localhost:3000
node server.js
pause

@echo off
rem Double-click to start Game Shelf (run "npm install" once first).
if not exist "%~dp0node_modules\electron\dist\electron.exe" (
  echo Game Shelf isn't installed yet. Open a terminal in this folder and run:  npm install
  pause
  exit /b 1
)
start "" "%~dp0node_modules\electron\dist\electron.exe" "%~dp0."

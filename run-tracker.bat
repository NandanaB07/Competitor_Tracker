@echo off
cd /d "%~dp0"
node src\track.js
start "" "output\dashboard.html"
pause

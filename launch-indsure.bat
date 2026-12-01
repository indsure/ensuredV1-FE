@echo off
title IndSure Launcher
cd /d "%~dp0"

echo.
echo  Starting IndSure on this laptop (local database, fake data)...
echo  Docker Desktop must be running.
echo  For the real database instead: npm run dev:against-prod  (and npm run dev:client)
echo.

REM Local Supabase in Docker, then backend + frontend in one window
start "IndSure (local)" cmd /k "cd /d "%~dp0" && npm run db:start && npm run dev"

REM Give the database and Vite time to come up, then open the browser
timeout /t 25 /nobreak >nul
start "" "http://127.0.0.1:5412/"

exit

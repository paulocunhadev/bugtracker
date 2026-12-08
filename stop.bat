@echo off
chcp 65001 >nul
title BugTrack - Parar tudo

rem Mata os processos que estao escutando nas portas 3000 (API) e 5173 (cliente)
for /f "tokens=5" %%a in ('netstat -ano ^| findstr ":3000" ^| findstr "LISTENING"') do taskkill /F /T /PID %%a >nul 2>&1
for /f "tokens=5" %%a in ('netstat -ano ^| findstr ":5173" ^| findstr "LISTENING"') do taskkill /F /T /PID %%a >nul 2>&1

echo Servidores parados.
pause

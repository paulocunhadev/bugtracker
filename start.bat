@echo off
chcp 65001 >nul
title BugTrack - Servidor e Cliente

cd /d "%~dp0server"
if not exist node_modules (
    echo Instalando dependencias do servidor...
    call npm install
)

rem Na primeira vez o banco ainda nao existe: cria o usuario inicial
if not exist data\app.db goto seedar
goto iniciar

:iniciar
start "BugTrack API (porta 3000)" cmd /k "npm run dev"

cd /d "%~dp0client"
if not exist node_modules (
    echo Instalando dependencias do cliente...
    call npm install
)
start "BugTrack Cliente (porta 5173)" cmd /k "npm run dev"

goto resumo

:seedar
echo.
echo === Primeira execucao: criando o usuario inicial ===
set EMAIL=
:pedir_email
set /p EMAIL="Seu e-mail: "
if "%EMAIL%"=="" goto pedir_email
:pedir_pass
set /p PASS="Crie sua senha (minimo 8 caracteres): "
node src\seed.js "%EMAIL%" "%PASS%"
if errorlevel 1 (
    echo.
    echo Senha rejeitada - tente novamente.
    goto pedir_pass
)
goto iniciar

:resumo
echo.
echo API: http://localhost:3000   ^|   Cliente: http://localhost:5173
echo Feche as duas janelas para parar tudo.
pause

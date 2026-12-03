@echo off
REM Liga o sistema Cota Aki no computador (backend, simulador de PIX e site).
REM De dois cliques neste arquivo. Ele so liga o que estiver desligado:
REM clicar de novo NAO cria um segundo backend.
title Cota Aki - iniciar sistema local
cd /d "%~dp0"

if not exist "backend\.env" (
  echo [ERRO] Falta o arquivo backend\.env ^(copie de backend\.env.example e preencha^).
  pause
  exit /b 1
)

call :ligar 5000 "Cota Aki BACKEND 5000 - NAO FECHE" "backend" "npm start"
REM O simulador de PIX so liga no modo de teste (ALPHAHUB_API_URL apontando para ele).
REM Com o gateway de verdade ele ficaria desligado de qualquer jeito.
findstr /r /c:"^ALPHAHUB_API_URL=http://127.0.0.1:5056" /c:"^ALPHAHUB_API_URL=http://localhost:5056" "backend\.env" >nul
if %errorlevel%==0 (
  call :ligar 5056 "Cota Aki SIMULADOR PIX 5056 - NAO FECHE" "backend" "node dev\payment-simulator.js"
) else (
  echo - Simulador de PIX desligado: o backend usa o gateway PIX de verdade.
)
call :ligar 3000 "Cota Aki SITE 3000 - NAO FECHE" "." "npm run dev"

echo.
echo Aguardando o backend responder...
for /l %%i in (1,1,40) do (
  curl -s -o nul -f http://127.0.0.1:5000/api/health && goto pronto
  timeout /t 1 /nobreak >nul
)
echo [ERRO] O backend nao respondeu. Veja a janela "Cota Aki BACKEND 5000".
pause
exit /b 1

:pronto
echo Tudo no ar! Abrindo o site e o painel...
start "" http://localhost:3000
start "" http://localhost:5000/admin
echo.
echo  Site do cliente:  http://localhost:3000
echo  Painel admin:     http://localhost:5000/admin
echo  Simulador de PIX: http://127.0.0.1:5056
echo.
echo Para desligar, feche as janelas "NAO FECHE".
timeout /t 8 >nul
exit /b 0

:ligar
netstat -ano | findstr ":%~1 " | findstr "LISTENING" >nul
if %errorlevel%==0 (
  echo - Porta %~1 ja esta em uso: %~2 ja esta ligado.
  exit /b 0
)
echo - Ligando %~2...
start "%~2" /D "%~dp0%~3" cmd /k %~4
exit /b 0

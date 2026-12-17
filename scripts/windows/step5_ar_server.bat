@echo off
setlocal
cd /d "%~dp0"
title NammaSpace STEP 5 - AR position server
chcp 65001 >nul
set "PYTHONIOENCODING=utf-8"
set "PY=C:\namma_vps\env\Scripts\python.exe"
if not exist "%PY%" (
  echo The AR server environment is missing: %PY%
  echo.
  pause
  exit /b 1
)
"%PY%" ..\..\src\pipeline\step5_ar_server.py %*
echo.
pause

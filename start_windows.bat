@echo off
cd /d "%~dp0"
if not exist .venv\Scripts\python.exe (
  py -3.12 -c "import sys" >nul 2>&1
  if not errorlevel 1 (
    py -3.12 -m venv .venv
  ) else (
    py -3.11 -m venv .venv
  )
  if errorlevel 1 goto failed
)
.venv\Scripts\python.exe -c "import fastapi, uvicorn, numpy, cv2, cryptography, segno, zxingcpp, grpc" >nul 2>&1
if errorlevel 1 (
  .venv\Scripts\python.exe -m pip install -r requirements.txt
  if errorlevel 1 goto failed
)
.venv\Scripts\python.exe setup_models.py
if errorlevel 1 goto failed
 echo Open http://127.0.0.1:8000 in the browser with Zillions Keychain
.venv\Scripts\python.exe app.py
if errorlevel 1 goto failed
exit /b
:failed
 echo Setup failed. Check Python 3.11 or 3.12 and Internet connection.
pause

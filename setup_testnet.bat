@echo off
cd /d "%~dp0"
if not exist .venv\Scripts\python.exe (
 echo Run start_windows.bat first.
 pause
 exit /b 1
)
.venv\Scripts\python.exe setup_zcore.py
if errorlevel 1 (
 echo Setup failed. Check internet and release SHA-256.
 pause
 exit /b 1
)
echo The official planner is ready. Restart ZFace.
pause

@echo off
cd /d "%~dp0"
python -c "import dotenv, av" 2>nul
if errorlevel 1 (
    echo Install the dependencies with python -m pip install python-dotenv av
    pause
    exit /b 1
)
powershell -NoProfile -Command "try { if ((Invoke-WebRequest 'http://127.0.0.1:8770/' -UseBasicParsing -TimeoutSec 2).Content -match 'CaptionCue') { exit 0 } } catch {}; exit 1"
if not errorlevel 1 (
    start "" http://127.0.0.1:8770/
    exit /b
)
python -m captioncue --open
if errorlevel 1 pause

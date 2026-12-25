@echo off
rem Starts Open Book. The first run installs what it needs into .venv.
cd /d "%~dp0"
if exist .venv\ready goto run
set "PY="
py -3 -c "import sys; sys.exit(sys.version_info < (3, 10))" >nul 2>&1 && set "PY=py -3"
if not defined PY python -c "import sys; sys.exit(sys.version_info < (3, 10))" >nul 2>&1 && set "PY=python"
if not defined PY (
  echo Python 3.10 or newer is needed. Get it at https://www.python.org/downloads/ and start this again.
  pause
  exit /b 1
)
echo Installing. This takes a minute or two the first time...
%PY% -m venv .venv || goto failed
.venv\Scripts\python.exe -m pip install -q --disable-pip-version-check -r requirements.txt || goto failed
echo ok> .venv\ready
:run
.venv\Scripts\python.exe -m study_review %*
if errorlevel 1 pause
exit /b
:failed
echo The installation did not finish. The reason is above.
pause
exit /b 1

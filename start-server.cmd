@echo off
setlocal

set "NODE_EXE=%LOCALAPPDATA%\OpenAI\Codex\bin\node.exe"

if exist "%NODE_EXE%" (
  "%NODE_EXE%" "%~dp0server.js"
  exit /b %ERRORLEVEL%
)

where node >nul 2>nul
if %ERRORLEVEL%==0 (
  node "%~dp0server.js"
  exit /b %ERRORLEVEL%
)

echo node.exe was not found.
echo Install Node.js or check the bundled Codex node.exe path.
exit /b 1

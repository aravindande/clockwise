@echo off
setlocal
cd /d "%~dp0"
title Clockwise - setup and publish
echo ==============================================
echo   Clockwise: install tools and publish the app
echo ==============================================
echo.

where node >nul 2>nul
if not errorlevel 1 goto havenode
echo [1/5] Node.js is not installed. Installing Node.js LTS with winget...
echo       Windows may ask for permission, and winget may ask you to accept its terms.
winget install -e --id OpenJS.NodeJS.LTS
if errorlevel 1 goto fail
set "PATH=%PATH%;%ProgramFiles%\nodejs;%APPDATA%\npm"
:havenode
echo [1/5] Node.js version:
call node -v
if errorlevel 1 goto fail
echo.

set "PATH=%PATH%;%APPDATA%\npm"
where firebase >nul 2>nul
if not errorlevel 1 goto havefb
echo [2/5] Installing the Firebase command-line tool...
call npm install -g firebase-tools
if errorlevel 1 goto fail
:havefb
echo [2/5] Firebase command-line tool is ready.
echo.

echo [3/5] Signing in to Firebase.
echo       A browser window will open. Sign in with the Google account that owns the clockwise project.
call firebase login
if errorlevel 1 goto fail
echo.

echo [4/5] Installing the app's packages and building it...
call npm install
if errorlevel 1 goto fail
call npm run build
if errorlevel 1 goto fail
echo.

echo [5/5] Publishing the website and the database security rules...
call firebase deploy --only hosting,firestore:rules
if errorlevel 1 goto fail
echo.
echo ==============================================
echo   Done. Your app is live at:
echo   https://clockwise-a8d7c.web.app
echo ==============================================
pause
exit /b 0

:fail
echo.
echo Something went wrong in the step above. Copy the red or error text into the Claude chat.
pause
exit /b 1

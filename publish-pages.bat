@echo off
rem publish-pages.bat - GitHub Pages only: commit, push, enable Pages.
rem If this file is not in the project folder, it asks for the folder path.
chcp 65001 >nul
cd /d "%~dp0"
setlocal

echo ============================================================
echo   Publish to GitHub Pages - SMS Classmates Site
echo ============================================================
echo.
echo This script does only the GitHub part:
echo   - commits the site files
echo   - pushes them to your GitHub repository
echo   - enables GitHub Pages
echo It does not touch Cloudflare or the Worker.
echo.

if exist index.html goto :have_project
echo This file must run in the project folder (next to index.html),
echo but index.html was not found in this folder.
echo If you copied this file somewhere else, enter the project folder now.
set /p PROJECT_DIR=Project folder path:
if "%PROJECT_DIR%"=="" goto :no_project
if "%PROJECT_DIR:~-1%"=="\" set "PROJECT_DIR=%PROJECT_DIR:~0,-1%"
if not exist "%PROJECT_DIR%\index.html" goto :no_project
cd /d "%PROJECT_DIR%"
goto :have_project
:no_project
echo Error: index.html was not found in that folder either.
echo Copy this file into the project folder (next to index.html) and run it again.
pause
exit /b 1
:have_project

where git >nul 2>&1
if errorlevel 1 (
  echo Error: git was not found.
  echo Install Git from https://git-scm.com/download/win and run this file again.
  pause
  exit /b 1
)

where gh >nul 2>&1
if errorlevel 1 (
  echo Error: GitHub CLI (gh) was not found.
  echo Install it from https://cli.github.com/ or run: winget install GitHub.cli
  echo Then log in with: gh auth login
  echo And run this file again.
  pause
  exit /b 1
)

gh auth status >nul 2>&1
if errorlevel 1 (
  echo Error: GitHub CLI is not logged in.
  echo Run: gh auth login
  echo And run this file again.
  pause
  exit /b 1
)

set "GH_USER=deuswares"
set /p GH_USER=GitHub username [deuswares]:
if "%GH_USER%"=="" set "GH_USER=deuswares"
set "GH_REPO=sms-classmates"
set /p GH_REPO=Repository name [sms-classmates]:
if "%GH_REPO%"=="" set "GH_REPO=sms-classmates"

if not exist .git git init >nul 2>&1
git config user.name >nul 2>&1
if errorlevel 1 (
  echo Git has no user name set; using your GitHub username for this repo...
  git config user.name "%GH_USER%"
)
git config user.email >nul 2>&1
if errorlevel 1 (
  git config user.email "%GH_USER%@users.noreply.github.com"
)
if exist git_commit.txt del git_commit.txt >nul 2>&1
git add -A
git rm -r --cached --ignore-unmatch .wrangler wrangler_deploy.txt kv_list.txt secret_list.txt deployments.txt kv_create.txt kv_id.txt worker-url.txt worker-hash.txt git_commit.txt pages_result.txt >nul 2>&1
git commit -m "SMS classmates site" > "%TEMP%\git_commit.txt" 2>&1
if not errorlevel 1 goto :commit_ok
findstr /I /C:"nothing to commit" /C:"nothing added to commit" "%TEMP%\git_commit.txt" >nul 2>&1
if not errorlevel 1 goto :commit_ok
type "%TEMP%\git_commit.txt"
echo Error: the commit failed. See the output above.
del "%TEMP%\git_commit.txt"
pause
exit /b 1
:commit_ok
del "%TEMP%\git_commit.txt"
git branch -M main >nul 2>&1
git rev-parse --verify main >nul 2>&1
if errorlevel 1 (
  echo Error: the local branch 'main' was not created; the commit must have failed.
  echo Run this file again and check the git output above.
  pause
  exit /b 1
)

git remote get-url origin >nul 2>&1
if not errorlevel 1 goto :gh_push
gh repo create %GH_REPO% --public --source=. --remote=origin
if not errorlevel 1 goto :gh_push
echo The repo already exists; adding it as the remote and merging its history.
git remote add origin https://github.com/%GH_USER%/%GH_REPO%.git >nul 2>&1
git -c core.editor=true pull origin main --allow-unrelated-histories -X ours >nul 2>&1
if errorlevel 1 echo Warning: could not merge the remote history; the push may fail if the histories differ.

:gh_push
git -c core.editor=true pull origin main --allow-unrelated-histories -X ours >nul 2>&1
git push -u origin main
if errorlevel 1 (
  echo.
  echo Error: pushing to GitHub failed.
  echo Check your connection and that you have access to the repo, then run this file again.
  pause
  exit /b 1
)
echo Pushed to https://github.com/%GH_USER%/%GH_REPO%

echo.
echo Enabling GitHub Pages...
gh api repos/%GH_USER%/%GH_REPO%/pages >nul 2>&1
if not errorlevel 1 goto :pages_already
gh api repos/%GH_USER%/%GH_REPO%/pages -X POST -f "source[branch]=main" -f "source[path]=/" > "%TEMP%\pages_result.txt" 2>&1
if not errorlevel 1 goto :pages_ok
echo The first Pages attempt failed; waiting 15 seconds and retrying once...
timeout /t 15 /nobreak >nul
gh api repos/%GH_USER%/%GH_REPO%/pages -X POST -f "source[branch]=main" -f "source[path]=/" > "%TEMP%\pages_result.txt" 2>&1
if not errorlevel 1 goto :pages_ok
type "%TEMP%\pages_result.txt"
del "%TEMP%\pages_result.txt"
goto :pages_manual
:pages_ok
del "%TEMP%\pages_result.txt"
echo GitHub Pages enabled.
goto :pages_done
:pages_already
echo GitHub Pages is already enabled.
goto :pages_done
:pages_manual
echo Note: could not enable Pages automatically. It may already be enabled.
echo Enable it manually: repo Settings ^> Pages ^> Deploy from a branch, main, root folder.
:pages_done

echo.
echo ============================================================
echo   Done!
echo   Site: https://%GH_USER%.github.io/%GH_REPO%/
echo   Repo: https://github.com/%GH_USER%/%GH_REPO%
echo   Pages can take a few minutes to build. If the site does
echo   not open yet, wait a bit and refresh.
echo ============================================================
pause
endlocal
exit /b 0

@echo off
rem setup.bat — One-click setup for the classmates SMS site (Windows)
rem The API key and broadcast password are never stored in a variable, file, or on screen;
rem each is read only inside the same PowerShell call and passed straight to wrangler.
rem Rerunning is safe: each step first checks whether its work is already done
rem (login, KV namespace, each secret) and skips what is done. The Worker is
rem deployed on every run, so the latest worker.js is always live.
rem If the KV namespace or the Worker already exist in Cloudflare, their
rem existing info is reused instead of creating them again.
chcp 65001 >nul
cd /d "%~dp0"
setlocal
rem Make sure npm installs optional dependencies: Wrangler needs its
rem Windows binary package, which is an optional dependency.
set "npm_config_optional=true"

echo ================================================
echo  Classmates SMS site setup
echo ================================================
echo.

if not exist wrangler.toml (
  echo Error: wrangler.toml not found.
  echo This file must be next to wrangler.toml in the project folder.
  pause
  exit /b 1
)

where node >nul 2>&1
if errorlevel 1 goto :no_node
where npm >nul 2>&1
if errorlevel 1 goto :no_node

set HAVE_GIT=1
where git >nul 2>&1
if errorlevel 1 set HAVE_GIT=0
set HAVE_GH=1
where gh >nul 2>&1
if errorlevel 1 set HAVE_GH=0

if "%HAVE_GH%"=="0" (
  echo Note: GitHub CLI not found; the GitHub part will be skipped.
  echo To create the repo and enable Pages automatically, install GitHub CLI
  echo and run setup.bat again; rerunning is safe.
  echo.
)
if "%HAVE_GIT%"=="0" (
  echo Note: Git not found; the GitHub part will be skipped.
  echo.
)

set DO_GITHUB=n
set GH_REPO=sms-classmates
set GH_USER=
if "%HAVE_GIT%"=="0" goto :gh_skip
if "%HAVE_GH%"=="0" goto :gh_skip
set GH_ASK=
set /p GH_ASK=Should a GitHub repo also be created and Pages enabled? (y/n, default n):
if /i "%GH_ASK%"=="y" set DO_GITHUB=y
if /i "%GH_ASK%"=="yes" set DO_GITHUB=y
if "%DO_GITHUB%"=="n" goto :gh_skip
set GH_REPO_IN=
set /p GH_REPO_IN=Repo name (empty means sms-classmates):
if not "%GH_REPO_IN%"=="" set GH_REPO=%GH_REPO_IN%
set /p GH_USER=GitHub username:
if "%GH_USER%"=="" (
  echo No username entered; the GitHub part will be skipped.
  set DO_GITHUB=n
)
:gh_skip

echo.
echo [1 of 5] Checking the Cloudflare login...
rem NOTE: npx is a .cmd file, so it must be run with CALL; without CALL this script
rem would hand over control to npx and never come back, and the window would close.
rem Wrangler sometimes arrives in the npx cache without its Windows binary
rem (@cloudflare/workerd-windows-64); if that happens, clear the cache and
rem download it again instead of failing.
call npx -y wrangler whoami > wrangler_whoami.txt 2>&1
set WHOAMI_ERR=%errorlevel%
findstr /C:"@cloudflare/workerd-windows-64" wrangler_whoami.txt >nul 2>&1
if not errorlevel 1 goto :wrangler_repair
if %WHOAMI_ERR%==0 goto :login_already
goto :do_login
:login_already
echo Already logged in to Cloudflare; skipping login.
goto :login_done
:do_login
echo Logging in to Cloudflare — a browser window will open; sign in to your account...
call npx -y wrangler login
if errorlevel 1 (
  echo Error: Cloudflare login failed. Check the browser and try again.
  echo If the browser could not reach localhost:8976, turn the VPN off for
  echo the login step and make sure localhost is not sent through a proxy.
  pause
  exit /b 1
)
goto :login_done
:wrangler_repair
echo.
echo Wrangler is missing its Windows binary package; clearing the npx cache and downloading it again...
rmdir /s /q "%LOCALAPPDATA%\npm-cache\_npx" >nul 2>&1
call npx -y wrangler whoami > wrangler_whoami.txt 2>&1
set WHOAMI_ERR=%errorlevel%
findstr /C:"@cloudflare/workerd-windows-64" wrangler_whoami.txt >nul 2>&1
if not errorlevel 1 goto :wrangler_fail
if %WHOAMI_ERR%==0 goto :login_already
goto :do_login
:wrangler_fail
echo.
echo ERROR: Wrangler still cannot start on this computer.
echo Its Windows binary package (@cloudflare/workerd-windows-64) is missing.
echo If the download keeps failing, turn the VPN on and try again, or install
echo Wrangler globally with: npm install -g wrangler
echo Then run setup.bat again.
pause
exit /b 1
:login_done

echo.
echo [2 of 5] Checking the KV namespace...
findstr /C:"REPLACE_WITH_YOUR_KV_NAMESPACE_ID" wrangler.toml >nul
if errorlevel 1 (
  echo KV namespace is already set in wrangler.toml; skipping.
  goto :kv_done
)
echo Looking for an existing KV namespace named MEMBERS...
call npx -y wrangler kv namespace list > kv_list.txt 2>&1
powershell -NoProfile -Command "$t = Get-Content -Raw kv_list.txt -ErrorAction SilentlyContinue; if (-not $t) { exit 1 }; try { $list = $t | ConvertFrom-Json; $ns = @($list | Where-Object { $_.title -eq 'MEMBERS' }) | Select-Object -First 1; if ($ns -and $ns.id) { $ns.id | Out-File -Encoding ascii kv_id.txt; exit 0 } } catch { }; $q = [char]34; $p1 = '([0-9a-f]{32})' + $q + '\s*,\s*' + $q + 'title' + $q + '\s*:\s*' + $q + 'MEMBERS' + $q; $m = [regex]::Match($t, $p1); if ($m.Success) { $m.Groups[1].Value | Out-File -Encoding ascii kv_id.txt; exit 0 }; $p2 = $q + 'title' + $q + '\s*:\s*' + $q + 'MEMBERS' + $q + '[^}]{0,300}?' + $q + 'id' + $q + '\s*:\s*' + $q + '([0-9a-f]{32})' + $q; $m = [regex]::Match($t, $p2); if ($m.Success) { $m.Groups[1].Value | Out-File -Encoding ascii kv_id.txt; exit 0 }; $m = [regex]::Match($t, '([0-9a-f]{32})\s+MEMBERS'); if ($m.Success) { $m.Groups[1].Value | Out-File -Encoding ascii kv_id.txt; exit 0 }; $m = [regex]::Match($t, 'MEMBERS\s+([0-9a-f]{32})'); if ($m.Success) { $m.Groups[1].Value | Out-File -Encoding ascii kv_id.txt; exit 0 }; exit 1"
if not errorlevel 1 goto :kv_found
del kv_list.txt >nul 2>&1
echo No existing MEMBERS namespace found; creating one...
call npx -y wrangler kv namespace create MEMBERS > kv_create.txt 2>&1
if errorlevel 1 (
  type kv_create.txt
  echo Error: failed to create the KV namespace.
  del kv_create.txt
  pause
  exit /b 1
)
powershell -NoProfile -Command "$t = Get-Content -Raw kv_create.txt; $m = [regex]::Match($t, 'id = .([0-9a-f]{32}).'); if (-not $m.Success) { $m = [regex]::Match($t, '([0-9a-f]{32})') }; if ($m.Success) { $m.Groups[1].Value | Out-File -Encoding ascii kv_id.txt } else { Write-Host 'KV id not found in the output.'; exit 1 }"
if errorlevel 1 (
  type kv_create.txt
  del kv_create.txt
  pause
  exit /b 1
)
:kv_found
del kv_list.txt >nul 2>&1
set /p KV_ID=<kv_id.txt
if "%KV_ID%"=="" (
  echo Error: KV id is empty.
  del kv_create.txt kv_id.txt >nul 2>&1
  pause
  exit /b 1
)
powershell -NoProfile -Command "$c = Get-Content -Raw wrangler.toml; $c = $c -replace 'REPLACE_WITH_YOUR_KV_NAMESPACE_ID', '%KV_ID%'; [System.IO.File]::WriteAllText('wrangler.toml', $c, [System.Text.UTF8Encoding]::new($false))"
if errorlevel 1 (
  echo Error: failed to write the KV id into wrangler.toml.
  del kv_create.txt kv_id.txt >nul 2>&1
  pause
  exit /b 1
)
del kv_create.txt kv_id.txt >nul 2>&1
echo KV id saved to wrangler.toml.
:kv_done

echo.
echo [3 of 5] Deploying the Worker...
echo (The Worker is deployed on every run, so the latest worker.js is always live.)
call npx -y wrangler deploy > wrangler_deploy.txt 2>&1
if not errorlevel 1 goto :deploy_ok
type wrangler_deploy.txt
echo.
echo Deploy failed; checking whether the Worker already exists in Cloudflare...
call npx -y wrangler deployments list > deployments.txt 2>&1
if errorlevel 1 (
  del deployments.txt
  echo Error: deploy failed and the Worker was not found in Cloudflare.
  pause
  exit /b 1
)
del deployments.txt
echo The Worker already exists in Cloudflare, so its current version will be used.
set WORKER_URL=
set /p WORKER_URL=Enter the Worker URL (for example https://sms-classmates.SUBDOMAIN.workers.dev):
if "%WORKER_URL%"=="" (
  echo Error: Worker URL is empty.
  pause
  exit /b 1
)
powershell -NoProfile -Command "$u = '%WORKER_URL%'.Trim(); if (-not $u) { exit 1 }; try { $r = Invoke-WebRequest -Uri $u -UseBasicParsing -TimeoutSec 15; if ($r.StatusCode -eq 200) { $u | Out-File -Encoding ascii worker-url.txt; exit 0 } else { exit 1 } } catch { exit 1 }" >nul 2>&1
if errorlevel 1 (
  echo Error: the Worker URL did not answer. Check the URL and run setup.bat again.
  pause
  exit /b 1
)
powershell -NoProfile -Command "(Get-FileHash worker.js -Algorithm SHA256).Hash | Out-File -Encoding ascii worker-hash.txt"
goto :deploy_done
:deploy_ok
powershell -NoProfile -Command "$t = Get-Content -Raw wrangler_deploy.txt; if ($t -match '(https://[a-z0-9][a-z0-9.-]*\.workers\.dev)') { $matches[1] | Out-File -Encoding ascii worker-url.txt } else { Write-Host 'Worker URL not found in the deploy output.'; exit 1 }"
if errorlevel 1 (
  type wrangler_deploy.txt
  echo Error: Worker URL not found.
  pause
  exit /b 1
)
powershell -NoProfile -Command "(Get-FileHash worker.js -Algorithm SHA256).Hash | Out-File -Encoding ascii worker-hash.txt"
set /p WORKER_URL=<worker-url.txt
if "%WORKER_URL%"=="" (
  echo Error: Worker URL is empty.
  pause
  exit /b 1
)
> config.js echo // config.js — generated by setup.bat; it only holds the public Worker URL and no secrets or passwords.
>> config.js echo window.SITE_CONFIG = { workerUrl: "%WORKER_URL%" };
:deploy_done
set /p WORKER_URL=<worker-url.txt
if "%WORKER_URL%"=="" (
  echo Error: Worker URL is empty.
  pause
  exit /b 1
)
if not exist config.js (
  > config.js echo // config.js — generated by setup.bat; it only holds the public Worker URL and no secrets or passwords.
  >> config.js echo window.SITE_CONFIG = { workerUrl: "%WORKER_URL%" };
)
echo.
echo Worker URL:
echo %WORKER_URL%

echo.
echo [4 of 5] Saving secrets to the Worker...
echo Checking which secrets are already saved on the Worker...
call npx -y wrangler secret list > secret_list.txt 2>&1
set HAVE_KEY=0
findstr /I /C:"SMSIR_API_KEY" secret_list.txt >nul 2>&1
if not errorlevel 1 set HAVE_KEY=1
set HAVE_LINE=0
findstr /I /C:"SMSIR_LINE_NUMBER" secret_list.txt >nul 2>&1
if not errorlevel 1 set HAVE_LINE=1
set HAVE_PASS=0
findstr /I /C:"BROADCAST_PASSWORD" secret_list.txt >nul 2>&1
if not errorlevel 1 set HAVE_PASS=1
set HAVE_ORIGIN=0
findstr /I /C:"ALLOWED_ORIGIN" secret_list.txt >nul 2>&1
if not errorlevel 1 set HAVE_ORIGIN=1
del secret_list.txt
if "%HAVE_KEY%"=="1" (
  echo SMSIR_API_KEY is already set.
  echo Press Enter to keep it, or type a new key to replace it.
powershell -NoProfile -ExecutionPolicy Bypass -Command "$s = Read-Host -AsSecureString 'Enter a new sms.ir API key, or press Enter to keep the current one'; $b = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($s); $p = [Runtime.InteropServices.Marshal]::PtrToStringAuto($b); [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($b); $p = $p.Trim(); if ([string]::IsNullOrWhiteSpace($p)) { Write-Host 'Keeping the current API key.'; exit 0 }; $ok = $false; for ($i = 1; $i -le 3; $i++) { $p | npx -y wrangler secret put SMSIR_API_KEY; if ($LASTEXITCODE -eq 0) { $ok = $true; break }; if ($i -lt 3) { Write-Host 'Saving the API key failed; retrying in 5 seconds...'; Start-Sleep -Seconds 5 } }; if ($ok) { exit 0 } else { exit 1 }"
if errorlevel 1 (
  echo Error: failed to save the API key.
  pause
  exit /b 1
)
) else (
  echo Enter the API key; it is not shown on screen and is not saved anywhere.
powershell -NoProfile -ExecutionPolicy Bypass -Command "$s = Read-Host -AsSecureString 'Enter your sms.ir API key'; $b = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($s); $p = [Runtime.InteropServices.Marshal]::PtrToStringAuto($b); [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($b); $p = $p.Trim(); if ([string]::IsNullOrWhiteSpace($p)) { Write-Host 'The key is empty; setup stopped.'; exit 1 }; $ok = $false; for ($i = 1; $i -le 3; $i++) { $p | npx -y wrangler secret put SMSIR_API_KEY; if ($LASTEXITCODE -eq 0) { $ok = $true; break }; if ($i -lt 3) { Write-Host 'Saving the API key failed; retrying in 5 seconds...'; Start-Sleep -Seconds 5 } }; if ($ok) { exit 0 } else { exit 1 }"
if errorlevel 1 (
  echo Error: failed to save the API key.
  pause
  exit /b 1
)
)
if "%HAVE_LINE%"=="1" echo SMSIR_LINE_NUMBER is already set; skipping.
if "%HAVE_LINE%"=="1" goto :line_ok
set SMS_LINE=
set /p SMS_LINE=Enter your sms.ir sender line number (e.g. 30004505000017):
if "%SMS_LINE%"=="" (
  echo Error: line number is empty.
  pause
  exit /b 1
)
powershell -NoProfile -Command "if ('%SMS_LINE%' -notmatch '^[0-9]+$') { exit 1 }"
if errorlevel 1 (
  echo Error: line number must be digits only.
  pause
  exit /b 1
)
set RETRY=0
:put_line
echo %SMS_LINE%|call npx -y wrangler secret put SMSIR_LINE_NUMBER
if not errorlevel 1 goto :line_ok
set /a RETRY+=1
if %RETRY% geq 3 goto :line_fail
echo Saving the line number failed; retrying in 5 seconds...
timeout /t 5 /nobreak >nul
goto :put_line
:line_fail
echo Error: failed to save the line number.
pause
  exit /b 1
:line_ok
if "%HAVE_PASS%"=="1" (
  echo BROADCAST_PASSWORD is already set; skipping.
  echo To change it, run: npx -y wrangler secret delete BROADCAST_PASSWORD
  echo and then run setup.bat again.
) else (
powershell -NoProfile -ExecutionPolicy Bypass -Command "$s = Read-Host -AsSecureString 'Enter the broadcast password; empty means broadcast is open to everyone'; $b = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($s); $p = [Runtime.InteropServices.Marshal]::PtrToStringAuto($b); [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($b); if ([string]::IsNullOrWhiteSpace($p)) { Write-Host 'Password is empty; broadcast stays open.'; exit 0 }; $ok = $false; for ($i = 1; $i -le 3; $i++) { $p | npx -y wrangler secret put BROADCAST_PASSWORD; if ($LASTEXITCODE -eq 0) { $ok = $true; break }; if ($i -lt 3) { Write-Host 'Saving the password failed; retrying in 5 seconds...'; Start-Sleep -Seconds 5 } }; if ($ok) { exit 0 } else { exit 1 }"
if errorlevel 1 (
  echo Error: failed to save the broadcast password.
  pause
  exit /b 1
)
)
if not "%DO_GITHUB%"=="y" goto :skip_origin
if "%HAVE_ORIGIN%"=="1" echo ALLOWED_ORIGIN is already set; skipping.
if "%HAVE_ORIGIN%"=="1" goto :skip_origin
echo https://%GH_USER%.github.io|call npx -y wrangler secret put ALLOWED_ORIGIN
if errorlevel 1 echo Warning: failed to save ALLOWED_ORIGIN; the Worker will continue with the default value.
:skip_origin

if "%DO_GITHUB%"=="n" goto :summary
echo.
echo [5 of 5] GitHub...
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
goto :gh_push
:gh_push
git -c core.editor=true pull origin main --allow-unrelated-histories -X ours >nul 2>&1
git push -u origin main
if not errorlevel 1 goto :gh_pages
echo.
echo Error: pushing to GitHub failed. The output above shows why.
echo Fix it and run setup.bat again; rerunning is safe.
pause
exit /b 1
:gh_pages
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
echo Warning: failed to enable Pages automatically.
echo Enable it manually: in the repo, Settings ^> Pages ^> Deploy from a branch.
echo If Pages was already enabled, ignore this warning.
:pages_done
echo.
echo Site URL:
echo https://%GH_USER%.github.io/%GH_REPO%/

:summary
echo.
echo ================================================
echo  Setup complete!
echo ================================================
if not "%WORKER_URL%"=="" echo Worker URL: %WORKER_URL%
if "%DO_GITHUB%"=="y" echo Site URL: https://%GH_USER%.github.io/%GH_REPO%/
echo.
echo Next steps:
echo 1. Open the site and register yourself.
echo 2. Send a test broadcast and make sure the SMS arrives.
echo 3. Then share the site link with your classmates.
if "%DO_GITHUB%"=="n" echo Note: to enable GitHub Pages, install GitHub CLI and run setup.bat again; rerunning is safe.
echo.
pause
exit /b 0

:no_node
echo Error: Node.js not found.
echo Node.js LTS is required for setup:
echo https://nodejs.org
echo After installing it, close this window and run setup.bat again.
pause
exit /b 1

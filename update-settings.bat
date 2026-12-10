@echo off
rem update-settings.bat - change the values saved on the Worker later.
rem If this file is not in the project folder, it asks for the folder path.
chcp 65001 >nul
cd /d "%~dp0"
setlocal
rem Make sure npm installs optional dependencies: Wrangler needs its
rem Windows binary package, which is an optional dependency.
set "npm_config_optional=true"

echo ============================================================
echo   Update Settings - SMS Classmates Site
echo ============================================================
echo.
echo Change the values saved on the Worker later:
echo   - sms.ir API key, sender line number, broadcast password
echo   - allowed site origin, or redeploy the Worker.
echo The API key is tested before it is saved, so a wrong key
echo is caught here instead of at send time.
echo.

if exist wrangler.toml goto :have_project
echo This file must run in the project folder (next to wrangler.toml),
echo but wrangler.toml was not found in this folder.
echo If you copied this file somewhere else, enter the project folder now.
set /p PROJECT_DIR=Project folder path:
if "%PROJECT_DIR%"=="" goto :no_project
if "%PROJECT_DIR:~-1%"=="\" set "PROJECT_DIR=%PROJECT_DIR:~0,-1%"
if not exist "%PROJECT_DIR%\wrangler.toml" goto :no_project
cd /d "%PROJECT_DIR%"
goto :have_project
:no_project
echo Error: wrangler.toml was not found in that folder either.
echo Copy this file into the project folder (next to wrangler.toml) and run it again.
pause
exit /b 1
:have_project

where node >nul 2>&1
if errorlevel 1 (
  echo Error: Node.js not found.
  echo Install Node.js LTS from https://nodejs.org and run this file again.
  pause
  exit /b 1
)

rem Wrangler sometimes arrives in the npx cache without its Windows binary
rem (@cloudflare/workerd-windows-64); if that happens, clear the cache and
rem download it again instead of failing.
call npx -y wrangler whoami > wrangler_whoami.txt 2>&1
set WHOAMI_ERR=%errorlevel%
findstr /C:"@cloudflare/workerd-windows-64" wrangler_whoami.txt >nul 2>&1
if not errorlevel 1 goto :wrangler_repair
if %WHOAMI_ERR%==0 goto :login_done
goto :do_login
:do_login
echo Logging in to Cloudflare...
call npx -y wrangler login
if errorlevel 1 (
  echo Error: Cloudflare login failed.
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
if %WHOAMI_ERR%==0 goto :login_done
goto :do_login
:wrangler_fail
echo.
echo ERROR: Wrangler still cannot start on this computer.
echo Its Windows binary package (@cloudflare/workerd-windows-64) is missing.
echo If the download keeps failing, turn the VPN on and try again, or install
echo Wrangler globally with: npm install -g wrangler
echo Then run update-settings.bat again.
pause
exit /b 1
:login_done

echo.
echo Secrets saved on the Worker right now:
call npx -y wrangler secret list --format pretty

:menu
echo.
echo ============================================================
echo   What do you want to change?
echo ============================================================
echo   1. sms.ir API key
echo   2. Sender line number
echo   3. Broadcast password
echo   4. Allowed site origin
echo   5. Redeploy the Worker
echo   6. Test the Worker
echo   0. Exit
echo.
set CHOICE=
set /p CHOICE=Choose (0-6):
if "%CHOICE%"=="1" goto :change_key
if "%CHOICE%"=="2" goto :change_line
if "%CHOICE%"=="3" goto :change_pass
if "%CHOICE%"=="4" goto :change_origin
if "%CHOICE%"=="5" goto :redeploy
if "%CHOICE%"=="6" goto :test_worker
if "%CHOICE%"=="0" goto :done
echo Please choose 0-6.
goto :menu

:change_key
echo.
echo The new key is tested against sms.ir before it is saved.
echo (The test only reads your account credit; it sends no SMS.)
powershell -NoProfile -ExecutionPolicy Bypass -Command "$s = Read-Host -AsSecureString 'Enter the new sms.ir API key'; $b = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($s); $p = [Runtime.InteropServices.Marshal]::PtrToStringAuto($b); [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($b); $p = $p.Trim(); if ([string]::IsNullOrWhiteSpace($p)) { Write-Host 'The key is empty; nothing changed.'; exit 2 }; $valid = $false; try { $r = Invoke-WebRequest -Uri 'https://api.sms.ir/v1/credit' -Headers @{'X-API-KEY'=$p} -UseBasicParsing -TimeoutSec 15; $valid = $true; Write-Host 'The key works.'; if ($r.Content -match 'credit[^0-9]+([0-9]+)') { Write-Host 'Account credit:' $matches[1] } } catch { $code = 0; if ($_.Exception.Response) { $code = [int]$_.Exception.Response.StatusCode }; if ($code -eq 401) { Write-Host 'The key was rejected by sms.ir (invalid key).' } else { Write-Host 'Could not reach sms.ir to test the key.' } }; if (-not $valid) { $a = Read-Host 'Save this key anyway? (y/N)'; if ($a -ne 'y' -and $a -ne 'Y') { Write-Host 'Not saved.'; exit 3 } }; $ok = $false; for ($i = 1; $i -le 3; $i++) { $p | npx -y wrangler secret put SMSIR_API_KEY; if ($LASTEXITCODE -eq 0) { $ok = $true; break }; if ($i -lt 3) { Write-Host 'Saving the API key failed; retrying in 5 seconds...'; Start-Sleep -Seconds 5 } }; if ($ok) { exit 0 } else { exit 1 }"
if errorlevel 3 goto :key_not_saved
if errorlevel 2 goto :key_empty
if errorlevel 1 goto :key_failed
echo API key saved.
goto :menu
:key_empty
echo Nothing changed; the old key is still saved.
goto :menu
:key_not_saved
echo Not saved.
goto :menu
:key_failed
echo Error: failed to save the API key.
goto :menu

:change_line
echo.
set SMS_LINE=
set /p SMS_LINE=Enter the new sms.ir sender line number (e.g. 30004505000017):
if "%SMS_LINE%"=="" goto :line_empty
powershell -NoProfile -Command "if ('%SMS_LINE%' -notmatch '^[0-9]+$') { exit 1 }"
if errorlevel 1 goto :line_bad
set RETRY=0
:line_put
echo %SMS_LINE%|call npx -y wrangler secret put SMSIR_LINE_NUMBER
if not errorlevel 1 goto :line_done
set /a RETRY+=1
if %RETRY% geq 3 goto :line_fail
echo Saving the line number failed; retrying in 5 seconds...
timeout /t 5 /nobreak >nul
goto :line_put
:line_empty
echo Nothing changed.
goto :menu
:line_bad
echo Error: line number must be digits only.
goto :menu
:line_fail
echo Error: failed to save the line number.
goto :menu
:line_done
echo Sender line number saved.
goto :menu

:change_pass
echo.
echo Enter a new broadcast password. Empty means open broadcast.
echo (If you leave it empty, you will be asked whether to delete
echo the current password.)
powershell -NoProfile -ExecutionPolicy Bypass -Command "$s = Read-Host -AsSecureString 'Enter the new broadcast password (empty = open broadcast)'; $b = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($s); $p = [Runtime.InteropServices.Marshal]::PtrToStringAuto($b); [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($b); if ([string]::IsNullOrWhiteSpace($p)) { exit 2 }; $ok = $false; for ($i = 1; $i -le 3; $i++) { $p | npx -y wrangler secret put BROADCAST_PASSWORD; if ($LASTEXITCODE -eq 0) { $ok = $true; break }; if ($i -lt 3) { Write-Host 'Saving the password failed; retrying in 5 seconds...'; Start-Sleep -Seconds 5 } }; if ($ok) { exit 0 } else { exit 1 }"
if errorlevel 2 goto :pass_empty
if errorlevel 1 goto :pass_fail
echo Broadcast password saved.
goto :menu
:pass_empty
set /p DELPASS=The password is empty. Delete the saved password and leave broadcast open? (y/N):
if /I "%DELPASS%"=="y" goto :pass_delete
echo Nothing changed.
goto :menu
:pass_delete
call npx -y wrangler secret delete BROADCAST_PASSWORD
if not errorlevel 1 goto :pass_deleted
echo Could not delete the password.
goto :menu
:pass_deleted
echo Broadcast password deleted; broadcast is open to everyone.
goto :menu
:pass_fail
echo Error: failed to save the broadcast password.
goto :menu

:change_origin
echo.
echo Enter the allowed site origin. It must be the origin only,
echo with no path at the end (the Worker compares it exactly).
echo Example: https://deuswares.github.io
echo Leave it empty to keep the current value.
set ORIGIN=
set /p ORIGIN=Allowed site origin:
if "%ORIGIN%"=="" goto :origin_empty
powershell -NoProfile -Command "if ('%ORIGIN%' -notmatch '^https://[a-z0-9.-]+(:[0-9]+)?$') { exit 1 }"
if errorlevel 1 goto :origin_bad
echo %ORIGIN%|call npx -y wrangler secret put ALLOWED_ORIGIN
if errorlevel 1 goto :origin_fail
echo Allowed site origin saved.
goto :menu
:origin_empty
echo Nothing changed.
goto :menu
:origin_bad
echo Error: the origin must look like https://deuswares.github.io (no path, no trailing slash).
goto :menu
:origin_fail
echo Error: failed to save the allowed origin.
goto :menu

:redeploy
echo.
echo Redeploying the Worker...
call npx -y wrangler deploy > wrangler_deploy.txt 2>&1
if not errorlevel 1 goto :redeploy_ok
type wrangler_deploy.txt
echo Error: the deploy failed.
goto :menu
:redeploy_ok
powershell -NoProfile -Command "$t = Get-Content -Raw wrangler_deploy.txt; if ($t -match '(https://[a-z0-9][a-z0-9.-]*\.workers\.dev)') { $matches[1] | Out-File -Encoding ascii worker-url.txt } else { Write-Host 'Worker URL not found in the deploy output.'; exit 1 }"
if errorlevel 1 goto :redeploy_nourl
powershell -NoProfile -Command "(Get-FileHash worker.js -Algorithm SHA256).Hash | Out-File -Encoding ascii worker-hash.txt"
set /p WORKER_URL=<worker-url.txt
> config.js echo // config.js — generated by setup.bat; it only holds the public Worker URL and no secrets or passwords.
>> config.js echo window.SITE_CONFIG = { workerUrl: "%WORKER_URL%" };
echo Worker redeployed.
echo Worker URL: %WORKER_URL%
goto :menu
:redeploy_nourl
type wrangler_deploy.txt
echo Error: Worker URL not found.
goto :menu

:test_worker
echo.
if not exist worker-url.txt goto :test_nourl
set /p WORKER_URL=<worker-url.txt
powershell -NoProfile -Command "try { $j = Invoke-RestMethod -Uri '%WORKER_URL%' -TimeoutSec 15; if ($j.ok -eq $true) { Write-Host 'Worker is healthy.'; Write-Host 'Members:' $j.members; exit 0 } else { Write-Host 'The Worker answered but reported a problem.'; exit 1 } } catch { Write-Host 'The Worker did not answer.'; exit 1 }"
if not errorlevel 1 goto :test_done
echo Check the Worker URL and your connection (a VPN may be needed).
goto :menu
:test_nourl
echo Worker URL is not saved yet. Run setup.bat first, or redeploy (option 5).
goto :menu
:test_done
echo Worker URL: %WORKER_URL%
goto :menu

:done
echo.
echo Done.
pause
exit /b 0

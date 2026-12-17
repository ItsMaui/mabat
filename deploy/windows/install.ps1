<#
.SYNOPSIS
  Install MABAT on a Windows server (offline, one time). Run from the bundle folder, as Administrator:

    powershell -ExecutionPolicy Bypass -File .\install.ps1

  What it does (each step is skipped when already done, so it can run again after a failure):
    1. checks the bundle against MANIFEST.txt (nothing changed or missing on the way)
    2. copies it to -InstallDir (default C:\MABAT)
    3. Python 3.12: installs it into <InstallDir>\python from installers\ (or uses -PythonExe)
    4. PostgreSQL 16: installs it from installers\, local connections only (or uses -PgBin of an existing one)
    5. creates the database user and database "mabat", writes <InstallDir>\.env (random secrets)
    6. creates the tables and the first admin user (asks for its password)
    7. a Scheduled Task "MABAT" that runs the server at startup (as SYSTEM, restarts after a failure),
       and a firewall rule for -Port
  See INSTALL.md.
#>
[CmdletBinding()]
param(
    [string]$InstallDir = "C:\MABAT",
    [int]$Port = 80,
    [string]$PythonExe = "",           # an existing Python 3.12 (python.exe) instead of installers\python-*.exe
    [string]$PgBin = "",               # an existing PostgreSQL's bin folder instead of installers\postgresql-*.exe
    [int]$PgPort = 5432,
    [string]$PgDataDir = "",           # default <InstallDir>\pgdata (new PostgreSQL only)
    [string]$BackupDir = "",           # default <InstallDir>\backups; better on another disk
    [string]$CertFile = "",            # HTTPS: certificate (PEM) ...
    [string]$KeyFile = "",             # ... and its key (PEM)
    [switch]$IgnoreManifest
)

$ErrorActionPreference = "Stop"
$Bundle = $PSScriptRoot

function Step($text) { Write-Host ""; Write-Host "== $text" -ForegroundColor Cyan }
function Done($text) { Write-Host "   $text" -ForegroundColor Green }
function Fail($text) { Write-Host ""; Write-Host "ERROR: $text" -ForegroundColor Red; exit 1 }

function New-Secret([int]$bytes) {
    $b = New-Object byte[] $bytes
    [Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($b)
    return (($b | ForEach-Object { $_.ToString("x2") }) -join "")
}

function Read-Password([string]$prompt, [int]$min) {
    while ($true) {
        $s1 = Read-Host -AsSecureString $prompt
        $s2 = Read-Host -AsSecureString "Again"
        $p1 = [Runtime.InteropServices.Marshal]::PtrToStringAuto([Runtime.InteropServices.Marshal]::SecureStringToBSTR($s1))
        $p2 = [Runtime.InteropServices.Marshal]::PtrToStringAuto([Runtime.InteropServices.Marshal]::SecureStringToBSTR($s2))
        if ($p1 -ne $p2) { Write-Host "   The passwords differ." -ForegroundColor Yellow; continue }
        if ($p1.Length -lt $min) { Write-Host "   At least $min characters." -ForegroundColor Yellow; continue }
        return $p1
    }
}

function Write-Utf8([string]$path, [string]$text) {
    [IO.File]::WriteAllText($path, $text, (New-Object Text.UTF8Encoding $false))  # no BOM
}

function Lock-ToAdmins([string]$path) {
    # SYSTEM (S-1-5-18) and Administrators (S-1-5-32-544) only; SIDs, so it works on a Hebrew Windows too
    & icacls $path /inheritance:r /grant:r "*S-1-5-18:F" "*S-1-5-32-544:F" | Out-Null
}

function Invoke-Psql([string]$db, [string]$sql) {
    $out = & $script:Psql -h 127.0.0.1 -p $PgPort -U postgres -d $db -v ON_ERROR_STOP=1 -tAc $sql 2>&1
    if ($LASTEXITCODE -ne 0) { Fail "psql: $out" }
    return ($out | Out-String).Trim()
}

# ---------------------------------------------------------------- 0. checks
$principal = New-Object Security.Principal.WindowsPrincipal([Security.Principal.WindowsIdentity]::GetCurrent())
if (-not $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
    Fail "Run PowerShell as Administrator."
}
if (-not [Environment]::Is64BitOperatingSystem) { Fail "A 64-bit Windows is needed." }
if (($CertFile -and -not $KeyFile) -or ($KeyFile -and -not $CertFile)) { Fail "HTTPS needs both -CertFile and -KeyFile." }
$InstallDir = [IO.Path]::GetFullPath($InstallDir)
if (-not $PgDataDir) { $PgDataDir = Join-Path $InstallDir "pgdata" }
if (-not $BackupDir) { $BackupDir = Join-Path $InstallDir "backups" }

# ---------------------------------------------------------------- 1. manifest
Step "Checking the bundle (MANIFEST.txt)"
$manifest = Join-Path $Bundle "MANIFEST.txt"
if (-not (Test-Path $manifest)) { Fail "MANIFEST.txt is missing: run install.ps1 from the bundle folder." }
$bad = @()
$count = 0
foreach ($line in Get-Content $manifest -Encoding UTF8) {
    if ($line -match '^([0-9a-f]{64})\s+(\d+)\s+(.+)$') {
        $count++
        $file = Join-Path $Bundle ($Matches[3] -replace '/', '\')
        if (-not (Test-Path -LiteralPath $file)) { $bad += "missing: $($Matches[3])"; continue }
        $hash = (Get-FileHash -LiteralPath $file -Algorithm SHA256).Hash.ToLower()
        if ($hash -ne $Matches[1]) { $bad += "changed: $($Matches[3])" }
    }
}
if ($bad.Count -gt 0) {
    $bad | Select-Object -First 30 | ForEach-Object { Write-Host "   $_" -ForegroundColor Yellow }
    if (-not $IgnoreManifest) { Fail "$($bad.Count) files differ from MANIFEST.txt (see above). -IgnoreManifest installs anyway." }
}
Done "$count files checked"

# ---------------------------------------------------------------- 2. copy
Step "Copying to $InstallDir"
New-Item -ItemType Directory -Force -Path $InstallDir | Out-Null
if ($Bundle.TrimEnd('\') -ne $InstallDir.TrimEnd('\')) {
    foreach ($item in "backend", "db", "web", "lib", "launch.py", "libpack.py", "uninstall.ps1", "INSTALL.md", "MANIFEST.txt") {
        $target = Join-Path $InstallDir $item
        if (Test-Path $target) { Remove-Item -Recurse -Force $target }
        Copy-Item -Recurse -Force (Join-Path $Bundle $item) $target
    }
}
foreach ($d in "data", "logs") { New-Item -ItemType Directory -Force -Path (Join-Path $InstallDir $d) | Out-Null }
New-Item -ItemType Directory -Force -Path $BackupDir | Out-Null
Done "done"

# ---------------------------------------------------------------- 3. python
Step "Python 3.12"
if (-not $PythonExe) {
    $PythonExe = Join-Path $InstallDir "python\python.exe"
    if (-not (Test-Path $PythonExe)) {
        $inst = Get-ChildItem (Join-Path $Bundle "installers") -Filter "python-3.12*-amd64.exe" -ErrorAction SilentlyContinue | Select-Object -First 1
        if (-not $inst) { Fail "installers\python-3.12.*-amd64.exe is missing; or give -PythonExe of an installed Python 3.12." }
        Write-Host "   installing $($inst.Name) (a few minutes)..."
        $argList = "/quiet InstallAllUsers=1 TargetDir=`"$InstallDir\python`" Include_launcher=0 InstallLauncherAllUsers=0 " +
                "Include_test=0 Include_doc=0 Include_tcltk=0 Include_pip=0 Include_dev=0 PrependPath=0 " +
                "Shortcuts=0 AssociateFiles=0 CompileAll=0"
        $p = Start-Process -FilePath $inst.FullName -ArgumentList $argList -Wait -PassThru
        if ($p.ExitCode -ne 0 -or -not (Test-Path $PythonExe)) {
            Fail "The Python installer ended with code $($p.ExitCode). Its log: %TEMP%\Python 3.12*.log"
        }
    }
}
$ver = (& $PythonExe -c "import sys; print('%d.%d' % sys.version_info[:2])").Trim()
if ($ver -ne "3.12") { Fail "$PythonExe is Python $ver; the bundle's libraries are built for 3.12." }
Done $PythonExe

# ---------------------------------------------------------------- 4. postgresql
Step "PostgreSQL 16"
$superFile = Join-Path $InstallDir "postgres-superuser.txt"
if (-not $PgBin) {
    $PgBin = "C:\Program Files\PostgreSQL\16\bin"
    if (-not (Test-Path (Join-Path $PgBin "psql.exe"))) {
        $inst = Get-ChildItem (Join-Path $Bundle "installers") -Filter "postgresql-16*-windows-x64.exe" -ErrorAction SilentlyContinue | Select-Object -First 1
        if (-not $inst) { Fail "installers\postgresql-16.*-windows-x64.exe is missing; or give -PgBin of an installed PostgreSQL." }
        $super = New-Secret 24
        Write-Utf8 $superFile "PostgreSQL superuser (postgres) password: $super`r`n"
        Lock-ToAdmins $superFile
        Write-Host "   installing $($inst.Name) (a few minutes)..."
        $argList = @("--mode", "unattended", "--unattendedmodeui", "none", "--superpassword", $super,
                  "--serverport", "$PgPort", "--datadir", "`"$PgDataDir`"", "--servicename", "postgresql-x64-16",
                  "--enable-components", "server,commandlinetools", "--disable-components", "pgAdmin,stackbuilder")
        $p = Start-Process -FilePath $inst.FullName -ArgumentList $argList -Wait -PassThru
        if ($p.ExitCode -ne 0 -or -not (Test-Path (Join-Path $PgBin "psql.exe"))) {
            Fail "The PostgreSQL installer ended with code $($p.ExitCode). Its log: %TEMP%\install-postgresql.log"
        }
        $script:Psql = Join-Path $PgBin "psql.exe"
        $env:PGPASSWORD = $super
        # the database serves this machine only
        Invoke-Psql "postgres" "ALTER SYSTEM SET listen_addresses = 'localhost'" | Out-Null
        Restart-Service postgresql-x64-16
        Start-Sleep -Seconds 3
        Done "installed; the superuser password is in $superFile"
    }
}
$script:Psql = Join-Path $PgBin "psql.exe"
if (-not (Test-Path $script:Psql)) { Fail "$script:Psql not found." }
if (-not $env:PGPASSWORD) {
    if (Test-Path $superFile) {
        $env:PGPASSWORD = ((Get-Content $superFile -Raw) -replace '^.*:\s*', '').Trim()
    } else {
        $env:PGPASSWORD = Read-Password "Password of the PostgreSQL superuser (postgres)" 1
    }
}
$pgVer = Invoke-Psql "postgres" "SHOW server_version_num"
if ([int]$pgVer -lt 160000) { Fail "PostgreSQL ${pgVer}: version 16 or later is needed." }
Done (Invoke-Psql "postgres" "SELECT version()")

# ---------------------------------------------------------------- 5. database + .env
Step "Database and settings"
$envFile = Join-Path $InstallDir ".env"
$dbPass = ""
if (Test-Path $envFile) {
    $m = Select-String -Path $envFile -Pattern '^DATABASE_URL=postgresql\+psycopg://mabat:([^@]+)@' | Select-Object -First 1
    if ($m) { $dbPass = $m.Matches[0].Groups[1].Value }
}
$newEnv = -not $dbPass
if ($newEnv) { $dbPass = New-Secret 24 }
if ((Invoke-Psql "postgres" "SELECT count(*) FROM pg_roles WHERE rolname = 'mabat'") -eq "0") {
    Invoke-Psql "postgres" "CREATE ROLE mabat LOGIN PASSWORD '$dbPass'" | Out-Null
} else {
    Invoke-Psql "postgres" "ALTER ROLE mabat LOGIN PASSWORD '$dbPass'" | Out-Null
}
if ((Invoke-Psql "postgres" "SELECT count(*) FROM pg_database WHERE datname = 'mabat'") -eq "0") {
    Invoke-Psql "postgres" "CREATE DATABASE mabat OWNER mabat ENCODING 'UTF8' TEMPLATE template0" | Out-Null
}
Invoke-Psql "mabat" "CREATE EXTENSION IF NOT EXISTS pgcrypto" | Out-Null

if ($newEnv) {
    function P([string]$path) { return $path -replace '\\', '/' }
    $lines = @(
        "# MABAT settings (backend/app/config.py). Written by install.ps1; readable by Administrators only.",
        "DATABASE_URL=postgresql+psycopg://mabat:$dbPass@127.0.0.1:$PgPort/mabat",
        "JWT_SECRET=$(New-Secret 32)",
        "DATA_DIR=$(P (Join-Path $InstallDir 'data'))",
        "BACKUP_DIR=$(P $BackupDir)",
        "STATIC_DIR=$(P (Join-Path $InstallDir 'web'))",
        "LOG_DIR=$(P (Join-Path $InstallDir 'logs'))",
        "HOST=0.0.0.0",
        "PORT=$Port"
    )
    if ($CertFile) {
        $lines += "SSL_CERTFILE=$(P ([IO.Path]::GetFullPath($CertFile)))"
        $lines += "SSL_KEYFILE=$(P ([IO.Path]::GetFullPath($KeyFile)))"
        $lines += "COOKIE_SECURE=true"
    } else {
        $lines += "COOKIE_SECURE=false"
    }
    Write-Utf8 $envFile (($lines -join "`r`n") + "`r`n")
    Lock-ToAdmins $envFile
    Done ".env written"
} else {
    Done ".env kept (exists)"
}

# ---------------------------------------------------------------- 6. tables + admin
Step "Tables and the first admin user"
$listening = Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue
$task = Get-ScheduledTask -TaskName "MABAT" -ErrorAction SilentlyContinue
if ($task) { Stop-ScheduledTask -TaskName "MABAT"; Start-Sleep -Seconds 3; $listening = $null }
if ($listening) { Fail "Port $Port is already in use on this server (another web server?). Choose another: -Port 8080" }
Push-Location $InstallDir
try {
    $hasUsers = (Invoke-Psql "mabat" "SELECT to_regclass('public.users') IS NOT NULL AND EXISTS (SELECT 1 FROM users)") -eq "t"
    if ($hasUsers) {
        & $PythonExe -I launch.py --migrate-only
        if ($LASTEXITCODE -ne 0) { Fail "Creating the tables failed (see the messages above, and logs\mabat.log)." }
        Done "the database already has users; tables brought up to date"
    } else {
        $env:MABAT_ADMIN_PASSWORD = Read-Password "Password for the MABAT user 'admin' (at least 8 characters)" 8
        & $PythonExe -I launch.py --create-admin
        $code = $LASTEXITCODE
        Remove-Item Env:\MABAT_ADMIN_PASSWORD
        if ($code -ne 0) { Fail "Creating the tables / admin failed (see the messages above, and logs\mabat.log)." }
        Done "user 'admin' created"
    }
} finally { Pop-Location }
Remove-Item Env:\PGPASSWORD

# ---------------------------------------------------------------- 7. service + firewall
Step "Scheduled Task 'MABAT' and firewall"
$action = New-ScheduledTaskAction -Execute $PythonExe -Argument "-I `"$InstallDir\launch.py`"" -WorkingDirectory $InstallDir
$trigger = New-ScheduledTaskTrigger -AtStartup
$runAs = New-ScheduledTaskPrincipal -UserId "SYSTEM" -LogonType ServiceAccount -RunLevel Highest
$settings = New-ScheduledTaskSettingsSet -ExecutionTimeLimit ([TimeSpan]::Zero) -RestartCount 999 `
    -RestartInterval (New-TimeSpan -Minutes 1) -StartWhenAvailable -AllowStartIfOnBatteries `
    -DontStopIfGoingOnBatteries -MultipleInstances IgnoreNew
Register-ScheduledTask -TaskName "MABAT" -Action $action -Trigger $trigger -Principal $runAs -Settings $settings `
    -Description "MABAT server (launch.py). Logs: $InstallDir\logs" -Force | Out-Null
if (-not (Get-NetFirewallRule -DisplayName "MABAT" -ErrorAction SilentlyContinue)) {
    New-NetFirewallRule -DisplayName "MABAT" -Direction Inbound -Protocol TCP -LocalPort $Port -Action Allow | Out-Null
} else {
    Set-NetFirewallRule -DisplayName "MABAT" -LocalPort $Port | Out-Null
}
Start-ScheduledTask -TaskName "MABAT"

$scheme = "http"
if ($CertFile) { $scheme = "https"; [Net.ServicePointManager]::ServerCertificateValidationCallback = { $true } }
$ok = $false
for ($i = 0; $i -lt 45 -and -not $ok; $i++) {
    Start-Sleep -Seconds 2
    try {
        $r = Invoke-WebRequest -UseBasicParsing -TimeoutSec 5 "${scheme}://127.0.0.1:$Port/api/health"
        $ok = $r.StatusCode -eq 200
    } catch { }
}
if (-not $ok) { Fail "The server did not answer on port $Port. See $InstallDir\logs\mabat.log" }

$hostName = [Net.Dns]::GetHostName()
$url = "${scheme}://$hostName"
if (($scheme -eq "http" -and $Port -ne 80) -or ($scheme -eq "https" -and $Port -ne 443)) { $url = "${url}:$Port" }
Write-Host ""
Write-Host "MABAT is running: $url   (user: admin)" -ForegroundColor Green
Write-Host "Logs: $InstallDir\logs   Backups: $BackupDir"

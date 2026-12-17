<#
.SYNOPSIS
  Stop MABAT and remove its Scheduled Task and firewall rule. Run as Administrator:

    powershell -ExecutionPolicy Bypass -File C:\MABAT\uninstall.ps1

  The data stays: the database (PostgreSQL), C:\MABAT\data, the backups and .env. Removing them is a manual,
  deliberate step (INSTALL.md): take a backup first.
#>
$ErrorActionPreference = "Stop"

$principal = New-Object Security.Principal.WindowsPrincipal([Security.Principal.WindowsIdentity]::GetCurrent())
if (-not $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
    Write-Host "Run PowerShell as Administrator." -ForegroundColor Red; exit 1
}

if (Get-ScheduledTask -TaskName "MABAT" -ErrorAction SilentlyContinue) {
    Stop-ScheduledTask -TaskName "MABAT"
    Unregister-ScheduledTask -TaskName "MABAT" -Confirm:$false
    Write-Host "Scheduled Task 'MABAT' removed."
}
if (Get-NetFirewallRule -DisplayName "MABAT" -ErrorAction SilentlyContinue) {
    Remove-NetFirewallRule -DisplayName "MABAT"
    Write-Host "Firewall rule 'MABAT' removed."
}
Write-Host "MABAT is stopped. The database, data, backups and settings were not touched." -ForegroundColor Green

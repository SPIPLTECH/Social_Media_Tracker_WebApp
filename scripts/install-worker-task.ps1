# Registers the background worker (npm run worker) in Windows Task Scheduler for the current user:
# starts at logon, runs hidden, restarts automatically if it stops. Output goes to logs\worker.log
# (see scripts\run-worker.ps1).
#
#   powershell -ExecutionPolicy Bypass -File scripts\install-worker-task.ps1
#   Remove again: Unregister-ScheduledTask -TaskName "ALC Tracker Worker" -Confirm:$false

$ErrorActionPreference = "Stop"
$TaskName = "ALC Tracker Worker"
$ProjectDir = Split-Path -Parent $PSScriptRoot
$LogDir = Join-Path $ProjectDir "logs"
New-Item -ItemType Directory -Force $LogDir | Out-Null

New-Item -ItemType Directory -Force "D:\.tmp-alc" | Out-Null

$launcher = Join-Path $PSScriptRoot "run-worker.ps1"
$action = New-ScheduledTaskAction -Execute "powershell.exe" -Argument "-NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File `"$launcher`"" -WorkingDirectory $ProjectDir
$trigger = New-ScheduledTaskTrigger -AtLogOn -User "$env:USERDOMAIN\$env:USERNAME"
$settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable `
  -RestartCount 999 -RestartInterval (New-TimeSpan -Minutes 1) -ExecutionTimeLimit (New-TimeSpan -Seconds 0) -MultipleInstances IgnoreNew

Register-ScheduledTask -TaskName $TaskName -Action $action -Trigger $trigger -Settings $settings `
  -Description "ALC social media tracker: checks Instagram (Meta) through the day and Facebook (Apify) at 13:00 and 17:00 IST." -Force | Out-Null
Start-ScheduledTask -TaskName $TaskName
Write-Output "Registered and started '$TaskName'. Log: $LogDir\worker.log"

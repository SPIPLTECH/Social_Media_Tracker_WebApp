# Launcher used by the "ALC Tracker Worker" scheduled task: runs `npm run worker` and appends its
# output (UTF-8) to logs\worker.log.
$ProjectDir = Split-Path -Parent $PSScriptRoot
$LogFile = Join-Path $ProjectDir "logs\worker.log"
# Temp files on D: because C: is nearly full on this machine.
$env:TEMP = "D:\.tmp-alc"
$env:TMP = "D:\.tmp-alc"
Set-Location -LiteralPath $ProjectDir
& npm.cmd run worker 2>&1 | ForEach-Object { "$_" } | Out-File -Append -Encoding utf8 -FilePath $LogFile
# Non-zero exit (e.g. the worker restarting itself after a code change) makes Task Scheduler start it again.
exit $LASTEXITCODE

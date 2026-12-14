# Runs the tracker every day using Windows Task Scheduler.
#   Turn on:   powershell -ExecutionPolicy Bypass -File setup-schedule.ps1
#   Other time: add  -At 18:30
#   Turn off:  add  -Remove
param([string]$At = '09:00', [switch]$Remove)
$ErrorActionPreference = 'Stop'
$name = 'Competitor Tracker'
if ($Remove) {
    Unregister-ScheduledTask -TaskName $name -Confirm:$false
    Write-Host "Daily check turned off."
    exit
}
$node = (Get-Command node).Source
$action = New-ScheduledTaskAction -Execute $node -Argument 'src\track.js' -WorkingDirectory $PSScriptRoot
$trigger = New-ScheduledTaskTrigger -Daily -At $At
# If the computer was off at that time, run as soon as it is back on.
$settings = New-ScheduledTaskSettingsSet -StartWhenAvailable -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -ExecutionTimeLimit (New-TimeSpan -Minutes 30)
Register-ScheduledTask -TaskName $name -Action $action -Trigger $trigger -Settings $settings -Force | Out-Null
Write-Host "Daily check is on, every day at $At."

<#
Keeps the installed Fonema on this PC at the latest master (docs/updates.md).
  update.ps1            hourly task: build and install when master moved (skipped when Updates is off)
  update.ps1 -Force     same, even when Updates is off (Settings › Updates › Check now)
  update.ps1 -Install   install the built update now (Restart to update); -WaitPid waits for the app to close
  update.ps1 -Register  create the "Fonema update" scheduled task (at sign-in and every hour)
  update.ps1 -Unregister  remove it
  -Branch <name> builds another branch (testing only)
#>
param(
  [switch]$Force,
  [switch]$Install,
  [int]$WaitPid = 0,
  [switch]$Register,
  [switch]$Unregister,
  [string]$Branch = 'master',
  [string]$BuildDir = 'G:\AI\fonema-build',
  [string]$Repo = 'https://github.com/Venari-Hunt/fonema.git',
  [string]$Busy = 'C:\Users\jluca\Projects\Global Management\tools\busy.mjs'
)

$ErrorActionPreference = 'Continue'
$cfg = Join-Path $env:APPDATA 'com.venari.fonema'
$statePath = Join-Path $cfg 'update.json'
$log = Join-Path $cfg 'update.log'
$lock = Join-Path $cfg 'update.lock'
$taskName = 'Fonema update'
New-Item -ItemType Directory -Force $cfg | Out-Null

function Write-Log($msg) {
  Add-Content -Path $log -Value ("{0}  {1}" -f (Get-Date -Format 'yyyy-MM-dd HH:mm:ss'), $msg) -Encoding utf8
}

function Get-State {
  $s = @{ phase = 'idle'; note = ''; installed = ''; built = ''; installer = ''; version = ''; checkedAt = '' }
  if (Test-Path $statePath) {
    try {
      $j = Get-Content $statePath -Raw -Encoding utf8 | ConvertFrom-Json
      foreach ($p in $j.PSObject.Properties) { $s[$p.Name] = $p.Value }
    } catch {}
  }
  $s
}

function Set-State($s, $phase, $note) {
  $s.phase = $phase; $s.note = $note
  $tmp = "$statePath.tmp"
  ($s | ConvertTo-Json) | Set-Content -Path $tmp -Encoding utf8
  Move-Item -Force $tmp $statePath
  Write-Log "$phase $note"
}

function Test-AppRunning { [bool](Get-Process -Name fonema -ErrorAction SilentlyContinue) }

function Get-InstalledExe {
  $keys = Get-ChildItem 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall' -ErrorAction SilentlyContinue
  foreach ($k in $keys) {
    $p = Get-ItemProperty $k.PSPath -ErrorAction SilentlyContinue
    if ($p.DisplayName -eq 'Fonema' -and $p.DisplayIcon) { return ($p.DisplayIcon -split ',')[0].Trim('"') }
  }
  ''
}

function Install-Update($s, [switch]$Relaunch) {
  if (-not ($s.installer -and (Test-Path $s.installer))) { Set-State $s 'failed' 'The built update is missing; Check now builds it again.'; return }
  if ($WaitPid) { Wait-Process -Id $WaitPid -Timeout 60 -ErrorAction SilentlyContinue }
  Set-State $s 'installing' "Installing $($s.version)"
  $p = Start-Process -FilePath $s.installer -ArgumentList '/S' -Wait -PassThru
  if ($p.ExitCode -ne 0) { Set-State $s 'failed' "The installer stopped with code $($p.ExitCode)."; return }
  $s.installed = $s.built
  Set-State $s 'idle' "Updated to $($s.version)"
  if ($Relaunch) {
    $exe = Get-InstalledExe
    if ($exe -and (Test-Path $exe)) { Start-Process -FilePath $exe }
  }
}

if ($Register) {
  $self = Join-Path $BuildDir 'scripts\update.ps1'
  $arg = "--headless powershell.exe -NoProfile -ExecutionPolicy Bypass -File `"$self`""
  $action = New-ScheduledTaskAction -Execute 'conhost.exe' -Argument $arg
  $logon = New-ScheduledTaskTrigger -AtLogOn -User "$env:USERDOMAIN\$env:USERNAME"
  $hourly = New-ScheduledTaskTrigger -Once -At (Get-Date).Date -RepetitionInterval (New-TimeSpan -Hours 1)
  $set = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable -ExecutionTimeLimit (New-TimeSpan -Hours 2) -MultipleInstances IgnoreNew
  Register-ScheduledTask -TaskName $taskName -Action $action -Trigger $logon, $hourly -Settings $set -Description 'Builds and installs the latest Fonema (scripts/update.ps1).' -Force | Out-Null
  Write-Output "Registered '$taskName'"
  exit 0
}
if ($Unregister) {
  Unregister-ScheduledTask -TaskName $taskName -Confirm:$false -ErrorAction SilentlyContinue
  Write-Output "Removed '$taskName'"
  exit 0
}

if (Test-Path $lock) {
  $other = Get-Content $lock -ErrorAction SilentlyContinue
  if ($other -and (Get-Process -Id $other -ErrorAction SilentlyContinue)) { exit 0 }
}
Set-Content -Path $lock -Value $PID
try {
  (Get-Process -Id $PID).PriorityClass = 'BelowNormal'
  $s = Get-State

  if ($Install) { Install-Update $s -Relaunch; exit 0 }

  if (-not $Force) {
    $settingsPath = Join-Path $cfg 'settings.json'
    if (Test-Path $settingsPath) {
      $st = Get-Content $settingsPath -Raw -Encoding utf8 | ConvertFrom-Json
      if ($st.autoUpdate -eq $false) { exit 0 }
    }
  }

  if ($s.installed -and -not (Get-InstalledExe)) {
    if (-not $Force) {
      Unregister-ScheduledTask -TaskName $taskName -Confirm:$false -ErrorAction SilentlyContinue
      Write-Log 'Fonema was uninstalled; removed the update task'
      exit 0
    }
    $s.installed = ''
  }

  $s.checkedAt = (Get-Date).ToString('o')
  Set-State $s 'checking' 'Looking for a new version'
  if (-not (Test-Path (Join-Path $BuildDir '.git'))) {
    & git clone -q $Repo $BuildDir 2>&1 | Out-Null
    if ($LASTEXITCODE -ne 0) { Set-State $s 'failed' "Couldn't copy the code from GitHub."; exit 1 }
  }
  & git -C $BuildDir fetch -q origin $Branch 2>&1 | Out-Null
  if ($LASTEXITCODE -ne 0) { Set-State $s 'idle' 'Offline; tries again in an hour.'; exit 0 }
  $head = (& git -C $BuildDir rev-parse origin/$Branch).Trim()
  $short = $head.Substring(0, 7)

  if ($s.installed -eq $head) { Set-State $s 'idle' 'Up to date'; exit 0 }

  if ($s.built -ne $head -or -not ($s.installer -and (Test-Path $s.installer))) {
    if (Test-Path $Busy) {
      $b = (& node $Busy 2>$null | Out-String).Trim()
      if ($b -like 'BUSY*') { Set-State $s 'waiting' "Waiting: $($b -replace '^BUSY:\s*','')"; exit 0 }
    }
    Set-State $s 'building' "Building $short"
    & git -C $BuildDir reset -q --hard $head
    & git -C $BuildDir clean -q -fd
    $n = (& git -C $BuildDir rev-list --count $head).Trim()
    $version = "0.1.$n"
    $conf = Join-Path $cfg 'update-build.json'
    Set-Content -Path $conf -Value "{ `"version`": `"$version`" }" -Encoding ascii
    $env:FONEMA_COMMIT = $short
    $env:FONEMA_BUILD_DIR = $BuildDir
    Write-Log "build $version ($short)"
    & cmd /c "cd /d `"$BuildDir`" && npm install --no-audit --no-fund >> `"$log`" 2>&1 && npx tauri build --config `"$conf`" >> `"$log`" 2>&1"
    if ($LASTEXITCODE -ne 0) { Set-State $s 'failed' "The build failed; details in update.log."; exit 1 }
    $installer = Get-ChildItem (Join-Path $BuildDir 'src-tauri\target\release\bundle\nsis') -Filter "*_${version}_x64-setup.exe" | Select-Object -First 1
    if (-not $installer) { Set-State $s 'failed' "The build made no installer; details in update.log."; exit 1 }
    $s.built = $head; $s.version = $version; $s.installer = $installer.FullName
  }

  if (Test-AppRunning) { Set-State $s 'ready' "$($s.version) is ready" }
  else { Install-Update $s }
}
finally {
  Remove-Item $lock -ErrorAction SilentlyContinue
}

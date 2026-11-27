# Lists desktop shortcuts and (optionally) games installed through Steam, Epic,
# Ubisoft Connect and Xbox / Game Pass. Prints one JSON object. Read-only.
param([int]$ScanLaunchers = 1, [int]$ScanDesktop = 1, [string]$ExtraFolders = '')
$ErrorActionPreference = 'SilentlyContinue'
[Console]::OutputEncoding = [Text.Encoding]::UTF8

# ---- desktop shortcuts (+ extra folders such as Desktop\Games, separated by |) ----
$extra = @($ExtraFolders -split '\|' | Where-Object { $_ -and (Test-Path -LiteralPath $_) })
$desk = if ($ScanDesktop) { @([Environment]::GetFolderPath('Desktop'), [Environment]::GetFolderPath('CommonDesktopDirectory')) } else { @() }
$dirs = @($desk) + $extra |
  Where-Object { $_ } | Select-Object -Unique
$sh = New-Object -ComObject WScript.Shell
$shortcuts = foreach ($d in $dirs) {
  Get-ChildItem -LiteralPath $d -File | Where-Object { $_.Extension -in '.lnk', '.url' } | ForEach-Object {
    $t = ''
    if ($_.Extension -eq '.lnk') { $t = $sh.CreateShortcut($_.FullName).TargetPath }
    else { $t = ((Select-String -LiteralPath $_.FullName -Pattern '^URL=' | Select-Object -First 1).Line -replace '^URL=', '') }
    # Target gone while its drive is connected = game uninstalled or moved. (A disconnected drive
    # just means the game is offline for now, so it stays on the shelf.)
    $missing = ($t -match '^[A-Za-z]:\\') -and (Test-Path -LiteralPath $t.Substring(0, 3)) -and -not (Test-Path -LiteralPath $t)
    [pscustomobject]@{ base = $_.BaseName; file = $_.FullName; ext = $_.Extension; target = "$t"; missing = [bool]$missing }
  }
}

$launchers = New-Object System.Collections.ArrayList
if ($ScanLaunchers) {
  # ---- Steam: every library folder's app manifests ----
  $steam = (Get-ItemProperty 'HKCU:\Software\Valve\Steam').SteamPath
  if ($steam) {
    $vdf = Get-Content (Join-Path $steam 'steamapps\libraryfolders.vdf') -Raw
    $libs = [regex]::Matches($vdf, '"path"\s+"([^"]+)"') | ForEach-Object { $_.Groups[1].Value -replace '\\\\', '\' }
    foreach ($lib in ($libs | Select-Object -Unique)) {
      Get-ChildItem (Join-Path $lib 'steamapps') -Filter 'appmanifest_*.acf' | ForEach-Object {
        $c = Get-Content $_.FullName -Raw
        $installdir = [regex]::Match($c, '"installdir"\s+"([^"]+)"').Groups[1].Value
        [void]$launchers.Add([pscustomobject]@{
          source = 'steam'
          id     = [regex]::Match($c, '"appid"\s+"(\d+)"').Groups[1].Value
          name   = [regex]::Match($c, '"name"\s+"([^"]+)"').Groups[1].Value
          dir    = (Join-Path $lib "steamapps\common\$installdir")
        })
      }
    }
  }

  # ---- Epic: launcher manifests tagged as games (skips engines and plugins) ----
  Get-ChildItem "$env:ProgramData\Epic\EpicGamesLauncher\Data\Manifests" -Filter *.item | ForEach-Object {
    $j = Get-Content $_.FullName -Raw | ConvertFrom-Json
    if ($j.AppCategories -contains 'games') {
      [void]$launchers.Add([pscustomobject]@{
        source = 'epic'; id = $j.AppName; name = $j.DisplayName; dir = $j.InstallLocation
        ns = $j.CatalogNamespace; item = $j.CatalogItemId
      })
    }
  }

  # ---- Ubisoft Connect: registry install list ----
  Get-ChildItem 'HKLM:\SOFTWARE\WOW6432Node\Ubisoft\Launcher\Installs' | ForEach-Object {
    $d = (Get-ItemProperty $_.PSPath).InstallDir
    if ($d) {
      [void]$launchers.Add([pscustomobject]@{
        source = 'ubisoft'; id = $_.PSChildName; name = (Split-Path $d.TrimEnd('/', '\') -Leaf); dir = $d
      })
    }
  }

  # ---- Xbox / Game Pass: XboxGames folders with a launchable executable (skips DLC packs) ----
  Get-PSDrive -PSProvider FileSystem | ForEach-Object {
    $root = Join-Path $_.Root 'XboxGames'
    if (Test-Path $root) {
      Get-ChildItem $root -Directory | ForEach-Object {
        $cfgPath = Join-Path $_.FullName 'Content\MicrosoftGame.config'
        if (Test-Path $cfgPath) {
          [xml]$g = Get-Content $cfgPath -Raw
          $exe = @($g.Game.ExecutableList.Executable)[0].Id
          if ($exe) {
            $pkg = Get-AppxPackage -Name $g.Game.Identity.Name | Select-Object -First 1
            $name = "$($g.Game.ShellVisuals.DefaultDisplayName)"
            if (-not $name -or $name -like 'ms-resource*') { $name = $_.Name }
            if ($pkg) {
              [void]$launchers.Add([pscustomobject]@{
                source = 'xbox'; id = "$($pkg.PackageFamilyName)!$exe"; name = $name; dir = $_.FullName
              })
            }
          }
        }
      }
    }
  }
}

ConvertTo-Json -Compress -Depth 4 ([pscustomobject]@{ shortcuts = @($shortcuts); launchers = @($launchers) })

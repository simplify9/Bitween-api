<#
.SYNOPSIS
    Removes the Bitween service and program files.

.DESCRIPTION
    Run it in Windows PowerShell as an administrator. The database, the data folder, RabbitMQ and
    everything else Install-Bitween.ps1 installed stay, so Bitween can be installed again on the
    same data. -RemoveData also deletes the data folder and Bitween's adapter cache.

.EXAMPLE
    .\Uninstall-Bitween.ps1
#>
[CmdletBinding(SupportsShouldProcess, ConfirmImpact = 'High')]
param(
    # Also delete the stored exchange files and adapter packages. The database stays either way.
    [switch]$RemoveData,

    # Don't ask before removing. Bitween Setup passes it, having asked in its own window.
    [switch]$Force
)

$ErrorActionPreference = 'Stop'
$ServiceName = 'Bitween'
$StateDir = Join-Path $env:ProgramData 'Bitween\installer'
$StateFile = Join-Path $StateDir 'install.json'
$DatabaseNames = @{ MsSql = 'SQL Server'; PgSql = 'PostgreSQL'; MySql = 'MySQL' }

$principal = New-Object Security.Principal.WindowsPrincipal([Security.Principal.WindowsIdentity]::GetCurrent())
if (-not $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
    throw 'Run PowerShell as an administrator (right-click, Run as administrator) and try again.'
}

$service = Get-CimInstance Win32_Service -Filter "Name='$ServiceName'"
if (-not $service) { Write-Host 'Bitween is not installed: there is no Bitween service.'; return }

$installDir = Split-Path ($service.PathName.Trim('"')) -Parent
$configFile = Join-Path $installDir 'appsettings.Production.json'
$config = if (Test-Path $configFile) { Get-Content $configFile -Raw | ConvertFrom-Json } else { $null }
$dataDir = if ($config -and $config.CloudFiles) { $config.CloudFiles.RootPath } else { $null }
$databaseType = if ($config -and $config.Bitween) { $config.Bitween.DatabaseType } else { $null }

if (-not ($Force -or $PSCmdlet.ShouldProcess("the Bitween service and $installDir", 'Remove'))) { return }

Write-Host 'Stopping and removing the service'
Stop-Service $ServiceName -ErrorAction SilentlyContinue
& sc.exe delete $ServiceName | Out-Null
$deadline = (Get-Date).AddSeconds(30)
while ((Get-Service $ServiceName -ErrorAction SilentlyContinue) -and (Get-Date) -lt $deadline) { Start-Sleep 1 }

# The database stays, and its stored secrets can only be read with the key in the configuration:
# kept, where only administrators can read it, for Install-Bitween.ps1 to use again.
if (Test-Path $configFile) {
    if (-not (Test-Path $StateDir)) {
        New-Item -ItemType Directory $StateDir -Force | Out-Null
        & icacls.exe $StateDir /inheritance:r /grant:r '*S-1-5-18:(OI)(CI)F' '*S-1-5-32-544:(OI)(CI)F' | Out-Null
    }
    Copy-Item $configFile (Join-Path $StateDir 'appsettings.Production.json') -Force
}

Write-Host "Removing $installDir"
Remove-Item $installDir -Recurse -Force -ErrorAction SilentlyContinue
if ([Diagnostics.EventLog]::SourceExists($ServiceName)) { Remove-EventLog -Source $ServiceName }
Remove-Item $StateFile -Force -ErrorAction SilentlyContinue

$adapterCache = Join-Path $env:ProgramData 'Bitween\adapters'
if ($RemoveData -and ($Force -or $PSCmdlet.ShouldProcess("$dataDir and $adapterCache, with every stored exchange file and adapter package", 'Delete'))) {
    if ($dataDir) { Remove-Item $dataDir -Recurse -Force -ErrorAction SilentlyContinue }
    Remove-Item $adapterCache -Recurse -Force -ErrorAction SilentlyContinue
    $dataDir = $null
}

Write-Host ''
Write-Host 'Bitween is removed. Still on this server, for a reinstall or to remove yourself:' -ForegroundColor Green
if ($databaseType) { Write-Host "  - its $($DatabaseNames[$databaseType]) database 'bitween'" }
if ($dataDir) { Write-Host "  - its data folder, $dataDir" }
Write-Host "  - RabbitMQ, with its user 'bitween'"
Write-Host "  - its configuration, with the keys the database needs, installer logs and database backups, in $StateDir"

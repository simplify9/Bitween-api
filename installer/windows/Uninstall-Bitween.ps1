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
$adapterCache = Join-Path $env:ProgramData 'Bitween\adapters'

# Removing the program folder would take a data folder inside it, asked for or not.
if ($dataDir -and -not $RemoveData) {
    $data = [IO.Path]::GetFullPath($dataDir).TrimEnd('\') + '\'
    $program = [IO.Path]::GetFullPath($installDir).TrimEnd('\') + '\'
    if ($data.StartsWith($program, [StringComparison]::OrdinalIgnoreCase)) {
        throw "The data folder ($dataDir) is inside the program folder ($installDir), so removing Bitween would delete it. Move it elsewhere first, or remove it too with -RemoveData."
    }
}

# -Force only skips the question: -WhatIf still changes nothing.
if ($Force -and -not $PSBoundParameters.ContainsKey('Confirm')) { $ConfirmPreference = 'None' }
if (-not $PSCmdlet.ShouldProcess("the Bitween service and $installDir", 'Remove')) { return }
$removeData = $RemoveData -and $PSCmdlet.ShouldProcess("$dataDir and $adapterCache, with every stored exchange file and adapter package", 'Delete')

# First, while everything is still there: the database stays, and its stored secrets can only be
# read with the key in the configuration. Kept where only administrators can read it, for
# Install-Bitween.ps1 to use again, even if what follows stops part way.
if (Test-Path $configFile) {
    if (-not (Test-Path $StateDir)) {
        New-Item -ItemType Directory $StateDir -Force | Out-Null
        & icacls.exe $StateDir /inheritance:r /grant:r '*S-1-5-18:(OI)(CI)F' '*S-1-5-32-544:(OI)(CI)F' | Out-Null
    }
    Copy-Item $configFile (Join-Path $StateDir 'appsettings.Production.json') -Force
}

Write-Host 'Stopping and removing the service'
Stop-Service $ServiceName -ErrorAction SilentlyContinue
& sc.exe delete $ServiceName | Out-Null
$deadline = (Get-Date).AddSeconds(30)
while ((Get-Service $ServiceName -ErrorAction SilentlyContinue) -and (Get-Date) -lt $deadline) { Start-Sleep 1 }
if (Get-Service $ServiceName -ErrorAction SilentlyContinue) {
    # Windows deletes a service only once nothing holds it open, such as the Services window.
    throw 'Windows has marked the Bitween service for deletion, but something still holds it open, such as the Services window. Close it, or restart the server, then run this again.'
}

$failed = @()
Write-Host "Removing $installDir"
Remove-Item $installDir -Recurse -Force -ErrorAction SilentlyContinue
if (Test-Path $installDir) { $failed += $installDir }
if ([Diagnostics.EventLog]::SourceExists($ServiceName)) { Remove-EventLog -Source $ServiceName }
Remove-Item $StateFile -Force -ErrorAction SilentlyContinue

if ($removeData) {
    foreach ($folder in @($dataDir, $adapterCache) | Where-Object { $_ }) {
        Write-Host "Deleting $folder"
        Remove-Item $folder -Recurse -Force -ErrorAction SilentlyContinue
        if (Test-Path $folder) { $failed += $folder }
    }
}
if ($failed) {
    throw "Bitween's service is removed, but these folders couldn't be deleted completely (a file in use?): $($failed -join ', '). Delete them by hand."
}

Write-Host ''
Write-Host 'Bitween is removed. Still on this server, for a reinstall or to remove yourself:' -ForegroundColor Green
if ($databaseType) { Write-Host "  - its $($DatabaseNames[$databaseType]) database 'bitween'" }
if ($dataDir -and -not $removeData) { Write-Host "  - its data folder, $dataDir" }
Write-Host "  - RabbitMQ, with its user 'bitween'"
Write-Host "  - its configuration, with the keys the database needs, installer logs and database backups, in $StateDir"

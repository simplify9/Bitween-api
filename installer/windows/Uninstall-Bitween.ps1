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
# What a removal still has to delete, kept until it's done: once the service is gone, nothing else
# says where Bitween was.
$PendingFile = Join-Path $StateDir 'uninstall.json'
$DatabaseNames = @{ MsSql = 'SQL Server'; PgSql = 'PostgreSQL'; MySql = 'MySQL' }

$principal = New-Object Security.Principal.WindowsPrincipal([Security.Principal.WindowsIdentity]::GetCurrent())
if (-not $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
    throw 'Run PowerShell as an administrator (right-click, Run as administrator) and try again.'
}

# Only SYSTEM and Administrators, owned by Administrators: the folder keeps the database's keys, and
# someone who created it first could otherwise read them. Stops if its ownership can't be taken.
function Protect-StateDir {
    New-Item -ItemType Directory $StateDir -Force | Out-Null
    & icacls.exe $StateDir /setowner '*S-1-5-32-544' /T /C /Q | Out-Null
    & icacls.exe $StateDir /inheritance:r /grant:r '*S-1-5-18:(OI)(CI)F' '*S-1-5-32-544:(OI)(CI)F' | Out-Null
    if ($LASTEXITCODE -ne 0) { throw "Couldn't set the permissions of $StateDir." }
    $acl = Get-Acl -LiteralPath $StateDir
    foreach ($rule in @($acl.Access)) {
        if ($rule.IdentityReference.Translate([Security.Principal.SecurityIdentifier]).Value -notin 'S-1-5-18', 'S-1-5-32-544') {
            [void]$acl.RemoveAccessRuleSpecific($rule)
        }
    }
    Set-Acl -LiteralPath $StateDir $acl
    foreach ($child in Get-ChildItem -LiteralPath $StateDir -Force) { & icacls.exe $child.FullName /reset /T /C /Q | Out-Null }
    $trusted = 'S-1-5-18', 'S-1-5-32-544', ([Security.Principal.WindowsIdentity]::GetCurrent().User.Value)
    $foreign = @(Get-Item -LiteralPath $StateDir -Force) + @(Get-ChildItem -LiteralPath $StateDir -Recurse -Force) |
        Where-Object { $trusted -notcontains (Get-Acl -LiteralPath $_.FullName).GetOwner([Security.Principal.SecurityIdentifier]).Value } |
        Select-Object -First 1
    if ($foreign) { throw "$($foreign.FullName) belongs to another account, which could open it up again. Delete $StateDir and try again." }
}

# The record says what to delete, so it's used only if no other account could have written or
# changed it, or the folder it's in. Checked as found, before anything here changes ownership.
function Assert-Trusted([string]$Path) {
    $trusted = 'S-1-5-18', 'S-1-5-32-544', ([Security.Principal.WindowsIdentity]::GetCurrent().User.Value)
    $writes = [Security.AccessControl.FileSystemRights]'Write, Delete, DeleteSubdirectoriesAndFiles, ChangePermissions, TakeOwnership'
    $acl = Get-Acl -LiteralPath $Path
    $open = @($acl.GetAccessRules($true, $true, [Security.Principal.SecurityIdentifier]) | Where-Object {
        $_.AccessControlType -eq 'Allow' -and ($_.FileSystemRights -band $writes) -and
        -not ($_.PropagationFlags -band [Security.AccessControl.PropagationFlags]::InheritOnly) -and
        $trusted -notcontains $_.IdentityReference.Value })
    if ($trusted -notcontains $acl.GetOwner([Security.Principal.SecurityIdentifier]).Value -or $open) {
        throw "$PendingFile could have been written by another account, so it isn't used to decide what to delete. Check it, delete it, and remove what's left of Bitween yourself."
    }
}

$service = Get-CimInstance Win32_Service -Filter "Name='$ServiceName'"
$pending = $null
if (-not $service -and (Test-Path $PendingFile)) {
    Assert-Trusted $StateDir
    Assert-Trusted $PendingFile
    $pending = Get-Content $PendingFile -Raw | ConvertFrom-Json
}
if (-not $service -and -not $pending) { Write-Host 'Bitween is not installed: there is no Bitween service.'; return }

if ($service) {
    $installDir = Split-Path ($service.PathName.Trim('"')) -Parent
    $configFile = Join-Path $installDir 'appsettings.Production.json'
    $config = if (Test-Path $configFile) { Get-Content $configFile -Raw | ConvertFrom-Json } else { $null }
    $dataDir = if ($config -and $config.CloudFiles) { $config.CloudFiles.RootPath } else { $null }
    $databaseType = if ($config -and $config.Bitween) { $config.Bitween.DatabaseType } else { $null }
}
else {
    # An earlier removal that stopped part way: what it was removing.
    $installDir = $pending.installDir
    $configFile = Join-Path $installDir 'appsettings.Production.json'
    $dataDir = $pending.dataDir
    $databaseType = $pending.databaseType
    Write-Host 'Finishing the removal that stopped part way.'
}
$adapterCache = Join-Path $env:ProgramData 'Bitween\adapters'
$dataInProgram = $dataDir -and ([IO.Path]::GetFullPath($dataDir).TrimEnd('\') + '\').StartsWith(
    [IO.Path]::GetFullPath($installDir).TrimEnd('\') + '\', [StringComparison]::OrdinalIgnoreCase)
$keepData = "The data folder ($dataDir) is inside the program folder ($installDir), so removing Bitween would delete it. Move it elsewhere first, or remove it too with -RemoveData."

# Removing the program folder would take a data folder inside it, asked for or not.
if ($dataInProgram -and -not $RemoveData) { throw $keepData }

# -Force only skips the question: -WhatIf still changes nothing.
if ($Force -and -not $PSBoundParameters.ContainsKey('Confirm')) { $ConfirmPreference = 'None' }
if (-not $PSCmdlet.ShouldProcess("the Bitween service and $installDir", 'Remove')) { return }
$removeData = $RemoveData -and $PSCmdlet.ShouldProcess("$dataDir and $adapterCache, with every stored exchange file and adapter package", 'Delete')
# -RemoveData, then No to deleting the data: still stop before the program folder takes it.
if ($dataInProgram -and -not $removeData) { throw $keepData }

# First, while everything is still there: the database stays, and its stored secrets can only be
# read with the key in the configuration. Kept where only administrators can read it, for
# Install-Bitween.ps1 to use again, even if what follows stops part way.
Protect-StateDir
if (Test-Path $configFile) { Copy-Item $configFile (Join-Path $StateDir 'appsettings.Production.json') -Force }
[ordered]@{ installDir = $installDir; dataDir = $dataDir; databaseType = $databaseType } |
    ConvertTo-Json | Set-Content $PendingFile -Encoding UTF8

Write-Host 'Stopping and removing the service'
Stop-Service $ServiceName -ErrorAction SilentlyContinue
if ($service) { & sc.exe delete $ServiceName | Out-Null }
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
    throw "Bitween's service is removed, but these folders couldn't be deleted completely (a file in use?): $($failed -join ', '). Close what uses them, or restart the server, then run this again."
}
Remove-Item $PendingFile -Force -ErrorAction SilentlyContinue

Write-Host ''
Write-Host 'Bitween is removed. Still on this server, for a reinstall or to remove yourself:' -ForegroundColor Green
if ($databaseType) { Write-Host "  - its $($DatabaseNames[$databaseType]) database 'bitween'" }
if ($dataDir -and -not $removeData) { Write-Host "  - its data folder, $dataDir" }
Write-Host "  - RabbitMQ, with its user 'bitween'"
Write-Host "  - its configuration, with the keys the database needs, installer logs and database backups, in $StateDir"

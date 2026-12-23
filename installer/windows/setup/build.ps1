<#
.SYNOPSIS
    Builds Bitween-Setup.exe. Runs on Windows, with the .NET 10 SDK, Node 22 and Yarn 1.

.EXAMPLE
    ./build.ps1 -Version 10.0.196
    ./build.ps1 -Version 10.0.196-dev.279     # a pre-release, older than 10.0.196
#>
param(
    [Parameter(Mandatory)][string]$Version,
    [string]$Output = (Join-Path $PSScriptRoot 'dist')
)

$ErrorActionPreference = 'Stop'
$root = (Resolve-Path (Join-Path $PSScriptRoot '..\..\..')).Path
$work = Join-Path $PSScriptRoot 'obj\build'

# Windows Installer takes three numbers, so the files package is 10.0.196 for 10.0.196-dev.279 too.
# Setup keeps the whole version: Burn orders it like SemVer, so pre-releases of one version upgrade
# each other in run order, and the release itself (10.0.196) sorts above all of them.
$numeric = ($Version -split '[-+]')[0]
$fileVersion = ($numeric.Split('.') | Select-Object -First 3) -join '.'
$setupVersion = ($Version -split '\+')[0]

function Invoke-Step([string]$Name, [scriptblock]$Command) {
    Write-Host "== $Name"
    & $Command
    if ($LASTEXITCODE -ne 0) { throw "$Name failed (exit code $LASTEXITCODE)." }
}

Remove-Item $work -Recurse -Force -ErrorAction SilentlyContinue
New-Item -ItemType Directory $Output -Force | Out-Null

Invoke-Step "Bitween $Version for Windows" {
    dotnet publish "$root\SW.Bitween.Web\SW.Bitween.Web.csproj" -c Release -r win-x64 --self-contained false `
        "-p:Version=$numeric" "-p:InformationalVersion=$Version" -o "$work\app"
}
Invoke-Step 'Setup window' {
    dotnet build "$PSScriptRoot\Bitween.Setup\Bitween.Setup.csproj" -c Release "-p:Version=$numeric" -o "$work\ui"
}
Invoke-Step "Bitween CLI $Version" {
    dotnet publish "$root\SW.Bitween.Cli\SW.Bitween.Cli.csproj" -c Release -r win-x64 --self-contained `
        -p:PublishSingleFile=true -p:IncludeNativeLibrariesForSelfExtract=true -p:DebugType=none `
        "-p:Version=$Version" -o "$work\cli"
}
Invoke-Step "Files package $fileVersion" {
    dotnet build "$PSScriptRoot\files\Bitween.Files.wixproj" -c Release "-p:BitweenVersion=$fileVersion" "-p:AppDir=$work\app" `
        "-p:CliDir=$work\cli" -o "$work\msi"
}
Invoke-Step "Bitween Setup $setupVersion" {
    dotnet build "$PSScriptRoot\bundle\Bitween.Bundle.wixproj" -c Release "-p:BitweenVersion=$setupVersion" `
        "-p:UiDir=$work\ui" "-p:ScriptsDir=$PSScriptRoot\.." "-p:MsiPath=$work\msi\Bitween.Files.msi" `
        "-p:Icon=$PSScriptRoot\bitween.ico" -o "$work\bundle"
}

$setup = Join-Path $Output "Bitween-Setup-$Version.exe"
Copy-Item "$work\bundle\Bitween-Setup.exe" $setup -Force
Write-Host "Built $setup ($([math]::Round((Get-Item $setup).Length / 1MB)) MB)"

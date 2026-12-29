<#
.SYNOPSIS
    Installs Bitween as a Windows service, with everything it needs, or upgrades an installed one.

.DESCRIPTION
    Run it in Windows PowerShell as an administrator. It works out what the server already has,
    downloads and installs what's missing, and sets everything up:

      - the ASP.NET Core 10 runtime
      - RabbitMQ (with Erlang), and a RabbitMQ user and virtual host for Bitween
      - a database: SQL Server, PostgreSQL or MySQL already on this server, one elsewhere, or a
        PostgreSQL it installs
      - the data folder, the Windows service, the event log source and the configuration

    Run it again with a newer package to upgrade: it backs up the database, replaces the program
    files and keeps the configuration and data. It also takes over an installation made by hand.

    Every download is pinned to a version and checked against a known SHA-256 or SHA-512 before it
    runs. The server needs internet access while installing.

.EXAMPLE
    .\Install-Bitween.ps1
    Installs from the 'bitween' folder beside this script, choosing a database by itself.

.EXAMPLE
    .\Install-Bitween.ps1 -Package C:\Downloads\bitween-10.0.160.zip -Database InstallPostgreSql
#>
[CmdletBinding()]
param(
    # The published Bitween: a folder or .zip holding SW.Bitween.Web.exe. Without it, the
    # 'bitween' folder beside this script.
    [string]$Package,

    [string]$InstallDir = (Join-Path $env:ProgramFiles 'Bitween'),

    # Where exchange files and adapter packages are kept. Use a permanent disk.
    [string]$DataDir = 'C:\BitweenData',

    # The port Bitween listens on, on this server only. Without it, the first free one from 8080.
    [int]$Port = 8080,

    # Auto uses a SQL Server, PostgreSQL or MySQL on this server, in that order, or installs
    # PostgreSQL when there is none.
    [ValidateSet('Auto', 'SqlServer', 'PostgreSql', 'MySql', 'InstallPostgreSql', 'ConnectionString')]
    [string]$Database = 'Auto',

    # With -Database ConnectionString: a database made for Bitween, anywhere.
    [string]$ConnectionString,
    [ValidateSet('MsSql', 'PgSql', 'MySql')]
    [string]$DatabaseType,

    # The password of 'postgres' or 'root', to set up an existing PostgreSQL or MySQL. Asked for
    # when needed and not given. SQL Server uses this Windows account instead.
    [SecureString]$DatabaseAdminPassword,

    # The password of the administrator, admin@Bitween.systems. Generated when not given.
    [SecureString]$AdminPassword,

    # The key the database's stored secrets are encrypted with, to install on a database Bitween
    # used before. Not needed after Uninstall-Bitween.ps1 on this server: it kept the key.
    [SecureString]$SettingsEncryptionKey,

    # The address people reach Bitween at, used in links it sends. Optional.
    [string]$PublicUrl,

    # Upgrade without backing up the database first.
    [switch]$SkipBackup,

    # Only report what this server has and what an install would do, as JSON. Changes nothing.
    [switch]$Check,

    # Only report why the chosen database can't be used, if it can't, as JSON. Changes nothing.
    [switch]$CheckDatabase,

    # Also write progress as JSON records, one per line starting '##', for Bitween Setup to show.
    [switch]$ForSetupApp
)

$ErrorActionPreference = 'Stop'
# Here, not as the parameter's default: Windows PowerShell leaves $PSScriptRoot empty there.
if (-not $Package) { $Package = Join-Path $PSScriptRoot 'bitween' }
# Bitween Setup reads this output as UTF-8.
if ($ForSetupApp -or $Check -or $CheckDatabase) { try { [Console]::OutputEncoding = New-Object Text.UTF8Encoding $false } catch { } }
# Bitween Setup passes secrets here rather than on the command line, which other programs can read.
if (-not $AdminPassword -and $env:BITWEEN_ADMIN_PASSWORD) { $AdminPassword = ConvertTo-SecureString $env:BITWEEN_ADMIN_PASSWORD -AsPlainText -Force }
if (-not $DatabaseAdminPassword -and $env:BITWEEN_DATABASE_ADMIN_PASSWORD) { $DatabaseAdminPassword = ConvertTo-SecureString $env:BITWEEN_DATABASE_ADMIN_PASSWORD -AsPlainText -Force }
if (-not $ConnectionString -and $env:BITWEEN_CONNECTION_STRING) { $ConnectionString = $env:BITWEEN_CONNECTION_STRING }
$ProgressPreference = 'SilentlyContinue'   # Invoke-WebRequest's progress bar makes it many times slower.
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12

$ServiceName = 'Bitween'
$ServiceAccount = 'NT SERVICE\Bitween'
$DatabaseName = 'bitween'
$VirtualHost = 'bitween'
$AdminEmail = 'admin@Bitween.systems'
$StateDir = Join-Path $env:ProgramData 'Bitween\installer'
$StateFile = Join-Path $StateDir 'install.json'
# Where Uninstall-Bitween.ps1 keeps the configuration, with the key the database's secrets need.
$SavedConfig = Join-Path $StateDir 'appsettings.Production.json'
$DatabaseNames = @{ MsSql = 'SQL Server'; PgSql = 'PostgreSQL'; MySql = 'MySQL' }

# Well-known SIDs, so permissions work on Windows in any language.
$Sid = @{ System = '*S-1-5-18'; Administrators = '*S-1-5-32-544' }

$Downloads = @{
    Erlang     = @{ Version = '29.2'; Url = 'https://github.com/erlang/otp/releases/download/OTP-29.2/otp_win64_29.2.exe'
                    Sha256 = '2574683369508d2b8fa2218ae7cd884b4214c115d9ab0b23f5758eeb41009da7' }
    RabbitMQ   = @{ Version = '4.4.2'; Url = 'https://github.com/rabbitmq/rabbitmq-server/releases/download/v4.4.2/rabbitmq-server-4.4.2.exe'
                    Sha256 = '13518925b4277d3e6e0507716a5863f9dc28f47423552bfcc097338a3e75c261' }
    PostgreSql = @{ Version = '18.4'; Url = 'https://get.enterprisedb.com/postgresql/postgresql-18.4-2-windows-x64.exe'
                    Sha256 = '0698d1a6083da490e5a57149257f5d9220d8c34109ed11b38aa592d320bf5385' }
}
# The ASP.NET Core runtime follows Microsoft's latest 10.0 patch, with the hash Microsoft publishes.
$DotnetReleases = 'https://dotnetcli.blob.core.windows.net/dotnet/release-metadata/10.0/releases.json'

#region Helpers

# For Bitween Setup: one JSON record per line, straight to the output so the install log doesn't
# repeat them.
function Send-Record([hashtable]$Record) {
    if (-not $ForSetupApp) { return }
    [Console]::Out.WriteLine('##' + (ConvertTo-Json $Record -Compress -Depth 5))
    [Console]::Out.Flush()
}

function Write-Step([string]$Id, [string]$Text) {
    Write-Host ''; Write-Host "== $Text" -ForegroundColor Cyan
    Send-Record @{ kind = 'step'; id = $Id; text = $Text }
}
function Write-Done([string]$Text) { Write-Host "   $Text" -ForegroundColor Green; Send-Record @{ kind = 'done'; text = $Text } }
function Write-Note([string]$Text) { Write-Host "   $Text"; Send-Record @{ kind = 'note'; text = $Text } }

function Stop-Install([string]$Text) {
    Write-Host ''
    Write-Host "Bitween was not installed: $Text" -ForegroundColor Red
    Send-Record @{ kind = 'fail'; text = $Text }
    $script:Stopped = $Text
    throw $Text
}

# A random secret of letters, digits, '-' and '_': 64 characters, so every byte maps evenly, and
# none that need escaping in a connection string or URL. It never starts with '-', which the
# RabbitMQ and database tools would take for an option.
function New-Secret([int]$Length = 32) {
    $alphabet = [char[]]'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_'
    $bytes = New-Object byte[] $Length
    $rng = [Security.Cryptography.RandomNumberGenerator]::Create()
    try {
        do {
            $rng.GetBytes($bytes)
            $secret = -join ($bytes | ForEach-Object { $alphabet[$_ % 64] })
        } while ($secret[0] -eq '-' -or $secret[0] -eq '_')
    }
    finally { $rng.Dispose() }
    $secret
}

function ConvertTo-PlainText([SecureString]$Value) {
    $ptr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($Value)
    try { [Runtime.InteropServices.Marshal]::PtrToStringBSTR($ptr) } finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($ptr) }
}

# Runs a program and returns its exit code and output. Windows PowerShell turns a program's error
# output into errors, which would stop the script on a warning.
function Invoke-Native([string]$File, [string[]]$Arguments) {
    $previous = $ErrorActionPreference
    $ErrorActionPreference = 'Continue'
    try { $output = & $File @Arguments 2>&1 | ForEach-Object { "$_" } }
    finally { $ErrorActionPreference = $previous }
    [pscustomobject]@{ ExitCode = $LASTEXITCODE; Output = ($output -join "`n") }
}

function Assert-Native($Result, [string]$What) {
    if ($Result.ExitCode -ne 0) { Stop-Install "$What failed (exit code $($Result.ExitCode)):`n$($Result.Output)" }
}

function Get-Download([string]$Url, [string]$Hash, [string]$Algorithm = 'SHA256') {
    $folder = Join-Path $env:TEMP 'bitween-installer'
    New-Item -ItemType Directory $folder -Force | Out-Null
    $file = Join-Path $folder ([IO.Path]::GetFileName(([Uri]$Url).AbsolutePath))
    if (-not (Test-Path $file) -or (Get-FileHash $file -Algorithm $Algorithm).Hash -ne $Hash.ToUpperInvariant()) {
        Write-Note "Downloading $Url"
        try { Invoke-WebRequest $Url -OutFile $file -UseBasicParsing }
        catch { Stop-Install "couldn't download $Url. This server needs internet access while installing. $($_.Exception.Message)" }
    }
    $actual = (Get-FileHash $file -Algorithm $Algorithm).Hash
    if ($actual -ne $Hash.ToUpperInvariant()) {
        Remove-Item $file -Force
        Stop-Install "the download from $Url isn't the file expected ($Algorithm $actual). Nothing from it was run."
    }
    $file
}

function Install-Program([string]$File, [string[]]$Arguments, [string]$Name) {
    Write-Note "Installing $Name"
    # Not -Wait: it also waits for every program the installer leaves running, and RabbitMQ's leaves
    # one, epmd, that never closes.
    $process = Start-Process $File -ArgumentList $Arguments -PassThru
    [void]$process.Handle   # Without it, the exit code is lost when the installer closes.
    if (-not $process.WaitForExit(30 * 60 * 1000)) {
        Stop-Install "the $Name installer was still running after 30 minutes. Close it in Task Manager and try again."
    }
    # 3010: installed, and a restart finishes it. Everything Bitween needs works before that.
    if ($process.ExitCode -ne 0 -and $process.ExitCode -ne 3010) {
        Stop-Install "the $Name installer failed with exit code $($process.ExitCode)."
    }
    if ($process.ExitCode -eq 3010) { Write-Note "$Name asks for a restart of this server; Bitween doesn't need one to start." }
}

function ConvertTo-Sid([string]$Identity) {
    if ($Identity.StartsWith('*')) { return $Identity.Substring(1) }
    (New-Object Security.Principal.NTAccount $Identity).Translate([Security.Principal.SecurityIdentifier]).Value
}

# Only SYSTEM, Administrators and $Grants, on $Path and everything in it. A folder someone else
# created first could keep other entries, and its owner can always change its permissions back:
# both are taken away, and if ownership can't be, the install stops.
function Set-Access([string]$Path, [string[]]$Grants) {
    Invoke-Native 'icacls.exe' @($Path, '/setowner', $Sid.Administrators, '/T', '/C', '/Q') | Out-Null
    Assert-Native (Invoke-Native 'icacls.exe' (@($Path, '/inheritance:r', '/grant:r') + $Grants)) "Setting permissions on $Path"
    # /grant:r replaces only the entries of the accounts it names.
    $allowed = @($Grants | ForEach-Object { ConvertTo-Sid ($_ -replace ':[^:]*$', '') })
    $acl = Get-Acl -LiteralPath $Path
    foreach ($rule in @($acl.Access)) {
        if ($allowed -notcontains $rule.IdentityReference.Translate([Security.Principal.SecurityIdentifier]).Value) {
            [void]$acl.RemoveAccessRuleSpecific($rule)
        }
    }
    Set-Acl -LiteralPath $Path $acl
    if (Test-Path -LiteralPath $Path -PathType Container) {
        foreach ($child in Get-ChildItem -LiteralPath $Path -Force) {
            Assert-Native (Invoke-Native 'icacls.exe' @($child.FullName, '/reset', '/T', '/C', '/Q')) "Setting permissions on $($child.FullName)"
        }
    }
    $trusted = 'S-1-5-18', 'S-1-5-32-544', ([Security.Principal.WindowsIdentity]::GetCurrent().User.Value)
    $foreign = @(Get-Item -LiteralPath $Path -Force) + @(Get-ChildItem -LiteralPath $Path -Recurse -Force -ErrorAction SilentlyContinue) |
        Where-Object { $trusted -notcontains (Get-Acl -LiteralPath $_.FullName).GetOwner([Security.Principal.SecurityIdentifier]).Value } |
        Select-Object -First 1
    if ($foreign) { Stop-Install "$($foreign.FullName) belongs to another account, which could open it up again. Delete $Path and try again." }
}

function Get-ConfigValue($Config, [string]$Path) {
    $node = $Config
    foreach ($part in $Path.Split(':')) {
        if ($null -eq $node) { return $null }
        $property = $node.PSObject.Properties[$part]
        if (-not $property) { return $null }
        $node = $property.Value
    }
    $node
}

# The framework's parser, not a split on ';': a quoted value, such as a password Setup quoted because
# it holds a ';', comes back whole.
function ConvertFrom-ConnectionString([string]$Value) {
    $builder = New-Object System.Data.Common.DbConnectionStringBuilder
    # Through the method: the builder is a dictionary, so PowerShell takes "$builder.ConnectionString ="
    # as adding an entry of that name, and every part then reads as empty.
    $builder.set_ConnectionString($Value)
    $parts = @{}
    foreach ($key in $builder.Keys) { $parts[$key.ToLowerInvariant()] = [string]$builder[$key] }
    $parts
}

# Whether $Child is $Parent or a folder inside it.
function Test-Inside([string]$Child, [string]$Parent) {
    if (-not $Child -or -not $Parent) { return $false }
    $c = [IO.Path]::GetFullPath($Child).TrimEnd('\') + '\'
    $p = [IO.Path]::GetFullPath($Parent).TrimEnd('\') + '\'
    $c.StartsWith($p, [StringComparison]::OrdinalIgnoreCase)
}

function Get-ServicePath([string]$Name) {
    $service = Get-CimInstance Win32_Service -Filter "Name='$Name'"
    if ($service) { $service.PathName } else { $null }
}

function Wait-ServiceRunning([string]$Name, [int]$Seconds = 120) {
    $deadline = (Get-Date).AddSeconds($Seconds)
    while ((Get-Date) -lt $deadline) {
        $service = Get-Service $Name -ErrorAction SilentlyContinue
        if ($service -and $service.Status -eq 'Running') { return }
        Start-Sleep 3
    }
    Stop-Install "the $Name service didn't start within $Seconds seconds."
}

function Test-PortFree([int]$Number) {
    -not (Get-NetTCPConnection -LocalPort $Number -State Listen -ErrorAction SilentlyContinue)
}

#endregion

#region What the server has

function Find-SqlServer {
    $services = @(Get-Service -ErrorAction SilentlyContinue | Where-Object { $_.Name -eq 'MSSQLSERVER' -or $_.Name -like 'MSSQL$*' })
    foreach ($service in $services) {
        $instance = if ($service.Name -eq 'MSSQLSERVER') { 'localhost' } else { 'localhost\' + $service.Name.Substring(6) }
        return [pscustomobject]@{ Service = $service.Name; Server = $instance }
    }
    $null
}

function Find-PostgreSql {
    foreach ($service in @(Get-Service -ErrorAction SilentlyContinue | Where-Object { $_.Name -like 'postgresql*' })) {
        $path = Get-ServicePath $service.Name
        if ($path -notmatch '^"?(.+?\\bin)\\pg_ctl\.exe') { continue }
        $bin = $matches[1]
        $port = 5432
        if ($path -match '-D\s+"([^"]+)"') {
            $conf = Join-Path $matches[1] 'postgresql.conf'
            if (Test-Path $conf) {
                $line = Select-String -Path $conf -Pattern '^\s*port\s*=\s*(\d+)' | Select-Object -First 1
                if ($line) { $port = [int]$line.Matches[0].Groups[1].Value }
            }
        }
        return [pscustomobject]@{ Service = $service.Name; Bin = $bin; Port = $port }
    }
    $null
}

function Find-MySql {
    foreach ($service in @(Get-Service -ErrorAction SilentlyContinue | Where-Object { $_.Name -like 'MySQL*' })) {
        $path = Get-ServicePath $service.Name
        if ($path -notmatch '^"?(.+?\\bin)\\mysqld\.exe') { continue }
        $bin = $matches[1]
        $port = 3306
        if ($path -match '--defaults-file="([^"]+)"' -and (Test-Path $matches[1])) {
            $line = Select-String -Path $matches[1] -Pattern '^\s*port\s*=\s*(\d+)' | Select-Object -First 1
            if ($line) { $port = [int]$line.Matches[0].Groups[1].Value }
        }
        return [pscustomobject]@{ Service = $service.Name; Bin = $bin; Port = $port }
    }
    $null
}

function Test-AspNetCore10 {
    $shared = Join-Path $env:ProgramFiles 'dotnet\shared\Microsoft.AspNetCore.App'
    [bool](Get-ChildItem $shared -Directory -ErrorAction SilentlyContinue | Where-Object { $_.Name -like '10.*' })
}

function Find-RabbitMqTools {
    $sbin = Get-ChildItem (Join-Path $env:ProgramFiles 'RabbitMQ Server') -Directory -Filter 'rabbitmq_server-*' -ErrorAction SilentlyContinue |
        Sort-Object Name -Descending | Select-Object -First 1
    if ($sbin) { Join-Path $sbin.FullName 'sbin' } else { $null }
}

function Find-ErlangHome {
    $configured = [Environment]::GetEnvironmentVariable('ERLANG_HOME', 'Machine')
    if ($configured -and (Test-Path (Join-Path $configured 'bin\erl.exe'))) { return $configured }
    $default = Join-Path $env:ProgramFiles 'Erlang OTP'
    if (Test-Path (Join-Path $default 'bin\erl.exe')) { return $default }
    $null
}

function Get-SqlServerVersion([string]$Service) {
    $instance = if ($Service -eq 'MSSQLSERVER') { 'MSSQLSERVER' } else { $Service.Substring(6) }
    $names = Get-ItemProperty 'HKLM:\SOFTWARE\Microsoft\Microsoft SQL Server\Instance Names\SQL' -ErrorAction SilentlyContinue
    if (-not $names -or -not $names.$instance) { return $null }
    $setup = Get-ItemProperty "HKLM:\SOFTWARE\Microsoft\Microsoft SQL Server\$($names.$instance)\Setup" -ErrorAction SilentlyContinue
    if (-not $setup) { return $null }
    $years = @{ 13 = '2016'; 14 = '2017'; 15 = '2019'; 16 = '2022'; 17 = '2025' }
    $major = [int]($setup.Version.Split('.')[0])
    if ($years.ContainsKey($major)) { "SQL Server $($years[$major]) $($setup.Edition)" } else { "SQL Server $($setup.Version)" }
}

function Test-Reachable([string]$Url) {
    try { Invoke-WebRequest $Url -Method Head -UseBasicParsing -TimeoutSec 8 | Out-Null; $true }
    catch { [bool]$_.Exception.Response }   # Any answer means the server got through.
}

# What -Check reports: what this server has, and what an install would do with it.
function Get-ServerReport {
    $os = Get-CimInstance Win32_OperatingSystem
    $principal = New-Object Security.Principal.WindowsPrincipal([Security.Principal.WindowsIdentity]::GetCurrent())
    $firstFree = 8080
    while (-not (Test-PortFree $firstFree)) { $firstFree++ }
    $portOwner = $null
    if ($firstFree -ne 8080) {
        $listener = Get-NetTCPConnection -LocalPort 8080 -State Listen -ErrorAction SilentlyContinue | Select-Object -First 1
        if ($listener) { $portOwner = (Get-Process -Id $listener.OwningProcess -ErrorAction SilentlyContinue).ProcessName }
    }
    $sbin = Find-RabbitMqTools
    $sql = Find-SqlServer
    $pg = Find-PostgreSql
    $mysql = Find-MySql
    $drive = Get-PSDrive ($DataDir.Substring(0, 1)) -ErrorAction SilentlyContinue

    $installed = $null
    $path = Get-ServicePath $ServiceName
    if ($path) {
        $dir = Split-Path ($path.Trim('"')) -Parent
        $configFile = Join-Path $dir 'appsettings.Production.json'
        $config = if (Test-Path $configFile) { Get-Content $configFile -Raw | ConvertFrom-Json } else { $null }
        $urls = Get-ConfigValue $config 'Urls'
        $installed = [ordered]@{
            installDir   = $dir
            version      = (Get-Item (Join-Path $dir 'SW.Bitween.Web.exe') -ErrorAction SilentlyContinue).VersionInfo.ProductVersion
            hasConfig    = [bool]$config
            dataDir      = Get-ConfigValue $config 'CloudFiles:RootPath'
            databaseType = Get-ConfigValue $config 'Bitween:DatabaseType'
            url          = if ($urls) { $urls.Split(';')[0] } else { $null }
        }
    }

    [ordered]@{
        isAdmin     = $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
        windows     = $os.Caption
        build       = [int]$os.BuildNumber
        supported   = [Environment]::Is64BitOperatingSystem -and [int]$os.BuildNumber -ge 17763
        internet    = (Test-Reachable 'https://github.com') -and (Test-Reachable 'https://dotnetcli.blob.core.windows.net')
        aspNetCore  = Test-AspNetCore10
        rabbitMq    = if (Get-Service RabbitMQ -ErrorAction SilentlyContinue) { [ordered]@{ version = if ($sbin) { (Split-Path (Split-Path $sbin -Parent) -Leaf) -replace '^rabbitmq_server-', '' } else { $null } } } else { $null }
        sqlServer   = if ($sql) { [ordered]@{ server = $sql.Server; name = Get-SqlServerVersion $sql.Service } } else { $null }
        postgreSql  = if ($pg) { [ordered]@{ port = $pg.Port; version = Split-Path (Split-Path $pg.Bin -Parent) -Leaf } } else { $null }
        mySql       = if ($mysql) { [ordered]@{ port = $mysql.Port } } else { $null }
        port        = $firstFree
        portOwner   = $portOwner
        dataDir     = $DataDir
        freeGb      = if ($drive) { [math]::Round($drive.Free / 1GB, 1) } else { $null }
        installed   = $installed
        savedConfig = Test-Path $SavedConfig
        downloads   = [ordered]@{ postgreSql = $Downloads.PostgreSql.Version; rabbitMq = $Downloads.RabbitMQ.Version; erlang = $Downloads.Erlang.Version }
    }
}

#endregion

#region Steps

function Assert-CanInstall {
    $principal = New-Object Security.Principal.WindowsPrincipal([Security.Principal.WindowsIdentity]::GetCurrent())
    if (-not $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
        Stop-Install 'run PowerShell as an administrator (right-click, Run as administrator) and try again.'
    }
    if (-not [Environment]::Is64BitOperatingSystem) { Stop-Install 'Bitween needs 64-bit Windows.' }
    if ([Environment]::OSVersion.Version.Build -lt 17763) { Stop-Install 'Bitween needs Windows Server 2019 or Windows 10 1809, or newer.' }
}

function Get-PackageFolder([string]$Path) {
    if (-not (Test-Path $Path)) { Stop-Install "there is no Bitween package at $Path. Give its folder or .zip with -Package." }
    if ((Get-Item $Path).PSIsContainer) { $folder = $Path }
    else {
        $folder = Join-Path $env:TEMP ('bitween-package-' + [Guid]::NewGuid().ToString('N'))
        Expand-Archive $Path -DestinationPath $folder
    }
    $exe = Get-ChildItem $folder -Recurse -Filter 'SW.Bitween.Web.exe' | Select-Object -First 1
    if (-not $exe) { Stop-Install "$Path holds no SW.Bitween.Web.exe: it isn't a Bitween package for Windows." }
    $exe.DirectoryName
}

function Install-AspNetCore {
    if (Test-AspNetCore10) { Write-Done 'ASP.NET Core 10 runtime is installed.'; return }
    $releases = Invoke-RestMethod $DotnetReleases -UseBasicParsing
    $release = $releases.releases | Where-Object { $_.'release-version' -eq $releases.'latest-release' } | Select-Object -First 1
    $file = $release.'aspnetcore-runtime'.files | Where-Object { $_.name -eq 'dotnet-hosting-win.exe' } | Select-Object -First 1
    if (-not $file) { Stop-Install "couldn't find the ASP.NET Core $($releases.'latest-release') hosting bundle in Microsoft's release list." }
    $installer = Get-Download $file.url $file.hash 'SHA512'
    # Bitween is a service of its own: without the module for IIS, the websites on this server aren't touched.
    Install-Program $installer @('/install', '/quiet', '/norestart', 'OPT_NO_ANCM=1') "ASP.NET Core $($releases.'latest-release')"
    if (-not (Test-AspNetCore10)) { Stop-Install 'the ASP.NET Core 10 runtime still isn''t there after installing it.' }
    Write-Done "ASP.NET Core $($releases.'latest-release') installed."
}

function Install-RabbitMq {
    if (-not (Get-Service RabbitMQ -ErrorAction SilentlyContinue)) {
        if (-not (Find-ErlangHome)) {
            $erlang = Get-Download $Downloads.Erlang.Url $Downloads.Erlang.Sha256
            Install-Program $erlang @('/S') "Erlang $($Downloads.Erlang.Version)"
        }
        $rabbit = Get-Download $Downloads.RabbitMQ.Url $Downloads.RabbitMQ.Sha256
        Install-Program $rabbit @('/S') "RabbitMQ $($Downloads.RabbitMQ.Version)"
    }
    else { Write-Done 'RabbitMQ is installed.' }

    $erlangHome = Find-ErlangHome
    if (-not $erlangHome) { Stop-Install 'RabbitMQ is installed but Erlang, which it runs on, can''t be found.' }
    # The RabbitMQ tools look for it here; a window opened before Erlang was installed doesn't have it.
    [Environment]::SetEnvironmentVariable('ERLANG_HOME', $erlangHome, 'Machine')
    $env:ERLANG_HOME = $erlangHome
    Wait-ServiceRunning 'RabbitMQ'

    $sbin = Find-RabbitMqTools
    if (-not $sbin) { Stop-Install "RabbitMQ's tools aren't in $env:ProgramFiles\RabbitMQ Server." }
    $ctl = Join-Path $sbin 'rabbitmqctl.bat'

    # The service runs as SYSTEM, with its Erlang cookie in SYSTEM's profile. The tools, running as
    # this user, need the same cookie to reach it.
    $cookie = Join-Path $env:windir 'System32\config\systemprofile\.erlang.cookie'
    $deadline = (Get-Date).AddMinutes(1)
    while (-not (Test-Path $cookie)) {
        if ((Get-Date) -gt $deadline) { Stop-Install "RabbitMQ is running but its Erlang cookie isn't at $cookie." }
        Start-Sleep 2
    }
    Copy-Item $cookie (Join-Path $env:USERPROFILE '.erlang.cookie') -Force

    $deadline = (Get-Date).AddMinutes(3)
    while ((Invoke-Native $ctl @('status')).ExitCode -ne 0) {
        if ((Get-Date) -gt $deadline) { Stop-Install 'RabbitMQ is running but doesn''t answer its own tools.' }
        Start-Sleep 5
    }

    Assert-Native (Invoke-Native (Join-Path $sbin 'rabbitmq-plugins.bat') @('enable', 'rabbitmq_management')) 'Enabling RabbitMQ management'
    $vhosts = Invoke-Native $ctl @('list_vhosts', '--quiet', '--no-table-headers')
    if (-not ($vhosts.Output -split "`n" | Where-Object { $_.Trim() -eq $VirtualHost })) {
        Assert-Native (Invoke-Native $ctl @('add_vhost', $VirtualHost)) 'Creating the RabbitMQ virtual host'
    }
    $users = Invoke-Native $ctl @('list_users', '--quiet', '--no-table-headers')
    if ($users.Output -split "`n" | Where-Object { $_ -match '^bitween\s' }) {
        Assert-Native (Invoke-Native $ctl @('change_password', 'bitween', $script:RabbitPassword)) 'Setting the RabbitMQ password'
    }
    else {
        Assert-Native (Invoke-Native $ctl @('add_user', 'bitween', $script:RabbitPassword)) 'Creating the RabbitMQ user'
    }
    Assert-Native (Invoke-Native $ctl @('set_permissions', '-p', $VirtualHost, 'bitween', '.*', '.*', '.*')) 'Granting the RabbitMQ user its virtual host'
    Assert-Native (Invoke-Native $ctl @('set_user_tags', 'bitween', 'management')) 'Tagging the RabbitMQ user'
    Write-Done "RabbitMQ is ready: user 'bitween', virtual host '$VirtualHost'."
}

function Read-AdminPassword([string]$Who) {
    if (-not $DatabaseAdminPassword) {
        # Kept, so it is asked for once: the check before the installation and the database step both need it.
        $script:DatabaseAdminPassword = Read-Host "Password of $Who, to create Bitween's database and user" -AsSecureString
    }
    ConvertTo-PlainText $DatabaseAdminPassword
}

# Runs a query that returns one value. Returns it, or why the database couldn't be opened.
function Test-SqlServer([string]$Connection, [string]$Query) {
    try { $sql = New-Object System.Data.SqlClient.SqlConnection $Connection }
    catch { return $null }   # An option only Bitween's newer client knows: Bitween tries it itself.
    try {
        $sql.Open()
        $command = $sql.CreateCommand(); $command.CommandText = $Query
        [pscustomobject]@{ Value = $command.ExecuteScalar(); Error = $null }
    }
    catch {
        $reason = $_.Exception
        while ($reason.InnerException -and $reason -isnot [System.Data.SqlClient.SqlException]) { $reason = $reason.InnerException }
        # A certificate Windows doesn't trust, or one made for another server name.
        $text = if ($reason.Number -in -2146893019, -2146893022) {
            "its certificate isn't one this server trusts. If it's self-signed and on a network you trust, tick 'This server uses a self-signed certificate' (TrustServerCertificate=True)."
        }
        else { $reason.Message }
        [pscustomobject]@{ Value = $null; Error = $text }
    }
    finally { $sql.Dispose() }
}

# Why the chosen database can't be used, or $null. Asked first, so a wrong password or a missing right
# shows before anything is installed instead of at the end.
function Get-DatabaseProblem {
    if ($Database -eq 'ConnectionString') {
        if (-not $ConnectionString -or -not $DatabaseType) { return '-Database ConnectionString needs -ConnectionString and -DatabaseType.' }
        if ($DatabaseType -eq 'MsSql') {
            # Bitween's client encrypts, and so checks the certificate, unless told not to; this one only when told to.
            $encrypted = if ((ConvertFrom-ConnectionString $ConnectionString)['encrypt']) { $ConnectionString } else { "$ConnectionString;Encrypt=True" }
            $result = Test-SqlServer $encrypted "SELECT HAS_PERMS_BY_NAME(DB_NAME(), 'DATABASE', 'CREATE TABLE')"
            if ($result -and $result.Error) { return "couldn't open the database: $($result.Error)" }
            if ($result -and $result.Value -ne 1) { return "the database opens, but this login can't create tables in it. Add it to the database's db_owner role." }
            return $null
        }
        # PostgreSQL and MySQL have no client on this server yet: whether the server answers.
        $parts = ConvertFrom-ConnectionString $ConnectionString
        $server = if ($parts['host']) { $parts['host'] } else { $parts['server'] }
        $number = if ($parts['port']) { [int]$parts['port'] } elseif ($DatabaseType -eq 'PgSql') { 5432 } else { 3306 }
        if (-not $server -or $server -match '[,/]') { return $null }
        $client = New-Object Net.Sockets.TcpClient
        try { if (-not $client.ConnectAsync($server, $number).Wait(10000)) { throw 'No answer.' } }
        catch { return "nothing answers at ${server}:$number. Check the server's name and port, and that its firewall lets this server in." }
        finally { $client.Dispose() }
        return $null
    }
    $found = if ($Database -in 'Auto', 'SqlServer') { Find-SqlServer } else { $null }
    if ($found) {
        $result = Test-SqlServer "Server=$($found.Server);Database=master;Integrated Security=True" "SELECT ISNULL(IS_SRVROLEMEMBER('sysadmin'), 0)"
        if ($result.Error) { return "couldn't sign in to SQL Server ($($found.Server)) as $env:USERNAME. $($result.Error)" }
        if ($result.Value -ne 1) {
            return "the Windows user $env:USERNAME isn't a SQL Server administrator (sysadmin), so it can't create Bitween's database. Run Setup as one, or use an empty database and a login made for Bitween (Use a database on another server, or -Database ConnectionString)."
        }
        return $null
    }
    $found = if ($Database -in 'Auto', 'PostgreSql') { Find-PostgreSql } else { $null }
    if ($found) {
        $env:PGPASSWORD = Read-AdminPassword "PostgreSQL's 'postgres' user"
        try { $result = Invoke-Native (Join-Path $found.Bin 'psql.exe') @('-h', 'localhost', '-p', "$($found.Port)", '-U', 'postgres', '-d', 'postgres', '-tAc', 'SELECT 1') }
        finally { Remove-Item Env:PGPASSWORD -ErrorAction SilentlyContinue }
        if ($result.ExitCode -ne 0) { return "couldn't sign in to PostgreSQL as 'postgres'. $($result.Output)" }
        return $null
    }
    $found = if ($Database -in 'Auto', 'MySql') { Find-MySql } else { $null }
    if ($found) {
        $env:MYSQL_PWD = Read-AdminPassword "MySQL's 'root' user"
        try { $result = Invoke-Native (Join-Path $found.Bin 'mysql.exe') @('--host=127.0.0.1', "--port=$($found.Port)", '--user=root', '--execute=SELECT 1') }
        finally { Remove-Item Env:MYSQL_PWD -ErrorAction SilentlyContinue }
        if ($result.ExitCode -ne 0) { return "couldn't sign in to MySQL as 'root'. $($result.Output)" }
    }
    $null
}

# Returns the database type and connection string, and whether the database was there already.
# Get-DatabaseProblem has checked that this user can do it.
function Initialize-SqlServer($Found) {
    $admin = New-Object System.Data.SqlClient.SqlConnection "Server=$($Found.Server);Database=master;Integrated Security=True"
    $admin.Open()
    try {
        $query = {
            param([string]$Sql)
            $command = $admin.CreateCommand(); $command.CommandText = $Sql; $command.ExecuteScalar()
        }
        $existed = (& $query "SELECT CASE WHEN DB_ID('$DatabaseName') IS NULL THEN 0 ELSE 1 END") -eq 1
        if (-not $existed) { & $query "CREATE DATABASE [$DatabaseName]" | Out-Null }
        # The service signs in as its own Windows account: no password to keep, and it works with
        # SQL Server logins turned off.
        & $query "IF SUSER_ID(N'$ServiceAccount') IS NULL CREATE LOGIN [$ServiceAccount] FROM WINDOWS" | Out-Null
        & $query "USE [$DatabaseName]; IF USER_ID(N'$ServiceAccount') IS NULL CREATE USER [$ServiceAccount] FOR LOGIN [$ServiceAccount]; ALTER ROLE db_owner ADD MEMBER [$ServiceAccount];" | Out-Null
    }
    finally { $admin.Dispose() }
    [pscustomobject]@{ Type = 'MsSql'; Existed = $existed
        ConnectionString = "Server=$($Found.Server);Database=$DatabaseName;Integrated Security=True;TrustServerCertificate=True" }
}

function Initialize-PostgreSql($Found, [string]$SuperPassword) {
    $psql = Join-Path $Found.Bin 'psql.exe'
    $env:PGPASSWORD = $SuperPassword
    try {
        $sql = {
            param([string]$Statement, [string]$Db = 'postgres')
            $result = Invoke-Native $psql @('-h', 'localhost', '-p', "$($Found.Port)", '-U', 'postgres', '-d', $Db, '-v', 'ON_ERROR_STOP=1', '-tAc', $Statement)
            Assert-Native $result 'PostgreSQL'
            $result.Output.Trim()
        }
        $password = $script:DatabasePassword
        if (& $sql "SELECT 1 FROM pg_roles WHERE rolname = 'bitween'") { & $sql "ALTER ROLE bitween LOGIN PASSWORD '$password'" | Out-Null }
        else { & $sql "CREATE ROLE bitween LOGIN PASSWORD '$password'" | Out-Null }
        $existed = [bool](& $sql "SELECT 1 FROM pg_database WHERE datname = '$DatabaseName'")
        if (-not $existed) { & $sql "CREATE DATABASE $DatabaseName OWNER bitween" | Out-Null }
    }
    finally { Remove-Item Env:PGPASSWORD -ErrorAction SilentlyContinue }
    [pscustomobject]@{ Type = 'PgSql'; Existed = $existed
        ConnectionString = "Host=localhost;Port=$($Found.Port);Database=$DatabaseName;Username=bitween;Password=$password" }
}

function Initialize-MySql($Found, [string]$RootPassword) {
    $mysql = Join-Path $Found.Bin 'mysql.exe'
    $env:MYSQL_PWD = $RootPassword
    try {
        $sql = {
            param([string]$Statement)
            $result = Invoke-Native $mysql @('--host=127.0.0.1', "--port=$($Found.Port)", '--user=root', '--batch', '--skip-column-names', "--execute=$Statement")
            Assert-Native $result 'MySQL'
            $result.Output.Trim()
        }
        $password = $script:DatabasePassword
        $existed = [bool](& $sql "SHOW DATABASES LIKE '$DatabaseName'")
        # Both, because a TCP connection from this server can arrive as either.
        $statements = "CREATE DATABASE IF NOT EXISTS ``$DatabaseName``;"
        foreach ($hostName in 'localhost', '127.0.0.1') {
            $statements += " CREATE USER IF NOT EXISTS 'bitween'@'$hostName' IDENTIFIED BY '$password';" +
                " ALTER USER 'bitween'@'$hostName' IDENTIFIED BY '$password';" +
                " GRANT ALL PRIVILEGES ON ``$DatabaseName``.* TO 'bitween'@'$hostName';"
        }
        & $sql $statements | Out-Null
    }
    finally { Remove-Item Env:MYSQL_PWD -ErrorAction SilentlyContinue }
    [pscustomobject]@{ Type = 'MySql'; Existed = $existed
        ConnectionString = "Server=localhost;Port=$($Found.Port);Database=$DatabaseName;User=bitween;Password=$password" }
}

function Install-PostgreSql {
    $port = 5432
    while (-not (Test-PortFree $port)) { $port++ }
    $superPassword = New-Secret 24
    $installer = Get-Download $Downloads.PostgreSql.Url $Downloads.PostgreSql.Sha256
    Install-Program $installer @('--mode', 'unattended', '--unattendedmodeui', 'none', '--superpassword', $superPassword,
        '--serverport', "$port", '--disable-components', 'pgAdmin,stackbuilder') "PostgreSQL $($Downloads.PostgreSql.Version)"

    # Kept where only administrators can read it: nothing else would ever tell them.
    $file = Join-Path $StateDir 'postgres-superuser.txt'
    Set-Content $file "PostgreSQL superuser 'postgres', port $port, password: $superPassword"
    Set-Access $file @("$($Sid.System):F", "$($Sid.Administrators):F")
    $script:Notes += "PostgreSQL's superuser password is in $file."

    $found = Find-PostgreSql
    if (-not $found) { Stop-Install 'PostgreSQL installed, but its service can''t be found.' }
    Wait-ServiceRunning $found.Service
    Initialize-PostgreSql $found $superPassword
}

function Initialize-Database {
    switch ($Database) {
        'ConnectionString' {
            return [pscustomobject]@{ Type = $DatabaseType; ConnectionString = $ConnectionString; Existed = $true }
        }
        'SqlServer' {
            $found = Find-SqlServer
            if (-not $found) { Stop-Install 'there is no SQL Server on this server.' }
            return Initialize-SqlServer $found
        }
        'PostgreSql' {
            $found = Find-PostgreSql
            if (-not $found) { Stop-Install 'there is no PostgreSQL on this server.' }
            return Initialize-PostgreSql $found (Read-AdminPassword "PostgreSQL's 'postgres' user")
        }
        'MySql' {
            $found = Find-MySql
            if (-not $found) { Stop-Install 'there is no MySQL on this server.' }
            return Initialize-MySql $found (Read-AdminPassword "MySQL's 'root' user")
        }
        'InstallPostgreSql' { return Install-PostgreSql }
    }

    # Auto: what the server already has, SQL Server first as it needs no password.
    $found = Find-SqlServer
    if ($found) { Write-Note "Using SQL Server ($($found.Server))."; return Initialize-SqlServer $found }
    $found = Find-PostgreSql
    if ($found) { Write-Note "Using PostgreSQL on port $($found.Port)."; return Initialize-PostgreSql $found (Read-AdminPassword "PostgreSQL's 'postgres' user") }
    $found = Find-MySql
    if ($found) { Write-Note "Using MySQL on port $($found.Port)."; return Initialize-MySql $found (Read-AdminPassword "MySQL's 'root' user") }
    Write-Note 'No database on this server: installing PostgreSQL.'
    Install-PostgreSql
}

function Copy-Program([string]$From) {
    New-Item -ItemType Directory $InstallDir -Force | Out-Null
    # Mirrors the package, so files an older version had and this one doesn't go too. The
    # configuration isn't in a package and stays.
    $arguments = @($From, $InstallDir, '/MIR', '/XF', 'appsettings.Production.json', '/NFL', '/NDL', '/NJH', '/NJS', '/NP')
    # A data folder an older install put inside the program folder isn't in the package: /MIR would delete it.
    if ($DataDir -and (Test-Inside $DataDir $InstallDir)) { $arguments += @('/XD', $DataDir) }
    $result = Invoke-Native 'robocopy.exe' $arguments
    if ($result.ExitCode -ge 8) { Stop-Install "copying Bitween into $InstallDir failed:`n$($result.Output)" }
}

function Register-Service {
    $exe = Join-Path $InstallDir 'SW.Bitween.Web.exe'
    if (-not (Get-Service $ServiceName -ErrorAction SilentlyContinue)) {
        Assert-Native (Invoke-Native 'sc.exe' @('create', $ServiceName, 'binPath=', $exe, 'start=', 'delayed-auto', 'obj=', $ServiceAccount)) 'Creating the service'
    }
    # Quoted, so Windows can't take the path up to a space for the program to run.
    Set-ItemProperty "HKLM:\SYSTEM\CurrentControlSet\Services\$ServiceName" ImagePath "`"$exe`""
    Assert-Native (Invoke-Native 'sc.exe' @('description', $ServiceName, 'Bitween integration platform')) 'Describing the service'
    Assert-Native (Invoke-Native 'sc.exe' @('failure', $ServiceName, 'reset=', '86400', 'actions=', 'restart/60000/restart/60000/restart/60000')) 'Setting the service to restart'
    # Restart also when it stops itself with an error, not only when it crashes.
    Assert-Native (Invoke-Native 'sc.exe' @('failureflag', $ServiceName, '1')) 'Setting the service to restart on errors'
    if (-not [Diagnostics.EventLog]::SourceExists($ServiceName)) { New-EventLog -LogName Application -Source $ServiceName }
}

function Write-Config($Db, [int]$ListenPort) {
    $config = [ordered]@{
        Urls              = "http://localhost:$ListenPort"
        ConnectionStrings = [ordered]@{
            BitweenDb = $Db.ConnectionString
            RabbitMQ  = "amqp://bitween:$($script:RabbitPassword)@localhost:5672/$VirtualHost"
        }
        Token             = [ordered]@{ Key = $script:TokenKey; Issuer = 'bitween'; Audience = 'bitween' }
        Bitween           = [ordered]@{
            DatabaseType               = $Db.Type
            StorageProvider            = 'FileSystem'
            InitialAdminPassword       = $script:AdminPasswordText
            SettingsEncryptionKey      = $script:EncryptionKey
            RabbitMqManagementUrl      = 'http://localhost:15672'
            RabbitMqManagementUsername = 'bitween'
            RabbitMqManagementPassword = $script:RabbitPassword
        }
        CloudFiles        = [ordered]@{ RootPath = $DataDir; BucketName = 'bitween' }
    }
    if ($PublicUrl) { $config.Bitween.PublicUrl = $PublicUrl }
    $file = Join-Path $InstallDir 'appsettings.Production.json'
    $config | ConvertTo-Json -Depth 5 | Set-Content $file -Encoding UTF8
    # It holds every password: the service reads it, administrators manage it, nobody else.
    Set-Access $file @("$($Sid.System):F", "$($Sid.Administrators):F", "${ServiceAccount}:R")
}

function Wait-Bitween([string]$BaseUrl, [datetime]$Since) {
    $url = $BaseUrl.TrimEnd('/') + '/health/ready'
    # Bitween's own certificate on this server may not be one Windows trusts: this is only a local
    # readiness check, so any certificate will do, for this script's calls only.
    if ($url.StartsWith('https:')) { [Net.ServicePointManager]::ServerCertificateValidationCallback = { $true } }
    $deadline = (Get-Date).AddMinutes(30)   # A first start on a big database runs long migrations.
    $nextNote = (Get-Date).AddSeconds(30)
    while ((Get-Date) -lt $deadline) {
        try {
            if ((Invoke-WebRequest $url -UseBasicParsing -TimeoutSec 5).StatusCode -eq 200) { return }
        }
        catch { }
        if ((Get-Service $ServiceName).Status -eq 'Stopped') {
            $problems = Get-WinEvent -FilterHashtable @{ LogName = 'Application'; StartTime = $Since; Level = 1, 2 } -ErrorAction SilentlyContinue |
                Where-Object { $_.ProviderName -eq $ServiceName -or ($_.ProviderName -eq '.NET Runtime' -and $_.Message -like 'Bitween:*') } |
                Sort-Object TimeCreated
            if ($problems) {
                # Oldest first: the reason, before the host's own "failed to start" that follows it.
                Stop-Install "Bitween stopped while starting. From the event log:`n$(($problems | Select-Object -First 2 | ForEach-Object Message) -join "`n`n")"
            }
        }
        if ((Get-Date) -gt $nextNote) { Write-Note 'Still starting (a first start sets up the database)...'; $nextNote = (Get-Date).AddSeconds(30) }
        Start-Sleep 3
    }
    Stop-Install "Bitween didn't answer at $url within 30 minutes. Look in the Application event log under the source '$ServiceName'."
}

function Backup-Database($Config) {
    $type = Get-ConfigValue $Config 'Bitween:DatabaseType'
    $parts = ConvertFrom-ConnectionString (Get-ConfigValue $Config 'ConnectionStrings:BitweenDb')
    $folder = Join-Path $StateDir ('backups\' + (Get-Date -Format 'yyyyMMdd-HHmmss'))
    New-Item -ItemType Directory $folder -Force | Out-Null
    Set-Access $folder @("$($Sid.System):(OI)(CI)F", "$($Sid.Administrators):(OI)(CI)F")
    $db = if ($parts['database']) { $parts['database'] } else { $parts['initial catalog'] }

    switch ($type) {
        'MsSql' {
            $builder = New-Object System.Data.SqlClient.SqlConnectionStringBuilder
            $builder['Data Source'] = if ($parts['server']) { $parts['server'] } else { $parts['data source'] }
            $builder['Initial Catalog'] = 'master'
            $user = if ($parts['user id']) { $parts['user id'] } else { $parts['uid'] }
            if ($user) { $builder['User ID'] = $user; $builder['Password'] = $parts['password'] }
            else { $builder['Integrated Security'] = $true }
            # The encryption Bitween connects with, so the backup isn't sent over a weaker connection.
            switch ($parts['encrypt']) {
                { $_ -in 'true', 'yes', 'mandatory' } { $builder['Encrypt'] = $true }
                { $_ -in 'false', 'no', 'optional' } { $builder['Encrypt'] = $false }
                { $_ -eq 'strict' } { Stop-Install "this script's SQL client can't connect with Encrypt=Strict. Back the database up yourself, then run again with -SkipBackup." }
            }
            if ($parts['trustservercertificate']) { $builder['TrustServerCertificate'] = $parts['trustservercertificate'] -in 'true', 'yes' }
            $connection = New-Object System.Data.SqlClient.SqlConnection $builder.ConnectionString
            try {
                $connection.Open()
                $command = $connection.CreateCommand()
                $command.CommandTimeout = 0
                $name = "bitween-$(Split-Path $folder -Leaf).bak"
                $command.CommandText = "BACKUP DATABASE [$db] TO DISK = N'$name' WITH COPY_ONLY, INIT"
                $command.ExecuteNonQuery() | Out-Null
                $command.CommandText = "SELECT CAST(SERVERPROPERTY('InstanceDefaultBackupPath') AS nvarchar(400))"
                $written = Join-Path $command.ExecuteScalar() $name
            }
            finally { $connection.Dispose() }
            if (Test-Path $written) { Move-Item $written $folder; return Join-Path $folder $name }
            return "$written, on the SQL Server"
        }
        'PgSql' {
            $found = Find-PostgreSql
            if (-not $found) { return $null }
            $file = Join-Path $folder 'bitween.dump'
            $env:PGPASSWORD = $parts['password']
            # The SSL mode Bitween connects with, in libpq's words.
            $mode = if ($parts['ssl mode']) { $parts['ssl mode'] } else { $parts['sslmode'] }
            $sslMode = @{ disable = 'disable'; allow = 'allow'; prefer = 'prefer'; require = 'require'; verifyca = 'verify-ca'; verifyfull = 'verify-full' }[([string]$mode).ToLowerInvariant()]
            if ($sslMode) { $env:PGSSLMODE = $sslMode }
            # Windows' trusted certificates, as Bitween uses, when the server's must be checked. libpq
            # takes 'system' only with verify-full: verify-ca gets the same certificates as a file.
            if ($sslMode -eq 'verify-full') { $env:PGSSLROOTCERT = 'system' }
            if ($sslMode -eq 'verify-ca') {
                $roots = Join-Path $folder 'trusted-roots.pem'
                Get-ChildItem Cert:\LocalMachine\Root | ForEach-Object {
                    "-----BEGIN CERTIFICATE-----`n$([Convert]::ToBase64String($_.RawData, 'InsertLineBreaks'))`n-----END CERTIFICATE-----"
                } | Set-Content $roots -Encoding Ascii
                $env:PGSSLROOTCERT = $roots
            }
            try {
                $server = if ($parts['host']) { $parts['host'] } else { $parts['server'] }
                $port = if ($parts['port']) { $parts['port'] } else { '5432' }
                Assert-Native (Invoke-Native (Join-Path $found.Bin 'pg_dump.exe') @('-h', $server, '-p', $port, '-U', $parts['username'], '-d', $db, '-F', 'c', '-f', $file)) 'Backing up PostgreSQL'
            }
            finally {
                Remove-Item Env:PGPASSWORD, Env:PGSSLMODE, Env:PGSSLROOTCERT -ErrorAction SilentlyContinue
                Remove-Item (Join-Path $folder 'trusted-roots.pem') -ErrorAction SilentlyContinue
            }
            return $file
        }
        'MySql' {
            $found = Find-MySql
            if (-not $found) { return $null }
            $file = Join-Path $folder 'bitween.sql'
            $env:MYSQL_PWD = $parts['password']
            try {
                $port = if ($parts['port']) { $parts['port'] } else { '3306' }
                $user = if ($parts['user']) { $parts['user'] } else { $parts['user id'] }
                $arguments = @("--host=$($parts['server'])", "--port=$port", "--user=$user", '--single-transaction', "--result-file=$file")
                # The SSL mode Bitween connects with, in mysqldump's words.
                $mode = foreach ($key in 'sslmode', 'ssl mode', 'ssl-mode') { if ($parts[$key]) { $parts[$key]; break } }
                $sslMode = @{ none = 'DISABLED'; disabled = 'DISABLED'; preferred = 'PREFERRED'; required = 'REQUIRED'; verifyca = 'VERIFY_CA'; verifyfull = 'VERIFY_IDENTITY' }[([string]$mode).ToLowerInvariant()]
                if ($sslMode) { $arguments += "--ssl-mode=$sslMode" }
                Assert-Native (Invoke-Native (Join-Path $found.Bin 'mysqldump.exe') ($arguments + $db)) 'Backing up MySQL'
            }
            finally { Remove-Item Env:MYSQL_PWD -ErrorAction SilentlyContinue }
            return $file
        }
    }
    $null
}

function Save-State([string]$Version, [string]$DatabaseKind, [string]$Status = 'installed') {
    $state = if (Test-Path $StateFile) { Get-Content $StateFile -Raw | ConvertFrom-Json } else { $null }
    $now = (Get-Date).ToUniversalTime().ToString('o')
    [ordered]@{
        # One id for this installation, kept across upgrades.
        installId   = if ($state -and $state.installId) { $state.installId } else { [Guid]::NewGuid().ToString() }
        version     = $Version
        installDir  = $InstallDir
        dataDir     = $DataDir
        database    = $DatabaseKind
        # 'installing' until a fresh install has started Bitween: a run that stopped part way is resumed.
        status      = $Status
        installedOn = if ($state -and $state.installedOn) { $state.installedOn } else { $now }
        updatedOn   = $now
    } | ConvertTo-Json | Set-Content $StateFile -Encoding UTF8
}

#endregion

if ($Check) {
    ConvertTo-Json (Get-ServerReport) -Depth 5 -Compress
    exit 0
}
if ($CheckDatabase) {
    ConvertTo-Json @{ problem = Get-DatabaseProblem } -Compress
    exit 0
}

Assert-CanInstall
New-Item -ItemType Directory $StateDir -Force | Out-Null
Set-Access $StateDir @("$($Sid.System):(OI)(CI)F", "$($Sid.Administrators):(OI)(CI)F")
$logFile = Join-Path $StateDir ("install-$(Get-Date -Format 'yyyyMMdd-HHmmss').log")
Start-Transcript -Path $logFile | Out-Null
$script:Notes = @()
$script:Stopped = $null
$summary = $null
$failed = $false

try {
    $from = Get-PackageFolder $Package
    $version = (Get-Item (Join-Path $from 'SW.Bitween.Web.exe')).VersionInfo.ProductVersion

    # An installed Bitween, by this script or by hand, is upgraded where it is. A fresh install of this
    # script's that stopped before Bitween first answered is carried on instead, configuration or not.
    $installedPath = Get-ServicePath $ServiceName
    $state = if (Test-Path $StateFile) { Get-Content $StateFile -Raw | ConvertFrom-Json } else { $null }
    $resuming = $false
    if ($installedPath) {
        $InstallDir = Split-Path ($installedPath.Trim('"')) -Parent
        $configFile = Join-Path $InstallDir 'appsettings.Production.json'
        if ($state -and $state.status -eq 'installing') { $resuming = $true }
        elseif (-not (Test-Path $configFile)) { Stop-Install "the $ServiceName service exists but $configFile doesn't. Remove the service, or put its configuration back, and try again." }
    }
    if ($installedPath -and -not $resuming) {
        $config = Get-Content $configFile -Raw | ConvertFrom-Json
        $DataDir = Get-ConfigValue $config 'CloudFiles:RootPath'
        $installed = (Get-Item (Join-Path $InstallDir 'SW.Bitween.Web.exe') -ErrorAction SilentlyContinue).VersionInfo.ProductVersion
        Write-Step 'upgrade' "Upgrading Bitween $installed in $InstallDir to $version"

        Install-AspNetCore

        Write-Step 'stop' 'Stopping Bitween'
        Stop-Service $ServiceName
        if (-not $SkipBackup) {
            Write-Step 'backup' 'Backing up the database'
            try {
                $backup = Backup-Database $config
                if (-not $backup) { Stop-Install "this script can't back up a $(Get-ConfigValue $config 'Bitween:DatabaseType') database that isn't on this server. Back it up yourself, then run again with -SkipBackup." }
            }
            catch {
                # Nothing is changed yet: the installed version carries on.
                Start-Service $ServiceName -ErrorAction SilentlyContinue
                throw
            }
            Write-Done "Saved to $backup"
        }

        Write-Step 'files' 'Replacing the program files'
        Copy-Program $from
        Register-Service

        Write-Step 'start' 'Starting Bitween'
        $started = Get-Date
        Start-Service $ServiceName
        $urls = Get-ConfigValue $config 'Urls'
        if (-not $urls) { $urls = 'http://localhost:5000' }   # Kestrel's own default.
        $url = ([Uri]($urls.Split(';')[0].Replace('*', 'localhost').Replace('+', 'localhost').Replace('0.0.0.0', 'localhost'))).GetLeftPart('Authority')
        Wait-Bitween $url $started
        Save-State $version (Get-ConfigValue $config 'Bitween:DatabaseType')
        $summary = @("Bitween $version is running at $url") + $script:Notes
        Send-Record @{ kind = 'result'; url = $url; version = $version; upgraded = $true; notes = $script:Notes }
    }
    else {
        Write-Step 'install' "Installing Bitween $version"
        if ($resuming) {
            Write-Note 'Carrying on with the install that stopped part way.'
            Stop-Service $ServiceName -ErrorAction SilentlyContinue
        }
        # It got as far as writing the configuration: that file, as an administrator may have
        # corrected it, is what Bitween starts with. Its database is set up already.
        $configFile = Join-Path $InstallDir 'appsettings.Production.json'
        $keptConfig = if ($resuming -and (Test-Path $configFile)) { Get-Content $configFile -Raw | ConvertFrom-Json } else { $null }
        if ($keptConfig) {
            Write-Note "Using the configuration in $configFile."
            $keptDataDir = Get-ConfigValue $keptConfig 'CloudFiles:RootPath'
            if ($keptDataDir) { $DataDir = $keptDataDir }
        }

        # Upgrades replace the program folder and uninstalling removes it: data inside it would go too.
        if ((Test-Inside $DataDir $InstallDir) -or (Test-Inside $InstallDir $DataDir)) {
            Stop-Install "the data folder ($DataDir) and the program folder ($InstallDir) overlap. Choose a data folder outside the program folder."
        }
        Save-State $version $Database 'installing'

        # A run that stopped part way left its configuration, and an uninstall kept a copy: their
        # secrets are reused, so what was set up with them still matches. Above all the encryption
        # key, without which a database Bitween used before can't be read.
        $previous = $null
        foreach ($candidate in $configFile, $SavedConfig) {
            if (Test-Path $candidate) {
                $previous = Get-Content $candidate -Raw | ConvertFrom-Json
                if ($candidate -eq $SavedConfig) { Write-Note "Reusing the keys of the earlier installation, kept in $SavedConfig." }
                break
            }
        }
        $script:TokenKey = (Get-ConfigValue $previous 'Token:Key'), (New-Secret 64) | Where-Object { $_ } | Select-Object -First 1
        $script:EncryptionKey = (Get-ConfigValue $previous 'Bitween:SettingsEncryptionKey'), (New-Secret 48) | Where-Object { $_ } | Select-Object -First 1
        if ($SettingsEncryptionKey) { $script:EncryptionKey = ConvertTo-PlainText $SettingsEncryptionKey }
        $script:RabbitPassword = (Get-ConfigValue $previous 'Bitween:RabbitMqManagementPassword'), (New-Secret 32) | Where-Object { $_ } | Select-Object -First 1
        $previousDb = ConvertFrom-ConnectionString ([string](Get-ConfigValue $previous 'ConnectionStrings:BitweenDb'))
        $script:DatabasePassword = $previousDb['password'], (New-Secret 32) | Where-Object { $_ } | Select-Object -First 1
        $script:AdminPasswordText = (Get-ConfigValue $previous 'Bitween:InitialAdminPassword'), ((New-Secret 16) + '!a7Q') | Where-Object { $_ } | Select-Object -First 1
        if ($AdminPassword) { $script:AdminPasswordText = ConvertTo-PlainText $AdminPassword }

        # Carrying on: the port its configuration has.
        $previousUrls = if ($keptConfig) { [string](Get-ConfigValue $keptConfig 'Urls') } else { '' }
        if ($previousUrls) {
            $Port = ([Uri]($previousUrls.Split(';')[0].Replace('*', 'localhost').Replace('+', 'localhost').Replace('0.0.0.0', 'localhost'))).Port
        }
        elseif (-not $PSBoundParameters.ContainsKey('Port')) { while (-not (Test-PortFree $Port)) { $Port++ } }
        elseif (-not (Test-PortFree $Port)) { Stop-Install "port $Port is in use. Choose another with -Port." }
        Write-Note "Bitween will listen on port $Port."
        if (-not $keptConfig) {
            $problem = Get-DatabaseProblem
            if ($problem) { Stop-Install $problem }
        }

        Write-Step 'runtime' 'ASP.NET Core runtime'
        Install-AspNetCore

        Write-Step 'files' 'Program files and service'
        Copy-Program $from
        Register-Service
        Write-Done "Installed in $InstallDir, service '$ServiceName'."

        Write-Step 'data' 'Data folder'
        New-Item -ItemType Directory $DataDir -Force | Out-Null
        # Bitween runs the adapter packages kept here: whoever can write it can run code as Bitween.
        Set-Access $DataDir @("$($Sid.System):(OI)(CI)F", "$($Sid.Administrators):(OI)(CI)F", "${ServiceAccount}:(OI)(CI)M")
        Write-Done $DataDir

        Write-Step 'queue' 'RabbitMQ'
        Install-RabbitMq

        Write-Step 'database' 'Database'
        if ($keptConfig) {
            $db = [pscustomobject]@{ Type = Get-ConfigValue $keptConfig 'Bitween:DatabaseType'
                ConnectionString = Get-ConfigValue $keptConfig 'ConnectionStrings:BitweenDb'; Existed = $Database -eq 'ConnectionString' }
            Write-Done 'Set up by the earlier run.'
        }
        else {
            $db = Initialize-Database
            Write-Done "$($DatabaseNames[$db.Type]) database '$DatabaseName' is ready."
        }

        Write-Step 'config' 'Configuration'
        if (-not $keptConfig) { Write-Config $db $Port }
        Write-Done $configFile

        Write-Step 'start' 'Starting Bitween'
        $started = Get-Date
        Start-Service $ServiceName
        Wait-Bitween "http://localhost:$Port" $started
        Save-State $version $db.Type

        $summary = @("Bitween $version is running at http://localhost:$Port", "Sign in as $AdminEmail")
        # Bitween Setup shows the password in its window: kept out of its output, which a silent
        # install writes to Setup's log.
        if (-not $ForSetupApp) { $summary += "Password: $($script:AdminPasswordText)   (you'll be asked to change it)" }
        # A database that was there already may have an administrator with a password of its own:
        # only Bitween knows, so say both.
        if ($db.Existed) { $summary += 'If Bitween used this database before, the administrator keeps the password it had there.' }
        $summary += $script:Notes
        Send-Record @{ kind = 'result'; url = "http://localhost:$Port"; version = $version; upgraded = $false
            existingDatabase = [bool]$db.Existed; adminEmail = $AdminEmail; notes = $script:Notes }
    }
}
catch {
    # Stop-Install has said why already; anything else is unexpected, with where it happened.
    if ($_.Exception.Message -ne $script:Stopped) {
        Write-Host "Bitween was not installed: $($_.Exception.Message)" -ForegroundColor Red
        Write-Host $_.ScriptStackTrace
    }
    $failed = $true
}
finally {
    Stop-Transcript | Out-Null
}
if ($failed) { Write-Host "Log: $logFile"; exit 1 }

# After the transcript, so the password isn't written to the log.
Write-Host ''
foreach ($line in $summary) { Write-Host $line -ForegroundColor Green }
Write-Host "Log: $logFile"

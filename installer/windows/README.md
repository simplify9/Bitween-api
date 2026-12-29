# Bitween for Windows

**Bitween Setup** (`Bitween-Setup-<version>.exe`, on the repository's GitHub releases tagged
`windows-v<version>`) is the way to install: a window that checks the server, asks where the data
goes and a few settings, and installs or upgrades Bitween with everything it needs. Remove it in
Settings › Apps. It also installs the `bitween` CLI at the same version, in
`C:\Program Files\Bitween CLI` on the system `PATH` (open a new terminal to use it); upgrading
Bitween upgrades it, and removing Bitween removes it. For IT tools, it runs silently:

```powershell
Bitween-Setup.exe /quiet                                  # install or upgrade, choosing by itself
Bitween-Setup.exe /quiet DATABASE=InstallPostgreSql PORT=8081
Bitween-Setup.exe /uninstall /quiet REMOVEDATA=1
```

Secrets go in environment variables, not on the command line, where other programs and process
logs can read them: `BITWEEN_ADMIN_PASSWORD` (the administrator's first password, generated when
not set), `BITWEEN_DATABASE_ADMIN_PASSWORD` (the `postgres` or `root` password, for an existing
PostgreSQL or MySQL) and `BITWEEN_CONNECTION_STRING` (with `DATABASE=ConnectionString
DATABASETYPE=MsSql`, `PgSql` or `MySql`). Setup passes them on to the install script. A silent
install doesn't print the administrator's password: set it yourself, or read
`Bitween:InitialAdminPassword` in `C:\Program Files\Bitween\appsettings.Production.json`.

For a database on another server, Setup's connection is encrypted and checks the server's
certificate. Only for a server with a self-signed certificate, on a network you trust, tick *This
server uses a self-signed certificate*: still encrypted, but the server isn't verified.

Setup runs the two scripts below, which also work on their own. `setup/` holds Setup itself: the
window (`Bitween.Setup`, WPF on .NET Framework 4.8), the WiX v5 files package and bundle, and
`build.ps1`, which builds it on Windows (`./build.ps1 -Version 10.0.196`). The
`.github/workflows/windows-installer.yml` workflow builds it for every pull request that changes
it, and releases it with each Bitween release.

# The install scripts

`Install-Bitween.ps1` installs Bitween as a Windows service with everything it needs, or upgrades an
installed one. `Uninstall-Bitween.ps1` removes it and keeps the data. Both run in Windows PowerShell
as an administrator, on a server with internet access.

## Install

Put the published Bitween for Windows beside the script, in a folder named `bitween`, or pass its
folder or `.zip` with `-Package`:

```powershell
Get-ChildItem . -Recurse | Unblock-File
powershell -ExecutionPolicy Bypass -File .\Install-Bitween.ps1 -Package C:\Downloads\bitween-win-x64.zip
```

Windows refuses to run scripts downloaded from the internet: `Unblock-File` marks these as trusted,
and `-ExecutionPolicy Bypass` lets this one run without changing the server's policy.

It then:

1. Checks that it can use the database, then installs the ASP.NET Core 10 runtime if it's missing,
   without its module for IIS: the websites on the server aren't touched.
2. Copies Bitween to `C:\Program Files\Bitween` and creates the `Bitween` service, running as
   `NT SERVICE\Bitween`, restarted by Windows if it fails.
3. Creates `C:\BitweenData` for exchange files and adapter packages, open only to the service and
   administrators.
4. Installs Erlang and RabbitMQ if RabbitMQ is missing, and gives Bitween its own RabbitMQ user and
   virtual host.
5. Sets up the database. By default (`-Database Auto`) it uses what the server has, in this order:
   SQL Server (signing in as the service's Windows account, so no password), PostgreSQL, MySQL.
   For PostgreSQL and MySQL it asks for the `postgres` or `root` password once. With none, it
   installs PostgreSQL.
6. Writes `appsettings.Production.json` with generated keys and passwords, readable only by the
   service and administrators.
7. Starts Bitween, waits until it answers, and prints the address and the administrator's password.

| Option | Default | |
|---|---|---|
| `-Package` | `.\bitween` | The published Bitween, a folder or `.zip`. |
| `-InstallDir` | `C:\Program Files\Bitween` | |
| `-DataDir` | `C:\BitweenData` | Use a permanent disk: on Azure, `D:` is emptied on resize. |
| `-Port` | first free from 8080 | Bitween listens on this server only (`localhost`). |
| `-Database` | `Auto` | `SqlServer`, `PostgreSql`, `MySql`, `InstallPostgreSql` or `ConnectionString`. |
| `-ConnectionString`, `-DatabaseType` | | With `-Database ConnectionString`: a database made for Bitween anywhere; `MsSql`, `PgSql` or `MySql`. |
| `-DatabaseAdminPassword` | asked | The `postgres` or `root` password, for an existing PostgreSQL or MySQL. |
| `-AdminPassword` | generated | The administrator's first password. |
| `-SettingsEncryptionKey` | kept or generated | The key of a database Bitween used before, from its old configuration. |
| `-PublicUrl` | | The address people reach Bitween at, for links it sends. |

Each download is pinned to a version and checked against its SHA-256 (SHA-512 for .NET, from
Microsoft's release list) before it runs. To move to newer versions, change `$Downloads` at the top
of the script.

A run that stops part way can be run again: it reuses the keys and passwords it already wrote.

## Upgrade

Run the script again with the newer package. When the `Bitween` service exists, by this script or
installed by hand, it:

1. Stops Bitween and backs up the database to `C:\ProgramData\Bitween\installer\backups`, for a
   database on this server. For one elsewhere, back it up yourself and pass `-SkipBackup`.
2. Replaces the program files. The configuration and the data folder stay.
3. Starts Bitween, which brings the database up to date, and waits until it answers.

## Uninstall

```powershell
powershell -ExecutionPolicy Bypass -File .\Uninstall-Bitween.ps1               # service and program files
powershell -ExecutionPolicy Bypass -File .\Uninstall-Bitween.ps1 -RemoveData   # also the data folder and adapter cache
```

The database, RabbitMQ and the other installed software stay. So does a copy of the configuration,
in `C:\ProgramData\Bitween\installer`: it holds the key the database's stored secrets are
encrypted with, and installing again reuses it. To install on that database on another server, pass
its `Bitween:SettingsEncryptionKey` with `-SettingsEncryptionKey`.

## Where things are

- Installer logs, backups and `install.json` (this installation's id and version):
  `C:\ProgramData\Bitween\installer`, administrators only. Passwords aren't written to the log.
- When it installed PostgreSQL, the `postgres` password is in `postgres-superuser.txt` there.
- Bitween's own logs: the Application event log, source `Bitween`.
- The `bitween` CLI: `C:\Program Files\Bitween CLI\bitween.exe`, on the system `PATH`.

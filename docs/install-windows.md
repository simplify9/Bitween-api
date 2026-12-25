# Install Bitween on a Windows server

A step-by-step guide for whoever installs Bitween at a customer's site, and then the integration
(the *kit*) the customer needs. It takes about 30 minutes. [Deployment](deployment.md#windows-server)
has the technical details behind each step.

## Before you start

- **The server:** Windows Server 2019 or newer (or Windows 10 1809 or newer), 64-bit. You need an
  administrator account on it.
- **Internet access**, to download what's missing (the .NET runtime, RabbitMQ, and PostgreSQL when
  there is no database) and to install from the Marketplace.
- **A database:** SQL Server, PostgreSQL or MySQL on this server, or one on another server with an
  empty database and a login that owns it. With none, Setup installs PostgreSQL.
- **A free port** for Bitween's web page. The default is 8080; on a server that runs Norming, 8080
  is taken, so choose another, such as 8081.
- **The systems the integration talks to.** From this server, open the address of each one in a
  browser (for Sage 300, its Web API address) and check that it answers. If it doesn't, fix the
  network first: the integration can't work without it.

## 1. Install Bitween

1. Download **Bitween Setup** from [bitween.io/download](https://bitween.io/download) (or the newest
   `windows-v…` release on [GitHub](https://github.com/simplify9/Bitween-api/releases)) and run it.
   Setup isn't code-signed yet: if Windows SmartScreen stops it, choose **More info**, then **Run
   anyway**.
2. **This server:** Setup lists what the server has and what it will install. Nothing changes until
   you click **Install**.
3. **Where Bitween keeps its data:** pick the database. Setup creates a database called `bitween`
   and a login for it.
4. **Settings:**
   - **Administrator:** the first password for `admin@Bitween.systems`. Generate one and copy it.
   - **Port:** the free port you chose.
   - **Data folder:** where exchange files and adapter packages go. Use a permanent disk.
5. Click **Install** and wait a few minutes.
6. **Bitween is running:** the last screen shows the address, the email and the password. Save the
   password now. **Open Bitween** opens the web page.

Setup also installs the **bitween CLI**, the command-line tool, at the same version. It's used to
install integrations and adapters.

## 2. First checks

1. **Sign in** at the address Setup showed, as `admin@Bitween.systems`, with the password you saved.
   Change it under **Profile** if others saw it.
2. **Check the CLI.** Open a **new** PowerShell window (close every terminal window first, so it
   sees the new `PATH`) and run:

   ```powershell
   bitween --version
   bitween login http://localhost:<port>
   ```

   The version is Bitween's. `login` opens the browser: sign in, then confirm **Sign in the CLI**.
3. **Other people's access:** Bitween listens on the server itself only (`localhost`). To open it from
   other computers, put IIS or another reverse proxy with a certificate in front of it, and allow the
   proxy's port in the Windows firewall.

## 3. Install the integration

An integration comes as a **kit**: a package that creates everything it needs in Bitween
(information types, partners, subscriptions, gateways), with its own adapters. Each kit has its
own page listing the settings it needs.

**From the Marketplace**, when the kit is published there: **Adapters → Marketplace**, open the kit,
click **Install**, answer its questions and confirm the plan.

**From a folder**, when Simplify9 gives you the kit and its adapter packages:

```powershell
bitween adapter publish .\<adapter>.zip --current     # once for each adapter package
bitween kit install .\<kit folder> --dry-run          # shows what it will create
bitween kit install .\<kit folder>
```

Then:

1. **Fill in the settings** in Bitween's pages, as the kit's page lists them. Values to fill in
   read `CHANGE-ME`; passwords start empty.
2. **Create what the kit asks for**, such as a partner's API key (on the partner's page in **Partners**) or a service account (**Administration → Service accounts**). A service account's token
   is shown once: paste it straight into the setting that needs it.
3. **Switch on** the scheduled jobs and subscriptions the kit installed switched off, in the order
   its page gives, and check the first exchanges on the **Exchanges** page.

Don't run `kit install` again after changing settings in Bitween: it puts the kit's placeholders
back. If you must, run it with `--dry-run` first and read what it would change.

## Upgrade

Run a newer Bitween Setup. It backs up the database first (recommended; back up a database on another
server yourself), keeps every setting, key and password, and stops Bitween for about a minute. The CLI is upgraded with it.

## Remove

**Settings → Apps → Bitween → Uninstall.** The database, settings and keys, and RabbitMQ stay, so
you can install again on the same data. Tick **Also delete the data folder** to remove stored files
too.

## When something goes wrong

| Problem | What to do |
|---|---|
| `bitween` isn't recognized | Close every terminal window, including Windows Terminal itself, and open a new one. |
| Setup stops at a step | It says which step and why. Fix it and click **Try again**: what was done stays done. The log is in `C:\ProgramData\Bitween\installer`. |
| The web page doesn't open | Check that the `Bitween` service is running (**Services**), and that nothing else uses the port. |
| A Marketplace install says the registry isn't trusted | The Bitween is older than the registry's key. Upgrade Bitween, or ask Simplify9 for the current key and put it in **Settings → Marketplace → Registry signing keys**. |
| `adapter publish` says there is no package | Write the file name with `.zip`: Windows hides the extension in Explorer. |

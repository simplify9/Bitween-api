using System;
using System.Threading;
using System.Threading.Tasks;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Logging;
using SW.Bitween.Services;

namespace SW.Bitween.Web
{
    /// <summary>
    /// What has to happen before Bitween serves anything: the database brought up to date, the
    /// administrator and keys secured, the stored settings applied and the bus and storage checked.
    /// </summary>
    /// <remarks>
    /// The first hosted service, so it runs inside host.Run() but before Kestrel and the bus start.
    /// As a Windows service it has to: the service manager waits 30 seconds for a service to check
    /// in, which happens as Run() begins, and kills it otherwise. Run before Run(), a migration
    /// that builds an index on a big table, or a database login retried for longer than that, was
    /// killed halfway with nothing logged.
    /// </remarks>
    internal sealed class StartupWork(IServiceProvider services) : IHostedService
    {
        /// <summary>The longest one migration statement may run, such as an index build on a big table.</summary>
        private static readonly TimeSpan MigrationCommandTimeout = TimeSpan.FromMinutes(30);

        public Task StartAsync(CancellationToken cancellationToken)
        {
            var host = services.GetRequiredService<IHost>();

            // Startup migration failures otherwise surface only as a bare unhandled exception with
            // no indication of which database was targeted, which makes an environment-specific
            // failure (right code, wrong/stale database) indistinguishable from a code problem.
            try
            {
                MigrateDatabase();
            }
            catch (Exception ex)
            {
                var connectionString = services.GetRequiredService<IConfiguration>()
                    .GetConnectionString(BitweenDbContext.ConnectionString);
                var target = DatabaseTarget.Of(connectionString, services.GetRequiredService<BitweenOptions>().DatabaseType);
                services.GetRequiredService<ILogger<Program>>().LogCritical(ex,
                    "Database migration failed on startup against {Host}:{Port}/{Database}",
                    target.Host, target.Port, target.Database);
                throw;
            }

            host.SecureSeededAdministrator();
            host.EnsureBuiltInPartnerRoles();
            // These read partners and alerts, whose stored credentials need the encryption key.
            if (host.CanReadStoredSecrets())
                host.SecureSystemPartnerKey().HashStoredPartnerKeys().MoveRetryAlertsToChannels();
            host.ApplyStoredSettings().CheckBusEnvironment().CheckStorage();
            host.WarnOfInheritedAdapterEnvironment();

            RefuseIfProblems();
            host.FindLegacyEventQueues();
            return Task.CompletedTask;
        }

        public Task StopAsync(CancellationToken cancellationToken) => Task.CompletedTask;

        /// <remarks>
        /// A migration that builds an index on the exchange tables runs for minutes on a database of
        /// years of traffic, past the 30 seconds a connection string allows a command by default: on a
        /// client's production upgrade it timed out and the pod restarted over and over. The longer
        /// limit is for the migrations only; every other query keeps the connection string's. The
        /// chart's startup probe allows longer than this, so a migration that does run out logs why.
        /// </remarks>
        private void MigrateDatabase()
        {
            using var scope = services.CreateScope();
            var db = scope.ServiceProvider.GetRequiredService<BitweenDbContext>();
            db.Database.SetCommandTimeout(MigrationCommandTimeout);
            db.Database.Migrate();
        }

        /// <summary>
        /// Logs every problem found while starting as one list, configuration and database alike, and
        /// stops the start before anything is served.
        /// </summary>
        private void RefuseIfProblems()
        {
            var problems = services.GetRequiredService<StartupProblems>();
            if (!problems.Any) return;

            services.GetRequiredService<ILogger<Program>>().LogCritical("{Problems}", problems.ToString());
            throw new StartupRefusedException();
        }
    }

    /// <summary>Bitween found problems while starting, and has logged them.</summary>
    internal sealed class StartupRefusedException()
        : Exception("Bitween refused to start. The problems are in the log entry before this one.");
}

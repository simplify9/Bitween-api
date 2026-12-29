using System;
using System.Linq;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Logging;
using SW.Bitween.Domain.Accounts;

namespace SW.Bitween.Services
{
    public static class SeededAdministrator
    {
        public const int Id = 9999;

        // The password the migrations give the administrator they seed, published in this repository.
        private const string PublishedPassword = "Mtm@dmin!2";

        public static bool HoldsPublishedPassword(string passwordHash)
        {
            try
            {
                return !string.IsNullOrEmpty(passwordHash) && SecurePasswordHasher.Verify(PublishedPassword, passwordHash);
            }
            catch (Exception)
            {
                // A hash this version cannot read is not the seeded one.
                return false;
            }
        }

        /// <summary>
        /// Says so, at every start, while the seeded administrator can still be signed in to with the
        /// published password. Runs after <c>MigrateDatabase</c>. It changes nothing: an installation
        /// may have nobody else who can sign in.
        /// </summary>
        public static IHost WarnOfPublishedAdministratorPassword(this IHost host)
        {
            using var scope = host.Services.CreateScope();
            var logger = scope.ServiceProvider.GetRequiredService<ILoggerFactory>().CreateLogger(typeof(SeededAdministrator));
            try
            {
                var admin = scope.ServiceProvider.GetRequiredService<BitweenDbContext>().Set<Account>()
                    .AsNoTracking().Where(a => a.Id == Id && !a.Disabled)
                    .Select(a => new { a.Email, a.Password }).SingleOrDefault();
                if (admin != null && HoldsPublishedPassword(admin.Password))
                    logger.LogCritical(
                        "The seeded administrator {Email} still has the default password, which is published in a " +
                        "public repository: anyone who can reach this installation can sign in as an administrator. " +
                        "Sign in and change it now, or disable the account if another administrator exists.",
                        admin.Email);
            }
            catch (Exception ex)
            {
                logger.LogWarning(ex, "Could not check whether the seeded administrator still has the default password.");
            }
            return host;
        }
    }
}

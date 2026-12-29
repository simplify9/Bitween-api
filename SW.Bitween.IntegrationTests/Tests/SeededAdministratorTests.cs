using System;
using System.Linq;
using System.Threading.Tasks;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging.Abstractions;
using SW.Bitween.Domain.Accounts;
using SW.Bitween.IntegrationTests.Fixtures;
using SW.Bitween.Services;
using Xunit;

namespace SW.Bitween.IntegrationTests.Tests;

/// <summary>
/// The administrator the migrations seed into every installation, with a password published in
/// this repository. Each test runs inside a transaction that is rolled back, because the seeded
/// account is shared by the whole collection.
/// </summary>
[Collection("Bitween")]
public class SeededAdministratorTests(BitweenFixture fixture)
{
    private const string Chosen = "Chosen-At-Install-9!";

    private static Task<Account> Admin(BitweenDbContext db)
    {
        db.ChangeTracker.Clear();
        return db.Set<Account>().AsNoTracking().SingleAsync(a => a.Id == SeededAdministrator.Id);
    }

    [Fact]
    public async Task A_configured_password_replaces_the_published_one_and_ends_its_sessions()
    {
        await using var scope = fixture.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<BitweenDbContext>();
        await using var transaction = await db.Database.BeginTransactionAsync();

        db.Set<RefreshToken>().Add(new RefreshToken(SeededAdministrator.Id, LoginMethod.EmailAndPassword));
        await db.SaveChangesAsync();

        await SeededAdministrator.Secure(db, Chosen, NullLogger.Instance);

        var admin = await Admin(db);
        Assert.True(SecurePasswordHasher.Verify(Chosen, admin.Password));
        Assert.False(admin.MustChangePassword);
        Assert.Empty(db.Set<RefreshToken>().Where(t => t.AccountId == SeededAdministrator.Id));
    }

    [Fact]
    public async Task Without_one_a_new_installation_refuses_to_start()
    {
        await using var scope = fixture.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<BitweenDbContext>();
        await using var transaction = await db.Database.BeginTransactionAsync();

        // Other tests leave accounts behind; a new installation has only the seeded one.
        await db.Set<Account>().Where(a => a.Id != SeededAdministrator.Id)
            .ExecuteUpdateAsync(s => s.SetProperty(a => a.Deleted, true));

        var refused = await Assert.ThrowsAsync<StartupProblemException>(() =>
            SeededAdministrator.Secure(db, null, NullLogger.Instance));
        Assert.Contains("Bitween__InitialAdminPassword", refused.Message);
    }

    /// <summary>Other accounts, none of them an administrator who could sign in and put it right.</summary>
    [Fact]
    public async Task Without_one_and_no_other_administrator_the_account_is_left_as_it_was()
    {
        await using var scope = fixture.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<BitweenDbContext>();
        await using var transaction = await db.Database.BeginTransactionAsync();

        // Other tests leave administrators behind.
        await db.Set<AccountRoleLink>().Where(l => l.AccountId != SeededAdministrator.Id && l.RoleId == Role.AdministratorId)
            .ExecuteDeleteAsync();
        db.Set<Account>().Add(new Account("Other", $"other-{Guid.NewGuid():N}@test.local", "hash", AccountRole.Member));
        await db.SaveChangesAsync();

        await SeededAdministrator.Secure(db, null, NullLogger.Instance);

        var admin = await Admin(db);
        Assert.True(SecurePasswordHasher.Verify(SeededAdministrator.PublishedPassword, admin.Password));
        Assert.False(admin.Disabled);
    }

    /// <summary>
    /// Nobody chose a password for it, so nobody is using it: with another administrator to enable
    /// it again, it is closed rather than left for whoever signs in first.
    /// </summary>
    [Fact]
    public async Task Without_one_and_another_administrator_the_account_is_disabled_and_its_sessions_end()
    {
        await using var scope = fixture.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<BitweenDbContext>();
        await using var transaction = await db.Database.BeginTransactionAsync();

        var other = new Account("Other admin", $"other-{Guid.NewGuid():N}@test.local", "hash", AccountRole.Admin);
        db.Set<Account>().Add(other);
        await db.SaveChangesAsync();
        db.Set<AccountRoleLink>().Add(new AccountRoleLink(other.Id, Role.AdministratorId));
        db.Set<RefreshToken>().Add(new RefreshToken(SeededAdministrator.Id, LoginMethod.EmailAndPassword));
        await db.SaveChangesAsync();

        await SeededAdministrator.Secure(db, null, NullLogger.Instance);

        Assert.True((await Admin(db)).Disabled);
        Assert.False(await db.Set<RefreshToken>().AnyAsync(t => t.AccountId == SeededAdministrator.Id));

        // Configured later, the password is replaced and the account stays closed until someone enables it.
        await SeededAdministrator.Secure(db, Chosen, NullLogger.Instance);
        var admin = await Admin(db);
        Assert.True(SecurePasswordHasher.Verify(Chosen, admin.Password));
        Assert.True(admin.Disabled);
    }

    /// <summary>An administrator who can't sign in is nobody to count on.</summary>
    [Fact]
    public async Task A_disabled_administrator_does_not_count_as_another()
    {
        await using var scope = fixture.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<BitweenDbContext>();
        await using var transaction = await db.Database.BeginTransactionAsync();

        await db.Set<Account>().Where(a => a.Id != SeededAdministrator.Id)
            .ExecuteUpdateAsync(s => s.SetProperty(a => a.Disabled, true));

        await SeededAdministrator.Secure(db, null, NullLogger.Instance);

        Assert.False((await Admin(db)).Disabled);
    }

    [Fact]
    public async Task The_published_password_is_refused_as_the_configured_one()
    {
        await using var scope = fixture.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<BitweenDbContext>();
        await using var transaction = await db.Database.BeginTransactionAsync();

        await Assert.ThrowsAsync<StartupProblemException>(() =>
            SeededAdministrator.Secure(db, SeededAdministrator.PublishedPassword, NullLogger.Instance));
    }

    [Fact]
    public async Task Once_the_password_has_changed_the_configured_one_is_ignored()
    {
        await using var scope = fixture.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<BitweenDbContext>();
        await using var transaction = await db.Database.BeginTransactionAsync();

        var admin = await db.Set<Account>().SingleAsync(a => a.Id == SeededAdministrator.Id);
        admin.SetPassword("Chosen-Long-Ago-9!");
        await db.SaveChangesAsync();

        await SeededAdministrator.Secure(db, Chosen, NullLogger.Instance);

        Assert.True(SecurePasswordHasher.Verify("Chosen-Long-Ago-9!", (await Admin(db)).Password));
    }
}

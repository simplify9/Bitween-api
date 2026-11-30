using System;
using System.Collections.Generic;
using System.Linq;
using System.Security.Claims;
using System.Threading.Tasks;
using Microsoft.AspNetCore.Http;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using SW.Bitween.Domain;
using SW.Bitween.Domain.Accounts;
using SW.Bitween.IntegrationTests.Fixtures;
using SW.Bitween.Model;
using SW.Bitween.Services;
using SW.PrimitiveTypes;
using Xunit;

namespace SW.Bitween.IntegrationTests.Tests;

/// <summary>
/// One partner's person who also works for other partners - DHL Saudi Arabia and DHL UAE - one
/// partner at a time, with the role they hold at each, and only those our team added.
/// </summary>
[Collection("Bitween")]
public class MultiPartnerTests(BitweenFixture fixture)
{
    private static string Unique(string label) => $"{label} {Guid.NewGuid():N}";

    private record World(int Ksa, int Uae, int Other, int Person, int Staff, int UaeViewer, string KsaXchange, string UaeXchange);

    private async Task<World> SetUpAsync()
    {
        await using var scope = fixture.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<BitweenDbContext>();
        var doc = new Document(null, Unique("Multi doc"), DocumentFormat.Json);
        var ksa = new Partner(Unique("DHL KSA"));
        var uae = new Partner(Unique("DHL UAE"));
        var other = new Partner(Unique("Someone else"));
        db.AddRange(doc, ksa, uae, other);
        await db.SaveChangesAsync();

        async Task<string> Exchange(Partner partner)
        {
            var sub = new Subscription(Unique("Multi sub"), doc.Id, SubscriptionType.Internal, partner.Id);
            db.Add(sub);
            await db.SaveChangesAsync();
            var x = new Xchange(sub, new XchangeFile("{}"), gatewayPartner: partner);
            db.Add(x);
            await db.SaveChangesAsync();
            db.Add(new XchangeResult(x.Id, null, null, exception: "boom"));
            await db.SaveChangesAsync();
            return x.Id;
        }

        var retrier = new Role(Unique("Multi retrier"), null,
            [Permissions.Portal.ExchangesView, Permissions.Portal.ExchangesOperate], forPartners: true);
        var viewer = new Role(Unique("Multi viewer"), null, [Permissions.Portal.ExchangesView], forPartners: true);
        db.AddRange(retrier, viewer);
        var person = new Account("Mapper", $"{Guid.NewGuid():N}@test.local", "hash", AccountRole.Viewer, ksa.Id);
        var staff = new Account("Ours", $"{Guid.NewGuid():N}@test.local", "hash", AccountRole.Viewer, null);
        db.AddRange(person, staff);
        await db.SaveChangesAsync();
        db.Add(new AccountRoleLink(person.Id, retrier.Id));
        await db.SaveChangesAsync();

        return new World(ksa.Id, uae.Id, other.Id, person.Id, staff.Id, viewer.Id, await Exchange(ksa), await Exchange(uae));
    }

    private async Task SetAccessAsync(int account, int partner, int role)
    {
        await using var scope = fixture.CreateScope();
        scope.Superuser();
        await ActivatorUtilities.CreateInstance<Resources.Accounts.SetPartnerAccess>(scope.ServiceProvider)
            .Handle(account, new SetAccountPartnerAccess { PartnerId = partner, RoleId = role });
    }

    /// <summary>A scope signed in as the person, working as <paramref name="partner"/> when given, as the gate leaves it.</summary>
    private AsyncServiceScope AsPerson(World w, int? partner = null)
    {
        var scope = fixture.CreateScope();
        var claims = new List<Claim> { new(ClaimTypes.NameIdentifier, w.Person.ToString()) };
        if (partner is { } p) claims.Add(new Claim(RequestContextExtensions.ActingPartnerClaim, p.ToString()));
        scope.ServiceProvider.GetRequiredService<RequestContext>().Set(new ClaimsPrincipal(new ClaimsIdentity(claims, "test")));
        return scope;
    }

    [Fact]
    public async Task Our_team_adds_another_partner_with_a_role_and_refuses_what_doesnt_fit()
    {
        var w = await SetUpAsync();
        await SetAccessAsync(w.Person, w.Uae, w.UaeViewer);

        await using (var scope = fixture.CreateScope())
        {
            scope.Superuser();
            var list = (List<AccountPartnerAccessModel>)await ActivatorUtilities
                .CreateInstance<Resources.Accounts.PartnerAccess>(scope.ServiceProvider).Handle(w.Person);
            Assert.Equal(w.Uae, Assert.Single(list).PartnerId);
        }

        // Their own partner, one of our team, and another partner's own role are refused.
        await Assert.ThrowsAsync<SWValidationException>(() => SetAccessAsync(w.Person, w.Ksa, w.UaeViewer));
        await Assert.ThrowsAsync<SWValidationException>(() => SetAccessAsync(w.Staff, w.Uae, w.UaeViewer));
        int othersRole;
        await using (var scope = fixture.CreateScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<BitweenDbContext>();
            var owned = Role.OwnedBy(w.Other, Unique("Theirs"), "", [Permissions.Portal.ExchangesView]);
            db.Add(owned);
            await db.SaveChangesAsync();
            othersRole = owned.Id;
        }
        await Assert.ThrowsAsync<SWValidationException>(() => SetAccessAsync(w.Person, w.Uae, othersRole));

        await using (var scope = fixture.CreateScope())
        {
            scope.Superuser();
            await ActivatorUtilities.CreateInstance<Resources.Accounts.RemovePartnerAccess>(scope.ServiceProvider)
                .Handle(w.Person, new RemoveAccountPartnerAccess { PartnerId = w.Uae });
            Assert.False(await scope.ServiceProvider.GetRequiredService<BitweenDbContext>().Set<AccountPartnerAccess>()
                .AnyAsync(a => a.AccountId == w.Person));
        }
    }

    [Fact]
    public async Task The_gate_lets_them_work_as_a_partner_they_work_for_and_no_other()
    {
        var w = await SetUpAsync();
        await SetAccessAsync(w.Person, w.Uae, w.UaeViewer);
        await using var scope = fixture.CreateScope();

        async Task<(bool Passed, string Acting)> Ask(int? partner, string path = "/api/portal/xchangesearch")
        {
            var reached = false;
            var gate = new PartnerPortalGate(_ => { reached = true; return Task.CompletedTask; });
            var context = new DefaultHttpContext
            {
                RequestServices = scope.ServiceProvider,
                User = new ClaimsPrincipal(new ClaimsIdentity([new Claim(ClaimTypes.NameIdentifier, w.Person.ToString())], "test"))
            };
            context.Request.Path = path;
            if (partner is { } p) context.Request.Headers[RequestContextExtensions.ActingPartnerHeader] = p.ToString();
            await gate.InvokeAsync(context);
            return (reached, context.User.FindFirstValue(RequestContextExtensions.ActingPartnerClaim));
        }

        Assert.Equal((true, w.Uae.ToString()), await Ask(w.Uae));
        Assert.Equal((true, null), await Ask(w.Ksa));
        Assert.Equal((true, null), await Ask(null));
        Assert.Equal((false, null), await Ask(w.Other));
        // A partner chosen earlier that they no longer work for doesn't stop a password link.
        Assert.Equal((true, null), await Ask(w.Other, "/api/accounts/usePasswordLink"));
    }

    [Fact]
    public async Task Working_as_another_partner_shows_its_exchanges_only_with_the_role_held_there()
    {
        var w = await SetUpAsync();
        await SetAccessAsync(w.Person, w.Uae, w.UaeViewer);

        await using (var scope = AsPerson(w, w.Uae))
        {
            var search = ActivatorUtilities.CreateInstance<Resources.Portal.SearchExchanges>(scope.ServiceProvider);
            var page = (SearchyResponse<XchangeRow>)await search.Handle(new SearchyRequest("") { PageSize = 100 });
            var ids = page.Result.Select(r => r.Id).ToList();
            Assert.Contains(w.UaeXchange, ids);
            Assert.DoesNotContain(w.KsaXchange, ids);

            // A viewer there: no retry, though they retry at their own partner.
            await Assert.ThrowsAsync<SWUnauthorizedException>(() =>
                ActivatorUtilities.CreateInstance<Resources.Portal.Retry>(scope.ServiceProvider)
                    .Handle(new PortalRetry { XchangeId = w.UaeXchange }));

            var profile = (ProfileModel)await ActivatorUtilities.CreateInstance<Resources.Accounts.Profile>(scope.ServiceProvider).Handle();
            Assert.Equal(w.Uae, profile.PartnerId);
            Assert.Equal([w.Ksa, w.Uae], profile.Partners.Select(p => p.Id));
            Assert.DoesNotContain(Permissions.Portal.ExchangesOperate, profile.Permissions);
        }

        await using (var scope = AsPerson(w))
        {
            var profile = (ProfileModel)await ActivatorUtilities.CreateInstance<Resources.Accounts.Profile>(scope.ServiceProvider).Handle();
            Assert.Equal(w.Ksa, profile.PartnerId);
            Assert.Contains(Permissions.Portal.ExchangesOperate, profile.Permissions);
        }
    }
}

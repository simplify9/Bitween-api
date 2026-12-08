using System;
using System.Collections.Generic;
using System.Linq;
using System.Net.Http;
using System.Net.Http.Headers;
using System.Reflection;
using System.Threading;
using System.Threading.Tasks;
using Xunit;
using Xunit.Abstractions;

namespace SW.Bitween.HttpTests;

/// <summary>
/// Every screen's read, opened by an administrator over HTTP on a running install: lists, and the
/// named views (operations, dashboard, audit, run history). Any of them failing is a page that
/// shows an error instead of its data.
/// </summary>
[Collection("Http")]
public class ReadTests(HttpFixture fixture, ITestOutputHelper output)
{
    static IEnumerable<Type> Handlers() =>
        typeof(BitweenDbContext).Assembly.GetTypes()
            .Where(t => t is { IsClass: true, IsAbstract: false } &&
                        t.Namespace?.StartsWith("SW.Bitween.Resources.") == true);

    static bool Implements(Type t, string name) => t.GetInterfaces().Any(i => i.Namespace == "SW.PrimitiveTypes" && i.Name.StartsWith(name));

    static string? NameOf(Type t)
    {
        var attribute = t.GetCustomAttributes().FirstOrDefault(a => a.GetType().Name == "HandlerNameAttribute");
        return (string?)attribute?.GetType().GetProperty("Name")?.GetValue(attribute);
    }

    static string Resource(Type t) => t.Namespace!.Split('.').Last().ToLowerInvariant();

    /// <summary>Each resource's list, and each named query with no key.</summary>
    static IEnumerable<string> AllReads() =>
        // A search with a [HandlerName] is read at /api/{resource}/{name}, like any named query.
        Handlers().Where(t => Implements(t, "ISearchyHandler"))
            .Select(t => NameOf(t) is { } name ? $"/api/{Resource(t)}/{name.ToLowerInvariant()}" : $"/api/{Resource(t)}")
            .Concat(Handlers()
                .Where(t => t.GetInterfaces().Any(i => i.Namespace == "SW.PrimitiveTypes" && i.Name == "IQueryHandler`1")
                            && NameOf(t) is not null)
                .Select(t => $"/api/{Resource(t)}/{NameOf(t)!.ToLowerInvariant()}"))
            .Distinct().OrderBy(p => p);

    static bool IsPortal(string path) => path == "/api/portal" || path.StartsWith("/api/portal/");

    /// <summary>The paths an admin's pages read. The partner portal's are a partner's person's, below.</summary>
    public static IEnumerable<object[]> Reads() =>
        AllReads().Where(p => !IsPortal(p)).Select(p => new object[] { p });

    /// <summary>The partner portal's reads.</summary>
    public static IEnumerable<object[]> PortalReads() =>
        AllReads().Where(IsPortal).Select(p => new object[] { p });

    [Theory]
    [MemberData(nameof(Reads))]
    public async Task An_administrator_s_read_answers_without_a_server_error(string path)
    {
        using var admin = await fixture.AdminAsync();
        var response = await admin.GetAsync(path);
        var body = await response.Content.ReadAsStringAsync();
        output.WriteLine($"{(int)response.StatusCode} {path}");
        Assert.True((int)response.StatusCode < 500, $"{(int)response.StatusCode} {path}: {body[..Math.Min(body.Length, 600)]}");
        Assert.True(response.IsSuccessStatusCode, $"{(int)response.StatusCode} {path}: {body[..Math.Min(body.Length, 600)]}");
    }

    /// <summary>
    /// The partner portal only ever shows one partner's data, the caller's own, so its reads answer a
    /// partner's person and refuse our own administrator, who holds every key but has no partner.
    /// </summary>
    [Theory]
    [MemberData(nameof(PortalReads))]
    public async Task A_partner_s_person_opens_each_portal_read_and_an_administrator_is_refused(string path)
    {
        using (var admin = await fixture.AdminAsync())
        using (var refused = await admin.GetAsync(path))
        {
            var body = await refused.Content.ReadAsStringAsync();
            Assert.True((int)refused.StatusCode < 500, $"{(int)refused.StatusCode} {path}: {body[..Math.Min(body.Length, 600)]}");
            Assert.False(refused.IsSuccessStatusCode, $"an administrator with no partner read {path}: {(int)refused.StatusCode}");
        }

        var person = await PartnerPersonAsync();
        using var response = await person.GetAsync(path);
        var answer = await response.Content.ReadAsStringAsync();
        output.WriteLine($"{(int)response.StatusCode} {path}");
        Assert.True(response.IsSuccessStatusCode, $"{(int)response.StatusCode} {path}: {answer[..Math.Min(answer.Length, 600)]}");
    }

    static readonly SemaphoreSlim PartnerPersonGate = new(1, 1);
    static HttpClient? _partnerPerson;

    /// <summary>One partner's person holding every portal permission, made once for these reads.</summary>
    async Task<HttpClient> PartnerPersonAsync()
    {
        await PartnerPersonGate.WaitAsync();
        try
        {
            if (_partnerPerson is not null) return _partnerPerson;

            using var admin = await fixture.AdminAsync();
            var partnerId = await Api.CreateAsync(admin, "/api/partners", new { name = Api.Unique("Portal partner") });
            var roleId = await Api.CreateAsync(admin, "/api/roles", new
            {
                name = Api.Unique("Portal everything"),
                forPartners = true,
                permissions = typeof(Model.Permissions.Portal)
                    .GetFields(BindingFlags.Public | BindingFlags.Static)
                    .Select(f => (string)f.GetValue(null)!).ToArray()
            });
            var email = $"portal-{Guid.NewGuid():N}"[..20] + "@example.com";
            const string password = "Portal-Pass-2026!";
            await Api.CreateAsync(admin, "/api/accounts", new
            {
                name = "Portal Person", email, password, roleIds = new[] { roleId }, partnerId
            });

            var client = fixture.Client();
            client.DefaultRequestHeaders.Authorization =
                new AuthenticationHeaderValue("Bearer", await HttpFixture.SignInAsync(client, email, password));
            return _partnerPerson = client;
        }
        finally
        {
            PartnerPersonGate.Release();
        }
    }

    /// <summary>Named queries that take a request, opened with none: a bad request is a fair answer, a crash is not.</summary>
    public static IEnumerable<object[]> ParameterisedReads() =>
        Handlers()
            .Where(t => t.GetInterfaces().Any(i => i.Namespace == "SW.PrimitiveTypes" && i.Name == "IQueryHandler`2")
                        && NameOf(t) is not null)
            .Select(t => $"/api/{Resource(t)}/{NameOf(t)!.ToLowerInvariant()}")
            .Distinct().OrderBy(p => p).Select(p => new object[] { p });

    [Theory]
    [MemberData(nameof(ParameterisedReads))]
    public async Task A_read_asked_without_its_parameters_is_refused_not_crashed(string path)
    {
        using var admin = await fixture.AdminAsync();
        var response = await admin.GetAsync(path);
        var body = await response.Content.ReadAsStringAsync();
        output.WriteLine($"{(int)response.StatusCode} {path}");
        Assert.True((int)response.StatusCode < 500, $"{(int)response.StatusCode} {path}: {body[..Math.Min(body.Length, 600)]}");
    }

    /// <summary>Every command and delete that names a record, by the route the API gives it.</summary>
    public static IEnumerable<object[]> KeyedCommands() =>
        Handlers()
            .SelectMany(t => t.GetInterfaces()
                .Where(i => i.Namespace == "SW.PrimitiveTypes" && i.Name is "ICommandHandler`3" or "IDeleteHandler`1")
                .Select(i => (Method: i.Name == "IDeleteHandler`1" ? "DELETE" : "POST",
                    Path: NameOf(t) is { } name ? $"/api/{Resource(t)}/999999/{name.ToLowerInvariant()}" : $"/api/{Resource(t)}/999999")))
            .Distinct().OrderBy(c => c.Path).ThenBy(c => c.Method)
            .Select(c => new object[] { c.Method, c.Path });

    /// <summary>
    /// A record that isn't there - deleted in another tab, a stale link - is the caller's mistake to
    /// be told about, not a server error.
    /// </summary>
    [Theory]
    [MemberData(nameof(KeyedCommands))]
    public async Task A_command_on_a_record_that_does_not_exist_is_refused_not_crashed(string method, string path)
    {
        using var admin = await fixture.AdminAsync();
        using var request = new System.Net.Http.HttpRequestMessage(new System.Net.Http.HttpMethod(method), path);
        if (method == "POST") request.Content = System.Net.Http.Json.JsonContent.Create(new { });
        var response = await admin.SendAsync(request);
        var body = await response.Content.ReadAsStringAsync();
        output.WriteLine($"{(int)response.StatusCode} {method} {path}");
        Assert.True((int)response.StatusCode < 500, $"{(int)response.StatusCode} {method} {path}: {body[..Math.Min(body.Length, 400)]}");
    }

    /// <summary>Every read of one record, by a key that isn't there.</summary>
    public static IEnumerable<object[]> KeyedReads() =>
        Handlers().Where(t => t.GetInterfaces().Any(i => i.Namespace == "SW.PrimitiveTypes" && i.Name == "IGetHandler`2"))
            .Select(t => NameOf(t) is { } name ? $"/api/{Resource(t)}/999999/{name.ToLowerInvariant()}" : $"/api/{Resource(t)}/999999")
            .Distinct().OrderBy(p => p).Select(p => new object[] { p });

    /// <summary>
    /// Reading a record that isn't there - a stale link, one deleted in another tab - is answered,
    /// not crashed: a subscription that didn't exist was a NullReferenceException and a 500, which
    /// the page could only show as a server error.
    /// </summary>
    [Theory]
    [MemberData(nameof(KeyedReads))]
    public async Task A_read_of_a_record_that_does_not_exist_is_answered_not_crashed(string path)
    {
        using var admin = await fixture.AdminAsync();
        var response = await admin.GetAsync(path);
        var body = await response.Content.ReadAsStringAsync();
        output.WriteLine($"{(int)response.StatusCode} GET {path}");
        Assert.True((int)response.StatusCode < 500, $"{(int)response.StatusCode} GET {path}: {body[..Math.Min(body.Length, 400)]}");
    }
}

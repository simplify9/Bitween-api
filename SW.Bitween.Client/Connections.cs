using SW.Bitween.Model;

namespace SW.Bitween.Client;

/// <summary>
/// A Bitween's connections: the OAuth clients whose tokens Bitween keeps fresh, referred to in adapter
/// settings as <c>{{connections.NAME.accessToken}}</c>. Reading them needs <c>global-values.view</c>;
/// approving one needs <c>global-values.edit</c>. Secrets and tokens never come back, only whether they
/// are set.
/// </summary>
public sealed class Connections
{
    readonly BitweenClient bitween;

    internal Connections(BitweenClient bitween) => this.bitween = bitween;

    /// <summary>Every connection, by name, with its status and when its token runs out.</summary>
    public async Task<IReadOnlyList<ConnectionRow>> ListAsync(CancellationToken cancellation = default) =>
        (await bitween.GetAsync<Page<ConnectionRow>>("api/connections", cancellation)).Result;

    /// <summary>One connection and what uses it, or null when there is none by that id.</summary>
    public Task<ConnectionRow?> GetAsync(int id, CancellationToken cancellation = default) =>
        bitween.GetOrNullAsync<ConnectionRow>($"api/connections/{id}", cancellation);

    /// <summary>The connection named <paramref name="name"/>, matched ignoring case as settings refer to it, or null.</summary>
    public async Task<ConnectionRow?> FindAsync(string name, CancellationToken cancellation = default)
    {
        ArgumentException.ThrowIfNullOrWhiteSpace(name);
        return (await ListAsync(cancellation)).FirstOrDefault(c => string.Equals(c.Name, name.Trim(), StringComparison.OrdinalIgnoreCase));
    }

    /// <summary>
    /// Starts approving an "approve once" connection for a person of your own: the provider's page to
    /// send their browser to. After they approve, Bitween keeps the tokens and sends them on to
    /// <paramref name="returnUrl"/> with <c>result=connected</c>, or <c>result=error</c> and an
    /// <c>error</c> code, and <c>connection</c>. The approval lasts ten minutes and finishes once.
    /// </summary>
    /// <param name="returnUrl">Must be on the Bitween's return addresses (Settings, API behavior). Put a
    /// value of your own in it, tied to the person's session, to know the return is theirs.</param>
    /// <param name="onBehalfOf">Who you approve for, such as your user's email: kept, with this account's
    /// name, as who authorized the connection.</param>
    public Task<ConnectionApproveResult> ApproveAsync(string name, string returnUrl, string? onBehalfOf = null,
        CancellationToken cancellation = default)
    {
        ArgumentException.ThrowIfNullOrWhiteSpace(name);
        ArgumentException.ThrowIfNullOrWhiteSpace(returnUrl);
        return bitween.PostAsync<ConnectionApproveResult>("api/connections/approve",
            new ConnectionApprove { Name = name.Trim(), ReturnUrl = returnUrl, OnBehalfOf = onBehalfOf }, cancellation);
    }
}

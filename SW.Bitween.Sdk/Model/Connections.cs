using System;
using System.Collections.Generic;

namespace SW.Bitween.Model
{
    /// <summary>A connection as the Connections page shows it. Secrets come back as <c>__private__</c> when set.</summary>
    public class ConnectionRow
    {
        public int Id { get; set; }
        public string Name { get; set; } = null!;

        /// <summary><c>ClientCredentials</c>, <c>AuthorizationCode</c> or <c>Password</c>.</summary>
        public string Grant { get; set; } = null!;

        public string? AuthorizeUrl { get; set; }
        public string? TokenUrl { get; set; }
        public string? ClientId { get; set; }
        public string? ClientSecret { get; set; }
        public string? Scopes { get; set; }
        public string? AuthorizeParameters { get; set; }
        public string? TokenAuth { get; set; }
        public string? Username { get; set; }
        public string? Password { get; set; }

        /// <summary><c>New</c>, <c>Connected</c>, <c>NeedsAuthorizing</c> or <c>Error</c>.</summary>
        public string Status { get; set; } = null!;

        public string? LastError { get; set; }
        public DateTime? AccessTokenExpiresOn { get; set; }
        public bool HasRefreshToken { get; set; }
        public string? AuthorizedBy { get; set; }
        public DateTime? AuthorizedOn { get; set; }

        /// <summary>What a setting writes to use it, as <c>{{connections.NAME.accessToken}}</c>.</summary>
        public string Reference { get; set; } = null!;

        /// <summary>What refers to it by name. Only when one connection is read; null in the list.</summary>
        public List<ConnectionUse>? UsedBy { get; set; }

        /// <summary>How many things refer to it by name. In the list and when one connection is read.</summary>
        public int? UsedByCount { get; set; }

        /// <summary>What a test just did. Only in a test's answer.</summary>
        public ConnectionTestOutcome? Test { get; set; }
    }

    /// <summary>What testing a connection did, beyond the status it left.</summary>
    public class ConnectionTestOutcome
    {
        /// <summary>A new access token was had.</summary>
        public bool Renewed { get; set; }

        /// <summary>The provider sent a new refresh token, which is now the one kept.</summary>
        public bool RefreshTokenRotated { get; set; }
    }

    /// <summary>Something whose settings refer to a connection.</summary>
    public class ConnectionUse
    {
        /// <summary><c>subscription</c>, <c>notification channel</c>, <c>notifier</c>, <c>retry policy</c>, <c>partner</c> or <c>global values</c>.</summary>
        public string Kind { get; set; } = null!;

        /// <summary>Its id: a number, or a global values set's own id.</summary>
        public string Id { get; set; } = null!;

        public string Name { get; set; } = null!;
    }

    /// <summary>The address providers send people back to after they approve a connection.</summary>
    public class ConnectionRedirect
    {
        /// <summary>To register at the provider as the redirect URI, exactly as written.</summary>
        public string RedirectUri { get; set; } = null!;
    }

    /// <summary>
    /// What a connection is created or changed with. A secret sent as <c>__private__</c>, or not
    /// sent, keeps the one stored.
    /// </summary>
    public class ConnectionSave
    {
        public string Name { get; set; } = null!;
        public string Grant { get; set; } = null!;
        public string? AuthorizeUrl { get; set; }
        public string? TokenUrl { get; set; }
        public string? ClientId { get; set; }
        public string? ClientSecret { get; set; }
        public string? Scopes { get; set; }
        public string? AuthorizeParameters { get; set; }
        public string? TokenAuth { get; set; }
        public string? Username { get; set; }
        public string? Password { get; set; }
    }

    public class ConnectionAuthorize
    {
    }

    public class ConnectionAuthorizeResult
    {
        /// <summary>The provider's approval page to send the browser to.</summary>
        public string Url { get; set; } = null!;
    }

    /// <summary>
    /// An app starting a connection's approval for a person of its own, who returns to the app afterwards
    /// rather than to Bitween's pages.
    /// </summary>
    public class ConnectionApprove
    {
        /// <summary>The connection's name, as settings refer to it.</summary>
        public string? Name { get; set; }

        /// <summary>
        /// Where the person is sent back to once the provider answered, with <c>result=connected</c>, or
        /// <c>result=error</c> and an <c>error</c> code, and <c>connection</c>. Must be on this Bitween's
        /// <c>ConnectionReturnUrls</c>.
        /// </summary>
        public string? ReturnUrl { get; set; }

        /// <summary>
        /// Optional: who the app is approving for, such as its user's email, kept with the app's name as
        /// who authorized the connection.
        /// </summary>
        public string? OnBehalfOf { get; set; }
    }

    public class ConnectionApproveResult
    {
        /// <summary>The provider's approval page to send the person's browser to.</summary>
        public string Url { get; set; } = null!;

        /// <summary>When the approval can no longer be finished (UTC); after it, start another.</summary>
        public DateTime ExpiresOn { get; set; }
    }

    /// <summary>What the provider sent the browser back to <c>/oauth-callback</c> with.</summary>
    public class ConnectionComplete
    {
        public string? Code { get; set; }
        public string? State { get; set; }
    }

    public class ConnectionTest
    {
    }

    public class ConnectionDelete
    {
    }
}

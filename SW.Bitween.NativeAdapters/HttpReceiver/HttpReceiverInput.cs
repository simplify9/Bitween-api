using System.ComponentModel;
using System.ComponentModel.DataAnnotations;

namespace SW.Bitween.NativeAdapters.HttpReceiver;

public class HttpReceiverInput
{
    [Description("How to sign in to the endpoint: ApiKey, Basic, Bearer, OAuth2 (client credentials) or Login (a sign-in request that answers with a token). Empty sends no credentials.")]
    public string? AuthType { get; set; }
    [Secure]
    [Description("API key, sent as the ApiKey header with the ApiKey authentication type.")]
    public string? ApiKey { get; set; }
    [Description("Address the token is asked from, with the OAuth2 and Login authentication types.")]
    public string? LoginUrl { get; set; }
    [Description("Username for Basic and Login authentication.")]
    public string? LoginUsername { get; set; }
    [Secure]
    [Description("Password for Basic and Login authentication, and the token for Bearer: {{connections.NAME.accessToken}} works here.")]
    public string? LoginPassword { get; set; }
    [Description("Optional custom login request (Login auth type). Put the real username and password in LoginUsername and LoginPassword, then write {{username}} and {{password}} here where they belong, e.g. {\"email\":\"{{username}}\",\"password\":\"{{password}}\"}. This field is not hidden, so never type a secret into it directly. Leave empty to send the default body.")]
    public string? LoginBody { get; set; }
    [Description("Optional path to the token in the login response (e.g. token, data.access_token). Empty reads the 'jwt' field.")]
    public string? LoginTokenPath { get; set; }
    [Description("How the login request is sent (Login auth type): application/json (the default) or application/x-www-form-urlencoded, for token endpoints that take form fields. Either way LoginBody is written as a flat JSON object.")]
    public string? LoginContentType { get; set; }
    [Description("Where the login reply says how long the token lasts (Login auth type): seconds, or the date and time it expires (e.g. expires_in, data.expiresAt). Empty reads expires_in.")]
    public string? LoginExpiresInPath { get; set; }
    [Description("How long to reuse the token when the login reply doesn't say and the token isn't a JWT (Login auth type). Default 300. 0 signs in for every message, never reusing a token.")]
    public int? LoginTokenLifetimeSeconds { get; set; }
    [Description("Where the token goes on each request (Login auth type): 'Name: value' with {{token}} in the value, e.g. 'X-Auth-Token: {{token}}' or 'Authorization: Token {{token}}'. Empty sends 'Authorization: Bearer {{token}}'.")]
    public string? LoginTokenHeader { get; set; }

    [Required]
    [Description("The source HTTP endpoint URL to pull data from.")]
    public string Url { get; set; } = string.Empty;

    [Secure]
    [Description("Additional HTTP headers, one Name: value per line.")]
    public string? Headers { get; set; }
    [Description("OAuth2 client ID.")]
    public string? ClientId { get; set; }
    [Secure]
    [Description("OAuth2 client secret.")]
    public string? ClientSecret { get; set; }

    [DefaultValue("application/json")]
    [Description("Content-Type header sent with the request (e.g. application/json, application/xml).")]
    public string ContentType { get; set; } = "application/json";

    [DefaultValue("get")]
    [Description("HTTP verb to use when pulling data (e.g. get, post).")]
    public string Verb { get; set; } = "get";

    [Description("Default request body template used when no payload is needed.")]
    public string? DefaultRequest { get; set; }

    [Description("JSON path to the array element in the response to iterate over (e.g. $.items).")]
    public string? ArrayPath { get; set; }

    [Description("Seconds to wait for the endpoint to answer before the run fails. Default 100.")]
    public int TimeoutSeconds { get; set; } = 100;

    [Description("For an API that pages its results: the path to the next page's address in each reply (e.g. next, links.next, @odata.nextLink). Pages are followed until it is empty or missing, on the same server only.")]
    public string? NextLinkPath { get; set; }

    [Description("For an API that numbers its pages: the query parameter that does it (e.g. page). Pages are asked for from PageStart up, until one has no items.")]
    public string? PageParameter { get; set; }

    [DefaultValue(1)]
    [Description("The first page's number, with PageParameter. Default 1.")]
    public int PageStart { get; set; } = 1;

    [DefaultValue(20)]
    [Description("The most pages one run reads, with NextLinkPath or PageParameter. Default 20.")]
    public int MaxPages { get; set; } = 20;
}

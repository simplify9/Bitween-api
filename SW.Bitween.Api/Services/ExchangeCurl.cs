using System;
using System.Collections.Generic;
using System.Linq;
using System.Text;
using System.Text.RegularExpressions;
using Newtonsoft.Json;
using SW.Bitween.Domain;
using SW.Bitween.Domain.Gateway;
using SW.Bitween.Model;
using SW.Bitween.NativeAdapters;
using SW.Bitween.Resources.DataSources;
using SW.Bitween.Services.Connections;

namespace SW.Bitween.Services;

/// <summary>
/// An exchange's HTTP requests as curl commands, for a person to run, import into Postman or send to a
/// colleague. Every credential is a placeholder, <c>YOUR_…</c>, which reads the same in a shell, a
/// header and an address: the command is made to be passed on.
/// </summary>
public static class ExchangeCurl
{
    /// <summary>A longer document is read from a file: Linux takes no argument over 128 KB.</summary>
    internal const int LongestInline = 100_000;

    /// <summary>What an address calls a key, beyond the names <see cref="Secrets"/> knows.</summary>
    static readonly string[] SecretQueryNames = ["key", "sig", "signature", "code", "auth", "pwd"];

    /// <summary>Headers that say how to read or answer a call. Any other may carry a key, so its value is left out.</summary>
    static readonly string[] OpenHeaders = ["accept", "accept-language", "soapaction", "user-agent"];

    static readonly Regex ConnectionToken = new(@"\{\{connections\.([A-Za-z0-9_-]+)\.([A-Za-z]+)\}\}",
        RegexOptions.IgnoreCase | RegexOptions.Compiled);

    /// <summary>The request the built-in HTTP handler makes for this document.</summary>
    /// <param name="secrets">Partner and global values marked secret, by name: they are taken out wherever they were filled in.</param>
    public static CurlCommand Sent(IReadOnlyDictionary<string, string> handlerProperties, string document, string fileName,
        IReadOnlyCollection<KeyValuePair<string, string>> secrets)
    {
        string Hide(string value)
        {
            if (string.IsNullOrEmpty(value)) return value;
            value = ConnectionToken.Replace(value, m => Placeholder($"{m.Groups[1].Value}_{m.Groups[2].Value}"));
            // Longest first, so one that is part of another doesn't leave the rest of it behind. One
            // of a character or two would take ordinary text with it, and protects nothing.
            return secrets.Where(s => s.Value?.Length > 3).OrderByDescending(s => s.Value.Length)
                .Aggregate(value, (text, secret) => text.Replace(secret.Value, Placeholder(secret.Key)));
        }

        // A reference the partner wrote went out as the text it is, so it shows as that.
        var options = ConnectionTokens.Restore(handlerProperties.ToDictionary(p => p.Key, p => Hide(p.Value)))
            .ConvertTo<HttpHandlerInput>();
        document = Hide(document);
        // The handler sends anything it doesn't know as a POST.
        var verb = options.Verb.ToUpperInvariant();
        var curl = new Command(verb is "GET" or "DELETE" or "PUT" or "PATCH" ? verb : "POST",
            WithoutKeys(NativeHttpHandler.RenderUrl(options.Url, document)));

        switch (options.AuthType)
        {
            case "ApiKey":
                curl.Header("ApiKey", Placeholder("API_KEY"));
                break;
            case "Bearer":
                curl.Header("Authorization", $"Bearer {Placeholder("TOKEN")}");
                break;
            case "Basic":
                curl.Add($"--user {Quote($"{options.LoginUsername}:{Placeholder("PASSWORD")}")}");
                break;
            case "Login":
                var (name, value) = HttpLogin.Header(options.LoginTokenHeader, Placeholder("TOKEN"));
                curl.Header(name, value);
                curl.Notes.Add($"Bitween signs in first, at {options.LoginUrl}. Put the token it answers in place of YOUR_TOKEN.");
                break;
            case "OAuth2":
                curl.Header("Authorization", $"Bearer {Placeholder("TOKEN")}");
                curl.Notes.Add($"Bitween gets a token first, from {options.LoginUrl}. Put one in place of YOUR_TOKEN.");
                break;
        }

        if (!string.IsNullOrWhiteSpace(options.SigningSecret))
        {
            foreach (var header in new[] { StandardWebhooks.IdHeader, StandardWebhooks.TimestampHeader, StandardWebhooks.SignatureHeader })
                curl.Header(header, Placeholder(header));
            curl.Notes.Add("Bitween signs this request as Standard Webhooks do. The signature is made over the id, the time and the exact body with the receiver's secret, so the three webhook- headers have to be worked out for it, with the time it is sent.");
        }

        foreach (var (header, value) in HeaderList.Parse(options.Headers))
            curl.Header(header, OpenHeaders.Contains(header.ToLowerInvariant()) ? value : Placeholder(header));
        if (!string.IsNullOrEmpty(options.CorrelationId))
            curl.Header("request-context-correlation-id", options.CorrelationId);

        if (verb == "GET") return curl.Done();

        var body = string.IsNullOrEmpty(document) ? options.DefaultRequest ?? "" : document;
        switch (options.ContentType.ToLowerInvariant())
        {
            case "application/x-www-form-urlencoded":
                foreach (var (field, value) in JsonConvert.DeserializeObject<Dictionary<string, string>>(body) ?? [])
                    curl.Add($"--data {Quote($"{FormEncoded(field)}={FormEncoded(value)}")}");
                break;
            case "multipart/form-data":
                curl.FromFile($"--form {Quote($"file=@{fileName}")}", fileName, "It is sent as a file.");
                break;
            default:
                curl.Body(body, $"{options.ContentType}; charset=utf-8", fileName);
                break;
        }
        return curl.Done();
    }

    /// <summary>The call that brought the document in through an API gateway.</summary>
    public static CurlCommand Received(ApiGateway gateway, string baseUrl, string keyHeader, string document,
        string contentType, string fileName)
    {
        var curl = new Command("POST", $"{baseUrl}/api/gateway/{gateway.UrlName}/async");
        switch (gateway.AuthMethod)
        {
            case GatewayAuthMethod.Jwt:
                curl.Header("Authorization", $"Bearer {Placeholder("TOKEN")}");
                break;
            case GatewayAuthMethod.Signature:
                curl.Header(gateway.SignatureHeader, Placeholder("SIGNATURE"));
                curl.Notes.Add("This gateway checks a signature made over the exact body, so YOUR_SIGNATURE has to be worked out for it.");
                break;
            default:
                curl.Header(string.IsNullOrWhiteSpace(gateway.PartnerKeyHeader) ? keyHeader : gateway.PartnerKeyHeader,
                    Placeholder("PARTNER_KEY"));
                break;
        }
        curl.Body(document, contentType, fileName);
        return curl.Done();
    }

    /// <summary>The address, with the value of any query parameter named like a key taken out, and any sign-in in it.</summary>
    static string WithoutKeys(Uri uri)
    {
        var address = uri.GetComponents(UriComponents.SchemeAndServer | UriComponents.Path, UriFormat.UriEscaped);
        if (uri.Query.Length < 2) return address;
        return address + "?" + string.Join('&', uri.Query[1..].Split('&').Select(pair =>
        {
            var name = pair.Split('=', 2)[0];
            var plain = Uri.UnescapeDataString(name).Replace("_", "").Replace("-", "");
            return pair.Contains('=') && Secrets.IsSecret(plain, SecretQueryNames) ? $"{name}={Placeholder(name)}" : pair;
        }));
    }

    internal static string Placeholder(string name) =>
        "YOUR_" + Regex.Replace(name, "[^A-Za-z0-9]+", "_").Trim('_').ToUpperInvariant();

    /// <summary>As the handler sends it. Not left to curl's --data-urlencode: Postman reads a + in that as a space, and refuses a %.</summary>
    static string FormEncoded(string value) => Uri.EscapeDataString(value ?? "").Replace("%20", "+");

    /// <summary>One shell argument, whatever is in it: only a single quote means anything between single quotes.</summary>
    internal static string Quote(string value) => $"'{value.Replace("'", @"'\''")}'";

    /// <summary>A command being put together, one option to a line.</summary>
    sealed class Command
    {
        readonly StringBuilder text;
        public List<string> Notes { get; } = [];

        public Command(string method, string url)
        {
            text = new StringBuilder($"curl --request {method} {Quote(url)}");
            // curl reads [ ] and { } in an address as a list of addresses.
            if (url.AsSpan().IndexOfAny("[]{}") >= 0) Add("--globoff");
        }

        public void Add(string option) => text.Append(" \\\n  ").Append(option);

        public void Header(string name, string value) => Add($"--header {Quote($"{name}: {value}")}");

        public void Body(string body, string contentType, string fileName)
        {
            Header("Content-Type", contentType);
            if (Encoding.UTF8.GetByteCount(body) <= LongestInline) Add($"--data-raw {Quote(body)}");
            else FromFile($"--data-binary {Quote($"@{fileName}")}", fileName, "It is too long to paste.");
        }

        public void FromFile(string option, string fileName, string why)
        {
            Add(option);
            Notes.Add($"{why} Download the document from this exchange, and run the command where it is saved as {fileName}. In Postman, choose that file as the body.");
        }

        public CurlCommand Done() => new() { Command = text.ToString(), Notes = Notes };
    }
}

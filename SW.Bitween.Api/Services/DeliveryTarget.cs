using System;
using System.Collections.Generic;

namespace SW.Bitween.Services;

/// <summary>
/// Where a subscription delivers, in a few words for a route's card: the host and path an HTTP
/// request goes to, the folder an upload lands in, the bucket, the mailbox. Read from the built-in
/// handlers' own settings only, and only the ones that say where - never a password, a key, a
/// connection string, a query string or a webhook's address, which is itself the secret. A custom
/// adapter's settings mean nothing here, so it has none.
/// </summary>
public static class DeliveryTarget
{
    const int MaxLength = 120;

    public static string Of(string handlerId, IReadOnlyDictionary<string, string> properties)
    {
        if (string.IsNullOrEmpty(handlerId)) return null;
        properties ??= new Dictionary<string, string>();
        string Get(string key) => properties.TryGetValue(key, out var value) && !string.IsNullOrWhiteSpace(value) ? value.Trim() : null;

        var target = handlerId switch
        {
            "NativeHttpHandler" => Http(Get("Url")),
            "NativeSftpUploadHandler" or "NativeFtpUploadHandler" or "NativeRebexFtpUploadHandler" =>
                Join(Get("Host"), Get("TargetPath")),
            "NativeS3UploadHandler" => Get("BucketName") is { } bucket ? Join($"s3://{bucket}", Get("FolderName")) : null,
            "NativeAzureBlobUploadHandler" => Get("ContainerName"),
            "NativeSmtpHandler" or "NativeEmailMessageHandler" => Get("To"),
            "NativeSlackMessageHandler" => "Slack",
            "NativeTeamsMessageHandler" => "Microsoft Teams",
            _ => null,
        };
        return target is { Length: > MaxLength } ? target[..(MaxLength - 1)] + "…" : target;
    }

    /// <summary>The host and path: no scheme, no sign-in, no query string (which can carry a key).</summary>
    static string Http(string url)
    {
        if (url == null) return null;
        var withoutQuery = url.Split('?', '#')[0];
        // A token in it ({{partner.host}}) isn't a URL yet; it reads as it is, less what would be a sign-in.
        if (!Uri.TryCreate(withoutQuery, UriKind.Absolute, out var uri))
            return withoutQuery.Contains('@') ? withoutQuery[(withoutQuery.LastIndexOf('@') + 1)..] : withoutQuery;
        var port = uri.IsDefaultPort ? "" : $":{uri.Port}";
        return $"{uri.Host}{port}{uri.AbsolutePath.TrimEnd('/')}";
    }

    static string Join(string host, string path) =>
        host == null ? path : path == null ? host : $"{host.TrimEnd('/')}/{path.TrimStart('/')}";
}

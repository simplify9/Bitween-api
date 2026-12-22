using System.Security.Cryptography;
using System.Text;

namespace SW.Bitween.NativeAdapters;

/// <summary>
/// Signing as the Standard Webhooks specification has it (standardwebhooks.com), so a receiver can
/// check a request with any of its ready-made libraries: <c>webhook-id</c>, <c>webhook-timestamp</c>
/// in Unix seconds, and <c>webhook-signature</c>, <c>v1,</c> then base64 HMAC-SHA256 of
/// <c>id.timestamp.body</c> keyed with the secret's bytes.
/// </summary>
internal static class StandardWebhooks
{
    public const string IdHeader = "webhook-id";
    public const string TimestampHeader = "webhook-timestamp";
    public const string SignatureHeader = "webhook-signature";
    const string SecretPrefix = "whsec_";

    /// <summary>
    /// The signature header's value: one <c>v1,…</c> per secret, separated by spaces, which is how a
    /// receiver part-way through replacing its secret accepts either.
    /// </summary>
    public static string Sign(string secrets, string id, long timestamp, byte[] body)
    {
        var signed = Encoding.UTF8.GetBytes($"{id}.{timestamp}.").Concat(body).ToArray();
        return string.Join(' ', Keys(secrets).Select(key => "v1," + Convert.ToBase64String(HMACSHA256.HashData(key, signed))));
    }

    static IEnumerable<byte[]> Keys(string secrets)
    {
        var any = false;
        foreach (var secret in secrets.Split((char[]?)null, StringSplitOptions.RemoveEmptyEntries))
        {
            var encoded = secret.StartsWith(SecretPrefix, StringComparison.Ordinal) ? secret[SecretPrefix.Length..] : secret;
            byte[] key;
            try { key = Convert.FromBase64String(encoded); }
            // Never the secret itself in the message: it would be logged with the failure.
            catch (FormatException) { throw new SW.PrimitiveTypes.SWException("SigningSecret is not a whsec_ secret: whsec_ followed by base64."); }
            if (key.Length == 0) throw new SW.PrimitiveTypes.SWException("SigningSecret is empty after whsec_.");
            any = true;
            yield return key;
        }
        if (!any) throw new SW.PrimitiveTypes.SWException("SigningSecret holds no secret.");
    }
}

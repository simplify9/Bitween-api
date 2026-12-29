extern alias BouncyCastle2;

using System;
using System.Collections.Generic;
using System.Linq;
using System.Threading.Tasks;
using BouncyCastle2::Org.BouncyCastle.Crypto.Parameters;
using BouncyCastle2::Org.BouncyCastle.Security;
using SW.PrimitiveTypes;

namespace SW.Bitween.Services.Marketplace;

/// <summary>
/// Which registry keys this Bitween takes a signature from. With no root key set, the keys in
/// Settings. With one, the keys in a keyset the root signed, and no others: the keys in Settings are
/// then not used at all, so a signing key the registry has dropped stops being trusted here without
/// anyone editing this Bitween.
/// </summary>
/// <remarks>
/// Fails closed like every other check: a keyset that can't be fetched, has no root signature, or
/// whose signature doesn't verify gives no keys, and whatever needed them is refused. The message the
/// root signed is rebuilt here from the keys themselves, never taken from the registry's answer, so a
/// signature over one list of keys can't be served beside another. A keyset carries no date, so an
/// old one the root really signed still verifies: dropping a key protects a Bitween that fetches the
/// keyset, not one handed an old bundle.
/// </remarks>
public class RegistryTrust(BitweenOptions options, RegistryClient registry)
{
    /// <summary>Whether a root key is set, so keys come from a signed keyset and not from Settings.</summary>
    public bool Pinned => !string.IsNullOrWhiteSpace(options.RegistryRootKey);

    /// <summary>The keys to check a signature the registry just sent: its keyset, fetched now, when a root is pinned.</summary>
    public async Task<IReadOnlyList<Ed25519PublicKeyParameters>> KeysAsync() =>
        Pinned ? FromKeyset(await registry.KeysAsync(), "the registry") : FromSettings();

    /// <summary>The keys to check what a bundle holds: its own keys.json when a root is pinned, which is as good as the root's signature on it.</summary>
    public IReadOnlyList<Ed25519PublicKeyParameters> KeysForBundle(RegistryKeyset bundled) =>
        Pinned ? FromKeyset(bundled, "the bundle") : FromSettings();

    IReadOnlyList<Ed25519PublicKeyParameters> FromSettings()
    {
        var (trusted, unreadable) = RegistrySignatures.TrustedKeys(options.RegistryTrustedKeys);
        if (unreadable.Count > 0)
            throw new SWValidationException("REGISTRY_KEYS",
                $"Some registry signing keys in Settings can't be read: {string.Join(", ", unreadable)}.");
        if (trusted.Count == 0)
            throw new SWValidationException("REGISTRY_KEYS",
                "No registry signing keys are set, so nothing from the registry can be verified. Add them under Settings, Marketplace.");
        return trusted;
    }

    IReadOnlyList<Ed25519PublicKeyParameters> FromKeyset(RegistryKeyset keyset, string from)
    {
        Ed25519PublicKeyParameters root;
        try
        {
            root = RegistrySignatures.ReadPublic(options.RegistryRootKey);
        }
        catch (Exception ex) when (ex is FormatException or ArgumentException or InvalidCastException or SecurityUtilityException or System.IO.IOException)
        {
            throw new SWValidationException("REGISTRY_KEYS", "The registry root key in Settings can't be read. It is an Ed25519 public key, base64 or PEM.");
        }

        if (keyset?.Keys is not { Count: > 0 } || keyset.Keys.Any(k => string.IsNullOrWhiteSpace(k?.KeyId) || string.IsNullOrWhiteSpace(k.PublicKey)))
            throw new SWValidationException("REGISTRY_KEYS",
                $"A registry root key is set, and {from} gave no signing keys to check against it. Nothing was trusted.");
        if (string.IsNullOrWhiteSpace(keyset.RootSignature))
            throw new SWValidationException("REGISTRY_KEYS",
                $"A registry root key is set, but {from}'s signing keys carry no root signature. Nothing was trusted. Clear the root key under Settings, Marketplace, only if this registry has no root.");
        if (!RegistrySignatures.Verify(root, RegistrySignatures.KeysetMessage(keyset.Keys), keyset.RootSignature))
            throw new SWValidationException("REGISTRY_KEYS",
                $"The signing keys {from} gave aren't signed by the registry root key in Settings. Nothing was trusted.");

        try
        {
            return keyset.Keys.Select(k => RegistrySignatures.ReadPublic(k.PublicKey)).ToList();
        }
        catch (Exception ex) when (ex is FormatException or ArgumentException or InvalidCastException or SecurityUtilityException or System.IO.IOException)
        {
            throw new SWValidationException("REGISTRY_KEYS", $"A signing key {from} gave, though signed by the root, can't be read. Nothing was trusted.");
        }
    }
}

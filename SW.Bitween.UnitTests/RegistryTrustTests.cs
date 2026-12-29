extern alias BouncyCastle2;

using System;
using System.Collections.Generic;
using System.Linq;
using System.Net;
using System.Net.Http;
using System.Text;
using System.Text.Json;
using System.Threading;
using System.Threading.Tasks;
using BouncyCastle2::Org.BouncyCastle.Crypto.Parameters;
using BouncyCastle2::Org.BouncyCastle.Crypto.Signers;
using BouncyCastle2::Org.BouncyCastle.Security;
using BouncyCastle2::Org.BouncyCastle.X509;
using Microsoft.VisualStudio.TestTools.UnitTesting;
using SW.Bitween.Services.Marketplace;
using SW.PrimitiveTypes;

namespace SW.Bitween.UnitTests;

/// <summary>
/// Which registry keys are trusted: the ones in Settings, or, once a root key is pinned, only the
/// ones in a keyset that root signed.
/// </summary>
[TestClass]
[DoNotParallelize]
public class RegistryTrustTests
{
    static readonly DateTime Epoch = new(1970, 1, 1, 0, 0, 0, DateTimeKind.Utc);

    static Ed25519PrivateKeyParameters NewKey() => new(new SecureRandom());

    static string Text(Ed25519PrivateKeyParameters key) =>
        Convert.ToBase64String(SubjectPublicKeyInfoFactory.CreateSubjectPublicKeyInfo(key.GeneratePublicKey()).GetDerEncoded());

    static string Sign(Ed25519PrivateKeyParameters key, string message)
    {
        var signer = new Ed25519Signer();
        signer.Init(true, key);
        var bytes = Encoding.UTF8.GetBytes(message);
        signer.BlockUpdate(bytes, 0, bytes.Length);
        return Convert.ToBase64String(signer.GenerateSignature());
    }

    static RegistryKeyset Keyset(Ed25519PrivateKeyParameters root, params (string Id, Ed25519PrivateKeyParameters Key)[] keys)
    {
        var list = keys.Select(k => new RegistryKeysetKey(k.Id, Text(k.Key), Epoch, null)).ToList();
        var message = RegistrySignatures.KeysetMessage(list);
        return new RegistryKeyset(list, keys[0].Id, message, root == null ? null : Text(root), root == null ? null : Sign(root, message));
    }

    sealed class Answers(Func<string> keys) : HttpMessageHandler
    {
        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken) =>
            Task.FromResult(request.RequestUri!.AbsolutePath == "/v1/keys"
                ? new HttpResponseMessage(HttpStatusCode.OK) { Content = new StringContent(keys(), Encoding.UTF8, "application/json") }
                : new HttpResponseMessage(HttpStatusCode.NotFound));
    }

    static RegistryTrust Trust(BitweenOptions options, RegistryKeyset served)
    {
        RegistryClient.HandlerOverride = () => new Answers(() => JsonSerializer.Serialize(served, new JsonSerializerOptions(JsonSerializerDefaults.Web)));
        return new RegistryTrust(options, new RegistryClient(options));
    }

    [TestCleanup]
    public void Reset() => RegistryClient.HandlerOverride = null;

    static async Task<string> Refused(Func<Task> act)
    {
        var ex = await Assert.ThrowsExceptionAsync<SWValidationException>(act);
        return ex.Message;
    }

    [TestMethod]
    public void The_keyset_message_is_the_registrys()
    {
        // The registry's own format, line for line: an id, the key, when it starts, when it ends or a dash, in id order.
        var message = RegistrySignatures.KeysetMessage(
        [
            new RegistryKeysetKey("2027-01", "KEYB", new DateTime(2027, 1, 1, 0, 0, 0, DateTimeKind.Utc), null),
            new RegistryKeysetKey("2026-10", "KEYA", Epoch, new DateTime(2027, 6, 30, 12, 0, 0, DateTimeKind.Utc)),
        ]);
        Assert.AreEqual(
            "bitween-registry/v1/keyset\n2026-10 KEYA 1970-01-01T00:00:00Z 2027-06-30T12:00:00Z\n2027-01 KEYB 2027-01-01T00:00:00Z -",
            message);
    }

    [TestMethod]
    public async Task With_no_root_the_keys_in_settings_are_trusted_and_the_registry_is_not_asked()
    {
        var online = NewKey();
        var options = new BitweenOptions { RegistryUrl = "https://registry.test", RegistryTrustedKeys = Text(online) };
        RegistryClient.HandlerOverride = () => new Answers(() => throw new InvalidOperationException("asked for the keyset"));
        var trust = new RegistryTrust(options, new RegistryClient(options));

        Assert.IsFalse(trust.Pinned);
        var keys = await trust.KeysAsync();
        Assert.AreEqual(1, keys.Count);
        Assert.IsTrue(RegistrySignatures.VerifyAny(keys, "m", Sign(online, "m")));
        Assert.AreEqual(1, trust.KeysForBundle(null).Count);
    }

    [TestMethod]
    public async Task With_a_root_the_keys_the_root_signed_are_trusted_and_the_ones_in_settings_are_not()
    {
        var root = NewKey();
        var inSettings = NewKey();
        var current = NewKey();
        var options = new BitweenOptions { RegistryUrl = "https://registry.test", RegistryTrustedKeys = Text(inSettings), RegistryRootKey = Text(root) };
        var served = Keyset(root, ("2026-10", current));

        var keys = await Trust(options, served).KeysAsync();
        Assert.IsTrue(RegistrySignatures.VerifyAny(keys, "m", Sign(current, "m")), "a key the root signed, never put in Settings");
        Assert.IsFalse(RegistrySignatures.VerifyAny(keys, "m", Sign(inSettings, "m")), "a key in Settings the root never signed");

        // A bundle's own keyset counts the same way.
        Assert.AreEqual(1, Trust(options, served).KeysForBundle(served).Count);
    }

    [TestMethod]
    public async Task A_keyset_the_root_did_not_sign_gives_no_keys()
    {
        var root = NewKey();
        var options = new BitweenOptions { RegistryUrl = "https://registry.test", RegistryRootKey = Text(root) };
        var good = Keyset(root, ("2026-10", NewKey()));

        // No root signature at all: what a registry without a root, or one pretending to be it, serves.
        StringAssert.Contains(await Refused(() => Trust(options, Keyset(null, ("2026-10", NewKey()))).KeysAsync()), "no root signature");

        // Signed by some other key that calls itself the root.
        StringAssert.Contains(await Refused(() => Trust(options, Keyset(NewKey(), ("2026-10", NewKey()))).KeysAsync()), "aren't signed");

        // A real signature, served beside a list with one more key in it; the message it sends is not what is checked.
        var padded = good with { Keys = [.. good.Keys, new RegistryKeysetKey("2026-11", Text(NewKey()), Epoch, null)] };
        StringAssert.Contains(await Refused(() => Trust(options, padded).KeysAsync()), "aren't signed");

        // A key swapped under the same id, or its dates stretched.
        var swapped = good with { Keys = [good.Keys[0] with { PublicKey = Text(NewKey()) }] };
        StringAssert.Contains(await Refused(() => Trust(options, swapped).KeysAsync()), "aren't signed");
        var stretched = good with { Keys = [good.Keys[0] with { NotAfter = new DateTime(2030, 1, 1, 0, 0, 0, DateTimeKind.Utc) }] };
        StringAssert.Contains(await Refused(() => Trust(options, stretched).KeysAsync()), "aren't signed");

        // Nothing at all, and a bundle with no keyset.
        StringAssert.Contains(await Refused(() => Trust(options, good with { Keys = [] }).KeysAsync()), "no signing keys");
        Assert.ThrowsException<SWValidationException>(() => Trust(options, good).KeysForBundle(null));

        // And the good one still passes.
        Assert.AreEqual(1, (await Trust(options, good).KeysAsync()).Count);
    }

    [TestMethod]
    public async Task A_root_key_that_cannot_be_read_trusts_nothing()
    {
        var options = new BitweenOptions { RegistryUrl = "https://registry.test", RegistryRootKey = "not-a-key" };
        StringAssert.Contains(await Refused(() => Trust(options, Keyset(NewKey(), ("k", NewKey()))).KeysAsync()), "can't be read");
    }

    [TestMethod]
    public void Bitween_ships_with_no_root_pinned()
    {
        // Simplify9's registry has no root yet; until it does, the shipped signing key is what is trusted.
        Assert.IsTrue(string.IsNullOrEmpty(new BitweenOptions().RegistryRootKey));
    }
}

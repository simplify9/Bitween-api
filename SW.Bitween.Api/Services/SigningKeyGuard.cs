using System;
using System.Security.Cryptography;
using System.Text;

namespace SW.Bitween.Services
{
    /// <summary>
    /// Refuses to start on a token signing key that cannot be trusted: none at all, or the sample
    /// that shipped as the deployment chart's default.
    /// </summary>
    /// <remarks>
    /// Checked in every environment. The chart's default environment was Development, so exempting
    /// it would have exempted the deployments most likely to be running an untouched chart. Only the
    /// SHA-256 of the sample is kept here (upper-case hex of its UTF-8 bytes).
    /// </remarks>
    public static class SigningKeyGuard
    {
        private const string SampleSigningKeySha256 = "4872B705FEEE42CF9DF316DD6504F2829467B8287DF7BD5B9FF12FD31FB43459";

        public static void Check(string key)
        {
            if (string.IsNullOrWhiteSpace(key))
                throw new InvalidOperationException(
                    "Token:Key is not configured. Set it (env: Token__Key) to a random secret unique to " +
                    "this deployment - tokens cannot be trusted without one.");

            if (IsSample(key))
                throw new InvalidOperationException(
                    "Token:Key is still the sample value that used to ship as the default in " +
                    "the deployment chart, and it is published in a public repository - anyone can " +
                    "mint a valid token with it. Set Token:Key (env: Token__Key) to a random " +
                    "secret unique to this deployment. Doing so signs out everyone holding a " +
                    "token issued under the old key, which is the intended outcome.");
        }

        public static bool IsSample(string key) =>
            string.Equals(Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(key))),
                SampleSigningKeySha256, StringComparison.Ordinal);
    }
}

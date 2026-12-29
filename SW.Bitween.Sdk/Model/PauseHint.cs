using System;
using System.Text.RegularExpressions;

namespace SW.Bitween.Model
{
    /// <summary>
    /// An adapter saying the destination asked not to be sent anything more: an error whose message
    /// starts with <c>{{pauseSubscription}}</c>, as when a webhook receiver answered 410 Gone.
    /// Bitween then pauses the subscription at once, whatever its failure limit, and what arrives
    /// meanwhile waits on hold until someone resumes it.
    /// </summary>
    /// <remarks>
    /// Text for the same reason as <see cref="AutoRetry.RetryAfterHint"/>: an adapter's error reaches
    /// Bitween as text from every runtime, a packaged adapter's inside another exception. Read only where
    /// an exception's own message starts (<see cref="AdapterErrorMarker.MessageStart"/>), so a partner's
    /// reply quoted in a message can't set it.
    /// </remarks>
    public static class PauseHint
    {
        /// <summary>What an adapter starts its error message with to pause its subscription.</summary>
        public const string Prefix = "{{pauseSubscription}}";

        static readonly Regex Marker = new(AdapterErrorMarker.MessageStart + @"\{\{pauseSubscription\}\}",
            RegexOptions.Compiled | RegexOptions.CultureInvariant, TimeSpan.FromMilliseconds(200));

        /// <summary>Whether an error asks for its subscription to be paused.</summary>
        /// <param name="error">The error as Bitween records it: the exception's type name, ": ", its message, and so on.</param>
        public static bool Read(string error)
        {
            if (string.IsNullOrEmpty(error)) return false;
            try { return Marker.IsMatch(error); }
            catch (RegexMatchTimeoutException) { return false; }
        }
    }
}

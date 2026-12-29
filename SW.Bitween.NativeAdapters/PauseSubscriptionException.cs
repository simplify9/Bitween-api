namespace SW.Bitween.NativeAdapters;

/// <summary>
/// A built-in adapter saying the destination asked not to be sent anything more: its message starts
/// with <c>{{pauseSubscription}}</c>, which Bitween reads to pause the subscription at once (the SDK's
/// <c>PauseHint</c>). The rest of the message is what the destination answered, as it is for any
/// other failed delivery.
/// </summary>
public class PauseSubscriptionException(string answer) : Exception(Marker + " " + answer)
{
    const string Marker = "{{pauseSubscription}}";

    /// <summary>
    /// What a partner answered, for quoting in an error, with the marker's braces taken off: only an
    /// adapter may ask for a pause, however a reply is worded.
    /// </summary>
    internal static string Quoted(string? reply) => reply?.Replace(Marker, "pauseSubscription") ?? "";
}

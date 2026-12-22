namespace SW.Bitween.NativeAdapters;

/// <summary>
/// A built-in adapter saying the destination asked not to be sent anything more: its message starts
/// with <c>{{pauseSubscription}}</c>, which Bitween reads to pause the subscription at once (the SDK's
/// <c>PauseHint</c>). The rest of the message is what the destination answered, as it is for any
/// other failed delivery.
/// </summary>
public class PauseSubscriptionException(string answer) : Exception("{{pauseSubscription}} " + answer);

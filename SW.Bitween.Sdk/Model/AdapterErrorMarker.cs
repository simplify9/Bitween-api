namespace SW.Bitween.Model
{
    /// <summary>
    /// Where an adapter's marker counts in an error, for <see cref="PauseHint"/> and
    /// <see cref="AutoRetry.RetryAfterHint"/>.
    /// </summary>
    internal static class AdapterErrorMarker
    {
        /// <summary>
        /// The start of an exception's own message: at the start of the error, after the
        /// <c> ---&gt; </c> of an inner exception, or after the <c>{{error}}</c> a classic adapter's comes
        /// behind, each time followed by nothing but exception names. A packaged adapter's has two: the
        /// host's, then its own, which is whatever its author called it. A partner's reply quoted in a
        /// message is none of these, even right after a status such as <c>InternalServerError: </c>.
        /// </summary>
        public const string MessageStart = @"(?:\A| ---> |\{\{error\}\})(?:[^\s:]*(?:Exception|Error): )+";
    }
}

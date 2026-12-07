using SW.Bitween.Model;
using SW.PrimitiveTypes;

namespace SW.Bitween.Domain.Gateway;

/// <summary>
/// One level that can set how a partner's sync gateway calls are answered: a gateway, a partner, or a
/// partner on one gateway. Null follows the level above; the most specific level that sets one wins.
/// </summary>
public interface ISyncAnswerLevel
{
    /// <summary>What a failed answer says about the error, on a gateway with clear answers.</summary>
    SyncErrorDetail? ErrorDetail { get; set; }

    /// <summary>The longest a /sync call waits for its result before answering 202.</summary>
    int? LongestSyncWaitSeconds { get; set; }
}

/// <summary>
/// The levels, most specific first: the partner on this gateway, the partner on every gateway, the
/// gateway, then Settings. Each level that sets a value ignores the ones above it.
/// </summary>
public static class SyncAnswerLevels
{
    public const int MinWaitSeconds = 1;

    /// <summary>A native adapter is stopped after 900 seconds by default; a call held longer can't be answered by it.</summary>
    public const int MaxWaitSeconds = 900;

    public static (SyncErrorDetail ErrorDetail, int LongestWaitSeconds) Resolve(
        BitweenOptions options, ISyncAnswerLevel gateway, ISyncAnswerLevel partner, ISyncAnswerLevel attachment) => (
        attachment?.ErrorDetail ?? partner?.ErrorDetail ?? gateway?.ErrorDetail ?? options.SyncErrorDetail,
        attachment?.LongestSyncWaitSeconds ?? partner?.LongestSyncWaitSeconds ?? gateway?.LongestSyncWaitSeconds
        ?? options.MaxResponseWaitSeconds);

    public static SyncAnswerSettings Read(ISyncAnswerLevel level) => new()
    {
        ErrorDetail = level.ErrorDetail,
        LongestWaitSeconds = level.LongestSyncWaitSeconds,
    };

    /// <summary>Settings' values, which a gateway that sets nothing answers with.</summary>
    public static SyncAnswerSettings Defaults(BitweenOptions options) => new()
    {
        ErrorDetail = options.SyncErrorDetail,
        LongestWaitSeconds = options.MaxResponseWaitSeconds,
    };

    /// <summary>Replaces both values; null leaves the level as it is, as a client that doesn't know them sends.</summary>
    public static void Apply(ISyncAnswerLevel level, SyncAnswerSettings settings)
    {
        if (settings == null) return;
        if (settings.LongestWaitSeconds is < MinWaitSeconds or > MaxWaitSeconds)
            throw new SWValidationException("LONGEST_WAIT_OUT_OF_RANGE",
                $"The longest sync wait is {MinWaitSeconds} to {MaxWaitSeconds} seconds, or empty to follow the level above.");
        if (settings.ErrorDetail is { } detail && !System.Enum.IsDefined(detail))
            throw new SWValidationException("ERROR_DETAIL_INVALID", $"'{detail}' is not a way to answer with the error.");
        level.ErrorDetail = settings.ErrorDetail;
        level.LongestSyncWaitSeconds = settings.LongestWaitSeconds;
    }
}

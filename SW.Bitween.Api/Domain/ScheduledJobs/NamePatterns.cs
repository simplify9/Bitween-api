using System.Text.RegularExpressions;

namespace SW.Bitween.Domain.ScheduledJobs;

/// <summary>A route's <c>NamePattern</c>: <c>*</c> is any run of characters, <c>?</c> one, case ignored.</summary>
public static class NamePatterns
{
    public static bool Matches(string pattern, string name)
    {
        if (string.IsNullOrWhiteSpace(pattern)) return true;
        if (name == null) return false;
        var regex = "^" + Regex.Escape(pattern.Trim()).Replace(@"\*", ".*").Replace(@"\?", ".") + "$";
        return Regex.IsMatch(name, regex, RegexOptions.IgnoreCase | RegexOptions.Singleline, System.TimeSpan.FromSeconds(1));
    }
}

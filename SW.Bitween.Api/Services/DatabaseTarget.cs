using System;
using System.Data.Common;
using System.Linq;

namespace SW.Bitween.Services;

/// <summary>
/// Which database a connection string points at, for messages: the server, port and database, never
/// the credentials. Reads the connection string of any provider Bitween supports.
/// </summary>
/// <remarks>
/// It used to be read with Npgsql's builder whatever <c>DatabaseType</c> said. That builder throws on
/// keywords PostgreSQL doesn't have, such as SQL Server's <c>Initial Catalog</c>, so on SQL Server a
/// failed startup migration was reported as "Keyword not supported" and its real cause was lost.
/// </remarks>
public sealed record DatabaseTarget(string Host, string Port, string Database)
{
    private static readonly string[] HostKeys = ["Host", "Server", "Data Source", "Address", "Addr", "Network Address", "DataSource"];
    private static readonly string[] PortKeys = ["Port"];
    private static readonly string[] DatabaseKeys = ["Database", "Initial Catalog", "DB"];

    /// <summary>Shown for a part the connection string doesn't give, or one that can't be read.</summary>
    public const string Unknown = "?";

    /// <summary>Never throws: a message about a failure must not fail itself.</summary>
    public static DatabaseTarget Of(string connectionString, string databaseType)
    {
        var builder = new DbConnectionStringBuilder();
        try
        {
            builder.ConnectionString = connectionString ?? "";
        }
        catch (ArgumentException)
        {
            return new DatabaseTarget(Unknown, Unknown, Unknown);
        }

        var host = Find(builder, HostKeys);
        var port = Find(builder, PortKeys);

        // SQL Server puts the port after a comma ("tcp:db.example.com,1433") and may name the protocol.
        // MySQL uses a comma between hosts instead, so only digits after it are a port.
        if (host != null)
        {
            var comma = host.LastIndexOf(',');
            if (comma > 0 && host[(comma + 1)..].Trim() is { Length: > 0 } tail && tail.All(char.IsAsciiDigit))
            {
                port ??= host[(comma + 1)..].Trim();
                host = host[..comma].Trim();
            }
            if (host.StartsWith("tcp:", StringComparison.OrdinalIgnoreCase)) host = host[4..];
        }

        return new DatabaseTarget(
            string.IsNullOrWhiteSpace(host) ? Unknown : host,
            string.IsNullOrWhiteSpace(port) ? DefaultPort(databaseType) : port,
            Find(builder, DatabaseKeys) is { Length: > 0 } database ? database : Unknown);
    }

    private static string Find(DbConnectionStringBuilder builder, string[] keys)
    {
        foreach (var key in keys)
            if (builder.TryGetValue(key, out var value) && value?.ToString() is { Length: > 0 } text)
                return text;
        return null;
    }

    /// <summary>The port each provider uses when the connection string names none.</summary>
    private static string DefaultPort(string databaseType) => databaseType?.ToUpperInvariant() switch
    {
        "PGSQL" => "5432",
        "MSSQL" => "1433",
        "MYSQL" => "3306",
        _ => Unknown,
    };
}

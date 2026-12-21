using Microsoft.Data.SqlClient;
using Microsoft.VisualStudio.TestTools.UnitTesting;
using MySqlConnector;
using Npgsql;
using SW.Bitween.Services;

namespace SW.Bitween.UnitTests;

/// <summary>Naming the database a failed startup migration ran against, whichever provider it is.</summary>
[TestClass]
public class DatabaseTargetTests
{
    [TestMethod]
    public void A_SQL_Server_connection_string_names_its_server_and_database()
    {
        const string connectionString =
            "Server=tcp:sql01.example.local,14330;Initial Catalog=bitween;User ID=bitween;Password=secret;Encrypt=True;TrustServerCertificate=True";

        // The old message read every connection string as PostgreSQL's, which refuses this one: the
        // log then said only "Keyword not supported", and the migration's own error was lost.
        Assert.ThrowsException<System.ArgumentException>(() => new NpgsqlConnectionStringBuilder(connectionString));

        Assert.AreEqual(new DatabaseTarget("sql01.example.local", "14330", "bitween"), DatabaseTarget.Of(connectionString, "MsSql"));
    }

    [TestMethod]
    public void A_SQL_Server_instance_with_no_port_gets_the_default_one()
    {
        Assert.AreEqual(new DatabaseTarget(@"WINSRV\SQLEXPRESS", "1433", "bitween"),
            DatabaseTarget.Of(@"Data Source=WINSRV\SQLEXPRESS;Database=bitween;Integrated Security=True", "MsSql"));
    }

    [TestMethod]
    public void MySQL_names_its_server_with_DataSource_too()
    {
        // MySqlConnector takes DataSource, without the space, for the server.
        Assert.AreEqual("mysql01", new MySqlConnectionStringBuilder("DataSource=mysql01;Database=bitween").Server);
        Assert.AreEqual(new DatabaseTarget("mysql01", "3306", "bitween"), DatabaseTarget.Of("DataSource=mysql01;Database=bitween", "MySql"));
    }

    [TestMethod]
    public void PostgreSQL_and_MySQL_connection_strings_are_read_as_before()
    {
        Assert.AreEqual(new DatabaseTarget("pg.example.local", "6432", "bitween"),
            DatabaseTarget.Of("Host=pg.example.local;Port=6432;Database=bitween;Username=bitween;Password=secret", "PgSql"));
        Assert.AreEqual(new DatabaseTarget("localhost", "5432", "bitween"),
            DatabaseTarget.Of("Host=localhost;Database=bitween;Username=bitween;Password=secret", "PgSql"));
        Assert.AreEqual(new DatabaseTarget("mysql.example.local", "3306", "bitween"),
            DatabaseTarget.Of("Server=mysql.example.local;Database=bitween;Uid=bitween;Pwd=secret", "MySql"));
    }

    [TestMethod]
    public void A_MySQL_list_of_hosts_is_not_read_as_a_port()
    {
        Assert.AreEqual(new DatabaseTarget("db1,db2", "3306", "bitween"),
            DatabaseTarget.Of("Server=db1,db2;Database=bitween;Uid=bitween;Pwd=secret", "MySql"));
    }

    [TestMethod]
    public void Every_provider_reads_these_connection_strings_the_same_way()
    {
        // Keeps the keys here in step with what each provider's own builder understands.
        var sql = new SqlConnectionStringBuilder("Server=tcp:sql01,14330;Initial Catalog=bitween");
        Assert.AreEqual("tcp:sql01,14330", sql.DataSource);
        Assert.AreEqual("bitween", sql.InitialCatalog);
        var mysql = new MySqlConnectionStringBuilder("Server=mysql01;Port=3307;Database=bitween");
        Assert.AreEqual(new DatabaseTarget(mysql.Server, mysql.Port.ToString(), mysql.Database),
            DatabaseTarget.Of(mysql.ConnectionString, "MySql"));
        var pg = new NpgsqlConnectionStringBuilder("Host=pg01;Port=5433;Database=bitween");
        Assert.AreEqual(new DatabaseTarget(pg.Host, pg.Port.ToString(), pg.Database),
            DatabaseTarget.Of(pg.ConnectionString, "PgSql"));
    }

    [TestMethod]
    public void The_password_is_never_part_of_the_target()
    {
        var target = DatabaseTarget.Of("Server=sql01;Database=bitween;User ID=bitween;Password=hunter2", "MsSql");
        StringAssert.DoesNotMatch(target.ToString(), new System.Text.RegularExpressions.Regex("hunter2"));
    }

    [TestMethod]
    public void A_missing_or_broken_connection_string_never_throws()
    {
        Assert.AreEqual(new DatabaseTarget("?", "5432", "?"), DatabaseTarget.Of(null, "PgSql"));
        Assert.AreEqual(new DatabaseTarget("?", "?", "?"), DatabaseTarget.Of("Server='unterminated", "MsSql"));
        Assert.AreEqual(new DatabaseTarget("sql01", "?", "?"), DatabaseTarget.Of("Server=sql01", null));
    }
}

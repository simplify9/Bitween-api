using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace SW.Bitween.MsSql.Migrations
{
    /// <inheritdoc />
    public partial class ScheduledJobs : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<bool>(
                name: "Fallback",
                table: "Routes",
                type: "bit",
                nullable: false,
                defaultValue: false);

            migrationBuilder.AddColumn<string>(
                name: "NamePattern",
                table: "Routes",
                type: "nvarchar(200)",
                maxLength: 200,
                nullable: true);

            migrationBuilder.AddColumn<int>(
                name: "ScheduledJobId",
                table: "Routes",
                type: "int",
                nullable: true);

            // Nearly every attempt is a receiver's, and its job keeps the subscription's id: the column and
            // its index become the job's as they are, rather than every row being rewritten under a lock.
            // The few that aren't a receiver's go back to a new SubscriptionId below.
            migrationBuilder.RenameColumn(
                name: "SubscriptionId",
                table: "ReceiveAttempts",
                newName: "ScheduledJobId");

            migrationBuilder.RenameIndex(
                name: "IX_ReceiveAttempts_SubscriptionId_StartedOn",
                table: "ReceiveAttempts",
                newName: "IX_ReceiveAttempts_ScheduledJobId_StartedOn");

            migrationBuilder.AlterColumn<int>(
                name: "ScheduledJobId",
                table: "ReceiveAttempts",
                type: "int",
                nullable: true,
                oldClrType: typeof(int),
                oldType: "int");

            migrationBuilder.AddColumn<int>(
                name: "SubscriptionId",
                table: "ReceiveAttempts",
                type: "int",
                nullable: true);

            migrationBuilder.AddColumn<string>(
                name: "Unrouted",
                table: "ReceiveAttempts",
                type: "nvarchar(max)",
                nullable: true);

            migrationBuilder.CreateTable(
                name: "ScheduledJobs",
                columns: table => new
                {
                    Id = table.Column<int>(type: "int", nullable: false)
                        .Annotation("SqlServer:Identity", "1, 1"),
                    Name = table.Column<string>(type: "nvarchar(100)", maxLength: 100, nullable: false),
                    DocumentId = table.Column<int>(type: "int", nullable: false),
                    ReceiverId = table.Column<string>(type: "varchar(200)", unicode: false, maxLength: 200, nullable: true),
                    ReceiverVersion = table.Column<string>(type: "varchar(50)", unicode: false, maxLength: 50, nullable: true),
                    ReceiverProperties = table.Column<string>(type: "nvarchar(max)", nullable: true),
                    DataSourceId = table.Column<int>(type: "int", nullable: true),
                    Inactive = table.Column<bool>(type: "bit", nullable: false),
                    WhenNoRoute = table.Column<byte>(type: "tinyint", nullable: false),
                    ReceiveOn = table.Column<DateTime>(type: "datetime2", nullable: true),
                    IsRunning = table.Column<bool>(type: "bit", nullable: false),
                    RunningSince = table.Column<DateTime>(type: "datetime2", nullable: true),
                    ConsecutiveFailures = table.Column<int>(type: "int", nullable: false),
                    LastException = table.Column<string>(type: "nvarchar(max)", nullable: true),
                    CreatedOn = table.Column<DateTime>(type: "datetime2", nullable: false),
                    CreatedBy = table.Column<string>(type: "nvarchar(max)", nullable: true),
                    ModifiedOn = table.Column<DateTime>(type: "datetime2", nullable: true),
                    ModifiedBy = table.Column<string>(type: "nvarchar(max)", nullable: true)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_ScheduledJobs", x => x.Id);
                    table.ForeignKey(
                        name: "FK_ScheduledJobs_DataSources_DataSourceId",
                        column: x => x.DataSourceId,
                        principalTable: "DataSources",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Restrict);
                    table.ForeignKey(
                        name: "FK_ScheduledJobs_Documents_DocumentId",
                        column: x => x.DocumentId,
                        principalTable: "Documents",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Restrict);
                });

            migrationBuilder.CreateTable(
                name: "ScheduledJobSchedules",
                columns: table => new
                {
                    ScheduledJobId = table.Column<int>(type: "int", nullable: false),
                    Id = table.Column<int>(type: "int", nullable: false)
                        .Annotation("SqlServer:Identity", "1, 1"),
                    Recurrence = table.Column<byte>(type: "tinyint", nullable: false),
                    On = table.Column<long>(type: "bigint", nullable: false),
                    Backwards = table.Column<bool>(type: "bit", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_ScheduledJobSchedules", x => new { x.ScheduledJobId, x.Id });
                    table.ForeignKey(
                        name: "FK_ScheduledJobSchedules_ScheduledJobs_ScheduledJobId",
                        column: x => x.ScheduledJobId,
                        principalTable: "ScheduledJobs",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Cascade);
                });

            migrationBuilder.CreateIndex(
                name: "IX_Routes_ScheduledJobId",
                table: "Routes",
                column: "ScheduledJobId");

            migrationBuilder.CreateIndex(
                name: "IX_ReceiveAttempts_SubscriptionId_StartedOn",
                table: "ReceiveAttempts",
                columns: new[] { "SubscriptionId", "StartedOn" });

            migrationBuilder.CreateIndex(
                name: "IX_ScheduledJobs_DataSourceId",
                table: "ScheduledJobs",
                column: "DataSourceId");

            migrationBuilder.CreateIndex(
                name: "IX_ScheduledJobs_DocumentId",
                table: "ScheduledJobs",
                column: "DocumentId");

            migrationBuilder.AddForeignKey(
                name: "FK_Routes_ScheduledJobs_ScheduledJobId",
                table: "Routes",
                column: "ScheduledJobId",
                principalTable: "ScheduledJobs",
                principalColumn: "Id",
                onDelete: ReferentialAction.Restrict);
            // Every Receiving subscription becomes a scheduled job under the same id, its receiver,
            // schedules and run moved onto it, and stays as the job's first route - run as the
            // partner it had. New jobs number on from the highest subscription id, so a receiver
            // cursor kept under an old subscription's id is never found by another job.
            migrationBuilder.Sql(@"
SET IDENTITY_INSERT ScheduledJobs ON;
INSERT INTO ScheduledJobs (Id, Name, DocumentId, ReceiverId, ReceiverVersion, ReceiverProperties, DataSourceId,
    Inactive, WhenNoRoute, ReceiveOn, IsRunning, RunningSince, ConsecutiveFailures, LastException, CreatedOn)
SELECT Id, Name, DocumentId, ReceiverId, ReceiverVersion, ReceiverProperties, DataSourceId, Inactive, 0,
    ReceiveOn, IsRunning, RunningSince, ConsecutiveFailures, LastException, GETUTCDATE()
FROM Subscriptions WHERE Type = 4;
SET IDENTITY_INSERT ScheduledJobs OFF;

-- Past every id Subscriptions ever gave, deleted ones too: a job never finds an old one's cursor.
DECLARE @next_job INT = (SELECT MAX(v) FROM (VALUES ((SELECT COALESCE(MAX(Id), 0) FROM Subscriptions)),
    (CAST(IDENT_CURRENT('Subscriptions') AS int))) t(v));
IF @next_job > 0 DBCC CHECKIDENT ('ScheduledJobs', RESEED, @next_job);
-- A table never given a row starts at the reseed value itself, not the one after it.
DECLARE @after_job INT = @next_job + 1;
IF NOT EXISTS (SELECT 1 FROM ScheduledJobs) AND @next_job > 0 DBCC CHECKIDENT ('ScheduledJobs', RESEED, @after_job);

INSERT INTO ScheduledJobSchedules (ScheduledJobId, Recurrence, [On], Backwards)
SELECT ss.SubscriptionId, ss.Recurrence, ss.[On], ss.Backwards
FROM SubscriptionSchedules ss JOIN Subscriptions s ON s.Id = ss.SubscriptionId WHERE s.Type = 4;

DELETE ss FROM SubscriptionSchedules ss JOIN Subscriptions s ON s.Id = ss.SubscriptionId WHERE s.Type = 4;

INSERT INTO Routes (ScheduledJobId, SubscriptionId, PartnerId, PassOn, AnswersCaller, Inactive, Fallback, CreatedOn)
SELECT Id, Id, PartnerId, 0, 0, 0, 0, GETUTCDATE() FROM Subscriptions WHERE Type = 4;

UPDATE a SET SubscriptionId = a.ScheduledJobId, ScheduledJobId = NULL
FROM ReceiveAttempts a WHERE NOT EXISTS (SELECT 1 FROM Subscriptions s WHERE s.Id = a.ScheduledJobId AND s.Type = 4);

UPDATE Subscriptions SET IsRunning = 0, RunningSince = NULL WHERE Type = 4;

-- The job is on or off now; its routes' subscriptions run whenever it does.
UPDATE Subscriptions SET Inactive = 0 WHERE Type = 4;
");

            migrationBuilder.DropColumn(
                name: "ReceiveOn",
                table: "Subscriptions");

            migrationBuilder.DropColumn(
                name: "ReceiverId",
                table: "Subscriptions");

            migrationBuilder.DropColumn(
                name: "ReceiverProperties",
                table: "Subscriptions");

            migrationBuilder.DropColumn(
                name: "ReceiverVersion",
                table: "Subscriptions");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            // Refused, before anything changes, while there is something the older version has no way to
            // keep: it would drop it, or run what is left of it differently.
            migrationBuilder.Sql(@"
IF EXISTS (SELECT 1 FROM ScheduledJobs j WHERE j.WhenNoRoute <> 0
           OR (SELECT COUNT(*) FROM Routes r WHERE r.ScheduledJobId = j.Id) <> 1)
   OR EXISTS (SELECT 1 FROM Routes WHERE Fallback = 1
           OR (ScheduledJobId IS NOT NULL AND (NamePattern IS NOT NULL OR MatchExpression IS NOT NULL OR Inactive = 1)))
   OR EXISTS (SELECT 1 FROM Routes WHERE ScheduledJobId IS NOT NULL GROUP BY SubscriptionId HAVING COUNT(*) > 1)
    THROW 50000, 'Can''t go back to the version before scheduled jobs had routes: some jobs or routes use what it can''t keep (a job with other than one route, a name pattern, a fallback route, a condition or a route switched off on a job, or a setting for items no route takes). Change each job to a single plain route, and take fallback off every route, first.', 1;");

            migrationBuilder.AddColumn<DateTime>(
                name: "ReceiveOn",
                table: "Subscriptions",
                type: "datetime2",
                nullable: true);

            migrationBuilder.AddColumn<string>(
                name: "ReceiverId",
                table: "Subscriptions",
                type: "varchar(200)",
                unicode: false,
                maxLength: 200,
                nullable: true);

            migrationBuilder.AddColumn<string>(
                name: "ReceiverProperties",
                table: "Subscriptions",
                type: "nvarchar(max)",
                nullable: true);

            migrationBuilder.AddColumn<string>(
                name: "ReceiverVersion",
                table: "Subscriptions",
                type: "varchar(50)",
                unicode: false,
                maxLength: 50,
                nullable: true);
            // Each job's first route's subscription carries it again. Routes past the first, and
            // jobs with none, have nowhere to go back to.
            migrationBuilder.Sql(@"
SELECT r.ScheduledJobId AS JobId, r.SubscriptionId, r.PartnerId INTO #JobFirst FROM Routes r
JOIN (SELECT MIN(Id) AS Id FROM Routes WHERE ScheduledJobId IS NOT NULL GROUP BY ScheduledJobId) f ON f.Id = r.Id;

UPDATE s SET ReceiverId = j.ReceiverId, ReceiverVersion = j.ReceiverVersion, ReceiverProperties = j.ReceiverProperties,
    ReceiveOn = j.ReceiveOn, DataSourceId = j.DataSourceId, Inactive = j.Inactive, PartnerId = f.PartnerId,
    ConsecutiveFailures = j.ConsecutiveFailures, LastException = j.LastException
FROM Subscriptions s JOIN #JobFirst f ON s.Id = f.SubscriptionId JOIN ScheduledJobs j ON j.Id = f.JobId;

INSERT INTO SubscriptionSchedules (SubscriptionId, Recurrence, [On], Backwards)
SELECT f.SubscriptionId, js.Recurrence, js.[On], js.Backwards
FROM #JobFirst f JOIN ScheduledJobSchedules js ON js.ScheduledJobId = f.JobId;

UPDATE a SET SubscriptionId = f.SubscriptionId FROM ReceiveAttempts a JOIN #JobFirst f ON a.ScheduledJobId = f.JobId;
DELETE FROM ReceiveAttempts WHERE SubscriptionId IS NULL;

DELETE FROM Routes WHERE ScheduledJobId IS NOT NULL;
DROP TABLE #JobFirst;
");

            migrationBuilder.AlterColumn<int>(
                name: "SubscriptionId",
                table: "ReceiveAttempts",
                type: "int",
                nullable: false,
                defaultValue: 0,
                oldClrType: typeof(int),
                oldType: "int",
                oldNullable: true);

            migrationBuilder.DropForeignKey(
                name: "FK_Routes_ScheduledJobs_ScheduledJobId",
                table: "Routes");

            migrationBuilder.DropTable(
                name: "ScheduledJobSchedules");

            migrationBuilder.DropTable(
                name: "ScheduledJobs");

            migrationBuilder.DropIndex(
                name: "IX_Routes_ScheduledJobId",
                table: "Routes");

            migrationBuilder.DropIndex(
                name: "IX_ReceiveAttempts_ScheduledJobId_StartedOn",
                table: "ReceiveAttempts");

            migrationBuilder.DropColumn(
                name: "Fallback",
                table: "Routes");

            migrationBuilder.DropColumn(
                name: "NamePattern",
                table: "Routes");

            migrationBuilder.DropColumn(
                name: "ScheduledJobId",
                table: "Routes");

            migrationBuilder.DropColumn(
                name: "ScheduledJobId",
                table: "ReceiveAttempts");

            migrationBuilder.DropColumn(
                name: "Unrouted",
                table: "ReceiveAttempts");
        }
    }
}

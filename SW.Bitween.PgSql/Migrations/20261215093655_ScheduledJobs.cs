using System;
using Microsoft.EntityFrameworkCore.Migrations;
using Npgsql.EntityFrameworkCore.PostgreSQL.Metadata;

#nullable disable

namespace SW.Bitween.PgSql.Migrations
{
    /// <inheritdoc />
    public partial class ScheduledJobs : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<bool>(
                name: "fallback",
                schema: "infolink",
                table: "route",
                type: "boolean",
                nullable: false,
                defaultValue: false);

            migrationBuilder.AddColumn<string>(
                name: "name_pattern",
                schema: "infolink",
                table: "route",
                type: "character varying(200)",
                maxLength: 200,
                nullable: true);

            migrationBuilder.AddColumn<int>(
                name: "scheduled_job_id",
                schema: "infolink",
                table: "route",
                type: "integer",
                nullable: true);

            // Nearly every attempt is a receiver's, and its job keeps the subscription's id: the column and
            // its index become the job's as they are, rather than every row being rewritten under a lock.
            // The few that aren't a receiver's go back to a new subscription_id below.
            migrationBuilder.RenameColumn(
                name: "subscription_id",
                schema: "infolink",
                table: "receive_attempt",
                newName: "scheduled_job_id");

            migrationBuilder.RenameIndex(
                name: "ix_receive_attempt_subscription_id_started_on",
                schema: "infolink",
                table: "receive_attempt",
                newName: "ix_receive_attempt_scheduled_job_id_started_on");

            migrationBuilder.AlterColumn<int>(
                name: "scheduled_job_id",
                schema: "infolink",
                table: "receive_attempt",
                type: "integer",
                nullable: true,
                oldClrType: typeof(int),
                oldType: "integer");

            migrationBuilder.AddColumn<int>(
                name: "subscription_id",
                schema: "infolink",
                table: "receive_attempt",
                type: "integer",
                nullable: true);

            migrationBuilder.AddColumn<string[]>(
                name: "unrouted",
                schema: "infolink",
                table: "receive_attempt",
                type: "text[]",
                nullable: true);

            migrationBuilder.CreateTable(
                name: "scheduled_job",
                schema: "infolink",
                columns: table => new
                {
                    id = table.Column<int>(type: "integer", nullable: false)
                        .Annotation("Npgsql:ValueGenerationStrategy", NpgsqlValueGenerationStrategy.IdentityByDefaultColumn),
                    name = table.Column<string>(type: "character varying(100)", maxLength: 100, nullable: false),
                    document_id = table.Column<int>(type: "integer", nullable: false),
                    receiver_id = table.Column<string>(type: "character varying(200)", maxLength: 200, nullable: true),
                    receiver_version = table.Column<string>(type: "character varying(50)", maxLength: 50, nullable: true),
                    receiver_properties = table.Column<string>(type: "jsonb", nullable: true),
                    data_source_id = table.Column<int>(type: "integer", nullable: true),
                    inactive = table.Column<bool>(type: "boolean", nullable: false),
                    when_no_route = table.Column<byte>(type: "smallint", nullable: false),
                    receive_on = table.Column<DateTime>(type: "timestamp with time zone", nullable: true),
                    is_running = table.Column<bool>(type: "boolean", nullable: false),
                    running_since = table.Column<DateTime>(type: "timestamp with time zone", nullable: true),
                    consecutive_failures = table.Column<int>(type: "integer", nullable: false),
                    last_exception = table.Column<string>(type: "text", nullable: true),
                    created_on = table.Column<DateTime>(type: "timestamp with time zone", nullable: false),
                    created_by = table.Column<string>(type: "text", nullable: true),
                    modified_on = table.Column<DateTime>(type: "timestamp with time zone", nullable: true),
                    modified_by = table.Column<string>(type: "text", nullable: true)
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_scheduled_job", x => x.id);
                    table.ForeignKey(
                        name: "fk_scheduled_job_data_source_data_source_id",
                        column: x => x.data_source_id,
                        principalSchema: "infolink",
                        principalTable: "data_source",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Restrict);
                    table.ForeignKey(
                        name: "fk_scheduled_job_document_document_id",
                        column: x => x.document_id,
                        principalSchema: "infolink",
                        principalTable: "document",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Restrict);
                });

            migrationBuilder.CreateTable(
                name: "scheduled_job_schedule",
                schema: "infolink",
                columns: table => new
                {
                    scheduled_job_id = table.Column<int>(type: "integer", nullable: false),
                    id = table.Column<int>(type: "integer", nullable: false)
                        .Annotation("Npgsql:ValueGenerationStrategy", NpgsqlValueGenerationStrategy.IdentityByDefaultColumn),
                    recurrence = table.Column<byte>(type: "smallint", nullable: false),
                    on = table.Column<long>(type: "bigint", nullable: false),
                    backwards = table.Column<bool>(type: "boolean", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_scheduled_job_schedule", x => new { x.scheduled_job_id, x.id });
                    table.ForeignKey(
                        name: "fk_scheduled_job_schedule_scheduled_job_scheduled_job_id",
                        column: x => x.scheduled_job_id,
                        principalSchema: "infolink",
                        principalTable: "scheduled_job",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Cascade);
                });

            migrationBuilder.CreateIndex(
                name: "ix_route_scheduled_job_id",
                schema: "infolink",
                table: "route",
                column: "scheduled_job_id");

            migrationBuilder.CreateIndex(
                name: "ix_receive_attempt_subscription_id_started_on",
                schema: "infolink",
                table: "receive_attempt",
                columns: new[] { "subscription_id", "started_on" });

            migrationBuilder.CreateIndex(
                name: "ix_scheduled_job_data_source_id",
                schema: "infolink",
                table: "scheduled_job",
                column: "data_source_id");

            migrationBuilder.CreateIndex(
                name: "ix_scheduled_job_document_id",
                schema: "infolink",
                table: "scheduled_job",
                column: "document_id");

            migrationBuilder.AddForeignKey(
                name: "fk_route_scheduled_job_scheduled_job_id",
                schema: "infolink",
                table: "route",
                column: "scheduled_job_id",
                principalSchema: "infolink",
                principalTable: "scheduled_job",
                principalColumn: "id",
                onDelete: ReferentialAction.Restrict);

            // Every Receiving subscription becomes a scheduled job under the same id, its receiver,
            // schedules and run moved onto it, and stays as the job's first route - run as the
            // partner it had. New jobs number on from the highest subscription id, so a receiver
            // cursor kept under an old subscription's id is never found by another job.
            migrationBuilder.Sql(@"
INSERT INTO infolink.scheduled_job (id, name, document_id, receiver_id, receiver_version, receiver_properties,
    data_source_id, inactive, when_no_route, receive_on, is_running, running_since, consecutive_failures,
    last_exception, created_on)
SELECT id, name, document_id, receiver_id, receiver_version, receiver_properties, data_source_id, inactive, 0,
    receive_on, is_running, running_since, consecutive_failures, last_exception, now()
FROM infolink.subscription WHERE type = 4;

SELECT setval(pg_get_serial_sequence('infolink.scheduled_job', 'id'),
    GREATEST((SELECT COALESCE(MAX(id), 0) FROM infolink.subscription),
        COALESCE(pg_sequence_last_value(pg_get_serial_sequence('infolink.subscription', 'id')::regclass), 0)) + 1, false);

INSERT INTO infolink.scheduled_job_schedule (scheduled_job_id, recurrence, ""on"", backwards)
SELECT ss.subscription_id, ss.recurrence, ss.""on"", ss.backwards
FROM infolink.subscription_schedule ss JOIN infolink.subscription s ON s.id = ss.subscription_id
WHERE s.type = 4;

DELETE FROM infolink.subscription_schedule ss USING infolink.subscription s
WHERE s.id = ss.subscription_id AND s.type = 4;

INSERT INTO infolink.route (scheduled_job_id, subscription_id, partner_id, pass_on, answers_caller, inactive,
    fallback, created_on)
SELECT id, id, partner_id, 0, false, false, false, now() FROM infolink.subscription WHERE type = 4;

UPDATE infolink.receive_attempt a SET subscription_id = a.scheduled_job_id, scheduled_job_id = NULL
WHERE NOT EXISTS (SELECT 1 FROM infolink.subscription s WHERE s.id = a.scheduled_job_id AND s.type = 4);

UPDATE infolink.subscription SET is_running = false, running_since = NULL WHERE type = 4;

-- The job is on or off now; its routes' subscriptions run whenever it does.
UPDATE infolink.subscription SET inactive = false WHERE type = 4;
");

            migrationBuilder.DropColumn(
                name: "receive_on",
                schema: "infolink",
                table: "subscription");

            migrationBuilder.DropColumn(
                name: "receiver_id",
                schema: "infolink",
                table: "subscription");

            migrationBuilder.DropColumn(
                name: "receiver_properties",
                schema: "infolink",
                table: "subscription");

            migrationBuilder.DropColumn(
                name: "receiver_version",
                schema: "infolink",
                table: "subscription");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            // Refused, before anything changes, while there is something the older version has no way to
            // keep: it would drop it, or run what is left of it differently.
            migrationBuilder.Sql(@"
DO $$ BEGIN
IF EXISTS (SELECT 1 FROM infolink.scheduled_job j WHERE j.when_no_route <> 0
           OR (SELECT COUNT(*) FROM infolink.route r WHERE r.scheduled_job_id = j.id) <> 1)
   OR EXISTS (SELECT 1 FROM infolink.route WHERE fallback
           OR (scheduled_job_id IS NOT NULL AND (name_pattern IS NOT NULL OR match_expression IS NOT NULL OR inactive)))
   OR EXISTS (SELECT 1 FROM infolink.route WHERE scheduled_job_id IS NOT NULL GROUP BY subscription_id HAVING COUNT(*) > 1) THEN
  RAISE EXCEPTION 'Can''t go back to the version before scheduled jobs had routes: some jobs or routes use what it can''t keep (a job with other than one route, a name pattern, a fallback route, a condition or a route switched off on a job, or a setting for items no route takes). Change each job to a single plain route, and take fallback off every route, first.';
END IF;
END $$;");

            migrationBuilder.AddColumn<DateTime>(
                name: "receive_on",
                schema: "infolink",
                table: "subscription",
                type: "timestamp with time zone",
                nullable: true);

            migrationBuilder.AddColumn<string>(
                name: "receiver_id",
                schema: "infolink",
                table: "subscription",
                type: "character varying(200)",
                maxLength: 200,
                nullable: true);

            migrationBuilder.AddColumn<string>(
                name: "receiver_properties",
                schema: "infolink",
                table: "subscription",
                type: "jsonb",
                nullable: true);

            migrationBuilder.AddColumn<string>(
                name: "receiver_version",
                schema: "infolink",
                table: "subscription",
                type: "character varying(50)",
                maxLength: 50,
                nullable: true);

            // Each job's first route's subscription carries it again. Routes past the first, and
            // jobs with none, have nowhere to go back to.
            migrationBuilder.Sql(@"
CREATE TEMP TABLE job_first AS
SELECT DISTINCT ON (scheduled_job_id) scheduled_job_id AS job_id, subscription_id, partner_id
FROM infolink.route WHERE scheduled_job_id IS NOT NULL ORDER BY scheduled_job_id, id;

UPDATE infolink.subscription s SET receiver_id = j.receiver_id, receiver_version = j.receiver_version,
    receiver_properties = j.receiver_properties, receive_on = j.receive_on, data_source_id = j.data_source_id,
    inactive = j.inactive, partner_id = f.partner_id, consecutive_failures = j.consecutive_failures,
    last_exception = j.last_exception
FROM job_first f JOIN infolink.scheduled_job j ON j.id = f.job_id WHERE s.id = f.subscription_id;

INSERT INTO infolink.subscription_schedule (subscription_id, recurrence, ""on"", backwards)
SELECT f.subscription_id, js.recurrence, js.""on"", js.backwards
FROM job_first f JOIN infolink.scheduled_job_schedule js ON js.scheduled_job_id = f.job_id;

UPDATE infolink.receive_attempt a SET subscription_id = f.subscription_id
FROM job_first f WHERE a.scheduled_job_id = f.job_id;
DELETE FROM infolink.receive_attempt WHERE subscription_id IS NULL;

DELETE FROM infolink.route WHERE scheduled_job_id IS NOT NULL;
DROP TABLE job_first;
");

            migrationBuilder.AlterColumn<int>(
                name: "subscription_id",
                schema: "infolink",
                table: "receive_attempt",
                type: "integer",
                nullable: false,
                defaultValue: 0,
                oldClrType: typeof(int),
                oldType: "integer",
                oldNullable: true);

            migrationBuilder.DropForeignKey(
                name: "fk_route_scheduled_job_scheduled_job_id",
                schema: "infolink",
                table: "route");

            migrationBuilder.DropTable(
                name: "scheduled_job_schedule",
                schema: "infolink");

            migrationBuilder.DropTable(
                name: "scheduled_job",
                schema: "infolink");

            migrationBuilder.DropIndex(
                name: "ix_route_scheduled_job_id",
                schema: "infolink",
                table: "route");

            migrationBuilder.DropIndex(
                name: "ix_receive_attempt_scheduled_job_id_started_on",
                schema: "infolink",
                table: "receive_attempt");

            migrationBuilder.DropColumn(
                name: "fallback",
                schema: "infolink",
                table: "route");

            migrationBuilder.DropColumn(
                name: "name_pattern",
                schema: "infolink",
                table: "route");

            migrationBuilder.DropColumn(
                name: "scheduled_job_id",
                schema: "infolink",
                table: "route");

            migrationBuilder.DropColumn(
                name: "scheduled_job_id",
                schema: "infolink",
                table: "receive_attempt");

            migrationBuilder.DropColumn(
                name: "unrouted",
                schema: "infolink",
                table: "receive_attempt");
        }
    }
}

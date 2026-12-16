using System;
using Microsoft.EntityFrameworkCore.Migrations;
using Npgsql.EntityFrameworkCore.PostgreSQL.Metadata;

#nullable disable

namespace SW.Bitween.PgSql.Migrations
{
    /// <inheritdoc />
    public partial class Routes : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.CreateTable(
                name: "route",
                schema: "infolink",
                columns: table => new
                {
                    id = table.Column<int>(type: "integer", nullable: false)
                        .Annotation("Npgsql:ValueGenerationStrategy", NpgsqlValueGenerationStrategy.IdentityByDefaultColumn),
                    bus_gateway_id = table.Column<int>(type: "integer", nullable: true),
                    after_subscription_id = table.Column<int>(type: "integer", nullable: true),
                    pass_on = table.Column<int>(type: "integer", nullable: false),
                    name = table.Column<string>(type: "character varying(200)", maxLength: 200, nullable: true),
                    subscription_id = table.Column<int>(type: "integer", nullable: false),
                    partner_id = table.Column<int>(type: "integer", nullable: true),
                    match_expression = table.Column<string>(type: "text", nullable: true),
                    created_on = table.Column<DateTime>(type: "timestamp with time zone", nullable: false),
                    created_by = table.Column<string>(type: "text", nullable: true),
                    modified_on = table.Column<DateTime>(type: "timestamp with time zone", nullable: true),
                    modified_by = table.Column<string>(type: "text", nullable: true)
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_route", x => x.id);
                    table.ForeignKey(
                        name: "fk_route_bus_gateway_bus_gateway_id",
                        column: x => x.bus_gateway_id,
                        principalSchema: "infolink",
                        principalTable: "bus_gateway",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Restrict);
                    table.ForeignKey(
                        name: "fk_route_partner_partner_id",
                        column: x => x.partner_id,
                        principalSchema: "infolink",
                        principalTable: "partner",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Restrict);
                    table.ForeignKey(
                        name: "fk_route_subscription_after_subscription_id",
                        column: x => x.after_subscription_id,
                        principalSchema: "infolink",
                        principalTable: "subscription",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Restrict);
                    table.ForeignKey(
                        name: "fk_route_subscription_subscription_id",
                        column: x => x.subscription_id,
                        principalSchema: "infolink",
                        principalTable: "subscription",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Restrict);
                });

            migrationBuilder.CreateIndex(
                name: "ix_route_after_subscription_id",
                schema: "infolink",
                table: "route",
                column: "after_subscription_id");

            migrationBuilder.CreateIndex(
                name: "ix_route_bus_gateway_id",
                schema: "infolink",
                table: "route",
                column: "bus_gateway_id");

            migrationBuilder.CreateIndex(
                name: "ix_route_partner_id",
                schema: "infolink",
                table: "route",
                column: "partner_id");

            migrationBuilder.CreateIndex(
                name: "ix_route_subscription_id",
                schema: "infolink",
                table: "route",
                column: "subscription_id");

            // Copied across, ids kept, so every route keeps its history; each response link becomes one
            // Then step that hands on the reply, which is what it did. Only then is the old shape dropped.
            migrationBuilder.Sql(@"
INSERT INTO infolink.route (id, bus_gateway_id, after_subscription_id, pass_on, name, subscription_id, partner_id, match_expression, created_on, created_by, modified_on, modified_by)
OVERRIDING SYSTEM VALUE
SELECT id, bus_gateway_id, NULL, 0, name, subscription_id, partner_id, match_expression, created_on, created_by, modified_on, modified_by FROM infolink.bus_gateway_route;
SELECT setval(pg_get_serial_sequence('infolink.route', 'id'), GREATEST(COALESCE((SELECT MAX(id) FROM infolink.route), 0),
    COALESCE(pg_sequence_last_value(pg_get_serial_sequence('infolink.bus_gateway_route', 'id')::regclass), 0)) + 1, false);
INSERT INTO infolink.route (after_subscription_id, pass_on, subscription_id, created_on, created_by)
SELECT id, 0, response_subscription_id, now(), 'migration' FROM infolink.subscription WHERE response_subscription_id IS NOT NULL ORDER BY id;
UPDATE infolink.""AuditEntries"" SET entity_name = 'Route' WHERE entity_name = 'BusGatewayRoute';");

            migrationBuilder.DropForeignKey(
                name: "fk_subscription_response_subscriber",
                schema: "infolink",
                table: "subscription");

            migrationBuilder.DropTable(
                name: "bus_gateway_route",
                schema: "infolink");

            migrationBuilder.DropIndex(
                name: "ix_subscription_response_subscription_id",
                schema: "infolink",
                table: "subscription");

            migrationBuilder.DropColumn(
                name: "response_subscription_id",
                schema: "infolink",
                table: "subscription");

        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            // Refused, before anything changes, while there are Then steps the older version has no way to
            // keep: it would run them every time, as the delivery's partner, or drop them.
            migrationBuilder.Sql(@"
DO $$ BEGIN
IF EXISTS (SELECT 1 FROM infolink.route WHERE after_subscription_id IS NOT NULL
           AND (pass_on <> 0 OR match_expression IS NOT NULL OR partner_id IS NOT NULL))
   OR EXISTS (SELECT 1 FROM infolink.route WHERE after_subscription_id IS NOT NULL GROUP BY after_subscription_id HAVING COUNT(*) > 1) THEN
  RAISE EXCEPTION 'Can''t go back to the version before Then steps: some subscriptions have Then steps it can''t keep (more than one, a condition, a partner, or passing on the original file). Change each to a single plain step, or remove them, first.';
END IF;
END $$;");

            migrationBuilder.AddColumn<int>(
                name: "response_subscription_id",
                schema: "infolink",
                table: "subscription",
                type: "integer",
                nullable: true);

            migrationBuilder.CreateTable(
                name: "bus_gateway_route",
                schema: "infolink",
                columns: table => new
                {
                    id = table.Column<int>(type: "integer", nullable: false)
                        .Annotation("Npgsql:ValueGenerationStrategy", NpgsqlValueGenerationStrategy.IdentityByDefaultColumn),
                    bus_gateway_id = table.Column<int>(type: "integer", nullable: false),
                    partner_id = table.Column<int>(type: "integer", nullable: true),
                    subscription_id = table.Column<int>(type: "integer", nullable: false),
                    created_by = table.Column<string>(type: "text", nullable: true),
                    created_on = table.Column<DateTime>(type: "timestamp with time zone", nullable: false),
                    match_expression = table.Column<string>(type: "text", nullable: true),
                    modified_by = table.Column<string>(type: "text", nullable: true),
                    modified_on = table.Column<DateTime>(type: "timestamp with time zone", nullable: true),
                    name = table.Column<string>(type: "character varying(200)", maxLength: 200, nullable: true)
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_bus_gateway_route", x => x.id);
                    table.ForeignKey(
                        name: "fk_bus_gateway_route_bus_gateway_bus_gateway_id",
                        column: x => x.bus_gateway_id,
                        principalSchema: "infolink",
                        principalTable: "bus_gateway",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Restrict);
                    table.ForeignKey(
                        name: "fk_bus_gateway_route_partner_partner_id",
                        column: x => x.partner_id,
                        principalSchema: "infolink",
                        principalTable: "partner",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Restrict);
                    table.ForeignKey(
                        name: "fk_bus_gateway_route_subscription_subscription_id",
                        column: x => x.subscription_id,
                        principalSchema: "infolink",
                        principalTable: "subscription",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Restrict);
                });

            migrationBuilder.CreateIndex(
                name: "ix_subscription_response_subscription_id",
                schema: "infolink",
                table: "subscription",
                column: "response_subscription_id");

            migrationBuilder.CreateIndex(
                name: "ix_bus_gateway_route_bus_gateway_id",
                schema: "infolink",
                table: "bus_gateway_route",
                column: "bus_gateway_id");

            migrationBuilder.CreateIndex(
                name: "ix_bus_gateway_route_partner_id",
                schema: "infolink",
                table: "bus_gateway_route",
                column: "partner_id");

            migrationBuilder.CreateIndex(
                name: "ix_bus_gateway_route_subscription_id",
                schema: "infolink",
                table: "bus_gateway_route",
                column: "subscription_id");

            migrationBuilder.AddForeignKey(
                name: "fk_subscription_response_subscriber",
                schema: "infolink",
                table: "subscription",
                column: "response_subscription_id",
                principalSchema: "infolink",
                principalTable: "subscription",
                principalColumn: "id",
                onDelete: ReferentialAction.Restrict);

            // Back to one response link per subscription: its first reply step. Other steps can't be kept.
            migrationBuilder.Sql(@"
INSERT INTO infolink.bus_gateway_route (id, bus_gateway_id, partner_id, subscription_id, created_by, created_on, match_expression, modified_by, modified_on, name)
OVERRIDING SYSTEM VALUE
SELECT id, bus_gateway_id, partner_id, subscription_id, created_by, created_on, match_expression, modified_by, modified_on, name FROM infolink.route WHERE bus_gateway_id IS NOT NULL;
SELECT setval(pg_get_serial_sequence('infolink.bus_gateway_route', 'id'), GREATEST(COALESCE((SELECT MAX(id) FROM infolink.bus_gateway_route), 0),
    COALESCE(pg_sequence_last_value(pg_get_serial_sequence('infolink.route', 'id')::regclass), 0)) + 1, false);
UPDATE infolink.subscription s SET response_subscription_id = (SELECT r.subscription_id FROM infolink.route r WHERE r.after_subscription_id = s.id AND r.pass_on = 0 ORDER BY r.id LIMIT 1);
UPDATE infolink.""AuditEntries"" SET entity_name = 'BusGatewayRoute' WHERE entity_name = 'Route';");

            migrationBuilder.DropTable(
                name: "route",
                schema: "infolink");

        }
    }
}

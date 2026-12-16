using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace SW.Bitween.PgSql.Migrations
{
    /// <inheritdoc />
    public partial class ApiGatewayRoutes : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<bool>(
                name: "answers_caller",
                schema: "infolink",
                table: "route",
                type: "boolean",
                nullable: false,
                defaultValue: false);

            migrationBuilder.AddColumn<int>(
                name: "api_gateway_id",
                schema: "infolink",
                table: "route",
                type: "integer",
                nullable: true);

            migrationBuilder.AddColumn<bool>(
                name: "inactive",
                schema: "infolink",
                table: "route",
                type: "boolean",
                nullable: false,
                defaultValue: false);

            migrationBuilder.AddColumn<string>(
                name: "no_route_body",
                schema: "infolink",
                table: "api_gateway",
                type: "character varying(4000)",
                maxLength: 4000,
                nullable: true);

            migrationBuilder.AddColumn<int>(
                name: "no_route_status",
                schema: "infolink",
                table: "api_gateway",
                type: "integer",
                nullable: true);

            migrationBuilder.AddColumn<string>(
                name: "unanswered_body",
                schema: "infolink",
                table: "api_gateway",
                type: "character varying(4000)",
                maxLength: 4000,
                nullable: true);

            migrationBuilder.AddColumn<int>(
                name: "unanswered_status",
                schema: "infolink",
                table: "api_gateway",
                type: "integer",
                nullable: true);

            migrationBuilder.CreateTable(
                name: "api_gateway_caller",
                schema: "infolink",
                columns: table => new
                {
                    api_gateway_id = table.Column<int>(type: "integer", nullable: false),
                    partner_id = table.Column<int>(type: "integer", nullable: false),
                    document_id = table.Column<int>(type: "integer", nullable: false),
                    error_detail = table.Column<int>(type: "integer", nullable: true),
                    longest_sync_wait_seconds = table.Column<int>(type: "integer", nullable: true),
                    no_route_status = table.Column<int>(type: "integer", nullable: true),
                    no_route_body = table.Column<string>(type: "character varying(4000)", maxLength: 4000, nullable: true),
                    unanswered_status = table.Column<int>(type: "integer", nullable: true),
                    unanswered_body = table.Column<string>(type: "character varying(4000)", maxLength: 4000, nullable: true),
                    created_on = table.Column<DateTime>(type: "timestamp with time zone", nullable: false),
                    created_by = table.Column<string>(type: "text", nullable: true),
                    modified_on = table.Column<DateTime>(type: "timestamp with time zone", nullable: true),
                    modified_by = table.Column<string>(type: "text", nullable: true)
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_api_gateway_caller", x => new { x.api_gateway_id, x.partner_id });
                    table.ForeignKey(
                        name: "fk_api_gateway_caller_api_gateway_api_gateway_id",
                        column: x => x.api_gateway_id,
                        principalSchema: "infolink",
                        principalTable: "api_gateway",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Restrict);
                    table.ForeignKey(
                        name: "fk_api_gateway_caller_document_document_id",
                        column: x => x.document_id,
                        principalSchema: "infolink",
                        principalTable: "document",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Restrict);
                    table.ForeignKey(
                        name: "fk_api_gateway_caller_partner_partner_id",
                        column: x => x.partner_id,
                        principalSchema: "infolink",
                        principalTable: "partner",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Restrict);
                });

            migrationBuilder.CreateTable(
                name: "route_caller",
                schema: "infolink",
                columns: table => new
                {
                    route_id = table.Column<int>(type: "integer", nullable: false),
                    partner_id = table.Column<int>(type: "integer", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_route_caller", x => new { x.route_id, x.partner_id });
                    table.ForeignKey(
                        name: "fk_route_caller_partner_partner_id",
                        column: x => x.partner_id,
                        principalSchema: "infolink",
                        principalTable: "partner",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Restrict);
                    table.ForeignKey(
                        name: "fk_route_caller_route_route_id",
                        column: x => x.route_id,
                        principalSchema: "infolink",
                        principalTable: "route",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Cascade);
                });

            migrationBuilder.CreateIndex(
                name: "ix_route_api_gateway_id",
                schema: "infolink",
                table: "route",
                column: "api_gateway_id");

            migrationBuilder.CreateIndex(
                name: "ix_api_gateway_caller_document_id",
                schema: "infolink",
                table: "api_gateway_caller",
                column: "document_id");

            migrationBuilder.CreateIndex(
                name: "ix_api_gateway_caller_partner_id",
                schema: "infolink",
                table: "api_gateway_caller",
                column: "partner_id");

            migrationBuilder.CreateIndex(
                name: "ix_route_caller_partner_id",
                schema: "infolink",
                table: "route_caller",
                column: "partner_id");

            migrationBuilder.AddForeignKey(
                name: "fk_route_api_gateway_api_gateway_id",
                schema: "infolink",
                table: "route",
                column: "api_gateway_id",
                principalSchema: "infolink",
                principalTable: "api_gateway",
                principalColumn: "id",
                onDelete: ReferentialAction.Restrict);
            migrationBuilder.Sql(@"INSERT INTO infolink.api_gateway_caller (api_gateway_id, partner_id, document_id, error_detail, longest_sync_wait_seconds, created_on, created_by, modified_on, modified_by)
SELECT a.api_gateway_id, a.partner_id, s.document_id, a.error_detail, a.longest_sync_wait_seconds, a.created_on, a.created_by, a.modified_on, a.modified_by
FROM infolink.api_gateway_partner a
JOIN infolink.subscription s ON s.id = a.subscription_id
JOIN (SELECT api_gateway_id, partner_id, MIN(subscription_id) AS first FROM infolink.api_gateway_partner GROUP BY api_gateway_id, partner_id) f
  ON f.api_gateway_id = a.api_gateway_id AND f.partner_id = a.partner_id AND f.first = a.subscription_id;");

            migrationBuilder.Sql(@"ALTER TABLE infolink.route ADD COLUMN migrated_partner_id integer;");

            migrationBuilder.Sql(@"INSERT INTO infolink.route (api_gateway_id, subscription_id, pass_on, answers_caller, inactive, created_on, created_by, migrated_partner_id)
SELECT a.api_gateway_id, a.subscription_id, 0,
  CASE WHEN a.subscription_id = f.first THEN TRUE ELSE FALSE END,
  CASE WHEN a.subscription_id = f.first THEN FALSE ELSE TRUE END,
  a.created_on, COALESCE(a.created_by, 'migration'), a.partner_id
FROM infolink.api_gateway_partner a
JOIN (SELECT api_gateway_id, partner_id, MIN(subscription_id) AS first FROM infolink.api_gateway_partner GROUP BY api_gateway_id, partner_id) f
  ON f.api_gateway_id = a.api_gateway_id AND f.partner_id = a.partner_id
ORDER BY a.api_gateway_id, a.partner_id, a.subscription_id;");

            migrationBuilder.Sql(@"INSERT INTO infolink.route_caller (route_id, partner_id) SELECT id, migrated_partner_id FROM infolink.route WHERE migrated_partner_id IS NOT NULL;");

            migrationBuilder.Sql(@"ALTER TABLE infolink.route DROP COLUMN migrated_partner_id;");

            // The attachment's key (gateway|partner|subscription) becomes the caller's (gateway|partner), so its
            // history is found under the caller.
            migrationBuilder.Sql(@"UPDATE infolink.""AuditEntries"" SET entity_name = 'ApiGatewayCaller',
    entity_key = CASE WHEN entity_key LIKE '%|%|%' THEN split_part(entity_key, '|', 1) || '|' || split_part(entity_key, '|', 2) ELSE entity_key END
WHERE entity_name = 'ApiGatewayPartner';");

            migrationBuilder.DropTable(
                name: "api_gateway_partner",
                schema: "infolink");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropForeignKey(
                name: "fk_route_api_gateway_api_gateway_id",
                schema: "infolink",
                table: "route");

            migrationBuilder.CreateTable(
                name: "api_gateway_partner",
                schema: "infolink",
                columns: table => new
                {
                    api_gateway_id = table.Column<int>(type: "integer", nullable: false),
                    partner_id = table.Column<int>(type: "integer", nullable: false),
                    subscription_id = table.Column<int>(type: "integer", nullable: false),
                    created_by = table.Column<string>(type: "text", nullable: true),
                    created_on = table.Column<DateTime>(type: "timestamp with time zone", nullable: false),
                    error_detail = table.Column<int>(type: "integer", nullable: true),
                    longest_sync_wait_seconds = table.Column<int>(type: "integer", nullable: true),
                    modified_by = table.Column<string>(type: "text", nullable: true),
                    modified_on = table.Column<DateTime>(type: "timestamp with time zone", nullable: true)
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_api_gateway_partner", x => new { x.api_gateway_id, x.partner_id, x.subscription_id });
                    table.ForeignKey(
                        name: "fk_api_gateway_partner_api_gateway_api_gateway_id",
                        column: x => x.api_gateway_id,
                        principalSchema: "infolink",
                        principalTable: "api_gateway",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Restrict);
                    table.ForeignKey(
                        name: "fk_api_gateway_partner_partner_partner_id",
                        column: x => x.partner_id,
                        principalSchema: "infolink",
                        principalTable: "partner",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Restrict);
                    table.ForeignKey(
                        name: "fk_api_gateway_partner_subscription_subscription_id",
                        column: x => x.subscription_id,
                        principalSchema: "infolink",
                        principalTable: "subscription",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Restrict);
                });

            migrationBuilder.CreateIndex(
                name: "ix_api_gateway_partner_partner_id",
                schema: "infolink",
                table: "api_gateway_partner",
                column: "partner_id");

            migrationBuilder.CreateIndex(
                name: "ix_api_gateway_partner_subscription_id",
                schema: "infolink",
                table: "api_gateway_partner",
                column: "subscription_id");
            migrationBuilder.Sql(@"INSERT INTO infolink.api_gateway_partner (api_gateway_id, partner_id, subscription_id, error_detail, longest_sync_wait_seconds, created_on, created_by, modified_on, modified_by)
SELECT DISTINCT r.api_gateway_id, c.partner_id, r.subscription_id, c.error_detail, c.longest_sync_wait_seconds, c.created_on, c.created_by, c.modified_on, c.modified_by
FROM infolink.route r
JOIN infolink.api_gateway_caller c ON c.api_gateway_id = r.api_gateway_id
JOIN infolink.subscription s ON s.id = r.subscription_id
WHERE r.api_gateway_id IS NOT NULL
  AND (EXISTS (SELECT 1 FROM infolink.route_caller rc WHERE rc.route_id = r.id AND rc.partner_id = c.partner_id)
       OR (NOT EXISTS (SELECT 1 FROM infolink.route_caller rc WHERE rc.route_id = r.id) AND s.document_id = c.document_id));");

            migrationBuilder.Sql(@"DELETE FROM infolink.route_caller;");

            migrationBuilder.Sql(@"DELETE FROM infolink.route WHERE api_gateway_id IS NOT NULL;");

            migrationBuilder.Sql(@"UPDATE infolink.""AuditEntries"" a SET entity_name = 'ApiGatewayPartner',
    entity_key = a.entity_key || COALESCE('|' || (SELECT MIN(p.subscription_id)::text FROM infolink.api_gateway_partner p
        WHERE p.api_gateway_id::text = split_part(a.entity_key, '|', 1) AND p.partner_id::text = split_part(a.entity_key, '|', 2)), '')
WHERE a.entity_name = 'ApiGatewayCaller' AND a.entity_key NOT LIKE '%|%|%';
UPDATE infolink.""AuditEntries"" SET entity_name = 'ApiGatewayPartner' WHERE entity_name = 'ApiGatewayCaller';");

            migrationBuilder.DropTable(
                name: "api_gateway_caller",
                schema: "infolink");

            migrationBuilder.DropTable(
                name: "route_caller",
                schema: "infolink");

            migrationBuilder.DropIndex(
                name: "ix_route_api_gateway_id",
                schema: "infolink",
                table: "route");

            migrationBuilder.DropColumn(
                name: "answers_caller",
                schema: "infolink",
                table: "route");

            migrationBuilder.DropColumn(
                name: "api_gateway_id",
                schema: "infolink",
                table: "route");

            migrationBuilder.DropColumn(
                name: "inactive",
                schema: "infolink",
                table: "route");

            migrationBuilder.DropColumn(
                name: "no_route_body",
                schema: "infolink",
                table: "api_gateway");

            migrationBuilder.DropColumn(
                name: "no_route_status",
                schema: "infolink",
                table: "api_gateway");

            migrationBuilder.DropColumn(
                name: "unanswered_body",
                schema: "infolink",
                table: "api_gateway");

            migrationBuilder.DropColumn(
                name: "unanswered_status",
                schema: "infolink",
                table: "api_gateway");

        }
    }
}

using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace SW.Bitween.PgSql.Migrations
{
    /// <inheritdoc />
    public partial class EntryChecks : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<int>(
                name: "route_id",
                schema: "infolink",
                table: "xchange",
                type: "integer",
                nullable: true);

            migrationBuilder.AddColumn<string>(
                name: "check_rules",
                schema: "infolink",
                table: "scheduled_job",
                type: "text",
                nullable: true);

            migrationBuilder.AddColumn<bool>(
                name: "schema_check",
                schema: "infolink",
                table: "scheduled_job",
                type: "boolean",
                nullable: false,
                defaultValue: true);

            migrationBuilder.AddColumn<int>(
                name: "route_id",
                schema: "infolink",
                table: "on_hold_xchange",
                type: "integer",
                nullable: true);

            migrationBuilder.AddColumn<string>(
                name: "check_rules",
                schema: "infolink",
                table: "bus_gateway",
                type: "text",
                nullable: true);

            migrationBuilder.AddColumn<bool>(
                name: "schema_check",
                schema: "infolink",
                table: "bus_gateway",
                type: "boolean",
                nullable: false,
                defaultValue: true);

            migrationBuilder.AddColumn<string>(
                name: "check_rules",
                schema: "infolink",
                table: "api_gateway_caller",
                type: "text",
                nullable: true);

            migrationBuilder.AddColumn<byte>(
                name: "rules_mode",
                schema: "infolink",
                table: "api_gateway_caller",
                type: "smallint",
                nullable: false,
                defaultValue: (byte)0);

            migrationBuilder.AddColumn<bool>(
                name: "schema_check",
                schema: "infolink",
                table: "api_gateway_caller",
                type: "boolean",
                nullable: true);

            migrationBuilder.AddColumn<string>(
                name: "check_rules",
                schema: "infolink",
                table: "api_gateway",
                type: "text",
                nullable: true);

            migrationBuilder.AddColumn<bool>(
                name: "schema_check",
                schema: "infolink",
                table: "api_gateway",
                type: "boolean",
                nullable: false,
                defaultValue: true);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropColumn(
                name: "route_id",
                schema: "infolink",
                table: "xchange");

            migrationBuilder.DropColumn(
                name: "check_rules",
                schema: "infolink",
                table: "scheduled_job");

            migrationBuilder.DropColumn(
                name: "schema_check",
                schema: "infolink",
                table: "scheduled_job");

            migrationBuilder.DropColumn(
                name: "route_id",
                schema: "infolink",
                table: "on_hold_xchange");

            migrationBuilder.DropColumn(
                name: "check_rules",
                schema: "infolink",
                table: "bus_gateway");

            migrationBuilder.DropColumn(
                name: "schema_check",
                schema: "infolink",
                table: "bus_gateway");

            migrationBuilder.DropColumn(
                name: "check_rules",
                schema: "infolink",
                table: "api_gateway_caller");

            migrationBuilder.DropColumn(
                name: "rules_mode",
                schema: "infolink",
                table: "api_gateway_caller");

            migrationBuilder.DropColumn(
                name: "schema_check",
                schema: "infolink",
                table: "api_gateway_caller");

            migrationBuilder.DropColumn(
                name: "check_rules",
                schema: "infolink",
                table: "api_gateway");

            migrationBuilder.DropColumn(
                name: "schema_check",
                schema: "infolink",
                table: "api_gateway");
        }
    }
}

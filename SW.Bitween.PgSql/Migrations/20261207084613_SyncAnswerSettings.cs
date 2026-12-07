using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace SW.Bitween.PgSql.Migrations
{
    /// <inheritdoc />
    public partial class SyncAnswerSettings : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<bool>(
                name: "include_error_detail",
                schema: "infolink",
                table: "partner",
                type: "boolean",
                nullable: true);

            migrationBuilder.AddColumn<int>(
                name: "longest_sync_wait_seconds",
                schema: "infolink",
                table: "partner",
                type: "integer",
                nullable: true);

            migrationBuilder.AddColumn<bool>(
                name: "include_error_detail",
                schema: "infolink",
                table: "api_gateway_partner",
                type: "boolean",
                nullable: true);

            migrationBuilder.AddColumn<int>(
                name: "longest_sync_wait_seconds",
                schema: "infolink",
                table: "api_gateway_partner",
                type: "integer",
                nullable: true);

            migrationBuilder.AddColumn<bool>(
                name: "include_error_detail",
                schema: "infolink",
                table: "api_gateway",
                type: "boolean",
                nullable: true);

            migrationBuilder.AddColumn<int>(
                name: "longest_sync_wait_seconds",
                schema: "infolink",
                table: "api_gateway",
                type: "integer",
                nullable: true);

            migrationBuilder.UpdateData(
                schema: "infolink",
                table: "partner",
                keyColumn: "id",
                keyValue: 1,
                columns: new[] { "include_error_detail", "longest_sync_wait_seconds" },
                values: new object[] { null, null });
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropColumn(
                name: "include_error_detail",
                schema: "infolink",
                table: "partner");

            migrationBuilder.DropColumn(
                name: "longest_sync_wait_seconds",
                schema: "infolink",
                table: "partner");

            migrationBuilder.DropColumn(
                name: "include_error_detail",
                schema: "infolink",
                table: "api_gateway_partner");

            migrationBuilder.DropColumn(
                name: "longest_sync_wait_seconds",
                schema: "infolink",
                table: "api_gateway_partner");

            migrationBuilder.DropColumn(
                name: "include_error_detail",
                schema: "infolink",
                table: "api_gateway");

            migrationBuilder.DropColumn(
                name: "longest_sync_wait_seconds",
                schema: "infolink",
                table: "api_gateway");
        }
    }
}

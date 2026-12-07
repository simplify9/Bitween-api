using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace SW.Bitween.MySql.Migrations
{
    /// <inheritdoc />
    public partial class SyncAnswerSettings : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<bool>(
                name: "IncludeErrorDetail",
                table: "Partners",
                type: "tinyint(1)",
                nullable: true);

            migrationBuilder.AddColumn<int>(
                name: "LongestSyncWaitSeconds",
                table: "Partners",
                type: "int",
                nullable: true);

            migrationBuilder.AddColumn<bool>(
                name: "IncludeErrorDetail",
                table: "ApiGateways",
                type: "tinyint(1)",
                nullable: true);

            migrationBuilder.AddColumn<int>(
                name: "LongestSyncWaitSeconds",
                table: "ApiGateways",
                type: "int",
                nullable: true);

            migrationBuilder.AddColumn<bool>(
                name: "IncludeErrorDetail",
                table: "ApiGatewayPartners",
                type: "tinyint(1)",
                nullable: true);

            migrationBuilder.AddColumn<int>(
                name: "LongestSyncWaitSeconds",
                table: "ApiGatewayPartners",
                type: "int",
                nullable: true);

            migrationBuilder.UpdateData(
                table: "Partners",
                keyColumn: "Id",
                keyValue: 1,
                columns: new[] { "IncludeErrorDetail", "LongestSyncWaitSeconds" },
                values: new object[] { null, null });
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropColumn(
                name: "IncludeErrorDetail",
                table: "Partners");

            migrationBuilder.DropColumn(
                name: "LongestSyncWaitSeconds",
                table: "Partners");

            migrationBuilder.DropColumn(
                name: "IncludeErrorDetail",
                table: "ApiGateways");

            migrationBuilder.DropColumn(
                name: "LongestSyncWaitSeconds",
                table: "ApiGateways");

            migrationBuilder.DropColumn(
                name: "IncludeErrorDetail",
                table: "ApiGatewayPartners");

            migrationBuilder.DropColumn(
                name: "LongestSyncWaitSeconds",
                table: "ApiGatewayPartners");
        }
    }
}

using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace SW.Bitween.MsSql.Migrations
{
    /// <inheritdoc />
    public partial class SyncAnswerSettings : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<int>(
                name: "ErrorDetail",
                table: "Partners",
                type: "int",
                nullable: true);

            migrationBuilder.AddColumn<int>(
                name: "LongestSyncWaitSeconds",
                table: "Partners",
                type: "int",
                nullable: true);

            migrationBuilder.AddColumn<int>(
                name: "ErrorDetail",
                table: "ApiGateways",
                type: "int",
                nullable: true);

            migrationBuilder.AddColumn<int>(
                name: "LongestSyncWaitSeconds",
                table: "ApiGateways",
                type: "int",
                nullable: true);

            migrationBuilder.AddColumn<int>(
                name: "ErrorDetail",
                table: "ApiGatewayPartners",
                type: "int",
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
                columns: new[] { "ErrorDetail", "LongestSyncWaitSeconds" },
                values: new object[] { null, null });
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropColumn(
                name: "ErrorDetail",
                table: "Partners");

            migrationBuilder.DropColumn(
                name: "LongestSyncWaitSeconds",
                table: "Partners");

            migrationBuilder.DropColumn(
                name: "ErrorDetail",
                table: "ApiGateways");

            migrationBuilder.DropColumn(
                name: "LongestSyncWaitSeconds",
                table: "ApiGateways");

            migrationBuilder.DropColumn(
                name: "ErrorDetail",
                table: "ApiGatewayPartners");

            migrationBuilder.DropColumn(
                name: "LongestSyncWaitSeconds",
                table: "ApiGatewayPartners");
        }
    }
}

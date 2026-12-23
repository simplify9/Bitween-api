using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace SW.Bitween.MsSql.Migrations
{
    /// <inheritdoc />
    public partial class EntryChecks : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<int>(
                name: "RouteId",
                table: "Xchanges",
                type: "int",
                nullable: true);

            migrationBuilder.AddColumn<string>(
                name: "CheckRules",
                table: "ScheduledJobs",
                type: "nvarchar(max)",
                nullable: true);

            migrationBuilder.AddColumn<bool>(
                name: "SchemaCheck",
                table: "ScheduledJobs",
                type: "bit",
                nullable: false,
                defaultValue: true);

            migrationBuilder.AddColumn<int>(
                name: "RouteId",
                table: "OnHoldXchanges",
                type: "int",
                nullable: true);

            migrationBuilder.AddColumn<string>(
                name: "CheckRules",
                table: "BusGateways",
                type: "nvarchar(max)",
                nullable: true);

            migrationBuilder.AddColumn<bool>(
                name: "SchemaCheck",
                table: "BusGateways",
                type: "bit",
                nullable: false,
                defaultValue: true);

            migrationBuilder.AddColumn<string>(
                name: "CheckRules",
                table: "ApiGateways",
                type: "nvarchar(max)",
                nullable: true);

            migrationBuilder.AddColumn<bool>(
                name: "SchemaCheck",
                table: "ApiGateways",
                type: "bit",
                nullable: false,
                defaultValue: true);

            migrationBuilder.AddColumn<string>(
                name: "CheckRules",
                table: "ApiGatewayCallers",
                type: "nvarchar(max)",
                nullable: true);

            migrationBuilder.AddColumn<byte>(
                name: "RulesMode",
                table: "ApiGatewayCallers",
                type: "tinyint",
                nullable: false,
                defaultValue: (byte)0);

            migrationBuilder.AddColumn<bool>(
                name: "SchemaCheck",
                table: "ApiGatewayCallers",
                type: "bit",
                nullable: true);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropColumn(
                name: "RouteId",
                table: "Xchanges");

            migrationBuilder.DropColumn(
                name: "CheckRules",
                table: "ScheduledJobs");

            migrationBuilder.DropColumn(
                name: "SchemaCheck",
                table: "ScheduledJobs");

            migrationBuilder.DropColumn(
                name: "RouteId",
                table: "OnHoldXchanges");

            migrationBuilder.DropColumn(
                name: "CheckRules",
                table: "BusGateways");

            migrationBuilder.DropColumn(
                name: "SchemaCheck",
                table: "BusGateways");

            migrationBuilder.DropColumn(
                name: "CheckRules",
                table: "ApiGateways");

            migrationBuilder.DropColumn(
                name: "SchemaCheck",
                table: "ApiGateways");

            migrationBuilder.DropColumn(
                name: "CheckRules",
                table: "ApiGatewayCallers");

            migrationBuilder.DropColumn(
                name: "RulesMode",
                table: "ApiGatewayCallers");

            migrationBuilder.DropColumn(
                name: "SchemaCheck",
                table: "ApiGatewayCallers");
        }
    }
}

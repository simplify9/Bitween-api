using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace SW.Bitween.MySql.Migrations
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
                type: "longtext",
                nullable: true)
                .Annotation("MySql:CharSet", "utf8mb4");

            migrationBuilder.AddColumn<bool>(
                name: "SchemaCheck",
                table: "ScheduledJobs",
                type: "tinyint(1)",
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
                type: "longtext",
                nullable: true)
                .Annotation("MySql:CharSet", "utf8mb4");

            migrationBuilder.AddColumn<bool>(
                name: "SchemaCheck",
                table: "BusGateways",
                type: "tinyint(1)",
                nullable: false,
                defaultValue: true);

            migrationBuilder.AddColumn<string>(
                name: "CheckRules",
                table: "ApiGateways",
                type: "longtext",
                nullable: true)
                .Annotation("MySql:CharSet", "utf8mb4");

            migrationBuilder.AddColumn<bool>(
                name: "SchemaCheck",
                table: "ApiGateways",
                type: "tinyint(1)",
                nullable: false,
                defaultValue: true);

            migrationBuilder.AddColumn<string>(
                name: "CheckRules",
                table: "ApiGatewayCallers",
                type: "longtext",
                nullable: true)
                .Annotation("MySql:CharSet", "utf8mb4");

            migrationBuilder.AddColumn<byte>(
                name: "RulesMode",
                table: "ApiGatewayCallers",
                type: "tinyint unsigned",
                nullable: false,
                defaultValue: (byte)0);

            migrationBuilder.AddColumn<bool>(
                name: "SchemaCheck",
                table: "ApiGatewayCallers",
                type: "tinyint(1)",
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

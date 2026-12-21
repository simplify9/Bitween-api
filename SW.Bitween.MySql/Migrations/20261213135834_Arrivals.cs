using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace SW.Bitween.MySql.Migrations
{
    /// <inheritdoc />
    public partial class Arrivals : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<string>(
                name: "ArrivalId",
                table: "Xchanges",
                type: "varchar(50)",
                unicode: false,
                maxLength: 50,
                nullable: true)
                .Annotation("MySql:CharSet", "utf8mb4");

            migrationBuilder.AddColumn<string>(
                name: "ArrivalId",
                table: "OnHoldXchanges",
                type: "varchar(50)",
                unicode: false,
                maxLength: 50,
                nullable: true)
                .Annotation("MySql:CharSet", "utf8mb4");

            migrationBuilder.CreateTable(
                name: "Arrivals",
                columns: table => new
                {
                    Id = table.Column<string>(type: "varchar(50)", unicode: false, maxLength: 50, nullable: false)
                        .Annotation("MySql:CharSet", "utf8mb4"),
                    Kind = table.Column<byte>(type: "tinyint unsigned", nullable: false),
                    EntryId = table.Column<int>(type: "int", nullable: true),
                    DocumentId = table.Column<int>(type: "int", nullable: false),
                    PartnerId = table.Column<int>(type: "int", nullable: true),
                    ReceivedOn = table.Column<DateTime>(type: "datetime(6)", nullable: false),
                    InputName = table.Column<string>(type: "varchar(200)", maxLength: 200, nullable: true)
                        .Annotation("MySql:CharSet", "utf8mb4"),
                    InputSize = table.Column<int>(type: "int", nullable: false),
                    CorrelationId = table.Column<string>(type: "varchar(100)", unicode: false, maxLength: 100, nullable: true)
                        .Annotation("MySql:CharSet", "utf8mb4")
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_Arrivals", x => x.Id);
                })
                .Annotation("MySql:CharSet", "utf8mb4");

            migrationBuilder.CreateIndex(
                name: "IX_OnHoldXchanges_ArrivalId",
                table: "OnHoldXchanges",
                column: "ArrivalId");

            migrationBuilder.CreateIndex(
                name: "IX_Arrivals_Kind_EntryId_ReceivedOn",
                table: "Arrivals",
                columns: new[] { "Kind", "EntryId", "ReceivedOn" });

            migrationBuilder.CreateIndex(
                name: "IX_Arrivals_ReceivedOn",
                table: "Arrivals",
                column: "ReceivedOn");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropTable(
                name: "Arrivals");

            migrationBuilder.DropIndex(
                name: "IX_OnHoldXchanges_ArrivalId",
                table: "OnHoldXchanges");

            migrationBuilder.DropColumn(
                name: "ArrivalId",
                table: "Xchanges");

            migrationBuilder.DropColumn(
                name: "ArrivalId",
                table: "OnHoldXchanges");
        }
    }
}

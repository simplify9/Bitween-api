using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace SW.Bitween.MsSql.Migrations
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
                nullable: true);

            migrationBuilder.AddColumn<string>(
                name: "ArrivalId",
                table: "OnHoldXchanges",
                type: "varchar(50)",
                unicode: false,
                maxLength: 50,
                nullable: true);

            migrationBuilder.CreateTable(
                name: "Arrivals",
                columns: table => new
                {
                    Id = table.Column<string>(type: "varchar(50)", unicode: false, maxLength: 50, nullable: false),
                    Kind = table.Column<byte>(type: "tinyint", nullable: false),
                    EntryId = table.Column<int>(type: "int", nullable: true),
                    DocumentId = table.Column<int>(type: "int", nullable: false),
                    PartnerId = table.Column<int>(type: "int", nullable: true),
                    ReceivedOn = table.Column<DateTime>(type: "datetime2", nullable: false),
                    InputName = table.Column<string>(type: "nvarchar(200)", maxLength: 200, nullable: true),
                    InputSize = table.Column<int>(type: "int", nullable: false),
                    CorrelationId = table.Column<string>(type: "varchar(100)", unicode: false, maxLength: 100, nullable: true)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_Arrivals", x => x.Id);
                });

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

            // Built by a background job, not by this migration, so EF doesn't know about it - and SQL
            // Server won't drop a column an index still uses. Postgres and MySQL drop it with the column.
            migrationBuilder.Sql("DROP INDEX IF EXISTS [ix_xchange_arrival] ON [Xchanges];");

            migrationBuilder.DropColumn(
                name: "ArrivalId",
                table: "Xchanges");

            migrationBuilder.DropColumn(
                name: "ArrivalId",
                table: "OnHoldXchanges");
        }
    }
}

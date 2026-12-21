using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace SW.Bitween.PgSql.Migrations
{
    /// <inheritdoc />
    public partial class Arrivals : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<string>(
                name: "arrival_id",
                schema: "infolink",
                table: "xchange",
                type: "character varying(50)",
                maxLength: 50,
                nullable: true);

            migrationBuilder.AddColumn<string>(
                name: "arrival_id",
                schema: "infolink",
                table: "on_hold_xchange",
                type: "character varying(50)",
                maxLength: 50,
                nullable: true);

            migrationBuilder.CreateTable(
                name: "arrival",
                schema: "infolink",
                columns: table => new
                {
                    id = table.Column<string>(type: "character varying(50)", maxLength: 50, nullable: false),
                    kind = table.Column<byte>(type: "smallint", nullable: false),
                    entry_id = table.Column<int>(type: "integer", nullable: true),
                    document_id = table.Column<int>(type: "integer", nullable: false),
                    partner_id = table.Column<int>(type: "integer", nullable: true),
                    received_on = table.Column<DateTime>(type: "timestamp with time zone", nullable: false),
                    input_name = table.Column<string>(type: "character varying(200)", maxLength: 200, nullable: true),
                    input_size = table.Column<int>(type: "integer", nullable: false),
                    correlation_id = table.Column<string>(type: "character varying(100)", maxLength: 100, nullable: true)
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_arrival", x => x.id);
                });

            migrationBuilder.CreateIndex(
                name: "ix_on_hold_xchange_arrival_id",
                schema: "infolink",
                table: "on_hold_xchange",
                column: "arrival_id");

            migrationBuilder.CreateIndex(
                name: "ix_arrival_kind_entry_id_received_on",
                schema: "infolink",
                table: "arrival",
                columns: new[] { "kind", "entry_id", "received_on" });

            migrationBuilder.CreateIndex(
                name: "ix_arrival_received_on",
                schema: "infolink",
                table: "arrival",
                column: "received_on");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropTable(
                name: "arrival",
                schema: "infolink");

            migrationBuilder.DropIndex(
                name: "ix_on_hold_xchange_arrival_id",
                schema: "infolink",
                table: "on_hold_xchange");

            migrationBuilder.DropColumn(
                name: "arrival_id",
                schema: "infolink",
                table: "xchange");

            migrationBuilder.DropColumn(
                name: "arrival_id",
                schema: "infolink",
                table: "on_hold_xchange");
        }
    }
}

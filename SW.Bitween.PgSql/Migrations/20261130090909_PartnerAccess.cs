using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace SW.Bitween.PgSql.Migrations
{
    /// <inheritdoc />
    public partial class PartnerAccess : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.CreateTable(
                name: "AccountPartnerAccess",
                schema: "infolink",
                columns: table => new
                {
                    account_id = table.Column<int>(type: "integer", nullable: false),
                    partner_id = table.Column<int>(type: "integer", nullable: false),
                    role_id = table.Column<int>(type: "integer", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_account_partner_access", x => new { x.account_id, x.partner_id });
                    table.ForeignKey(
                        name: "fk_account_partner_access_accounts_account_id",
                        column: x => x.account_id,
                        principalSchema: "infolink",
                        principalTable: "Accounts",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Cascade);
                    table.ForeignKey(
                        name: "fk_account_partner_access_partner_partner_id",
                        column: x => x.partner_id,
                        principalSchema: "infolink",
                        principalTable: "partner",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Cascade);
                    table.ForeignKey(
                        name: "fk_account_partner_access_roles_role_id",
                        column: x => x.role_id,
                        principalSchema: "infolink",
                        principalTable: "Roles",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Cascade);
                });

            migrationBuilder.CreateIndex(
                name: "ix_account_partner_access_partner_id",
                schema: "infolink",
                table: "AccountPartnerAccess",
                column: "partner_id");

            migrationBuilder.CreateIndex(
                name: "ix_account_partner_access_role_id",
                schema: "infolink",
                table: "AccountPartnerAccess",
                column: "role_id");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropTable(
                name: "AccountPartnerAccess",
                schema: "infolink");
        }
    }
}

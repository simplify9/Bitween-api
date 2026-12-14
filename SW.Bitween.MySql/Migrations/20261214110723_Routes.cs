using System;
using Microsoft.EntityFrameworkCore.Metadata;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace SW.Bitween.MySql.Migrations
{
    /// <inheritdoc />
    public partial class Routes : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.CreateTable(
                name: "Routes",
                columns: table => new
                {
                    Id = table.Column<int>(type: "int", nullable: false)
                        .Annotation("MySql:ValueGenerationStrategy", MySqlValueGenerationStrategy.IdentityColumn),
                    BusGatewayId = table.Column<int>(type: "int", nullable: true),
                    AfterSubscriptionId = table.Column<int>(type: "int", nullable: true),
                    PassOn = table.Column<int>(type: "int", nullable: false),
                    Name = table.Column<string>(type: "varchar(200)", maxLength: 200, nullable: true)
                        .Annotation("MySql:CharSet", "utf8mb4"),
                    SubscriptionId = table.Column<int>(type: "int", nullable: false),
                    PartnerId = table.Column<int>(type: "int", nullable: true),
                    MatchExpression = table.Column<string>(type: "longtext", nullable: true)
                        .Annotation("MySql:CharSet", "utf8mb4"),
                    CreatedOn = table.Column<DateTime>(type: "datetime(6)", nullable: false),
                    CreatedBy = table.Column<string>(type: "longtext", nullable: true)
                        .Annotation("MySql:CharSet", "utf8mb4"),
                    ModifiedOn = table.Column<DateTime>(type: "datetime(6)", nullable: true),
                    ModifiedBy = table.Column<string>(type: "longtext", nullable: true)
                        .Annotation("MySql:CharSet", "utf8mb4")
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_Routes", x => x.Id);
                    table.ForeignKey(
                        name: "FK_Routes_BusGateways_BusGatewayId",
                        column: x => x.BusGatewayId,
                        principalTable: "BusGateways",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Restrict);
                    table.ForeignKey(
                        name: "FK_Routes_Partners_PartnerId",
                        column: x => x.PartnerId,
                        principalTable: "Partners",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Restrict);
                    table.ForeignKey(
                        name: "FK_Routes_Subscriptions_AfterSubscriptionId",
                        column: x => x.AfterSubscriptionId,
                        principalTable: "Subscriptions",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Restrict);
                    table.ForeignKey(
                        name: "FK_Routes_Subscriptions_SubscriptionId",
                        column: x => x.SubscriptionId,
                        principalTable: "Subscriptions",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Restrict);
                })
                .Annotation("MySql:CharSet", "utf8mb4");

            migrationBuilder.CreateIndex(
                name: "IX_Routes_AfterSubscriptionId",
                table: "Routes",
                column: "AfterSubscriptionId");

            migrationBuilder.CreateIndex(
                name: "IX_Routes_BusGatewayId",
                table: "Routes",
                column: "BusGatewayId");

            migrationBuilder.CreateIndex(
                name: "IX_Routes_PartnerId",
                table: "Routes",
                column: "PartnerId");

            migrationBuilder.CreateIndex(
                name: "IX_Routes_SubscriptionId",
                table: "Routes",
                column: "SubscriptionId");

            // Copied across, ids kept, so every route keeps its history; each response link becomes one
            // Then step that hands on the reply, which is what it did. Only then is the old shape dropped.
            migrationBuilder.Sql(@"
INSERT INTO `Routes` (`Id`, `BusGatewayId`, `AfterSubscriptionId`, `PassOn`, `Name`, `SubscriptionId`, `PartnerId`, `MatchExpression`, `CreatedOn`, `CreatedBy`, `ModifiedOn`, `ModifiedBy`)
SELECT `Id`, `BusGatewayId`, NULL, 0, `Name`, `SubscriptionId`, `PartnerId`, `MatchExpression`, `CreatedOn`, `CreatedBy`, `ModifiedOn`, `ModifiedBy` FROM `BusGatewayRoutes`;
INSERT INTO `Routes` (`AfterSubscriptionId`, `PassOn`, `SubscriptionId`, `CreatedOn`, `CreatedBy`)
SELECT `Id`, 0, `ResponseSubscriptionId`, UTC_TIMESTAMP(), 'migration' FROM `Subscriptions` WHERE `ResponseSubscriptionId` IS NOT NULL ORDER BY `Id`;
UPDATE `AuditEntries` SET `EntityName` = 'Route' WHERE `EntityName` = 'BusGatewayRoute';");

            migrationBuilder.DropForeignKey(
                name: "FK_Subscriptions_RespSub",
                table: "Subscriptions");

            migrationBuilder.DropTable(
                name: "BusGatewayRoutes");

            migrationBuilder.DropIndex(
                name: "IX_Subscriptions_ResponseSubscriptionId",
                table: "Subscriptions");

            migrationBuilder.DropColumn(
                name: "ResponseSubscriptionId",
                table: "Subscriptions");

        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<int>(
                name: "ResponseSubscriptionId",
                table: "Subscriptions",
                type: "int",
                nullable: true);

            migrationBuilder.CreateTable(
                name: "BusGatewayRoutes",
                columns: table => new
                {
                    Id = table.Column<int>(type: "int", nullable: false)
                        .Annotation("MySql:ValueGenerationStrategy", MySqlValueGenerationStrategy.IdentityColumn),
                    BusGatewayId = table.Column<int>(type: "int", nullable: false),
                    PartnerId = table.Column<int>(type: "int", nullable: true),
                    SubscriptionId = table.Column<int>(type: "int", nullable: false),
                    CreatedBy = table.Column<string>(type: "longtext", nullable: true)
                        .Annotation("MySql:CharSet", "utf8mb4"),
                    CreatedOn = table.Column<DateTime>(type: "datetime(6)", nullable: false),
                    MatchExpression = table.Column<string>(type: "longtext", nullable: true)
                        .Annotation("MySql:CharSet", "utf8mb4"),
                    ModifiedBy = table.Column<string>(type: "longtext", nullable: true)
                        .Annotation("MySql:CharSet", "utf8mb4"),
                    ModifiedOn = table.Column<DateTime>(type: "datetime(6)", nullable: true),
                    Name = table.Column<string>(type: "varchar(200)", maxLength: 200, nullable: true)
                        .Annotation("MySql:CharSet", "utf8mb4")
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_BusGatewayRoutes", x => x.Id);
                    table.ForeignKey(
                        name: "FK_BusGatewayRoutes_BusGateways_BusGatewayId",
                        column: x => x.BusGatewayId,
                        principalTable: "BusGateways",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Restrict);
                    table.ForeignKey(
                        name: "FK_BusGatewayRoutes_Partners_PartnerId",
                        column: x => x.PartnerId,
                        principalTable: "Partners",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Restrict);
                    table.ForeignKey(
                        name: "FK_BusGatewayRoutes_Subscriptions_SubscriptionId",
                        column: x => x.SubscriptionId,
                        principalTable: "Subscriptions",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Restrict);
                })
                .Annotation("MySql:CharSet", "utf8mb4");

            migrationBuilder.CreateIndex(
                name: "IX_Subscriptions_ResponseSubscriptionId",
                table: "Subscriptions",
                column: "ResponseSubscriptionId");

            migrationBuilder.CreateIndex(
                name: "IX_BusGatewayRoutes_BusGatewayId",
                table: "BusGatewayRoutes",
                column: "BusGatewayId");

            migrationBuilder.CreateIndex(
                name: "IX_BusGatewayRoutes_PartnerId",
                table: "BusGatewayRoutes",
                column: "PartnerId");

            migrationBuilder.CreateIndex(
                name: "IX_BusGatewayRoutes_SubscriptionId",
                table: "BusGatewayRoutes",
                column: "SubscriptionId");

            migrationBuilder.AddForeignKey(
                name: "FK_Subscriptions_RespSub",
                table: "Subscriptions",
                column: "ResponseSubscriptionId",
                principalTable: "Subscriptions",
                principalColumn: "Id",
                onDelete: ReferentialAction.Restrict);

            // Back to one response link per subscription: its first reply step. Other steps can't be kept.
            migrationBuilder.Sql(@"
INSERT INTO `BusGatewayRoutes` (`Id`, `BusGatewayId`, `PartnerId`, `SubscriptionId`, `CreatedBy`, `CreatedOn`, `MatchExpression`, `ModifiedBy`, `ModifiedOn`, `Name`)
SELECT `Id`, `BusGatewayId`, `PartnerId`, `SubscriptionId`, `CreatedBy`, `CreatedOn`, `MatchExpression`, `ModifiedBy`, `ModifiedOn`, `Name` FROM `Routes` WHERE `BusGatewayId` IS NOT NULL;
UPDATE `Subscriptions` s JOIN (SELECT `AfterSubscriptionId`, MIN(`Id`) AS `First` FROM `Routes` WHERE `AfterSubscriptionId` IS NOT NULL AND `PassOn` = 0 GROUP BY `AfterSubscriptionId`) f ON f.`AfterSubscriptionId` = s.`Id`
JOIN `Routes` r ON r.`Id` = f.`First` SET s.`ResponseSubscriptionId` = r.`SubscriptionId`;
UPDATE `AuditEntries` SET `EntityName` = 'BusGatewayRoute' WHERE `EntityName` = 'Route';");

            migrationBuilder.DropTable(
                name: "Routes");

        }
    }
}

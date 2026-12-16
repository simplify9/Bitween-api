using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace SW.Bitween.MsSql.Migrations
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
                        .Annotation("SqlServer:Identity", "1, 1"),
                    BusGatewayId = table.Column<int>(type: "int", nullable: true),
                    AfterSubscriptionId = table.Column<int>(type: "int", nullable: true),
                    PassOn = table.Column<int>(type: "int", nullable: false),
                    Name = table.Column<string>(type: "nvarchar(200)", maxLength: 200, nullable: true),
                    SubscriptionId = table.Column<int>(type: "int", nullable: false),
                    PartnerId = table.Column<int>(type: "int", nullable: true),
                    MatchExpression = table.Column<string>(type: "nvarchar(max)", nullable: true),
                    CreatedOn = table.Column<DateTime>(type: "datetime2", nullable: false),
                    CreatedBy = table.Column<string>(type: "nvarchar(max)", nullable: true),
                    ModifiedOn = table.Column<DateTime>(type: "datetime2", nullable: true),
                    ModifiedBy = table.Column<string>(type: "nvarchar(max)", nullable: true)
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
                });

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
SET IDENTITY_INSERT [Routes] ON;
INSERT INTO [Routes] ([Id], [BusGatewayId], [AfterSubscriptionId], [PassOn], [Name], [SubscriptionId], [PartnerId], [MatchExpression], [CreatedOn], [CreatedBy], [ModifiedOn], [ModifiedBy])
SELECT [Id], [BusGatewayId], NULL, 0, [Name], [SubscriptionId], [PartnerId], [MatchExpression], [CreatedOn], [CreatedBy], [ModifiedOn], [ModifiedBy] FROM [BusGatewayRoutes];
SET IDENTITY_INSERT [Routes] OFF;
-- Past every id the old table ever gave, deleted ones too: their history stays under them.
DECLARE @hw int = (SELECT MAX(v) FROM (VALUES (CAST(IDENT_CURRENT('BusGatewayRoutes') AS int)), ((SELECT MAX([Id]) FROM [Routes]))) t(v));
IF @hw IS NOT NULL DBCC CHECKIDENT ('Routes', RESEED, @hw);
INSERT INTO [Routes] ([AfterSubscriptionId], [PassOn], [SubscriptionId], [CreatedOn], [CreatedBy])
SELECT [Id], 0, [ResponseSubscriptionId], SYSUTCDATETIME(), 'migration' FROM [Subscriptions] WHERE [ResponseSubscriptionId] IS NOT NULL ORDER BY [Id];
UPDATE [AuditEntries] SET [EntityName] = 'Route' WHERE [EntityName] = 'BusGatewayRoute';");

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
            // Refused, before anything changes, while there are Then steps the older version has no way to
            // keep: it would run them every time, as the delivery's partner, or drop them.
            migrationBuilder.Sql(@"
IF EXISTS (SELECT 1 FROM [Routes] WHERE [AfterSubscriptionId] IS NOT NULL
           AND ([PassOn] <> 0 OR [MatchExpression] IS NOT NULL OR [PartnerId] IS NOT NULL))
   OR EXISTS (SELECT 1 FROM [Routes] WHERE [AfterSubscriptionId] IS NOT NULL GROUP BY [AfterSubscriptionId] HAVING COUNT(*) > 1)
    THROW 50000, 'Can''t go back to the version before Then steps: some subscriptions have Then steps it can''t keep (more than one, a condition, a partner, or passing on the original file). Change each to a single plain step, or remove them, first.', 1;");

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
                        .Annotation("SqlServer:Identity", "1, 1"),
                    BusGatewayId = table.Column<int>(type: "int", nullable: false),
                    PartnerId = table.Column<int>(type: "int", nullable: true),
                    SubscriptionId = table.Column<int>(type: "int", nullable: false),
                    CreatedBy = table.Column<string>(type: "nvarchar(max)", nullable: true),
                    CreatedOn = table.Column<DateTime>(type: "datetime2", nullable: false),
                    MatchExpression = table.Column<string>(type: "nvarchar(max)", nullable: true),
                    ModifiedBy = table.Column<string>(type: "nvarchar(max)", nullable: true),
                    ModifiedOn = table.Column<DateTime>(type: "datetime2", nullable: true),
                    Name = table.Column<string>(type: "nvarchar(200)", maxLength: 200, nullable: true)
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
                });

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
SET IDENTITY_INSERT [BusGatewayRoutes] ON;
INSERT INTO [BusGatewayRoutes] ([Id], [BusGatewayId], [PartnerId], [SubscriptionId], [CreatedBy], [CreatedOn], [MatchExpression], [ModifiedBy], [ModifiedOn], [Name])
SELECT [Id], [BusGatewayId], [PartnerId], [SubscriptionId], [CreatedBy], [CreatedOn], [MatchExpression], [ModifiedBy], [ModifiedOn], [Name] FROM [Routes] WHERE [BusGatewayId] IS NOT NULL;
SET IDENTITY_INSERT [BusGatewayRoutes] OFF;
DECLARE @hw int = (SELECT MAX(v) FROM (VALUES (CAST(IDENT_CURRENT('Routes') AS int)), ((SELECT MAX([Id]) FROM [BusGatewayRoutes]))) t(v));
IF @hw IS NOT NULL DBCC CHECKIDENT ('BusGatewayRoutes', RESEED, @hw);
UPDATE s SET [ResponseSubscriptionId] = (SELECT TOP 1 r.[SubscriptionId] FROM [Routes] r WHERE r.[AfterSubscriptionId] = s.[Id] AND r.[PassOn] = 0 ORDER BY r.[Id]) FROM [Subscriptions] s;
UPDATE [AuditEntries] SET [EntityName] = 'BusGatewayRoute' WHERE [EntityName] = 'Route';");

            migrationBuilder.DropTable(
                name: "Routes");

        }
    }
}

using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace SW.Bitween.MsSql.Migrations
{
    /// <inheritdoc />
    public partial class ApiGatewayRoutes : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<bool>(
                name: "AnswersCaller",
                table: "Routes",
                type: "bit",
                nullable: false,
                defaultValue: false);

            migrationBuilder.AddColumn<int>(
                name: "ApiGatewayId",
                table: "Routes",
                type: "int",
                nullable: true);

            migrationBuilder.AddColumn<bool>(
                name: "Inactive",
                table: "Routes",
                type: "bit",
                nullable: false,
                defaultValue: false);

            migrationBuilder.AddColumn<string>(
                name: "NoRouteBody",
                table: "ApiGateways",
                type: "nvarchar(4000)",
                maxLength: 4000,
                nullable: true);

            migrationBuilder.AddColumn<int>(
                name: "NoRouteStatus",
                table: "ApiGateways",
                type: "int",
                nullable: true);

            migrationBuilder.AddColumn<string>(
                name: "UnansweredBody",
                table: "ApiGateways",
                type: "nvarchar(4000)",
                maxLength: 4000,
                nullable: true);

            migrationBuilder.AddColumn<int>(
                name: "UnansweredStatus",
                table: "ApiGateways",
                type: "int",
                nullable: true);

            migrationBuilder.CreateTable(
                name: "ApiGatewayCallers",
                columns: table => new
                {
                    ApiGatewayId = table.Column<int>(type: "int", nullable: false),
                    PartnerId = table.Column<int>(type: "int", nullable: false),
                    DocumentId = table.Column<int>(type: "int", nullable: false),
                    ErrorDetail = table.Column<int>(type: "int", nullable: true),
                    LongestSyncWaitSeconds = table.Column<int>(type: "int", nullable: true),
                    NoRouteStatus = table.Column<int>(type: "int", nullable: true),
                    NoRouteBody = table.Column<string>(type: "nvarchar(4000)", maxLength: 4000, nullable: true),
                    UnansweredStatus = table.Column<int>(type: "int", nullable: true),
                    UnansweredBody = table.Column<string>(type: "nvarchar(4000)", maxLength: 4000, nullable: true),
                    CreatedOn = table.Column<DateTime>(type: "datetime2", nullable: false),
                    CreatedBy = table.Column<string>(type: "nvarchar(max)", nullable: true),
                    ModifiedOn = table.Column<DateTime>(type: "datetime2", nullable: true),
                    ModifiedBy = table.Column<string>(type: "nvarchar(max)", nullable: true)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_ApiGatewayCallers", x => new { x.ApiGatewayId, x.PartnerId });
                    table.ForeignKey(
                        name: "FK_ApiGatewayCallers_ApiGateways_ApiGatewayId",
                        column: x => x.ApiGatewayId,
                        principalTable: "ApiGateways",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Restrict);
                    table.ForeignKey(
                        name: "FK_ApiGatewayCallers_Documents_DocumentId",
                        column: x => x.DocumentId,
                        principalTable: "Documents",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Restrict);
                    table.ForeignKey(
                        name: "FK_ApiGatewayCallers_Partners_PartnerId",
                        column: x => x.PartnerId,
                        principalTable: "Partners",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Restrict);
                });

            migrationBuilder.CreateTable(
                name: "RouteCallers",
                columns: table => new
                {
                    RouteId = table.Column<int>(type: "int", nullable: false),
                    PartnerId = table.Column<int>(type: "int", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_RouteCallers", x => new { x.RouteId, x.PartnerId });
                    table.ForeignKey(
                        name: "FK_RouteCallers_Partners_PartnerId",
                        column: x => x.PartnerId,
                        principalTable: "Partners",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Restrict);
                    table.ForeignKey(
                        name: "FK_RouteCallers_Routes_RouteId",
                        column: x => x.RouteId,
                        principalTable: "Routes",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Cascade);
                });

            migrationBuilder.CreateIndex(
                name: "IX_Routes_ApiGatewayId",
                table: "Routes",
                column: "ApiGatewayId");

            migrationBuilder.CreateIndex(
                name: "IX_ApiGatewayCallers_DocumentId",
                table: "ApiGatewayCallers",
                column: "DocumentId");

            migrationBuilder.CreateIndex(
                name: "IX_ApiGatewayCallers_PartnerId",
                table: "ApiGatewayCallers",
                column: "PartnerId");

            migrationBuilder.CreateIndex(
                name: "IX_RouteCallers_PartnerId",
                table: "RouteCallers",
                column: "PartnerId");

            migrationBuilder.AddForeignKey(
                name: "FK_Routes_ApiGateways_ApiGatewayId",
                table: "Routes",
                column: "ApiGatewayId",
                principalTable: "ApiGateways",
                principalColumn: "Id",
                onDelete: ReferentialAction.Restrict);
            migrationBuilder.Sql(@"INSERT INTO [ApiGatewayCallers] ([ApiGatewayId], [PartnerId], [DocumentId], [ErrorDetail], [LongestSyncWaitSeconds], [CreatedOn], [CreatedBy], [ModifiedOn], [ModifiedBy])
SELECT a.[ApiGatewayId], a.[PartnerId], s.[DocumentId], a.[ErrorDetail], a.[LongestSyncWaitSeconds], a.[CreatedOn], a.[CreatedBy], a.[ModifiedOn], a.[ModifiedBy]
FROM [ApiGatewayPartners] a
JOIN [Subscriptions] s ON s.[Id] = a.[SubscriptionId]
JOIN (SELECT [ApiGatewayId], [PartnerId], MIN([SubscriptionId]) AS [First] FROM [ApiGatewayPartners] GROUP BY [ApiGatewayId], [PartnerId]) f
  ON f.[ApiGatewayId] = a.[ApiGatewayId] AND f.[PartnerId] = a.[PartnerId] AND f.[First] = a.[SubscriptionId];");

            migrationBuilder.Sql(@"ALTER TABLE [Routes] ADD [MigratedPartnerId] int NULL;");

            migrationBuilder.Sql(@"INSERT INTO [Routes] ([ApiGatewayId], [SubscriptionId], [PassOn], [AnswersCaller], [Inactive], [CreatedOn], [CreatedBy], [MigratedPartnerId])
SELECT a.[ApiGatewayId], a.[SubscriptionId], 0,
  CASE WHEN a.[SubscriptionId] = f.[First] THEN CAST(1 AS bit) ELSE CAST(0 AS bit) END,
  CASE WHEN a.[SubscriptionId] = f.[First] THEN CAST(0 AS bit) ELSE CAST(1 AS bit) END,
  a.[CreatedOn], COALESCE(a.[CreatedBy], 'migration'), a.[PartnerId]
FROM [ApiGatewayPartners] a
JOIN (SELECT [ApiGatewayId], [PartnerId], MIN([SubscriptionId]) AS [First] FROM [ApiGatewayPartners] GROUP BY [ApiGatewayId], [PartnerId]) f
  ON f.[ApiGatewayId] = a.[ApiGatewayId] AND f.[PartnerId] = a.[PartnerId]
ORDER BY a.[ApiGatewayId], a.[PartnerId], a.[SubscriptionId];");

            migrationBuilder.Sql(@"INSERT INTO [RouteCallers] ([RouteId], [PartnerId]) SELECT [Id], [MigratedPartnerId] FROM [Routes] WHERE [MigratedPartnerId] IS NOT NULL;");

            migrationBuilder.Sql(@"ALTER TABLE [Routes] DROP COLUMN [MigratedPartnerId];");

            // The attachment's key (gateway|partner|subscription) becomes the caller's (gateway|partner), so its
            // history is found under the caller.
            migrationBuilder.Sql(@"UPDATE [AuditEntries] SET [EntityName] = 'ApiGatewayCaller',
    [EntityKey] = CASE WHEN [EntityKey] LIKE '%|%|%' THEN LEFT([EntityKey], CHARINDEX('|', [EntityKey], CHARINDEX('|', [EntityKey]) + 1) - 1) ELSE [EntityKey] END
WHERE [EntityName] = 'ApiGatewayPartner';");

            migrationBuilder.DropTable(
                name: "ApiGatewayPartners");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropForeignKey(
                name: "FK_Routes_ApiGateways_ApiGatewayId",
                table: "Routes");

            migrationBuilder.CreateTable(
                name: "ApiGatewayPartners",
                columns: table => new
                {
                    ApiGatewayId = table.Column<int>(type: "int", nullable: false),
                    PartnerId = table.Column<int>(type: "int", nullable: false),
                    SubscriptionId = table.Column<int>(type: "int", nullable: false),
                    CreatedBy = table.Column<string>(type: "nvarchar(max)", nullable: true),
                    CreatedOn = table.Column<DateTime>(type: "datetime2", nullable: false),
                    ErrorDetail = table.Column<int>(type: "int", nullable: true),
                    LongestSyncWaitSeconds = table.Column<int>(type: "int", nullable: true),
                    ModifiedBy = table.Column<string>(type: "nvarchar(max)", nullable: true),
                    ModifiedOn = table.Column<DateTime>(type: "datetime2", nullable: true)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_ApiGatewayPartners", x => new { x.ApiGatewayId, x.PartnerId, x.SubscriptionId });
                    table.ForeignKey(
                        name: "FK_ApiGatewayPartners_ApiGateways_ApiGatewayId",
                        column: x => x.ApiGatewayId,
                        principalTable: "ApiGateways",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Restrict);
                    table.ForeignKey(
                        name: "FK_ApiGatewayPartners_Partners_PartnerId",
                        column: x => x.PartnerId,
                        principalTable: "Partners",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Restrict);
                    table.ForeignKey(
                        name: "FK_ApiGatewayPartners_Subscriptions_SubscriptionId",
                        column: x => x.SubscriptionId,
                        principalTable: "Subscriptions",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Restrict);
                });

            migrationBuilder.CreateIndex(
                name: "IX_ApiGatewayPartners_PartnerId",
                table: "ApiGatewayPartners",
                column: "PartnerId");

            migrationBuilder.CreateIndex(
                name: "IX_ApiGatewayPartners_SubscriptionId",
                table: "ApiGatewayPartners",
                column: "SubscriptionId");
            migrationBuilder.Sql(@"INSERT INTO [ApiGatewayPartners] ([ApiGatewayId], [PartnerId], [SubscriptionId], [ErrorDetail], [LongestSyncWaitSeconds], [CreatedOn], [CreatedBy], [ModifiedOn], [ModifiedBy])
SELECT DISTINCT r.[ApiGatewayId], c.[PartnerId], r.[SubscriptionId], c.[ErrorDetail], c.[LongestSyncWaitSeconds], c.[CreatedOn], c.[CreatedBy], c.[ModifiedOn], c.[ModifiedBy]
FROM [Routes] r
JOIN [ApiGatewayCallers] c ON c.[ApiGatewayId] = r.[ApiGatewayId]
JOIN [Subscriptions] s ON s.[Id] = r.[SubscriptionId]
WHERE r.[ApiGatewayId] IS NOT NULL
  AND (EXISTS (SELECT 1 FROM [RouteCallers] rc WHERE rc.[RouteId] = r.[Id] AND rc.[PartnerId] = c.[PartnerId])
       OR (NOT EXISTS (SELECT 1 FROM [RouteCallers] rc WHERE rc.[RouteId] = r.[Id]) AND s.[DocumentId] = c.[DocumentId]));");

            migrationBuilder.Sql(@"DELETE FROM [RouteCallers];");

            migrationBuilder.Sql(@"DELETE FROM [Routes] WHERE [ApiGatewayId] IS NOT NULL;");

            migrationBuilder.Sql(@"UPDATE a SET [EntityKey] = a.[EntityKey] + COALESCE('|' + CAST((SELECT MIN(p.[SubscriptionId]) FROM [ApiGatewayPartners] p
        WHERE CAST(p.[ApiGatewayId] AS nvarchar(20)) + '|' + CAST(p.[PartnerId] AS nvarchar(20)) = a.[EntityKey]) AS nvarchar(20)), '')
FROM [AuditEntries] a WHERE a.[EntityName] = 'ApiGatewayCaller' AND a.[EntityKey] NOT LIKE '%|%|%';
UPDATE [AuditEntries] SET [EntityName] = 'ApiGatewayPartner' WHERE [EntityName] = 'ApiGatewayCaller';");

            migrationBuilder.DropTable(
                name: "ApiGatewayCallers");

            migrationBuilder.DropTable(
                name: "RouteCallers");

            migrationBuilder.DropIndex(
                name: "IX_Routes_ApiGatewayId",
                table: "Routes");

            migrationBuilder.DropColumn(
                name: "AnswersCaller",
                table: "Routes");

            migrationBuilder.DropColumn(
                name: "ApiGatewayId",
                table: "Routes");

            migrationBuilder.DropColumn(
                name: "Inactive",
                table: "Routes");

            migrationBuilder.DropColumn(
                name: "NoRouteBody",
                table: "ApiGateways");

            migrationBuilder.DropColumn(
                name: "NoRouteStatus",
                table: "ApiGateways");

            migrationBuilder.DropColumn(
                name: "UnansweredBody",
                table: "ApiGateways");

            migrationBuilder.DropColumn(
                name: "UnansweredStatus",
                table: "ApiGateways");

        }
    }
}

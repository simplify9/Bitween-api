using System.Collections.Generic;
﻿using System;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Diagnostics;
using SW.EfCoreExtensions;
using SW.Bitween.Domain;
using SW.PrimitiveTypes;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using Newtonsoft.Json;
using SW.Bitween.Domain.Accounts;
using SW.Bitween.Domain.DataSources;
using SW.Bitween.Domain.Gateway;
using SW.Bitween.JsonConverters;

namespace SW.Bitween
{
    public class BitweenDbContext(DbContextOptions options, RequestContext requestContext,
        IPublish publish, IInfolinkCache cache = null, OutboxAcknowledger outboxAcknowledger = null) : DbContext(options)
    {
        private readonly RequestContext requestContext = requestContext;
        private readonly IPublish publish = publish;
        private readonly IInfolinkCache cache = cache;
        private readonly OutboxAcknowledger outboxAcknowledger = outboxAcknowledger;

        // Parsed as Unspecified kind, so the .ToUniversalTime() calls at every use site below used
        // to convert using whatever timezone the current machine happened to be in - deterministic
        // on any one developer's machine, but different on every other machine/CI runner, which
        // permanently disagreed with whichever machine last regenerated the migration snapshot.
        protected readonly DateTime defaultCreatedOn = DateTime.SpecifyKind(DateTime.Parse("1/1/2022"), DateTimeKind.Utc);

        // Mtm@dmin!2
        protected readonly string defaultPasswordHash =
            "$SWHASH$V1$10000$VQCi48eitH4Ml5juvBMOFZrMdQwBbhuIQVXe6RR7qJdDF2bJ";

        public const string ConnectionString = "BitweenDb";

        /// <summary>What this unit of work's exchanges hand to its save; see <see cref="XchangeHandoff"/>.</summary>
        internal XchangeHandoff Handoff { get; } = new();

        /// <summary>
        /// Every provider's context counts its commands against the exchange stage running, so the
        /// round trips an exchange costs are measured rather than estimated (see DbCommandTally),
        /// and lets a background request's commands run past the usual limit (see
        /// BackgroundRequestScope).
        /// </summary>
        protected override void OnConfiguring(DbContextOptionsBuilder optionsBuilder)
        {
            base.OnConfiguring(optionsBuilder);
            optionsBuilder.AddInterceptors(Services.Metrics.DbCommandCounter.Instance,
                Services.Background.BackgroundRequestCommands.Instance);
        }

        /// <summary>
        /// The exchange counts stop at a cap with Take and no order, on purpose: any rows will do for a
        /// count, and an order would make the database sort what it only has to count. The warning came
        /// with every count, about 150 every 10 minutes while the Exchanges page is open. Called where the
        /// context is registered, not from OnConfiguring: a warning changed there gives each set of
        /// options a second internal EF service provider, and EF throws past 20 of them.
        /// </summary>
        public static void IgnoreCappedCountWarning(DbContextOptionsBuilder optionsBuilder) =>
            optionsBuilder.ConfigureWarnings(w => w.Ignore(CoreEventId.RowLimitingOperationWithoutOrderByWarning));

        protected override void OnModelCreating(ModelBuilder modelBuilder)
        {
            base.OnModelCreating(modelBuilder);

            modelBuilder.Entity<Document>(b =>
            {
                b.ToTable("Documents");
                b.Property(p => p.Name).HasMaxLength(100).IsUnicode(false).IsRequired();
                b.Property(p => p.Code).HasMaxLength(50).IsUnicode(false);
                b.Property(p => p.BusMessageTypeName).IsUnicode(false).HasMaxLength(500);
                b.Property(p => p.PromotedProperties).StoreAsJson();
                b.Property(p => p.DisregardsUnfilteredMessages).IsRequired(false);
                b.HasIndex(p => p.Name).IsUnique();
                b.HasIndex(p => p.Code).IsUnique();
                b.HasIndex(p => p.BusMessageTypeName).IsUnique();

                b.HasMany<Subscription>().WithOne().HasForeignKey(p => p.DocumentId).OnDelete(DeleteBehavior.Restrict);
                b.HasMany<Xchange>().WithOne().HasForeignKey(p => p.DocumentId).OnDelete(DeleteBehavior.Restrict);

                b.HasData(new Document(Document.AggregationDocumentId, "Aggregation Document"));
            });
            modelBuilder.Entity<RunFlagUpdater.RunningResult>(cr =>
            {
                cr.HasNoKey().ToView(null);
                cr.Property(c => c.IsRunning);
            });

            modelBuilder.Entity<SubscriptionCategory>(sc =>
            {
                sc.HasKey(i => i.Id);
                sc.Property(i => i.Id).ValueGeneratedOnAdd();
                sc.HasIndex(i => i.Code).IsUnique();
            });
            
            modelBuilder.Entity<WorkGroup>(wg =>
            {
                wg.HasKey(i => i.Id);
                wg.Property(i => i.Id).ValueGeneratedOnAdd();
                wg.Property(p => p.BusMessageName).IsRequired().IsUnicode(false).HasMaxLength(100);
                wg.Property(p => p.Options).StoreAsJson();

            });

            modelBuilder.Entity<ApiGateway>(ag =>
            {
                ag.ToTable("ApiGateways");
                ag.HasKey(i => i.Id);
                ag.Property(i => i.Id).ValueGeneratedOnAdd();
                ag.Property(p => p.Name).IsRequired().HasMaxLength(200);
                ag.Property(p => p.UrlName).IsRequired().HasMaxLength(200);
                ag.HasIndex(p => p.UrlName).IsUnique();
                ag.Property(p => p.JwtIssuer).HasMaxLength(500);
                ag.Property(p => p.JwtAudience).HasMaxLength(500);
                ag.Property(p => p.JwtPartnerClaim).HasMaxLength(100);
                ag.Property(p => p.SignatureHeader).HasMaxLength(100);
                ag.Property(p => p.SignatureSecretProperty).HasMaxLength(200);
                ag.Property(p => p.PartnerKeyHeader).HasMaxLength(100);
                ag.Property(p => p.NoRouteBody).HasMaxLength(GatewayAnswers.BodyMaxLength);
                ag.Property(p => p.UnansweredBody).HasMaxLength(GatewayAnswers.BodyMaxLength);
                ag.Property(p => p.CheckRules).HasCheckRulesConversion();
                ag.HasMany(p => p.Callers).WithOne(p => p.ApiGateway).HasForeignKey(p => p.ApiGatewayId)
                    .OnDelete(DeleteBehavior.Restrict);
            });

            modelBuilder.Entity<ApiGatewayCaller>(agc =>
            {
                agc.ToTable("ApiGatewayCallers");
                agc.HasKey(p => new { p.ApiGatewayId, p.PartnerId });
                agc.HasOne(p => p.ApiGateway).WithMany(p => p.Callers).HasForeignKey(p => p.ApiGatewayId)
                    .OnDelete(DeleteBehavior.Restrict);
                agc.HasOne(p => p.Partner).WithMany().HasForeignKey(p => p.PartnerId)
                    .OnDelete(DeleteBehavior.Restrict);
                agc.HasOne(p => p.Document).WithMany().HasForeignKey(p => p.DocumentId)
                    .OnDelete(DeleteBehavior.Restrict);
                agc.Property(p => p.NoRouteBody).HasMaxLength(GatewayAnswers.BodyMaxLength);
                agc.Property(p => p.UnansweredBody).HasMaxLength(GatewayAnswers.BodyMaxLength);
                agc.Property(p => p.RulesMode).HasConversion<byte>();
                agc.Property(p => p.CheckRules).HasCheckRulesConversion();
            });

            modelBuilder.Entity<RouteCaller>(rc =>
            {
                rc.ToTable("RouteCallers");
                rc.HasKey(p => new { p.RouteId, p.PartnerId });
                // Removed with its route; a partner can't be deleted while a route names it.
                rc.HasOne(p => p.Route).WithMany(p => p.Callers).HasForeignKey(p => p.RouteId)
                    .OnDelete(DeleteBehavior.Cascade);
                rc.HasOne(p => p.Partner).WithMany().HasForeignKey(p => p.PartnerId)
                    .OnDelete(DeleteBehavior.Restrict);
            });

            modelBuilder.Entity<BusGateway>(bg =>
            {
                bg.ToTable("BusGateways");
                bg.HasKey(i => i.Id);
                bg.Property(i => i.Id).ValueGeneratedOnAdd();
                bg.Property(p => p.Name).IsRequired().HasMaxLength(200);
                bg.HasOne<Document>().WithMany().HasForeignKey(p => p.DocumentId)
                    .OnDelete(DeleteBehavior.Restrict);
                bg.HasMany(p => p.Routes).WithOne(p => p.BusGateway).HasForeignKey(p => p.BusGatewayId)
                    .OnDelete(DeleteBehavior.Restrict);

                // Nullable on purpose: null keeps meaning "the internal bus", so no existing row
                // changes behaviour and the migration is additive only.
                bg.HasOne(p => p.DataSource).WithMany().HasForeignKey(p => p.DataSourceId)
                    .IsRequired(false).OnDelete(DeleteBehavior.Restrict);
                bg.Property(p => p.Endpoint).HasMaxLength(500).IsUnicode(false);
                bg.Property(p => p.EndpointProperties).StoreAsJson();
                bg.Property(p => p.CheckRules).HasCheckRulesConversion();
            });

            modelBuilder.Entity<DataSource>(ds =>
            {
                ds.ToTable("DataSources");
                ds.HasKey(i => i.Id);
                ds.Property(i => i.Id).ValueGeneratedOnAdd();
                ds.Property(p => p.Name).IsRequired().HasMaxLength(200);
                ds.Property(p => p.AdapterId).IsRequired().HasMaxLength(200).IsUnicode(false);
                ds.Property(p => p.Kind).HasConversion<int>();
                ds.Property(p => p.Properties).StoreAsJson().Encrypted();
                ds.Property(p => p.SecretProperties).StoreAsJson();
                ds.Property(p => p.LastKnownState).HasMaxLength(100).IsUnicode(false);
                ds.Property(p => p.OwnedByNode).HasMaxLength(200).IsUnicode(false);
                ds.HasIndex(p => p.Name).IsUnique();
            });

            modelBuilder.Entity<DataSourceStatement>(st =>
            {
                st.ToTable("DataSourceStatements");
                st.HasKey(i => i.Id);
                st.Property(i => i.Id).ValueGeneratedOnAdd();
                st.Property(p => p.Name).IsRequired().HasMaxLength(200).IsUnicode(false);
                st.Property(p => p.Sql).IsRequired();
                st.Property(p => p.Description).HasMaxLength(1000);

                // Column names, so the database's own identifier limit is the ceiling - 128 is
                // above every engine's (Oracle allows 128, PostgreSQL 63).
                st.Property(p => p.CursorColumn).HasMaxLength(128).IsUnicode(false);
                st.Property(p => p.KeyColumn).HasMaxLength(128).IsUnicode(false);

                // The namespacing fix, enforced by the database rather than by a check someone can
                // forget. Case-insensitivity is handled in the handler, because collation differs
                // per provider and a unique index cannot be relied on to be case-insensitive.
                st.HasIndex(p => new { p.DataSourceId, p.Name }).IsUnique();

                // Cascade, unlike the subscription FK: a statement has no meaning without its
                // connection, so deleting the data source takes its statements with it.
                st.HasOne(p => p.DataSource).WithMany().HasForeignKey(p => p.DataSourceId)
                    .OnDelete(DeleteBehavior.Cascade);

                st.HasOne<WorkGroup>().WithMany().HasForeignKey(p => p.WorkGroupId)
                    .IsRequired(false).OnDelete(DeleteBehavior.Restrict);
            });

            modelBuilder.Entity<AdapterState>(st =>
            {
                st.ToTable("AdapterStates");

                // Composite key rather than a surrogate: the adapter addresses state by name
                // within its instance, and there is exactly one row per address by definition.
                st.HasKey(p => new { p.AdapterId, p.InstanceKey, p.Name });
                st.Property(p => p.AdapterId).HasMaxLength(200).IsUnicode(false);
                st.Property(p => p.InstanceKey).HasMaxLength(200).IsUnicode(false);
                st.Property(p => p.Name).HasMaxLength(200).IsUnicode(false);
                st.Property(p => p.Value).HasMaxLength(AdapterState.MaxValueLength);
            });

            // Declared here rather than only in the PgSql context: leader election needs this table
            // on every provider Bitween supports, and a node whose database has no cluster_lease
            // cannot fence anything - which means two nodes can consume one queue, silently.
            modelBuilder.Entity<Domain.Cluster.ClusterLease>(cl =>
            {
                cl.ToTable("ClusterLeases");
                cl.HasKey(i => i.Id);
                cl.Property(i => i.Id).HasMaxLength(200).IsUnicode(false);
                cl.Property(i => i.OwnerNode).HasMaxLength(200).IsUnicode(false);
            });

            modelBuilder.Entity<InboundMessage>(im =>
            {
                im.ToTable("InboundMessages");

                // The dedupe key IS the key. A unique constraint the database enforces is the
                // whole mechanism - see the type's remarks.
                im.HasKey(i => i.Id);
                im.Property(i => i.Id).HasMaxLength(400).IsUnicode(false);
                im.Property(i => i.XchangeId).HasMaxLength(50).IsUnicode(false);

                // Pruning scans by age; without this it table-scans a table that only ever grows.
                im.HasIndex(i => i.SeenOn);

                im.HasOne<DataSource>().WithMany().HasForeignKey(i => i.DataSourceId)
                    .OnDelete(DeleteBehavior.Cascade);
            });

            modelBuilder.Entity<Route>(bgr =>
            {
                bgr.ToTable("Routes");
                bgr.HasKey(i => i.Id);
                bgr.Property(i => i.Id).ValueGeneratedOnAdd();
                bgr.Property(i => i.Name).HasMaxLength(SW.Bitween.Model.BusGatewayRouteCreate.NameMaxLength);
                bgr.HasOne(p => p.BusGateway).WithMany(p => p.Routes).HasForeignKey(p => p.BusGatewayId)
                    .IsRequired(false).OnDelete(DeleteBehavior.Restrict);
                bgr.HasOne(p => p.ApiGateway).WithMany(p => p.Routes).HasForeignKey(p => p.ApiGatewayId)
                    .IsRequired(false).OnDelete(DeleteBehavior.Restrict);
                bgr.HasOne(p => p.ScheduledJob).WithMany(p => p.Routes).HasForeignKey(p => p.ScheduledJobId)
                    .IsRequired(false).OnDelete(DeleteBehavior.Restrict);
                bgr.Property(p => p.NamePattern).HasMaxLength(SW.Bitween.Model.ScheduledJobRouteCreate.NamePatternMaxLength);
                // A subscription's Then steps. Restrict: deleting it removes them first, by hand.
                bgr.HasOne(p => p.AfterSubscription).WithMany().HasForeignKey(p => p.AfterSubscriptionId)
                    .IsRequired(false).OnDelete(DeleteBehavior.Restrict);
                bgr.HasOne(p => p.Subscription).WithMany().HasForeignKey(p => p.SubscriptionId)
                    .OnDelete(DeleteBehavior.Restrict);
                bgr.HasOne(p => p.Partner).WithMany().HasForeignKey(p => p.PartnerId)
                    .IsRequired(false).OnDelete(DeleteBehavior.Restrict);
                bgr.Property(p => p.MatchExpression).HasMatchExpressionConversion();
                bgr.Property(p => p.PartnerMatch).HasPartnerMatchConversion();
            });

            modelBuilder.Entity<GlobalAdapterValuesSet>(gav =>
            {
                gav.ToTable("GlobalAdapterValuesSets");
                gav.HasKey(i => i.Id);
                gav.Property(p => p.Id).IsUnicode(false).HasMaxLength(200);
                gav.Property(p => p.Values).StoreAsJson().Encrypted();
                gav.Property(p => p.SecretProperties).StoreAsJson();
            });
            modelBuilder.Entity<Partner>(b =>
            {
                b.ToTable("Partners");
                b.Metadata.SetNavigationAccessMode(PropertyAccessMode.Field);
                b.Property(p => p.Name).IsRequired().IsUnicode(false).HasMaxLength(200);
                b.Property(p => p.AdapterProperties).StoreAsJson().Encrypted();
                b.Property(p => p.SecretProperties).StoreAsJson();
                b.Property(p => p.PortalAccess).StoreAsJson();
                b.Property(p => p.LoginIdentity).HasMaxLength(500);
                b.HasIndex(p => p.LoginIdentity).IsUnique();
                b.HasMany(p => p.Subscriptions).WithOne().IsRequired(false).HasForeignKey(p => p.PartnerId)
                    .OnDelete(DeleteBehavior.Restrict);
                b.OwnsMany(p => p.ApiCredentials, apicred =>
                {
                    apicred.ToTable("PartnerApiCredentials");
                    apicred.Property(p => p.Name).IsRequired().HasMaxLength(500);
                    apicred.Property(p => p.Key).IsRequired().IsUnicode(false).HasMaxLength(500);
                    apicred.Property(p => p.KeyPrefix).HasMaxLength(10);
                    apicred.HasIndex(p => p.Key).IsUnique();
                    apicred.WithOwner().HasForeignKey("PartnerId");

                    apicred.HasData(
                        new
                        {
                            Id = 1,
                            PartnerId = Partner.SystemId,
                            Name = "default",
                            Key = "7facc758283844b49cc4ffd26a75b1de",
                        });
                });

                b.HasData(
                    new
                    {
                        Id = Partner.SystemId,
                        Name = "SYSTEM",
                        ChangesNeedApproval = false
                    });
            });

            modelBuilder.Entity<Subscription>(b =>
            {
                b.ToTable("Subscriptions");
                b.Property(p => p.Name).HasMaxLength(100).IsRequired();
                b.OwnsMany(p => p.Schedules, schedules =>
                {
                    schedules.ToTable("SubscriptionSchedules");
                    schedules.Property(p => p.On).HasConversion<long>();
                    schedules.Property(p => p.Recurrence).HasConversion<byte>();
                });

                b.Property(p => p.HandlerProperties).StoreAsJson().Encrypted();
                b.Property(p => p.MapperProperties).StoreAsJson().Encrypted();
                b.Property(p => p.ValidatorProperties).StoreAsJson().Encrypted();
                b.Property(p => p.DocumentFilter).StoreAsJson();

                b.Property(p => p.ResponseMessageTypeName).IsUnicode(false).HasMaxLength(500);

                b.Property(p => p.MapperId).HasMaxLength(200).IsUnicode(false);
                b.Property(p => p.HandlerId).HasMaxLength(200).IsUnicode(false);
                // Pinned versions, null to follow whatever is current. See SubscriptionConfiguration.HandlerVersion.
                b.Property(p => p.ValidatorVersion).HasMaxLength(50).IsUnicode(false);
                b.Property(p => p.MapperVersion).HasMaxLength(50).IsUnicode(false);
                b.Property(p => p.HandlerVersion).HasMaxLength(50).IsUnicode(false);
                b.Property(p => p.ValidatorId).HasMaxLength(200).IsUnicode(false);

                b.Property(p => p.Type).HasConversion<byte>();
                b.Property(p => p.AggregationTarget).HasConversion<byte>();

                // Restrict, not cascade: deleting a data source that subscriptions still run
                // through must fail loudly rather than quietly unhooking them.
                b.HasOne<DataSource>().WithMany().HasForeignKey(p => p.DataSourceId).IsRequired(false)
                    .OnDelete(DeleteBehavior.Restrict);

                b.HasOne<Subscription>().WithMany().HasForeignKey(p => p.AggregationForId).IsRequired(false)
                    .HasConstraintName("FK_Subscriptions_AggFor").OnDelete(DeleteBehavior.Restrict);
                b.HasOne(i => i.Category).WithMany().HasForeignKey(i => i.CategoryId);
                b.HasOne(i => i.WorkGroup).WithMany().HasForeignKey(i => i.WorkGroupId);
                b.HasOne(i => i.RetryPolicy).WithMany().HasForeignKey(i => i.RetryPolicyId).IsRequired(false)
                    .OnDelete(DeleteBehavior.SetNull);
                b.Property(p => p.CustomRetryPolicy).HasRetryRulesConversion();
                b.Property(p => p.ExpectTraffic).StoreAsJson();
                b.Property(p => p.Notifications).StoreAsJson();
                b.Property(p => p.MatchExpression).HasMatchExpressionConversion();
            });

            modelBuilder.Entity<RetryPolicy>(b =>
            {
                b.ToTable("RetryPolicies");
                b.HasKey(p => p.Id);
                b.Property(p => p.Id).ValueGeneratedOnAdd();
                b.Property(p => p.Name).IsRequired().HasMaxLength(200);
                b.Property(p => p.Groups).HasRetryRulesConversion();
                b.Property(p => p.AlertHandlerId).HasMaxLength(200).IsUnicode(false);
                b.Property(p => p.AlertHandlerProperties).StoreAsJson().Encrypted();
            });

            modelBuilder.Entity<DelayedRetry>(b =>
            {
                b.ToTable("DelayedRetries");
                b.HasKey(p => p.Id);
                b.Property(p => p.Id).IsUnicode(false).HasMaxLength(50);
                b.Property(p => p.On);
                b.HasIndex(p => p.On);
            });

            modelBuilder.Entity<IdempotencyKey>(b =>
            {
                b.ToTable("IdempotencyKeys");
                b.Property(p => p.Id).ValueGeneratedOnAdd();
                b.Property(p => p.Scope).IsRequired().HasMaxLength(200);
                b.Property(p => p.Key).IsRequired().HasMaxLength(200);
                b.Property(p => p.XchangeId).IsRequired().IsUnicode(false).HasMaxLength(50);
                b.HasIndex(p => new { p.Scope, p.Key }).IsUnique();
                b.HasIndex(p => p.CreatedOn);
            });

            modelBuilder.Entity<OutboxMessage>(b =>
            {
                b.ToTable("OutboxMessages");
                b.Property(p => p.Id).ValueGeneratedOnAdd();
                b.Property(p => p.MessageType).IsRequired().HasMaxLength(500);
                b.Property(p => p.Body).IsRequired();
                b.Property(p => p.Headers).StoreAsJson();
                b.Property(p => p.LastError).HasMaxLength(2000);
                // The dispatcher's index on unpublished rows differs by provider: see the SQL Server
                // and MySQL contexts.
            });

            modelBuilder.Entity<OperatorAction>(b =>
            {
                b.ToTable("OperatorActions");
                b.HasKey(a => a.Id);
                b.Property(a => a.Id).ValueGeneratedOnAdd();
                b.Property(a => a.Action).HasMaxLength(50).IsRequired();
                b.Property(a => a.Target).HasMaxLength(500);
                b.Property(a => a.Detail).HasMaxLength(2000);
                b.Property(a => a.AccountId).HasMaxLength(50);
                b.HasIndex(a => a.OccurredOn);
            });

            modelBuilder.Entity<ApiKeyUse>(b =>
            {
                b.ToTable("ApiKeyUses");
                b.HasKey(u => new { u.PartnerId, u.KeyName });
                b.Property(u => u.KeyName).HasMaxLength(500);
            });

            modelBuilder.Entity<BackgroundRequest>(b =>
            {
                b.ToTable("BackgroundRequests");
                b.Property(p => p.Id).HasMaxLength(32).IsUnicode(false);
                b.Property(p => p.Owner).IsRequired().HasMaxLength(50);
                b.Property(p => p.Path).IsRequired().HasMaxLength(4000);
                b.Property(p => p.Label).HasMaxLength(200);
                b.Property(p => p.Page).HasMaxLength(2000);
                b.Property(p => p.Node).HasMaxLength(200).IsUnicode(false);
                b.Property(p => p.ResultContentType).HasMaxLength(200).IsUnicode(false);
                b.Ignore(p => p.Finished);
                b.Ignore(p => p.Answered);
                b.Property(p => p.Summary).HasMaxLength(500);
                b.Property(p => p.ResultDisposition).HasMaxLength(500);
                b.Property(p => p.ResultKey).HasMaxLength(500).IsUnicode(false);
                b.HasIndex(p => new { p.Owner, p.StartedOn });
                b.HasIndex(p => p.StartedOn);
            });

            modelBuilder.Entity<Domain.Cluster.ClusterNode>(b =>
            {
                b.ToTable("ClusterNodes");
                b.Property(p => p.Id).HasMaxLength(200).IsUnicode(false);
                b.Property(p => p.Host).HasMaxLength(200).IsUnicode(false);
                b.Property(p => p.Version).HasMaxLength(50).IsUnicode(false);
                b.Property(p => p.Runtimes).HasMaxLength(100).IsUnicode(false);
                b.Property(p => p.ResidentHealth).HasMaxLength(4000);
                b.HasIndex(p => p.LastSeenOn);
            });

            // Metrics: hourly rollups each node adds to once a minute, and broker snapshots. Keys lead
            // with the hour, so reading a time range and pruning old hours both use the key itself.
            modelBuilder.Entity<Domain.Metrics.ExchangeStats>(b =>
            {
                b.ToTable("ExchangeStats");
                b.HasKey(p => new { p.Hour, p.Node, p.SubscriptionId, p.PartnerId });
                b.Property(p => p.Node).HasMaxLength(100).IsUnicode(false);
            });

            modelBuilder.Entity<Domain.Metrics.AdapterStats>(b =>
            {
                b.ToTable("AdapterStats");
                b.HasKey(p => new { p.Hour, p.Node, p.AdapterId, p.Version, p.Role, p.Runtime });
                b.Property(p => p.Node).HasMaxLength(100).IsUnicode(false);
                b.Property(p => p.AdapterId).HasMaxLength(200).IsUnicode(false);
                b.Property(p => p.Version).HasMaxLength(50).IsUnicode(false);
                b.Property(p => p.Role).HasMaxLength(20).IsUnicode(false);
                b.Property(p => p.Runtime).HasMaxLength(20).IsUnicode(false);
            });

            modelBuilder.Entity<Domain.Metrics.ErrorStats>(b =>
            {
                b.ToTable("ErrorStats");
                b.HasKey(p => new { p.Hour, p.Node, p.Scope, p.ScopeKey, p.Fingerprint });
                b.Property(p => p.Node).HasMaxLength(100).IsUnicode(false);
                b.Property(p => p.Scope).HasMaxLength(20).IsUnicode(false);
                b.Property(p => p.ScopeKey).HasMaxLength(200).IsUnicode(false);
                b.Property(p => p.Fingerprint).HasMaxLength(16).IsUnicode(false);
                b.Property(p => p.Sample).HasMaxLength(500);
            });

            modelBuilder.Entity<Domain.Metrics.QueueSnapshot>(b =>
            {
                b.ToTable("QueueSnapshots");
                b.HasKey(p => p.At);
            });

            modelBuilder.Entity<AdapterDraft>(b =>
            {
                b.ToTable("AdapterDrafts");
                b.Property(p => p.Id).ValueGeneratedOnAdd();
                b.Property(p => p.AdapterId).HasMaxLength(200).IsUnicode(false).IsRequired();
                b.Property(p => p.Language).HasMaxLength(20).IsUnicode(false).IsRequired();
                b.Property(p => p.Kind).HasMaxLength(20).IsUnicode(false);
                b.Property(p => p.BaseVersion).HasMaxLength(50).IsUnicode(false);
                b.Property(p => p.FilesJson).IsRequired();
                b.Property(p => p.FilesHash).HasMaxLength(64).IsUnicode(false).IsRequired();
                b.Property(p => p.CreatedBy).HasMaxLength(200);
                b.Property(p => p.ModifiedBy).HasMaxLength(200);
                b.HasIndex(p => p.AdapterId);
            });

            modelBuilder.Entity<AdapterRelease>(b =>
            {
                b.ToTable("AdapterReleases");
                b.Property(p => p.Id).ValueGeneratedOnAdd();
                b.Property(p => p.AdapterId).HasMaxLength(200).IsUnicode(false).IsRequired();
                b.Property(p => p.Version).HasMaxLength(50).IsUnicode(false).IsRequired();
                b.Property(p => p.Action).HasMaxLength(20).IsUnicode(false).IsRequired();
                b.Property(p => p.AccountId).HasMaxLength(100).IsUnicode(false);
                b.HasIndex(p => new { p.AdapterId, p.OccurredOn });
            });

            modelBuilder.Entity<AdapterSourceAccess>(b =>
            {
                b.ToTable("AdapterSourceAccesses");
                b.Property(p => p.Id).ValueGeneratedOnAdd();
                b.Property(p => p.AdapterId).HasMaxLength(200).IsUnicode(false).IsRequired();
                b.Property(p => p.Version).HasMaxLength(50).IsUnicode(false);
                b.Property(p => p.Path).HasMaxLength(500);
                b.Property(p => p.AccountId).HasMaxLength(100).IsUnicode(false);
                b.HasIndex(p => new { p.AdapterId, p.OccurredOn });
            });

            modelBuilder.Entity<Domain.Gateway.EntryPointRevision>(b =>
            {
                b.ToTable("EntryPointRevisions");
                b.Property(p => p.Id).ValueGeneratedOnAdd();
                b.Property(p => p.Kind).HasConversion<byte>();
                b.Property(p => p.Snapshot).IsRequired();
                b.Property(p => p.SavedBy).HasMaxLength(200);
                b.HasIndex(p => new { p.Kind, p.EntryId, p.Number }).IsUnique();
            });

            modelBuilder.Entity<SubscriptionRevision>(b =>
            {
                b.ToTable("SubscriptionRevisions");
                b.Property(p => p.Id).ValueGeneratedOnAdd();
                b.Property(p => p.Snapshot).IsRequired();
                b.Property(p => p.SavedBy).HasMaxLength(200);
                b.HasIndex(p => new { p.SubscriptionId, p.Number }).IsUnique();
                b.HasOne<Subscription>().WithMany().HasForeignKey(p => p.SubscriptionId)
                    .OnDelete(DeleteBehavior.Cascade);
            });

            modelBuilder.Entity<DuplicateArrival>(b =>
            {
                b.ToTable("DuplicateArrivals");
                b.Property(p => p.Id).ValueGeneratedOnAdd();
                b.Property(p => p.OriginalXchangeId).IsUnicode(false).HasMaxLength(50).IsRequired();
                b.HasIndex(p => new { p.DocumentId, p.OccurredOn });
            });

            modelBuilder.Entity<ReceiveAttempt>(b =>
            {
                b.ToTable("ReceiveAttempts");
                b.Property(p => p.Id).ValueGeneratedOnAdd();
                b.Property(p => p.ErrorMessage).HasMaxLength(4000);
                b.Property(p => p.ExchangeIds).IsSeparatorDelimited();
                // JSON, not delimited: a file name may hold any separator.
                b.Property(p => p.Unrouted).StoreAsJson();
                b.HasIndex(p => new { p.SubscriptionId, p.StartedOn });
                b.HasIndex(p => new { p.ScheduledJobId, p.StartedOn });
            });

            modelBuilder.Entity<Domain.ScheduledJobs.ScheduledJob>(b =>
            {
                b.ToTable("ScheduledJobs");
                b.Property(p => p.Id).ValueGeneratedOnAdd();
                b.Property(p => p.Name).HasMaxLength(100).IsRequired();
                b.OwnsMany(p => p.Schedules, schedules =>
                {
                    schedules.ToTable("ScheduledJobSchedules");
                    schedules.Property(p => p.On).HasConversion<long>();
                    schedules.Property(p => p.Recurrence).HasConversion<byte>();
                });
                b.Property(p => p.ReceiverId).HasMaxLength(200).IsUnicode(false);
                b.Property(p => p.ReceiverVersion).HasMaxLength(50).IsUnicode(false);
                b.Property(p => p.ReceiverProperties).StoreAsJson().Encrypted();
                b.Property(p => p.WhenNoRoute).HasConversion<byte>();
                b.Property(p => p.CheckRules).HasCheckRulesConversion();
                b.Property(p => p.LastException);
                b.HasOne<Document>().WithMany().HasForeignKey(p => p.DocumentId).OnDelete(DeleteBehavior.Restrict);
                // Restrict, as for subscriptions: a data source a job still reads can't just vanish.
                b.HasOne<DataSource>().WithMany().HasForeignKey(p => p.DataSourceId).IsRequired(false)
                    .OnDelete(DeleteBehavior.Restrict);
            });

            modelBuilder.Entity<RetryGroupUsage>(b =>
            {
                b.ToTable("RetryGroupUsages");
                b.HasKey(p => new { p.SubscriptionId, p.GroupId });
                b.Property(p => p.AttemptsUsed);
                b.Property(p => p.LastAttemptOn);
                b.Property(p => p.ExhaustedNotifiedOn);
            });

            modelBuilder.Entity<RetryAlertOverride>(b =>
            {
                b.ToTable("RetryAlertOverrides");
                b.HasKey(p => new { p.SubscriptionId, p.GroupId });
                b.Property(p => p.AlertMode).HasConversion<byte>();
                b.Property(p => p.AlertHandlerId).HasMaxLength(200).IsUnicode(false);
                b.Property(p => p.AlertHandlerProperties).StoreAsJson().Encrypted();
            });

            modelBuilder.Entity<Xchange>(b =>
            {
                b.ToTable("Xchanges");
                b.Property(p => p.Id).IsUnicode(false).HasMaxLength(50);
                b.Property(p => p.RetryFor).IsUnicode(false).HasMaxLength(50);
                b.Property(p => p.References).IsSeparatorDelimited().HasMaxLength(1024);
                b.Property(p => p.InputHash).IsRequired().IsUnicode(false).HasMaxLength(50);
                b.Property(p => p.InputName).HasMaxLength(200);
                b.Property(p => p.MapperId).HasMaxLength(200).IsUnicode(false);
                b.Property(p => p.HandlerId).HasMaxLength(200).IsUnicode(false);
                b.Property(p => p.HandlerProperties).StoreAsJson().Encrypted();
                b.Property(p => p.MapperProperties).StoreAsJson().Encrypted();
                b.Property(p => p.SourceValues).StoreAsJson();
                b.Property(p => p.SourceXchangeId).IsUnicode(false).HasMaxLength(50);
                b.Property(p => p.InputContentType).IsUnicode(false).HasMaxLength(200);
                b.Property(p => p.ResponseMessageTypeName).IsUnicode(false).HasMaxLength(500);
                b.Property(p => p.FilesPrefix).HasMaxLength(200);
                b.Property(p => p.ArrivalId).IsUnicode(false).HasMaxLength(50);
                // ArrivalId's index is built by a job, never by a migration: see XchangeArrivalIndex.


                b.HasIndex(i => i.InputHash);
                b.HasIndex(i => i.SubscriptionId);
                b.HasIndex(i => i.StartedOn);
                b.HasIndex(i => i.RetryFor);
                // Status and Retried have an index of their own, built by the job that fills them in,
                // never by a migration: on a big table a migration would hold up startup while it
                // builds. Don't declare it here.
            });

            modelBuilder.Entity<XchangeStateFill>(b =>
            {
                b.ToTable("XchangeStateFill");
                b.Property(p => p.Id).ValueGeneratedNever();
                b.Property(p => p.PositionId).IsUnicode(false).HasMaxLength(50);
            });

            modelBuilder.Entity<OnHoldXchange>(b =>
            {
                b.ToTable("OnHoldXchanges");
                b.HasKey(p => p.Id);
                b.Property(p => p.Id).ValueGeneratedOnAdd();
                b.Property(p => p.References).IsSeparatorDelimited().HasMaxLength(1024);
                b.Property(p => p.SourceValues).StoreAsJson();
                b.Property(p => p.SourceXchangeId).IsUnicode(false).HasMaxLength(50);
                b.Property(p => p.ArrivalId).IsUnicode(false).HasMaxLength(50);
                b.HasIndex(i => i.SubscriptionId);
                b.HasIndex(i => i.ArrivalId);
            });

            modelBuilder.Entity<Arrival>(b =>
            {
                b.ToTable("Arrivals");
                b.Property(p => p.Id).IsUnicode(false).HasMaxLength(50);
                b.Property(p => p.Kind).HasConversion<byte>();
                b.Property(p => p.InputName).HasMaxLength(200);
                b.Property(p => p.CorrelationId).IsUnicode(false).HasMaxLength(100);
                b.Ignore(p => p.Events);
                // Newest first, and an entry point's newest first.
                b.HasIndex(i => i.ReceivedOn);
                b.HasIndex(i => new { i.Kind, i.EntryId, i.ReceivedOn });
            });


            modelBuilder.Entity<XchangeResult>(b =>
            {
                b.ToTable("XchangeResults");
                b.Property(p => p.Id).IsUnicode(false).HasMaxLength(50);
                b.Property(p => p.OutputHash).IsUnicode(false).HasMaxLength(50);
                b.Property(p => p.OutputName).HasMaxLength(200);
                b.Property(p => p.ResponseHash).IsUnicode(false).HasMaxLength(50);
                b.Property(p => p.ResponseName).HasMaxLength(200);
                b.Property(p => p.ResponseContentType).IsUnicode(false).HasMaxLength(200);
                b.Property(p => p.OutputContentType).IsUnicode(false).HasMaxLength(200);
                b.Property(p => p.RetryBlockedReason).HasMaxLength(500);
                b.Property(p => p.Warning).HasMaxLength(XchangeResult.WarningMaxLength);
                b.Property(p => p.RetryGroupId);
                b.Property(p => p.AttemptNumber);
                b.HasIndex(p => p.RetryGroupId);
                b.Property(p => p.NodeName).HasMaxLength(100).IsUnicode(false);
                b.Property(p => p.MapperVersion).HasMaxLength(50).IsUnicode(false);
                b.Property(p => p.HandlerVersion).HasMaxLength(50).IsUnicode(false);
                // A subscription's latest result: what auto-pause counts from.
                b.HasIndex(p => new { p.SubscriptionId, p.FinishedOn });

                b.HasOne<Xchange>().WithOne().HasForeignKey<XchangeResult>(p => p.Id).OnDelete(DeleteBehavior.Cascade);
            });

            modelBuilder.Entity<XchangeNotification>(b =>
            {
                b.ToTable("XchangeNotifications");
                b.Property(p => p.Id).ValueGeneratedOnAdd();
                b.Property(p => p.XchangeId).IsUnicode(false).HasMaxLength(50);
                // Retention deletes an exchange's notifications by exchange id.
                b.HasIndex(p => p.XchangeId);
                // The quiet window looks up a notifier's recent sends.
                b.HasIndex(p => new { p.NotifierId, p.FinishedOn });
                // And a channel's.
                b.HasIndex(p => new { p.ChannelId, p.FinishedOn });
            });

            modelBuilder.Entity<XchangeRetryClaim>(b =>
            {
                b.ToTable("XchangeRetryClaims");
                b.Property(p => p.Id).IsUnicode(false).HasMaxLength(50);
                b.Property(p => p.RetryXchangeId).IsUnicode(false).HasMaxLength(50).IsRequired();
                b.HasOne<Xchange>().WithOne().HasForeignKey<XchangeRetryClaim>(p => p.Id)
                    .OnDelete(DeleteBehavior.Cascade);
            });

            modelBuilder.Entity<XchangeAggregation>(b =>
            {
                b.ToTable("XchangeAggregations");
                b.Property(p => p.Id).IsUnicode(false).HasMaxLength(50);
                b.Property(p => p.AggregationXchangeId).IsRequired().IsUnicode(false).HasMaxLength(50);

                b.HasIndex(i => i.AggregationXchangeId);

                b.HasOne<Xchange>().WithOne().HasForeignKey<XchangeAggregation>(p => p.Id)
                    .OnDelete(DeleteBehavior.Cascade);
            });

            modelBuilder.Entity<XchangePromotedProperties>(b =>
            {
                b.ToTable("XchangePromotedProperties");
                b.Property(p => p.Id).IsUnicode(false).HasMaxLength(50);
                b.Property(p => p.Properties).StoreAsJson();
                //b.Property(p => p.PropertiesRaw);

                b.Property(p => p.Hits).IsSeparatorDelimited().IsUnicode(false).HasMaxLength(2000);

                // No b-tree on PropertiesRaw. The only query on it is the Exchanges page's substring
                // search, a leading-wildcard LIKE no b-tree can serve (Postgres has a trigram index
                // for it, PromotedPropertiesTrigramIndex). Having one made long values fail the
                // save - after the delivery, so the retry delivered again - and it is what had
                // capped the column at 450 characters on SQL Server and 255 on MySQL.

                b.HasOne<Xchange>().WithOne().HasForeignKey<XchangePromotedProperties>(p => p.Id)
                    .OnDelete(DeleteBehavior.Cascade);
            });

            modelBuilder.Entity<Domain.Connections.Connection>(c =>
            {
                c.ToTable("Connections");
                c.Property(p => p.Id).ValueGeneratedOnAdd();
                c.Property(p => p.Name).IsRequired().HasMaxLength(100).IsUnicode(false);
                c.HasIndex(p => p.Name).IsUnique();
                c.Property(p => p.Grant).HasConversion<int>();
                c.Property(p => p.Status).HasConversion<int>();
                c.Property(p => p.AuthorizeUrl).HasMaxLength(1000);
                c.Property(p => p.TokenUrl).HasMaxLength(1000);
                c.Property(p => p.ClientId).HasMaxLength(500);
                c.Property(p => p.ClientSecret).EncryptedText();
                c.Property(p => p.Scopes).HasMaxLength(2000);
                c.Property(p => p.AuthorizeParameters).HasMaxLength(2000);
                c.Property(p => p.TokenAuth).HasMaxLength(20).IsUnicode(false);
                c.Property(p => p.Username).HasMaxLength(500);
                c.Property(p => p.Password).EncryptedText();
                c.Property(p => p.RefreshToken).EncryptedText();
                c.Property(p => p.AccessToken).EncryptedText();
                c.Property(p => p.LastError).HasMaxLength(2000);
                c.Property(p => p.AuthorizedBy).HasMaxLength(200);
            });

            modelBuilder.Entity<Notifier>(b =>
            {
                b.ToTable("Notifiers");
                b.Property(p => p.Id).ValueGeneratedOnAdd();
                b.Property(p => p.Name).HasMaxLength(100).IsRequired();
                b.Property(p => p.HandlerProperties).StoreAsJson().Encrypted();
                b.Property(p => p.HandlerId).HasMaxLength(200).IsUnicode(false);
                b.Property(p => p.RunOnSubscriptions).IsSeparatorDelimited();
            });

            modelBuilder.Entity<NotificationChannel>(b =>
            {
                b.ToTable("NotificationChannels");
                b.Property(p => p.Id).ValueGeneratedOnAdd();
                b.Property(p => p.Name).HasMaxLength(100).IsRequired();
                b.HasIndex(p => p.Name).IsUnique();
                b.Property(p => p.HandlerId).HasMaxLength(200).IsUnicode(false).IsRequired();
                b.Property(p => p.HandlerProperties).StoreAsJson().Encrypted();
            });

            modelBuilder.Entity<Account>(b =>
            {
                b.ToTable("Accounts");
                b.HasKey(p => p.Id);
                b.Property(p => p.Id).ValueGeneratedOnAdd();
                b.HasIndex(p => p.Email).IsUnique();

                b.Property(p => p.Email).IsUnicode(false).HasMaxLength(200);
                b.Property(p => p.Password).IsUnicode(false).HasMaxLength(500);
                b.Property(p => p.DisplayName).IsRequired().HasMaxLength(200);

                b.Property(p => p.EmailProvider).HasConversion<byte>();
                b.Property(p => p.LoginMethods).HasConversion<byte>();
                // Added with service accounts; every account before them is a person (0).
                b.Property(p => p.Kind).HasConversion<byte>();
                b.HasIndex(p => p.PartnerId);

                b.HasData(
                    new
                    {
                        Id = 9999,
                        EmailProvider = EmailProvider.None,
                        LoginMethods = LoginMethod.EmailAndPassword,
                        Email = "admin@Bitween.systems",
                        DisplayName = "Admin",
                        CreatedOn = defaultCreatedOn.ToUniversalTime(),
                        Disabled = false,
                        Password = defaultPasswordHash,
                        Deleted = false,
                        Role = AccountRole.Admin,
                        Kind = AccountKind.Person,
                        FailedLoginCount = 0,
                        // True for a fresh installation, whose password is the published default.
                        // Installations that already exist are handled by the migration, which
                        // flags only those still holding that same value.
                        MustChangePassword = true
                    });
            });

            modelBuilder.Entity<RefreshToken>(b =>
            {
                b.ToTable("RefreshTokens");
                b.HasKey(p => p.Id);
                b.HasOne<Account>().WithMany().HasForeignKey(p => p.AccountId).OnDelete(DeleteBehavior.Cascade);

                b.Property(p => p.Id).IsUnicode(false).HasMaxLength(50);
                b.Property(p => p.AccountId);
                b.Property(p => p.LoginMethod).HasConversion<byte>();
                // An app's client id can be the address of its metadata document.
                b.Property(p => p.ClientId).IsUnicode(false).HasMaxLength(RefreshToken.MaxClientIdLength);
                b.Property(p => p.ClientName).HasMaxLength(200);
            });

            modelBuilder.Entity<SignInCodeUse>(b =>
            {
                b.ToTable("SignInCodeUses");
                b.HasKey(p => p.Nonce);
                b.Property(p => p.Nonce).IsUnicode(false).HasMaxLength(32);
            });

            modelBuilder.Entity<ServiceToken>(b =>
            {
                b.ToTable("ServiceTokens");
                b.HasKey(p => p.Id);
                b.Property(p => p.Id).ValueGeneratedOnAdd();
                b.HasOne<Account>().WithMany().HasForeignKey(p => p.AccountId).OnDelete(DeleteBehavior.Cascade);

                b.Property(p => p.Name).IsRequired().HasMaxLength(100);
                b.Property(p => p.Hash).IsRequired().IsUnicode(false).HasMaxLength(64);
                b.Property(p => p.Shown).IsRequired().IsUnicode(false).HasMaxLength(20);
                b.Property(p => p.RevokedBy).HasMaxLength(200);
                b.Property(p => p.LastUsedFrom).IsUnicode(false).HasMaxLength(64);
                // Every sign-in looks a token up by its hash.
                b.HasIndex(p => p.Hash).IsUnique();
            });

            modelBuilder.Entity<AccountLink>(b =>
            {
                b.ToTable("AccountLinks");
                b.HasKey(p => p.Id);
                b.Property(p => p.Id).ValueGeneratedOnAdd();
                b.HasOne<Account>().WithMany().HasForeignKey(p => p.AccountId).OnDelete(DeleteBehavior.Cascade);

                b.Property(p => p.Purpose).HasConversion<byte>();
                b.Property(p => p.Hash).IsRequired().IsUnicode(false).HasMaxLength(64);
                b.Property(p => p.EmailError).HasMaxLength(500);
                // A link is looked up by its hash when it is opened.
                b.HasIndex(p => p.Hash).IsUnique();
            });

            // A partner's own mapping of a subscription; goes with either of them.
            modelBuilder.Entity<PartnerMapping>(b =>
            {
                b.ToTable("PartnerMappings");
                b.HasKey(p => p.Id);
                b.Property(p => p.Id).ValueGeneratedOnAdd();
                b.HasIndex(p => new { p.SubscriptionId, p.PartnerId }).IsUnique();
                b.HasOne<Subscription>().WithMany().HasForeignKey(p => p.SubscriptionId).OnDelete(DeleteBehavior.Cascade);
                b.HasOne<Partner>().WithMany().HasForeignKey(p => p.PartnerId).OnDelete(DeleteBehavior.Cascade);
                b.Property(p => p.MapperProperties).StoreAsJson().Encrypted();
            });

            // Every change to a partner's own mapping, and the ones waiting for approval.
            modelBuilder.Entity<PartnerMappingChange>(b =>
            {
                b.ToTable("PartnerMappingChanges");
                b.HasKey(p => p.Id);
                b.Property(p => p.Id).ValueGeneratedOnAdd();
                b.Ignore(p => p.BackToOurs);
                b.HasOne<Subscription>().WithMany().HasForeignKey(p => p.SubscriptionId).OnDelete(DeleteBehavior.Cascade);
                b.HasOne<Partner>().WithMany().HasForeignKey(p => p.PartnerId).OnDelete(DeleteBehavior.Cascade);
                b.Property(p => p.MapperProperties).StoreAsJson().Encrypted();
                b.Property(p => p.Status).HasConversion<byte>();
                b.Property(p => p.RequestedBy).IsUnicode(false).HasMaxLength(50);
                b.Property(p => p.DecidedBy).IsUnicode(false).HasMaxLength(50);
                b.Property(p => p.Note).HasMaxLength(1000);
                // One subscription and partner's history, and the waiting ones our team decides on.
                b.HasIndex(p => new { p.SubscriptionId, p.PartnerId });
                b.HasIndex(p => p.Status);
            });

            // A partner's changes to their own properties, waiting for approval or decided.
            modelBuilder.Entity<PartnerPropertyChange>(b =>
            {
                b.ToTable("PartnerPropertyChanges");
                b.HasKey(p => p.Id);
                b.Property(p => p.Id).ValueGeneratedOnAdd();
                b.HasOne<Partner>().WithMany().HasForeignKey(p => p.PartnerId).OnDelete(DeleteBehavior.Cascade);
                b.Property(p => p.Values).StoreAsJson().Encrypted();
                b.Property(p => p.Status).HasConversion<byte>();
                b.Property(p => p.RequestedBy).IsUnicode(false).HasMaxLength(50);
                b.Property(p => p.DecidedBy).IsUnicode(false).HasMaxLength(50);
                b.Property(p => p.Note).HasMaxLength(1000);
                b.HasIndex(p => p.PartnerId);
                b.HasIndex(p => p.Status);
            });

            modelBuilder.Entity<Role>(b =>
            {
                b.ToTable("Roles");
                b.HasKey(p => p.Id);
                b.Property(p => p.Id).ValueGeneratedOnAdd();
                // A name is unique among one partner's own roles, and among ours: two partners may
                // each make an "Operations". RoleValidation also keeps an owned role's name clear of ours.
                // No filter: SQL Server then counts our roles' empty partner as one value, so our names
                // stay unique there too (it would otherwise leave rows without a partner out).
                b.HasIndex(p => new { p.PartnerId, p.Name }).IsUnique().HasFilter(null);

                b.Property(p => p.Name).IsRequired().HasMaxLength(100);
                b.Property(p => p.Description).HasMaxLength(500);
                b.Property(p => p.Permissions).StoreAsJson();
                b.Property(p => p.PresetKey).IsUnicode(false).HasMaxLength(50);
                // One row per preset, however many nodes start at once.
                b.HasIndex(p => p.PresetKey).IsUnique();

                b.HasData(SystemRoleSeed());
            });

            modelBuilder.Entity<AccountRoleLink>(b =>
            {
                b.ToTable("AccountRoles");
                b.HasKey(p => new { p.AccountId, p.RoleId });
                b.HasOne<Account>().WithMany().HasForeignKey(p => p.AccountId).OnDelete(DeleteBehavior.Cascade);
                b.HasOne<Role>().WithMany().HasForeignKey(p => p.RoleId).OnDelete(DeleteBehavior.Cascade);
            });

            modelBuilder.Entity<AccountPartnerAccess>(b =>
            {
                b.ToTable("AccountPartnerAccess");
                b.HasKey(p => new { p.AccountId, p.PartnerId });
                b.HasIndex(p => p.PartnerId);
                b.HasOne<Account>().WithMany().HasForeignKey(p => p.AccountId).OnDelete(DeleteBehavior.Cascade);
                b.HasOne<Partner>().WithMany().HasForeignKey(p => p.PartnerId).OnDelete(DeleteBehavior.Cascade);
                b.HasOne<Role>().WithMany().HasForeignKey(p => p.RoleId).OnDelete(DeleteBehavior.Cascade);
            });

            modelBuilder.Entity<Setting>(b =>
            {
                b.ToTable("Settings");
                b.HasKey(p => p.Id);
                // Id is the catalog key, e.g. "Theme.PrimaryColor". Value is left unbounded:
                // it carries anything from a hex color to a license key or a page of blurb.
                b.Property(p => p.Id).IsUnicode(false).HasMaxLength(200);
            });

            // --- Audit trail ---
            // A table that only ever grows and is only ever appended to. The indexes answer the two
            // questions asked of it: the history of one row, and everything one save changed.
            modelBuilder.Entity<AuditEntry>(b =>
            {
                b.ToTable("AuditEntries");
                b.HasKey(p => p.Id);
                b.Property(p => p.Id).IsUnicode(false).HasMaxLength(32);
                // 36, not 32: the library builds these with Guid.ToString(), which keeps the hyphens.
                b.Property(p => p.CorrelationId).IsUnicode(false).HasMaxLength(36).IsRequired();
                b.Property(p => p.UserId).IsUnicode(false).HasMaxLength(50);
                b.Property(p => p.EntityName).HasMaxLength(200).IsRequired();
                b.Property(p => p.EntityKey).HasMaxLength(200);
                b.Property(p => p.State).IsUnicode(false).HasMaxLength(10).IsRequired();
                b.Property(p => p.Via).HasMaxLength(100);

                b.HasIndex(p => new { p.EntityName, p.EntityKey, p.OccurredOn });
                b.HasIndex(p => p.CorrelationId);
                b.HasIndex(p => p.OccurredOn);
            });

        }

        /// <summary>
        /// The built-in roles. Their grants aren't stored - <see cref="Role.GetEffectivePermissions"/>
        /// derives them from the catalog - so adding a permission never needs a data fix-up here.
        /// </summary>
        protected Role[] SystemRoleSeed() =>
        [
            new Role(Role.AdministratorId, "Administrator",
                    "Full access to everything, including members, roles and settings.")
                { CreatedOn = defaultCreatedOn.ToUniversalTime() },
            new Role(Role.MemberId, "Member",
                    "Runs and configures integrations. Can't manage members, roles or settings.")
                { CreatedOn = defaultCreatedOn.ToUniversalTime() },
            new Role(Role.ViewerId, "Viewer",
                    "Read-only access to integrations, exchanges and configuration.")
                { CreatedOn = defaultCreatedOn.ToUniversalTime() }
        ];

        /// <summary>
        /// Refused, because it would save without auditing. Only <see cref="SaveChangesAsync"/>
        /// captures the trail, and an audit table with a silent hole in it is worse than none -
        /// nobody would know which changes it had missed. Nothing in Bitween calls this today;
        /// this makes sure a future caller finds out immediately rather than quietly.
        /// </summary>
        public override int SaveChanges() => throw new NotSupportedException(
            "Use SaveChangesAsync - the synchronous path would skip the audit trail.");

        /// <summary>
        /// Saves, and records what was saved. The audit rows are written inside the same transaction
        /// as the change they describe, so the trail can never disagree with the data - a save that
        /// rolls back takes its audit rows with it.
        /// </summary>
        /// <remarks>
        /// The transaction is opened only when there is something to audit. Runtime traffic - every
        /// xchange, result and receive attempt - is excluded by <see cref="AuditPolicy"/> and so
        /// still saves in exactly one round trip, unchanged. When a caller has already opened a
        /// transaction of its own, that one is used rather than nested.
        /// </remarks>
        async public override Task<int> SaveChangesAsync(CancellationToken cancellationToken = default)
        {
            // Exchange files written beside the work rather than before it: none of the rows that
            // name them is saved until storage has them all. A write that failed fails the save.
            await Handoff.WrittenAsync();

            var userId = requestContext.GetNameIdentifier();
            ChangeTracker.ApplyAuditValues(userId);

            var pendingAudit = ChangeTracker.CapturePendingAuditDiffs(userId, AuditPolicy.Options);

            // Domain events go into the outbox in the same save as the change that raised them, so
            // one can no longer be committed without the other. They are taken off the entities
            // only once the save has succeeded; a save that fails leaves them where they were.
            var raised = ChangeTracker.Entries<IGeneratesDomainEvents>()
                .Select(e => e.Entity)
                .Where(e => e.Events.Any())
                .ToArray();
            var fromEvents = raised
                .SelectMany(entity => entity.Events)
                .Select(domainEvent => Handoff.Announcing(domainEvent, ToOutboxMessage(domainEvent)))
                .ToList();
            foreach (var message in fromEvents) Add(message);

            var revokesCache = cache != null && ChangeTracker.Entries().Any(e =>
                e.State is EntityState.Added or EntityState.Modified or EntityState.Deleted &&
                e.Entity is Partner or ApiCredential or ApiGateway or ApiGatewayCaller or Route or RouteCaller or RetryPolicy
                    or PartnerMapping);

            // Plus any a caller queued itself, such as a delivery's response.
            var outgoing = ChangeTracker.Entries<OutboxMessage>()
                .Where(e => e.State == EntityState.Added)
                .Select(e => e.Entity)
                .ToList();

            var transaction = pendingAudit.Count > 0 && Database.CurrentTransaction is null
                ? await Database.BeginTransactionAsync(cancellationToken)
                : null;

            int affectedRecords;
            try
            {
                affectedRecords = await base.SaveChangesAsync(cancellationToken);

                if (pendingAudit.Count > 0)
                {
                    // Finalized after the save because that is when a generated primary key exists;
                    // an entry for a newly created row would otherwise record no key at all.
                    var via = requestContext.User?.FindFirst(Services.Mcp.McpTokenHandler.ViaClaim)?.Value;
                    foreach (var diff in pendingAudit.FinalizeAuditDiffJson())
                        Add(new AuditEntry(diff, via));

                    // base, deliberately: re-entering this override would audit the audit rows and
                    // write every domain event to the outbox a second time.
                    await base.SaveChangesAsync(cancellationToken);
                }

                if (transaction is not null) await transaction.CommitAsync(cancellationToken);
            }
            catch
            {
                // Not saved, so not to be published - and not left tracked, or the next save
                // would insert them alongside a second copy made from the same events.
                foreach (var message in outgoing) Entry(message).State = EntityState.Detached;
                throw;
            }
            finally
            {
                if (transaction is not null) await transaction.DisposeAsync();
            }

            foreach (var entity in raised) entity.Events.Clear();

            if (revokesCache)
            {
                // Gateway calls and exchanges read these from the cache. Revoked here rather than by
                // each handler, so no writer can forget: a key removed must stop opening the gateway.
                // This instance at once, the others through the broadcast.
                cache.Revoke();
                await cache.BroadcastRevoke();
            }

            // Published straight after the commit, as before; the outbox is for when that fails.
            // Inside a caller's transaction nothing is committed yet - announcing a row that may
            // still roll back would send every consumer after a row that never existed - so those
            // wait for the dispatcher.
            if (outgoing.Count > 0 && Database.CurrentTransaction is null)
                await PublishOutboxAsync(outgoing, cancellationToken);

            return affectedRecords;
        }

        /// <summary>
        /// Saves without an audit entry or an outbox message - for rewriting stored values in a new
        /// form, which changes nothing a person did. Only <see cref="SecretColumnEncryptionPass"/>
        /// should need it.
        /// </summary>
        internal Task<int> SaveRewrittenValuesAsync(CancellationToken cancellationToken) =>
            base.SaveChangesAsync(cancellationToken);

        private static OutboxMessage ToOutboxMessage(object domainEvent) =>
            domainEvent is IHasWorkGroup hasWorkGroup
                ? new OutboxMessage(hasWorkGroup.GetBusMessageName(),
                    JsonConvert.SerializeObject(new XchangeMessage { Id = hasWorkGroup.Id }))
                : new OutboxMessage(domainEvent.GetType().Name, JsonConvert.SerializeObject(domainEvent));

        /// <summary>
        /// Publishes saved outbox rows and deletes those the broker took, through
        /// <see cref="OutboxAcknowledger"/>, off this caller's path. One that fails stays unpublished,
        /// with the error on it, for <see cref="OutboxDispatcher"/>. Never throws: the change is
        /// committed, and failing the caller now would only make it try the change a second time.
        /// </summary>
        /// <returns>How many the broker took.</returns>
        internal async Task<int> PublishOutboxAsync(IReadOnlyCollection<OutboxMessage> messages,
            CancellationToken cancellationToken = default)
        {
            using var stage = BitweenTelemetry.Stage("publish");
            var published = new List<long>();
            foreach (var message in messages)
            {
                try
                {
                    // Bitween's bus publisher takes values as well; anything that only publishes
                    // (a test double) gets the message without them.
                    // A created message goes with what its exchange handed over, such as the input;
                    // the stored row, and so a later publish of it, is the id alone.
                    var body = Handoff.BodyToPublish(message) ?? message.Body;
                    if (message.Headers is { Count: > 0 } && publish is SW.Bus.RabbitMqExtensions.IPublishWithValues withValues)
                        await withValues.Publish(message.MessageType, body, message.Headers);
                    else
                        await publish.Publish(message.MessageType, body);
                    published.Add(message.Id);
                }
                catch (Exception ex)
                {
                    var error = ex.Message.Length > 2000 ? ex.Message[..2000] : ex.Message;
                    try
                    {
                        await Set<OutboxMessage>().Where(m => m.Id == message.Id)
                            .ExecuteUpdateAsync(u => u
                                .SetProperty(m => m.Attempts, m => m.Attempts + 1)
                                .SetProperty(m => m.LastError, error), CancellationToken.None);
                    }
                    catch
                    {
                        // The dispatcher finds it either way; the error text is only a courtesy.
                    }
                }
            }

            if (published.Count == 0) return 0;

            // Deleted rather than marked, and in a batch a second later rather than here: marking
            // was a round trip per save on every exchange, and a day of dead rows.
            if (outboxAcknowledger?.Acknowledge(published) == true) return published.Count;

            try
            {
                await OutboxAcknowledger.DeleteAsync(this, published, CancellationToken.None);
            }
            catch
            {
                // Published but not deleted: the dispatcher will publish them again. Consumers take a
                // repeat - Process checks for an existing result before doing anything.
            }

            return published.Count;
        }
    }
}


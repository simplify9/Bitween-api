using System.Collections.Generic;
using System.Text.Json;
using System.Text.Json.Serialization.Metadata;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Metadata.Builders;
using SW.EfCoreExtensions;
using SW.Bitween.Domain;
using SW.Bitween.Model;
using SW.PrimitiveTypes;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using SW.Bitween.Domain.Accounts;
using SW.Bitween.Domain.DataSources;
using SW.Bitween.Domain.Gateway;
using SW.Scheduler.PgSql;

namespace SW.Bitween.PgSql
{
public class BitweenDbContext(DbContextOptions options, RequestContext requestContext, IPublish publish,
        IInfolinkCache cache = null, OutboxAcknowledger outboxAcknowledger = null)
        : Bitween.BitweenDbContext(
        options, requestContext, publish, cache, outboxAcknowledger)
    {
        public const string Schema = "infolink";

        private static readonly JsonSerializerOptions _polymorphicOpts = new()
        {
            TypeInfoResolver = new DefaultJsonTypeInfoResolver()
        };

        protected override void OnModelCreating(ModelBuilder modelBuilder)
        {
            //base.OnModelCreating(modelBuilder);

            modelBuilder.HasDefaultSchema(Schema);

            modelBuilder.Entity<Document>(b =>
            {
                //b.ToTable("Documents");
                b.Property(p => p.Name).HasMaxLength(100).IsRequired();
                b.Property(p => p.Code).HasMaxLength(50);
                b.Property(p => p.BusMessageTypeName).HasMaxLength(500);
                // json, not jsonb: jsonb re-sorts an object's keys, and the order of promoted properties
                // is the order they're shown in and the first one names archived exchanges.
                b.Property(p => p.PromotedProperties).StoreAsJson().HasColumnType("json");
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
                wg.Property(p => p.Options).HasColumnType("jsonb");

            });
            modelBuilder.Entity<Partner>(b =>
            {
                //b.ToTable("Partners");
                b.Metadata.SetNavigationAccessMode(PropertyAccessMode.Field);
                b.Property(p => p.Name).IsRequired().HasMaxLength(200);
                b.Property(p => p.AdapterProperties).EncryptedJsonb();
                b.Property(p => p.SecretProperties).HasColumnType("jsonb");
                b.Property(p => p.PortalAccess).HasColumnType("jsonb");
                b.Property(p => p.LoginIdentity).HasMaxLength(500);
                b.HasIndex(p => p.LoginIdentity).IsUnique();
                b.HasMany(p => p.Subscriptions).WithOne().IsRequired(false).HasForeignKey(p => p.PartnerId)
                    .OnDelete(DeleteBehavior.Restrict);
                b.OwnsMany(p => p.ApiCredentials, apicred =>
                {
                    apicred.ToTable("partner_api_credential");
                    apicred.Property(p => p.Name).IsRequired().HasMaxLength(500);
                    apicred.Property(p => p.Key).IsRequired().HasMaxLength(500);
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

            modelBuilder.Entity<ApiGateway>(ag =>
            {
                ag.ToTable("api_gateway");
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
                agc.ToTable("api_gateway_caller");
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
                rc.ToTable("route_caller");
                rc.HasKey(p => new { p.RouteId, p.PartnerId });
                // Removed with its route; a partner can't be deleted while a route names it.
                rc.HasOne(p => p.Route).WithMany(p => p.Callers).HasForeignKey(p => p.RouteId)
                    .OnDelete(DeleteBehavior.Cascade);
                rc.HasOne(p => p.Partner).WithMany().HasForeignKey(p => p.PartnerId)
                    .OnDelete(DeleteBehavior.Restrict);
            });

            // NOTE: this context does NOT call base.OnModelCreating - it redeclares the model.
            // Anything configured only in SW.Bitween.Api's context is inert here. DataSource
            // reached the model anyway, by convention, through the BusGateway.DataSource
            // navigation; InboundMessage has no such navigation and has to be declared.
            modelBuilder.Entity<Domain.Cluster.ClusterLease>(cl =>
            {
                cl.ToTable("cluster_lease");
                cl.HasKey(i => i.Id);
                cl.Property(i => i.Id).HasMaxLength(200);
                cl.Property(i => i.OwnerNode).HasMaxLength(200);
            });

            modelBuilder.Entity<OperatorAction>(b =>
            {
                b.ToTable("operator_action");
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
                b.ToTable("api_key_use");
                b.HasKey(u => new { u.PartnerId, u.KeyName });
                b.Property(u => u.KeyName).HasMaxLength(500);
            });

            modelBuilder.Entity<BackgroundRequest>(b =>
            {
                b.ToTable("background_request");
                b.HasKey(i => i.Id);
                b.Property(i => i.Id).HasMaxLength(32);
                b.Property(i => i.Owner).IsRequired().HasMaxLength(50);
                b.Property(i => i.Path).IsRequired().HasMaxLength(4000);
                b.Property(i => i.Label).HasMaxLength(200);
                b.Property(i => i.Page).HasMaxLength(2000);
                b.Property(i => i.Node).HasMaxLength(200);
                b.Property(i => i.ResultContentType).HasMaxLength(200);
                b.Ignore(i => i.Finished);
                b.Ignore(i => i.Answered);
                b.Property(i => i.Summary).HasMaxLength(500);
                b.Property(i => i.ResultDisposition).HasMaxLength(500);
                b.Property(i => i.ResultKey).HasMaxLength(500);
                b.HasIndex(i => new { i.Owner, i.StartedOn });
                b.HasIndex(i => i.StartedOn);
            });

            modelBuilder.Entity<Domain.Cluster.ClusterNode>(b =>
            {
                b.ToTable("cluster_node");
                b.HasKey(i => i.Id);
                b.Property(i => i.Id).HasMaxLength(200);
                b.Property(i => i.Host).HasMaxLength(200);
                b.Property(i => i.Version).HasMaxLength(50);
                b.Property(i => i.Runtimes).HasMaxLength(100);
                b.Property(i => i.ResidentHealth).HasMaxLength(4000);
                b.HasIndex(i => i.LastSeenOn);
            });

            // Metrics: hourly rollups each node adds to once a minute, and broker snapshots. Keys lead
            // with the hour, so reading a time range and pruning old hours both use the key itself.
            modelBuilder.Entity<Domain.Metrics.ExchangeStats>(b =>
            {
                b.ToTable("exchange_stats");
                b.HasKey(p => new { p.Hour, p.Node, p.SubscriptionId, p.PartnerId });
                b.Property(p => p.Node).HasMaxLength(100);
            });

            modelBuilder.Entity<Domain.Metrics.AdapterStats>(b =>
            {
                b.ToTable("adapter_stats");
                b.HasKey(p => new { p.Hour, p.Node, p.AdapterId, p.Version, p.Role, p.Runtime });
                b.Property(p => p.Node).HasMaxLength(100);
                b.Property(p => p.AdapterId).HasMaxLength(200);
                b.Property(p => p.Version).HasMaxLength(50);
                b.Property(p => p.Role).HasMaxLength(20);
                b.Property(p => p.Runtime).HasMaxLength(20);
            });

            modelBuilder.Entity<Domain.Metrics.ErrorStats>(b =>
            {
                b.ToTable("error_stats");
                b.HasKey(p => new { p.Hour, p.Node, p.Scope, p.ScopeKey, p.Fingerprint });
                b.Property(p => p.Node).HasMaxLength(100);
                b.Property(p => p.Scope).HasMaxLength(20);
                b.Property(p => p.ScopeKey).HasMaxLength(200);
                b.Property(p => p.Fingerprint).HasMaxLength(16);
                b.Property(p => p.Sample).HasMaxLength(500);
            });

            modelBuilder.Entity<Domain.Metrics.QueueSnapshot>(b =>
            {
                b.ToTable("queue_snapshot");
                b.HasKey(p => p.At);
            });

            modelBuilder.Entity<DataSourceStatement>(st =>
            {
                st.ToTable("data_source_statement");
                st.HasKey(i => i.Id);
                st.Property(i => i.Id).ValueGeneratedOnAdd();
                st.Property(p => p.Name).IsRequired().HasMaxLength(200);
                st.Property(p => p.Sql).IsRequired();
                st.Property(p => p.Description).HasMaxLength(1000);

                // Column names, so the database's own identifier limit is the ceiling - 128 is
                // above every engine's (Oracle allows 128, PostgreSQL 63).
                st.Property(p => p.CursorColumn).HasMaxLength(128);
                st.Property(p => p.KeyColumn).HasMaxLength(128);

                // The namespacing fix, enforced by the database rather than by a check someone can
                // forget. Case-insensitivity is handled in the handler, because collation differs
                // per provider.
                st.HasIndex(p => new { p.DataSourceId, p.Name }).IsUnique();

                // Cascade, unlike the subscription FK: a statement has no meaning without its
                // connection.
                st.HasOne(p => p.DataSource).WithMany().HasForeignKey(p => p.DataSourceId)
                    .OnDelete(DeleteBehavior.Cascade);

                st.HasOne<WorkGroup>().WithMany().HasForeignKey(p => p.WorkGroupId)
                    .IsRequired(false).OnDelete(DeleteBehavior.Restrict);
            });

            modelBuilder.Entity<AdapterState>(st =>
            {
                st.ToTable("adapter_state");

                // Composite key rather than a surrogate: an adapter addresses its state by name
                // within its instance, and there is exactly one row per address by definition.
                st.HasKey(p => new { p.AdapterId, p.InstanceKey, p.Name });
                st.Property(p => p.AdapterId).HasMaxLength(200);
                st.Property(p => p.InstanceKey).HasMaxLength(200);
                st.Property(p => p.Name).HasMaxLength(200);
                st.Property(p => p.Value).HasMaxLength(AdapterState.MaxValueLength);
            });

            modelBuilder.Entity<InboundMessage>(im =>
            {
                im.ToTable("inbound_message");

                // The dedupe key IS the primary key. Deduplication is decided by an insert
                // failing, not by a lookup succeeding - see the type's remarks.
                im.HasKey(i => i.Id);
                im.Property(i => i.Id).HasMaxLength(400);
                im.Property(i => i.XchangeId).HasMaxLength(50);

                // Pruning scans by age; without this it table-scans a table that only grows.
                im.HasIndex(i => i.SeenOn);

                im.HasOne<DataSource>().WithMany().HasForeignKey(i => i.DataSourceId)
                    .OnDelete(DeleteBehavior.Cascade);
            });

            modelBuilder.Entity<BusGateway>(bg =>
            {
                bg.ToTable("bus_gateway");
                bg.HasKey(i => i.Id);
                bg.Property(i => i.Id).ValueGeneratedOnAdd();
                bg.Property(p => p.Name).IsRequired().HasMaxLength(200);
                bg.HasOne<Document>().WithMany().HasForeignKey(p => p.DocumentId)
                    .OnDelete(DeleteBehavior.Restrict);
                bg.HasMany(p => p.Routes).WithOne(p => p.BusGateway).HasForeignKey(p => p.BusGatewayId)
                    .OnDelete(DeleteBehavior.Restrict);
                bg.Property(p => p.CheckRules).HasCheckRulesConversion();
            });

            modelBuilder.Entity<Route>(bgr =>
            {
                bgr.ToTable("route");
                bgr.HasKey(i => i.Id);
                bgr.Property(i => i.Id).ValueGeneratedOnAdd();
                bgr.Property(i => i.Name).HasMaxLength(BusGatewayRouteCreate.NameMaxLength);
                bgr.HasOne(p => p.BusGateway).WithMany(p => p.Routes).HasForeignKey(p => p.BusGatewayId)
                    .IsRequired(false).OnDelete(DeleteBehavior.Restrict);
                bgr.HasOne(p => p.ApiGateway).WithMany(p => p.Routes).HasForeignKey(p => p.ApiGatewayId)
                    .IsRequired(false).OnDelete(DeleteBehavior.Restrict);
                bgr.HasOne(p => p.ScheduledJob).WithMany(p => p.Routes).HasForeignKey(p => p.ScheduledJobId)
                    .IsRequired(false).OnDelete(DeleteBehavior.Restrict);
                bgr.Property(p => p.NamePattern).HasMaxLength(ScheduledJobRouteCreate.NamePatternMaxLength);
                bgr.Property(p => p.PartnerMatch).HasPartnerMatchConversion();
                // A subscription's Then steps. Restrict: deleting it removes them first, by hand.
                bgr.HasOne(p => p.AfterSubscription).WithMany().HasForeignKey(p => p.AfterSubscriptionId)
                    .IsRequired(false).OnDelete(DeleteBehavior.Restrict);
                bgr.HasOne(p => p.Subscription).WithMany().HasForeignKey(p => p.SubscriptionId)
                    .OnDelete(DeleteBehavior.Restrict);
                bgr.HasOne(p => p.Partner).WithMany().HasForeignKey(p => p.PartnerId)
                    .IsRequired(false).OnDelete(DeleteBehavior.Restrict);
                bgr.Property(p => p.MatchExpression).HasConversion(
                    domainObject =>
                        domainObject == null ? null : MatchSpecValueConverter.SerializeMatchSpec(domainObject),
                    dbString => dbString == null ? null : MatchSpecValueConverter.DeserializeMatchSpec(dbString));
            });

            modelBuilder.Entity<GlobalAdapterValuesSet>(gav =>
            {
                gav.ToTable("global_adapter_values_set");
                gav.HasKey(i => i.Id);
                gav.Property(p => p.Values).EncryptedJsonb();
                gav.Property(p => p.SecretProperties).HasColumnType("jsonb");
            });
            modelBuilder.Entity<Subscription>(b =>
            {
                //b.ToTable("Subscriptions");
                b.Property(p => p.Name).HasMaxLength(100).IsRequired();
                //b.Property(p => p.AggregationSchedules).hast
                var ownedScheduleBuilder = b.OwnsMany(p => p.Schedules, sched =>
                {
                    sched.Property(p => p.On).HasConversion<long>();
                    sched.Property(p => p.Recurrence).HasConversion<byte>();
                    sched.ToTable("subscription_schedule");
                });


                b.Property(p => p.HandlerProperties).EncryptedJsonb();
                b.Property(p => p.MapperProperties).EncryptedJsonb();
                b.Property(p => p.ValidatorProperties).EncryptedJsonb();
                b.Property(p => p.DocumentFilter).HasColumnType("jsonb");

                b.Property(p => p.ResponseMessageTypeName).HasMaxLength(500);

                b.Property(p => p.MapperId).HasMaxLength(200);
                b.Property(p => p.HandlerId).HasMaxLength(200);
                b.Property(p => p.ValidatorVersion).HasMaxLength(50);
                b.Property(p => p.MapperVersion).HasMaxLength(50);
                b.Property(p => p.HandlerVersion).HasMaxLength(50);
                b.Property(p => p.ValidatorId).HasMaxLength(200);

                b.Property(p => p.Type).HasConversion<byte>();
                b.Property(p => p.AggregationTarget).HasConversion<byte>();

                // Restrict, not cascade: deleting a data source that subscriptions still run
                // through must fail loudly rather than quietly unhooking them.
                b.HasOne<DataSource>().WithMany().HasForeignKey(p => p.DataSourceId).IsRequired(false)
                    .OnDelete(DeleteBehavior.Restrict);

                b.HasOne<Subscription>().WithMany().HasForeignKey(p => p.AggregationForId).IsRequired(false)
                    .OnDelete(DeleteBehavior.Restrict).HasConstraintName("fk_subscription_aggregation_for");
                b.HasOne(i => i.Category).WithMany().HasForeignKey(i => i.CategoryId);

                b.Property(p => p.MatchExpression).HasConversion(
                    domainObject =>
                        domainObject == null ? null : MatchSpecValueConverter.SerializeMatchSpec(domainObject),
                    dbString => dbString == null ? null : MatchSpecValueConverter.DeserializeMatchSpec(dbString));
            });

            modelBuilder.Entity<Xchange>(b =>
            {
                //b.ToTable("Xchanges");
                b.Property(p => p.Id).HasMaxLength(50);
                b.Property(p => p.RetryFor).HasMaxLength(50);
                b.Property(p => p.References); //.IsSeparatorDelimited().HasMaxLength(1024);
                b.Property(p => p.InputHash).IsRequired().HasMaxLength(50);
                b.Property(p => p.InputName).HasMaxLength(200);
                b.Property(p => p.MapperId).HasMaxLength(200);
                b.Property(p => p.HandlerId).HasMaxLength(200);
                b.Property(p => p.HandlerProperties).EncryptedJsonb();
                b.Property(p => p.MapperProperties).EncryptedJsonb();
                b.Property(p => p.SourceValues).HasColumnType("jsonb");
                b.Property(p => p.SourceXchangeId).HasMaxLength(50);
                b.Property(p => p.InputContentType).HasMaxLength(200);
                b.Property(p => p.ResponseMessageTypeName).HasMaxLength(500);
                b.Property(p => p.FilesPrefix).HasMaxLength(200);
                b.Property(p => p.ArrivalId).HasMaxLength(50);
                // ArrivalId's index is built by a job, never by a migration: see XchangeArrivalIndex.

                b.HasIndex(i => i.InputHash);
                b.HasIndex(i => i.SubscriptionId);
                b.HasIndex(i => i.StartedOn);
                b.HasIndex(i => i.RetryFor);
                // Retries newest first, for the dashboard's retry panel: a few percent of the
                // exchanges, read without touching the rows.
                b.HasIndex(i => i.StartedOn, "ix_xchange_retries_started_on")
                    .HasDatabaseName("ix_xchange_retries_started_on")
                    .HasFilter("retry_for IS NOT NULL")
                    .IncludeProperties(i => new { i.Id, i.RetryFor })
                    .IsCreatedConcurrently();
                // Status and Retried have an index of their own, built by the job that fills them in,
                // never by a migration: on a big table a migration would hold up startup while it
                // builds. Don't declare it here.
            });

            modelBuilder.Entity<XchangeStateFill>(b =>
            {
                b.ToTable("xchange_state_fill");
                b.Property(p => p.Id).ValueGeneratedNever();
                b.Property(p => p.PositionId).HasMaxLength(50);
            });

            modelBuilder.Entity<OnHoldXchange>(b =>
            {
                b.Property(p => p.Id).ValueGeneratedOnAdd();
                b.Property(p => p.References); //.IsSeparatorDelimited().HasMaxLength(1024);
                b.Property(p => p.SourceValues).HasColumnType("jsonb");
                b.Property(p => p.SourceXchangeId).HasMaxLength(50);
                b.Property(p => p.ArrivalId).HasMaxLength(50);
                b.HasIndex(i => i.SubscriptionId);
                b.HasIndex(i => i.ArrivalId);
            });

            modelBuilder.Entity<Arrival>(b =>
            {
                b.Property(p => p.Id).HasMaxLength(50);
                b.Property(p => p.Kind).HasConversion<byte>();
                b.Property(p => p.InputName).HasMaxLength(200);
                b.Property(p => p.CorrelationId).HasMaxLength(100);
                b.Ignore(p => p.Events);
                // Newest first, and an entry point's newest first.
                b.HasIndex(i => i.ReceivedOn);
                b.HasIndex(i => new { i.Kind, i.EntryId, i.ReceivedOn });
            });

            modelBuilder.Entity<XchangeResult>(b =>
            {
                //b.ToTable("XchangeResults");
                b.Property(p => p.Id).HasMaxLength(50);
                b.Property(p => p.OutputHash).HasMaxLength(50);
                b.Property(p => p.OutputName).HasMaxLength(200);
                b.Property(p => p.ResponseHash).HasMaxLength(50);
                b.Property(p => p.ResponseName).HasMaxLength(200);
                b.Property(p => p.ResponseContentType).HasMaxLength(200);
                b.Property(p => p.OutputContentType).HasMaxLength(200);
                b.Property(p => p.RetryBlockedReason).HasMaxLength(500);
                b.Property(p => p.Warning).HasMaxLength(XchangeResult.WarningMaxLength);
                b.Property(p => p.RetryGroupId);
                b.Property(p => p.AttemptNumber);
                b.HasIndex(p => p.RetryGroupId);
                b.Property(p => p.NodeName).HasMaxLength(100);
                b.Property(p => p.MapperVersion).HasMaxLength(50);
                b.Property(p => p.HandlerVersion).HasMaxLength(50);
                // A subscription's latest result: what auto-pause counts from.
                b.HasIndex(p => new { p.SubscriptionId, p.FinishedOn }).IsCreatedConcurrently();
                // The failures alone, a few percent of the results: what the dashboard counts the
                // failures still to act on from, and how it asks whether a retry failed.
                b.HasIndex(p => p.Id, "ix_xchange_result_failed")
                    .HasDatabaseName("ix_xchange_result_failed")
                    .HasFilter("NOT success")
                    .IsCreatedConcurrently();

                b.HasOne<Xchange>().WithOne().HasForeignKey<XchangeResult>(p => p.Id).OnDelete(DeleteBehavior.Cascade);
            });

            modelBuilder.Entity<XchangeRetryClaim>(b =>
            {
                //b.ToTable("XchangeRetryClaims");
                b.Property(p => p.Id).HasMaxLength(50);
                b.Property(p => p.RetryXchangeId).HasMaxLength(50).IsRequired();
                b.HasOne<Xchange>().WithOne().HasForeignKey<XchangeRetryClaim>(p => p.Id)
                    .OnDelete(DeleteBehavior.Cascade);
            });

            modelBuilder.Entity<XchangeAggregation>(b =>
            {
                //b.ToTable("XchangeAggregations");
                b.Property(p => p.Id).HasMaxLength(50);
                b.Property(p => p.AggregationXchangeId).IsRequired().HasMaxLength(50);

                b.HasIndex(i => i.AggregationXchangeId);

                b.HasOne<Xchange>().WithOne().HasForeignKey<XchangeAggregation>(p => p.Id)
                    .OnDelete(DeleteBehavior.Cascade);
            });

            modelBuilder.Entity<XchangePromotedProperties>(b =>
            {
                //b.ToTable("XchangePromotedProperties");
                b.Property(p => p.Id).HasMaxLength(50);
                b.Property(p => p.Properties).HasColumnType("jsonb");
                b.Property(p => p.Hits); //.IsSeparatorDelimited().HasMaxLength(2000);
                // No b-tree on PropertiesRaw. The only query on it is the Exchanges page's substring
                // search, a leading-wildcard LIKE no b-tree can serve (Postgres has a trigram index
                // for it, PromotedPropertiesTrigramIndex). Having one made long values fail the
                // save - after the delivery, so the retry delivered again - and it is what had
                // capped the column at 450 characters on SQL Server and 255 on MySQL.
                b.HasOne<Xchange>().WithOne().HasForeignKey<XchangePromotedProperties>(p => p.Id)
                    .OnDelete(DeleteBehavior.Cascade);
            });

            // hstore by convention, so encrypted value by value rather than as one JSON document.
            modelBuilder.Entity<DataSource>(b =>
                b.Property(p => p.Properties).EncryptedValues().HasColumnType("hstore"));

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
                b.Property(p => p.Id).ValueGeneratedOnAdd();
                b.Property(p => p.Name).HasMaxLength(100).IsRequired();
                b.Property(p => p.HandlerProperties).StoreAsJson().Encrypted();
                b.Property(p => p.HandlerId).HasMaxLength(200).IsUnicode(false);
            });

            modelBuilder.Entity<NotificationChannel>(b =>
            {
                b.Property(p => p.Id).ValueGeneratedOnAdd();
                b.Property(p => p.Name).HasMaxLength(100).IsRequired();
                b.HasIndex(p => p.Name).IsUnique();
                b.Property(p => p.HandlerId).HasMaxLength(200).IsUnicode(false).IsRequired();
                b.Property(p => p.HandlerProperties).StoreAsJson().Encrypted();
            });

            modelBuilder.Entity<XchangeNotification>(b =>
            {
                b.Property(p => p.Id).ValueGeneratedOnAdd();
                b.Property(p => p.XchangeId).IsUnicode(false).HasMaxLength(50);
                // Retention deletes an exchange's notifications by exchange id.
                b.HasIndex(p => p.XchangeId);
                // The quiet window looks up a notifier's recent sends.
                b.HasIndex(p => new { p.NotifierId, p.FinishedOn });
                // And a channel's.
                b.HasIndex(p => new { p.ChannelId, p.FinishedOn });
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
                        Deleted = false,
                        EmailProvider = EmailProvider.None,
                        LoginMethods = LoginMethod.EmailAndPassword,
                        Email = "admin@Bitween.systems",
                        DisplayName = "Admin",
                        CreatedOn = defaultCreatedOn.ToUniversalTime(),
                        Disabled = false,
                        Password = defaultPasswordHash,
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
                b.ToTable("partner_mapping");
                b.HasKey(p => p.Id);
                b.Property(p => p.Id).ValueGeneratedOnAdd();
                b.HasIndex(p => new { p.SubscriptionId, p.PartnerId }).IsUnique();
                b.HasOne<Subscription>().WithMany().HasForeignKey(p => p.SubscriptionId).OnDelete(DeleteBehavior.Cascade);
                b.HasOne<Partner>().WithMany().HasForeignKey(p => p.PartnerId).OnDelete(DeleteBehavior.Cascade);
                b.Property(p => p.MapperProperties).EncryptedJsonb();
            });

            modelBuilder.Entity<PartnerMappingChange>(b =>
            {
                b.ToTable("partner_mapping_change");
                b.HasKey(p => p.Id);
                b.Property(p => p.Id).ValueGeneratedOnAdd();
                b.Ignore(p => p.BackToOurs);
                b.HasOne<Subscription>().WithMany().HasForeignKey(p => p.SubscriptionId).OnDelete(DeleteBehavior.Cascade);
                b.HasOne<Partner>().WithMany().HasForeignKey(p => p.PartnerId).OnDelete(DeleteBehavior.Cascade);
                b.Property(p => p.MapperProperties).EncryptedJsonb();
                b.Property(p => p.Status).HasConversion<byte>();
                b.Property(p => p.RequestedBy).HasMaxLength(50);
                b.Property(p => p.DecidedBy).HasMaxLength(50);
                b.Property(p => p.Note).HasMaxLength(1000);
                b.HasIndex(p => new { p.SubscriptionId, p.PartnerId });
                b.HasIndex(p => p.Status);
            });

            modelBuilder.Entity<PartnerPropertyChange>(b =>
            {
                b.ToTable("partner_property_change");
                b.HasKey(p => p.Id);
                b.Property(p => p.Id).ValueGeneratedOnAdd();
                b.HasOne<Partner>().WithMany().HasForeignKey(p => p.PartnerId).OnDelete(DeleteBehavior.Cascade);
                b.Property(p => p.Values).EncryptedJsonb();
                b.Property(p => p.Status).HasConversion<byte>();
                b.Property(p => p.RequestedBy).HasMaxLength(50);
                b.Property(p => p.DecidedBy).HasMaxLength(50);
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
                b.HasIndex(p => new { p.PartnerId, p.Name }).IsUnique();
                // Postgres counts every empty partner as different, so ours get their own unique index.
                b.HasIndex(p => p.Name, "ix_roles_name_ours").IsUnique().HasFilter("partner_id IS NULL");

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

            modelBuilder.Entity<RetryPolicy>(b =>
            {
                b.HasKey(p => p.Id);
                b.Property(p => p.Id).ValueGeneratedOnAdd();
                b.Property(p => p.Name).IsRequired().HasMaxLength(200);
                b.Property(p => p.AlertHandlerId).HasMaxLength(200);
                b.Property(p => p.AlertHandlerProperties).StoreAsJson().Encrypted();
                b.Property(p => p.Groups).HasConversion(
                    groups => JsonSerializer.Serialize(groups, _polymorphicOpts),
                    json => JsonSerializer.Deserialize<List<RetryGroup>>(json, _polymorphicOpts)!,
                    new Microsoft.EntityFrameworkCore.ChangeTracking.ValueComparer<List<RetryGroup>>(
                        (a, b) => JsonSerializer.Serialize(a, _polymorphicOpts) == JsonSerializer.Serialize(b, _polymorphicOpts),
                        v => JsonSerializer.Serialize(v, _polymorphicOpts).GetHashCode(),
                        v => JsonSerializer.Deserialize<List<RetryGroup>>(JsonSerializer.Serialize(v, _polymorphicOpts), _polymorphicOpts)!
                    )
                );
            });

            modelBuilder.Entity<Subscription>(b =>
            {
                b.HasOne(s => s.RetryPolicy).WithMany().HasForeignKey(s => s.RetryPolicyId).IsRequired(false)
                    .OnDelete(DeleteBehavior.SetNull);
                b.Property(s => s.CustomRetryPolicy).HasConversion(
                    cp => cp == null ? null : JsonSerializer.Serialize(cp, _polymorphicOpts),
                    json => json == null ? null : JsonSerializer.Deserialize<CustomRetryPolicy>(json, _polymorphicOpts)
                );
                b.Property(s => s.ExpectTraffic).HasConversion(
                    e => e == null ? null : JsonSerializer.Serialize(e, _polymorphicOpts),
                    json => json == null ? null : JsonSerializer.Deserialize<ExpectTraffic>(json, _polymorphicOpts)
                );
                b.Property(s => s.Notifications).StoreAsJson();
            });

            modelBuilder.Entity<DelayedRetry>(b =>
            {
                b.HasKey(p => p.Id);
                b.Property(p => p.Id).HasMaxLength(50);
                b.HasIndex(p => p.On);
            });

            modelBuilder.Entity<IdempotencyKey>(b =>
            {
                b.Property(p => p.Id).ValueGeneratedOnAdd();
                b.Property(p => p.Scope).IsRequired().HasMaxLength(200);
                b.Property(p => p.Key).IsRequired().HasMaxLength(200);
                b.Property(p => p.XchangeId).IsRequired().IsUnicode(false).HasMaxLength(50);
                b.HasIndex(p => new { p.Scope, p.Key }).IsUnique();
                b.HasIndex(p => p.CreatedOn);
            });

            modelBuilder.Entity<OutboxMessage>(b =>
            {
                b.Property(p => p.Id).ValueGeneratedOnAdd();
                b.Property(p => p.MessageType).IsRequired().HasMaxLength(500);
                b.Property(p => p.Body).IsRequired();
                b.Property(p => p.Headers).StoreAsJson();
                b.Property(p => p.LastError).HasMaxLength(2000);
                // What the dispatcher looks for: rows not yet published. Published rows are deleted
                // now, so the rows it covers are the only ones there normally are.
                b.HasIndex(p => p.CreatedOn).HasFilter("published_on IS NULL").IsCreatedConcurrently();
            });

            modelBuilder.Entity<AdapterDraft>(b =>
            {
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
                b.Property(p => p.Id).ValueGeneratedOnAdd();
                b.Property(p => p.AdapterId).HasMaxLength(200).IsUnicode(false).IsRequired();
                b.Property(p => p.Version).HasMaxLength(50).IsUnicode(false).IsRequired();
                b.Property(p => p.Action).HasMaxLength(20).IsUnicode(false).IsRequired();
                b.Property(p => p.AccountId).HasMaxLength(100).IsUnicode(false);
                b.HasIndex(p => new { p.AdapterId, p.OccurredOn });
            });

            modelBuilder.Entity<AdapterSourceAccess>(b =>
            {
                b.Property(p => p.Id).ValueGeneratedOnAdd();
                b.Property(p => p.AdapterId).HasMaxLength(200).IsUnicode(false).IsRequired();
                b.Property(p => p.Version).HasMaxLength(50).IsUnicode(false);
                b.Property(p => p.Path).HasMaxLength(500);
                b.Property(p => p.AccountId).HasMaxLength(100).IsUnicode(false);
                b.HasIndex(p => new { p.AdapterId, p.OccurredOn });
            });

            modelBuilder.Entity<Domain.Gateway.EntryPointRevision>(b =>
            {
                b.ToTable("entry_point_revision");
                b.Property(p => p.Id).ValueGeneratedOnAdd();
                b.Property(p => p.Kind).HasConversion<byte>();
                b.Property(p => p.Snapshot).IsRequired();
                b.Property(p => p.SavedBy).HasMaxLength(200);
                b.HasIndex(p => new { p.Kind, p.EntryId, p.Number }).IsUnique();
            });

            modelBuilder.Entity<SubscriptionRevision>(b =>
            {
                //b.ToTable("SubscriptionRevisions");
                b.Property(p => p.Id).ValueGeneratedOnAdd();
                b.Property(p => p.Snapshot).IsRequired();
                b.Property(p => p.SavedBy).HasMaxLength(200);
                b.HasIndex(p => new { p.SubscriptionId, p.Number }).IsUnique();
                b.HasOne<Subscription>().WithMany().HasForeignKey(p => p.SubscriptionId)
                    .OnDelete(DeleteBehavior.Cascade);
            });

            modelBuilder.Entity<DuplicateArrival>(b =>
            {
                //b.ToTable("DuplicateArrivals");
                b.Property(p => p.Id).ValueGeneratedOnAdd();
                b.Property(p => p.OriginalXchangeId).HasMaxLength(50).IsRequired();
                b.HasIndex(p => new { p.DocumentId, p.OccurredOn });
            });

            modelBuilder.Entity<ReceiveAttempt>(b =>
            {
                b.Property(p => p.Id).ValueGeneratedOnAdd();
                b.HasIndex(p => new { p.SubscriptionId, p.StartedOn });
                b.HasIndex(p => new { p.ScheduledJobId, p.StartedOn });
            });

            modelBuilder.Entity<Domain.ScheduledJobs.ScheduledJob>(b =>
            {
                b.Property(p => p.Id).ValueGeneratedOnAdd();
                b.Property(p => p.Name).HasMaxLength(100).IsRequired();
                b.OwnsMany(p => p.Schedules, sched =>
                {
                    sched.Property(p => p.On).HasConversion<long>();
                    sched.Property(p => p.Recurrence).HasConversion<byte>();
                    sched.ToTable("scheduled_job_schedule");
                });
                b.Property(p => p.ReceiverId).HasMaxLength(200);
                b.Property(p => p.ReceiverVersion).HasMaxLength(50);
                b.Property(p => p.ReceiverProperties).EncryptedJsonb();
                b.Property(p => p.WhenNoRoute).HasConversion<byte>();
                b.Property(p => p.CheckRules).HasCheckRulesConversion();
                b.HasOne<Document>().WithMany().HasForeignKey(p => p.DocumentId).OnDelete(DeleteBehavior.Restrict);
                b.HasOne<DataSource>().WithMany().HasForeignKey(p => p.DataSourceId).IsRequired(false)
                    .OnDelete(DeleteBehavior.Restrict);
            });

            modelBuilder.Entity<RetryGroupUsage>(b =>
            {
                b.HasKey(p => new { p.SubscriptionId, p.GroupId });
                b.Property(p => p.AttemptsUsed);
                b.Property(p => p.LastAttemptOn);
                b.Property(p => p.ExhaustedNotifiedOn);
            });

            modelBuilder.Entity<RetryAlertOverride>(b =>
            {
                b.HasKey(p => new { p.SubscriptionId, p.GroupId });
                b.Property(p => p.AlertMode).HasConversion<byte>();
                b.Property(p => p.AlertHandlerId).HasMaxLength(200);
                b.Property(p => p.AlertHandlerProperties).StoreAsJson().Encrypted();
            });

            modelBuilder.UseSchedulerPostgreSql(Schema);
        }


        //public static OwnedNavigationBuilder<TOwner, Schedule> BuildSchedule<TOwner>(OwnedNavigationBuilder<TOwner, Schedule> builder)
        //where TOwner : class
        //{
        //    builder.Property(p => p.On).HasConversion<long>();
        //    builder.Property(p => p.Recurrence).HasConversion<byte>();
        //    return builder;
        //}
    }
}
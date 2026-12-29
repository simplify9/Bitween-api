using FluentValidation;
using SW.Bitween.Domain;
using SW.Bitween.Model;
using SW.PrimitiveTypes;
using System;
using System.Collections.Generic;
using System.Threading.Tasks;

namespace SW.Bitween.Resources.Subscriptions
{
    /// <summary>
    /// Creates a subscription, complete, in one transaction.
    /// <para>
    /// It used to accept only a name, a document and a type, so a client wanting a working
    /// integration had to POST and then PATCH. The POST committed on its own, so a rejected
    /// PATCH left an empty subscription behind that nobody asked for and nothing cleaned up.
    /// Everything now lands in a single <c>SaveChangesAsync</c>: either the integration exists
    /// as asked for, or it does not exist.
    /// </para>
    /// <para>
    /// The pipeline is optional. A caller sending only the original four fields still gets the
    /// empty, inactive subscription it always did.
    /// </para>
    /// </summary>
    public class Create(BitweenDbContext dbContext, RequestContext requestContext,
        IInfolinkCache BitweenCache, SubscriptionSchedulerService subScheduler,
        AdapterRequirements adapterRequirements, SubscriptionRevisions revisions) : ICommandHandler<SubscriptionCreate, object>
    {
        private readonly BitweenDbContext _dbContext = dbContext;

        public async Task<object> Handle(SubscriptionCreate model)
        {
            await requestContext.EnsurePermission(_dbContext, Model.Permissions.Subscriptions.Create);

            Subscription entity;

            switch (model.Type)
            {
                case SubscriptionType.Receiving:
                    // The partner is optional here, and kept when given: the validator always
                    // accepted one, but this used to drop it, so the receiver's exchanges ran as
                    // nobody and every {"kind": "partner"} rule and {{partner.…}} read nothing.
                    entity = new Subscription(model.Name, model.DocumentId, model.PartnerId);
                    break;
                case SubscriptionType.Aggregation:
                    entity = new Subscription(model.Name, model.AggregationForId!.Value, model.PartnerId!.Value);
                    break;
                case SubscriptionType.ApiCall:
                case SubscriptionType.Internal:
                    entity = new Subscription(model.Name, model.DocumentId, model.Type, model.PartnerId!.Value);
                    break;
                case SubscriptionType.GatewayApiCall:
                case SubscriptionType.BusGateway:
                case SubscriptionType.Response:
                    entity = new Subscription(model.Name, model.DocumentId, model.Type);
                    break;

                case SubscriptionType.Unknown:
                default:
                    throw new BitweenException();
            }

            _dbContext.Add(entity);

            // A scheduled job asked for the old way: the job, with this subscription as its first
            // route. The receiver, data source and schedules sent go onto the job.
            Domain.ScheduledJobs.ScheduledJob job = null;
            if (model.Type == SubscriptionType.Receiving)
            {
                job = new Domain.ScheduledJobs.ScheduledJob(model.Name, model.DocumentId);
                job.Routes.Add(new Domain.Gateway.Route
                {
                    Subscription = entity, PartnerId = model.PartnerId,
                    PartnerMatch = await Services.PartnerMatching.Check(_dbContext, model.PartnerMatch, model.PartnerId, model.DocumentId),
                });
                _dbContext.Add(job);
            }

            // Same code the update handler applies, so a field can't work on one and not the other.
            await SubscriptionConfigurationApplier.Apply(_dbContext, adapterRequirements, entity, model, job: job);

            // Every constructor starts it inactive. Only an explicit false turns that around, so a
            // caller that doesn't mention it keeps the behaviour it has always had.
            if (model.Inactive.HasValue)
            {
                entity.Inactive = model.Inactive.Value;
                if (job != null) job.Inactive = model.Inactive.Value;
            }

            await _dbContext.SaveChangesAsync();

            // Both of these used to be the follow-up update's job. Now that a subscription can be
            // born live and scheduled, skipping them would leave a new integration that looks
            // configured and never runs: stale in the consumers' cache, absent from the scheduler.
            await BitweenCache.BroadcastRevoke();
            await subScheduler.Sync(entity, Array.Empty<Schedule>());
            if (job != null) await subScheduler.Sync(job, Array.Empty<Schedule>());

            await revisions.RecordAsync(entity.Id);
            return entity.Id;
        }

        private class Validate : AbstractValidator<SubscriptionCreate>
        {
            public Validate(BitweenDbContext dbContext, AdapterRequirements adapterRequirements, Services.Mirror.MirrorCopyGate mirrorCopy)
            {
                // Same rule Documents enforces on BusMessageTypeName. Publishing to a name no
                // information type carries is legitimate - the consumer may be another product -
                // but it still becomes a RabbitMQ routing key, and a name with a space in it
                // could never be answered by an information type anyway.
                RuleFor(i => i.ResponseMessageTypeName)
                    .Matches("^\\S+$")
                    .When(i => !string.IsNullOrEmpty(i.ResponseMessageTypeName))
                    .WithMessage("A bus message name cannot contain spaces.");

                RuleFor(i => i.ResponseSubscriptionId).CustomAsync(async (responseSubId, context, _) =>
                {
                    var failure = await ResponseRoutingValidation.CheckDestination(dbContext, responseSubId,
                        recreatingProd: mirrorCopy.RecreatingProd);
                    if (failure != null)
                        context.AddFailure(nameof(SubscriptionCreate.ResponseSubscriptionId), failure);
                });

                RuleFor(i => i.Then).CustomAsync(async (_, context, _) =>
                {
                    var model = (SubscriptionCreate)context.InstanceToValidate;
                    var failure = await ThenSteps.Check(dbContext, model, null, model.DocumentId, mirrorCopy.RecreatingProd);
                    if (failure != null) context.AddFailure(nameof(SubscriptionCreate.Then), failure);
                });

                RuleFor(i => i.Name).NotEmpty();
                RuleFor(i => i.DocumentId).NotEmpty().When(i => i.Type != SubscriptionType.Aggregation);
                RuleFor(i => i.PartnerId).NotEqual(Partner.SystemId);
                RuleFor(i => i.Type).NotEqual(SubscriptionType.Unknown);

                When(i => (i.Type != SubscriptionType.Receiving && i.Type != SubscriptionType.GatewayApiCall && i.Type != SubscriptionType.BusGateway && i.Type != SubscriptionType.Response), () => { RuleFor(i => i.PartnerId).NotEmpty(); });

                // A response subscription has no partner of its own: it runs as the partner of
                // whichever subscription fed it.
                When(i => i.Type == SubscriptionType.GatewayApiCall || i.Type == SubscriptionType.BusGateway ||
                          i.Type == SubscriptionType.Response,
                    () =>
                    {
                        RuleFor(i => i.PartnerId)
                            .Null()
                            .WithMessage(model => $"PartnerId must be null for {model.Type} subscriptions");
                    });

                When(i => i.Type == SubscriptionType.Aggregation,
                    () => { RuleFor(i => i.AggregationForId).NotEmpty(); });

                // An adapter that is named has to be usable. Nothing is required to be named -
                // create without a pipeline is still legitimate - but a half-configured adapter
                // is the failure this endpoint exists to stop committing.
                RuleFor(i => i.ReceiverProperties).CustomAsync(async (provided, context, _) =>
                    await AddMissing(context, adapterRequirements,
                        SW.Serverless.Contract.Catalog.AdapterCatalogPaths.Ref(
                            ((SubscriptionCreate)context.InstanceToValidate).ReceiverId,
                            ((SubscriptionCreate)context.InstanceToValidate).ReceiverVersion), provided));

                RuleFor(i => i.ValidatorProperties).CustomAsync(async (provided, context, _) =>
                    await AddMissing(context, adapterRequirements,
                        SW.Serverless.Contract.Catalog.AdapterCatalogPaths.Ref(
                            ((SubscriptionCreate)context.InstanceToValidate).ValidatorId,
                            ((SubscriptionCreate)context.InstanceToValidate).ValidatorVersion), provided));

                RuleFor(i => i.MapperProperties).CustomAsync(async (provided, context, _) =>
                    await AddMissing(context, adapterRequirements,
                        SW.Serverless.Contract.Catalog.AdapterCatalogPaths.Ref(
                            ((SubscriptionCreate)context.InstanceToValidate).MapperId,
                            ((SubscriptionCreate)context.InstanceToValidate).MapperVersion), provided));

                RuleFor(i => i.HandlerProperties).CustomAsync(async (provided, context, _) =>
                    await AddMissing(context, adapterRequirements,
                        SW.Serverless.Contract.Catalog.AdapterCatalogPaths.Ref(
                            ((SubscriptionCreate)context.InstanceToValidate).HandlerId,
                            ((SubscriptionCreate)context.InstanceToValidate).HandlerVersion), provided));

                // Schedules only mean anything on the two scheduled types, and an empty set is
                // what Subscription.SetSchedules rejects outright.
                //
                // The type is the whole condition. Guarding on `Schedules != null` as well let the
                // rule be skipped by the one case it most needed to catch - omitting the field
                // entirely - so a scheduled job or aggregation saved with no trigger at all and
                // then simply never ran.
                RuleFor(i => i.Schedules)
                    .NotEmpty()
                    .When(i => i.Type == SubscriptionType.Receiving || i.Type == SubscriptionType.Aggregation)
                    .WithMessage("Schedules cannot be empty for a scheduled subscription.");
            }

            private static async Task AddMissing(ValidationContext<SubscriptionCreate> context,
                AdapterRequirements adapterRequirements, string adapterId, ICollection<KeyAndValue> provided)
            {
                var missing = await adapterRequirements.MissingFor(adapterId, provided);
                if (missing.Count > 0)
                    context.AddFailure($"Missing: {string.Join(",", missing)}");
            }
        }
    }
}

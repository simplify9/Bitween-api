using FluentValidation;
using Microsoft.EntityFrameworkCore;
using SW.EfCoreExtensions;
using SW.Bitween.Domain;
using SW.Bitween.Domain.Gateway;
using SW.Bitween.Model;
using SW.PrimitiveTypes;
using System;
using System.Linq;
using System.Threading.Tasks;
using Microsoft.AspNetCore.Http;

namespace SW.Bitween.Resources.Subscriptions
{
    public class Update(BitweenDbContext dbContext, IInfolinkCache BitweenCache,
        RequestContext requestContext, SubscriptionSchedulerService subScheduler,
        AdapterRequirements adapterRequirements, SubscriptionRevisions revisions) : ICommandHandler<int, SubscriptionUpdate, object>
    {
        private readonly BitweenDbContext _dbContext = dbContext;

        public async Task<object> Handle(int key, SubscriptionUpdate model)
        {
            await requestContext.EnsurePermission(_dbContext, Model.Permissions.Subscriptions.Edit);
            // Defining a new response subscription here creates one, so it needs what creating one needs.
            if (model.NewResponseSubscription != null || model.Then?.Any(s => s?.NewSubscription != null) == true)
                await requestContext.EnsurePermission(_dbContext, Model.Permissions.Subscriptions.Create);
            var entity = await _dbContext.FindAsync<Subscription>(key);

            // A scheduled job's subscription: its receiver and schedules are the job's.
            var job = entity.Type == SubscriptionType.Receiving
                ? await ScheduledJobs.JobLinks.JobOf(_dbContext, key)
                : null;

            // Capture before SetSchedules replaces the collection.
            var oldSchedules = entity.Schedules.ToList();
            var oldJobSchedules = job?.Schedules.ToList();
            // And before SetProperties copies the model's adapter ids over the stored ones.
            var storedAdapters = SubscriptionConfigurationApplier.StoredAdapters.Of(entity, job);

            var oldPartnerId = entity.PartnerId;
            // Name and the runtime-state fields, which only an update may set.
            _dbContext.Entry(entity).SetProperties(model);
            // Saved the old way, a job's first route's subscription stands for the job: on and off, and
            // named, together. Another route's is only itself.
            if (job != null && await ScheduledJobs.JobLinks.LeadsAsync(_dbContext, job.Id, key))
            {
                job.Name = model.Name;
                job.Inactive = model.Inactive;
            }
            // Its partner, set the old way, is what its job routes run as, as it was before routes.
            if (entity.Type == SubscriptionType.Receiving && entity.PartnerId != oldPartnerId)
                await _dbContext.Set<Route>()
                    .Where(r => r.ScheduledJobId != null && r.SubscriptionId == key && r.PartnerId == oldPartnerId && r.PartnerMatch == null)
                    .ForEachAsync(r => r.PartnerId = entity.PartnerId);
            if (job != null && model.PartnerMatch != null)
            {
                var routes = await _dbContext.Set<Route>().Where(r => r.ScheduledJobId == job.Id).OrderBy(r => r.Id).ToListAsync();
                if (routes[0].SubscriptionId == key)
                {
                    // Named without a partner, it takes the place of the one the route had.
                    if (model.PartnerId == null && !string.IsNullOrWhiteSpace(model.PartnerMatch.PartnerProperty))
                        routes[0].PartnerId = null;
                    // One sent back as it was read is the subscription's own, which such a route doesn't use.
                    var partnerId = model.PartnerId != entity.PartnerId ? model.PartnerId : routes[0].PartnerId;
                    routes[0].PartnerMatch = await Services.PartnerMatching.Check(_dbContext, model.PartnerMatch, partnerId, job.DocumentId);
                    RouteFallbacks.Check(routes[0], routes, "This job");
                }
            }

            if (model.CustomRetryPolicy == null && model.RetryPolicyId != null &&
                !await _dbContext.Set<RetryPolicy>().AnyAsync(p => p.Id == model.RetryPolicyId))
                throw new SWValidationException("RETRY_POLICY_NOT_FOUND",
                    $"Retry policy {model.RetryPolicyId} was not found.");

            // Everything a person configures, through the same code the create handler runs.
            await SubscriptionConfigurationApplier.Apply(_dbContext, adapterRequirements, entity, model, storedAdapters, job);

            await _dbContext.SaveChangesAsync();
            await BitweenCache.BroadcastRevoke();

            // Sync Quartz: unschedule removed entries, schedule new/kept ones.
            await subScheduler.Sync(entity, oldSchedules);
            if (job != null) await subScheduler.Sync(job, oldJobSchedules);

            await revisions.RecordAsync(key);
            return null;
        }

        // private static Dictionary<string, string> ReplaceHiddenData(IReadOnlyDictionary<string, string> original,
        //     Dictionary<string, string> updated)
        // {
        //     foreach (var item in updated.Where(item => item.Value.StartsWith("encrypted__")))
        //     {
        //         updated[item.Key] = original[item.Key];
        //     }
        //
        //     return updated;
        // }
        //
        // private static Dictionary<string, string> EncryptValues(IReadOnlyDictionary<string, string> original,
        //     Dictionary<string, string> updated)
        // {
        //     foreach (var item in original)
        //     {
        //         if (item.Key.StartsWith("encrypted__"))
        //         {
        //             updated[item.Key] = original[item.Key];
        //         }
        //     }
        //
        //     return updated;
        // }

        private static bool ValidateMatch(IPropertyMatchSpecification model)
        {
            if (model is null)
                return true;
            return model switch
            {
                NotOneOfSpec notOneOfSpec => !string.IsNullOrEmpty(notOneOfSpec.Path) && notOneOfSpec.Values.Any(),
                OneOfSpec oneOfSpec => !string.IsNullOrEmpty(oneOfSpec.Path) && oneOfSpec.Values.Any(),
                ExistsSpec existsSpec => !string.IsNullOrEmpty(existsSpec.Path),
                NotExistsSpec notExistsSpec => !string.IsNullOrEmpty(notExistsSpec.Path),
                AndSpec andSpec => ValidateMatch(andSpec.Left) && ValidateMatch(andSpec.Right),
                OrSpec orSpec => ValidateMatch(orSpec.Left) && ValidateMatch(orSpec.Right),
                _ => false
            };
        }

        private class Validate : AbstractValidator<SubscriptionUpdate>
        {
            private ValueTask<Subscription> GetSub(BitweenDbContext dbContext, IHttpContextAccessor httpContextAccessor)
            {
                var path = httpContextAccessor.HttpContext?.Request.Path.Value;

                var lastSegment = path?
                    .Split('/', StringSplitOptions.RemoveEmptyEntries)
                    .LastOrDefault();
                if (lastSegment is null || !int.TryParse(lastSegment, out var subId))
                    return new ValueTask<Subscription>((Subscription)null);

                return dbContext.FindAsync<Subscription>(subId);
            }
            public Validate(BitweenDbContext dbContext, IHttpContextAccessor httpContextAccessor, AdapterRequirements adapterRequirements,
                Services.Mirror.MirrorCopyGate mirrorCopy)
            {
                RuleFor(i => i.Name).NotEmpty();
                RuleFor(i => i.MatchExpression).Must(ValidateMatch);
                RuleFor(i => i.PartnerId).NotEqual(Partner.SystemId);
                // Matches the rule Documents enforces on BusMessageTypeName; see Create.
                RuleFor(i => i.ResponseMessageTypeName)
                    .Matches("^\\S+$")
                    .When(i => !string.IsNullOrEmpty(i.ResponseMessageTypeName))
                    .WithMessage("A bus message name cannot contain spaces.");

                When(i => i.MapperId != null, () =>
                {
                    RuleFor(i => i.MapperProperties).CustomAsync(async (provided, context, _) =>
                    {
                        var update = (SubscriptionUpdate)context.InstanceToValidate;
                        // The pinned version's properties, which may differ from the current one's.
                        var missing = await adapterRequirements.MissingFor(
                            SW.Serverless.Contract.Catalog.AdapterCatalogPaths.Ref(update.MapperId, update.MapperVersion), provided);
                        if (missing.Count > 0)
                            context.AddFailure($"Missing: {string.Join(",", missing)}");
                    });
                });

                When(i => i.HandlerId != null, () =>
                {
                    RuleFor(i => i.HandlerProperties).CustomAsync(async (provided, context, _) =>
                    {
                        var update = (SubscriptionUpdate)context.InstanceToValidate;
                        var missing = await adapterRequirements.MissingFor(
                            SW.Serverless.Contract.Catalog.AdapterCatalogPaths.Ref(update.HandlerId, update.HandlerVersion), provided);
                        if (missing.Count > 0)
                            context.AddFailure($"Missing: {string.Join(",", missing)}");
                    });

                    RuleFor(i => i.ResponseSubscriptionId).CustomAsync(async (responseSubId, context, ct) =>
                    {
                        if (!responseSubId.HasValue) return;
                        var subscription = await GetSub(dbContext, httpContextAccessor);
                        if (subscription != null && responseSubId.Value == subscription.Id)
                            context.AddFailure(nameof(SubscriptionUpdate.ResponseSubscriptionId), "ResponseSubscriptionId cannot be the same as the current subscription.");
                    });
                });

                // Outside the handler check above: a response destination that can never work is
                // wrong whether or not this same request also sets a handler.
                RuleFor(i => i.ResponseSubscriptionId).CustomAsync(async (responseSubId, context, ct) =>
                {
                    var subscription = await GetSub(dbContext, httpContextAccessor);
                    var saved = subscription == null
                        ? null
                        : ThenSteps.PlainReplyTarget(await ThenSteps.OfAsync(dbContext, subscription.Id));
                    var failure = await ResponseRoutingValidation.CheckDestination(dbContext, responseSubId,
                        subscription?.Id, saved, mirrorCopy.RecreatingProd);
                    if (failure != null)
                        context.AddFailure(nameof(SubscriptionUpdate.ResponseSubscriptionId), failure);
                });

                RuleFor(i => i.Then).CustomAsync(async (_, context, ct) =>
                {
                    var subscription = await GetSub(dbContext, httpContextAccessor);
                    if (subscription == null) return;
                    var failure = await ThenSteps.Check(dbContext, (SubscriptionUpdate)context.InstanceToValidate,
                        subscription.Id, subscription.DocumentId, mirrorCopy.RecreatingProd);
                    if (failure != null) context.AddFailure(nameof(SubscriptionUpdate.Then), failure);
                });

                RuleFor(i => i).CustomAsync(async (model, context, ct) =>
                {
                    var subscription = await GetSub(dbContext, httpContextAccessor);

                    if (subscription?.Type == SubscriptionType.Receiving)
                    {
                        if (string.IsNullOrEmpty(model.ReceiverId))
                            context.AddFailure(nameof(model.ReceiverId), "ReceiverId is required for Receiving subscriptions");

                        if (model.Schedules == null || !model.Schedules.Any())
                            context.AddFailure(nameof(model.Schedules), "Schedules are required for Receiving subscriptions");

                        var missing = await adapterRequirements.MissingFor(
                            SW.Serverless.Contract.Catalog.AdapterCatalogPaths.Ref(model.ReceiverId, model.ReceiverVersion), model.ReceiverProperties);
                        if (missing.Count > 0)
                            context.AddFailure(nameof(model.ReceiverProperties), $"Missing properties: {string.Join(",", missing)}");
                    }
                });

                RuleFor(i => i).CustomAsync(async (model, context, ct) =>
                {
                    var subscription = await GetSub(dbContext, httpContextAccessor);

                    if (subscription?.Type == SubscriptionType.Aggregation)
                    {
                        if (model.Schedules == null || !model.Schedules.Any())
                            context.AddFailure(nameof(model.Schedules), "Schedules are required for Aggregation subscriptions");

                        if (!model.AggregationForId.HasValue)
                            context.AddFailure(nameof(model.AggregationForId), "AggregationForId is required for Aggregation subscriptions");
                    }
                });

                RuleFor(i => i).CustomAsync(async (model, context, ct) =>
                {
                    var subscription = await GetSub(dbContext, httpContextAccessor);

                    if (subscription?.Type == SubscriptionType.GatewayApiCall ||
                        subscription?.Type == SubscriptionType.BusGateway ||
                        subscription?.Type == SubscriptionType.Response)
                    {
                        if (model.PartnerId.HasValue)
                            context.AddFailure(nameof(model.PartnerId), $"PartnerId must be null for {subscription?.Type} subscriptions");
                    }
                });

            }
        }
    }
}
using Microsoft.EntityFrameworkCore;
using SW.Bitween.Domain;
using SW.PrimitiveTypes;
using SW.EfCoreExtensions;
using System.Linq;
using System.Threading.Tasks;
using SW.Bitween.Model;
using System.Collections.Generic;

namespace SW.Bitween.Resources.Subscriptions
{
    public class Get : IGetHandler<int, object>
    {
        private readonly BitweenDbContext dbContext;
        private readonly RequestContext requestContext;
        private readonly AdapterStartupValues _startupValues;

        private const string PrivateSentinel = "__private__";

        public Get(BitweenDbContext dbContext, AdapterStartupValues startupValues, RequestContext requestContext)
        {
            this.dbContext = dbContext;
            this.requestContext = requestContext;
            _startupValues = startupValues;
        }

        public async Task<object> Handle(int key)
        {
            await requestContext.EnsurePermission(dbContext, Model.Permissions.Subscriptions.View);
            return await Read(key);
        }

        /// <summary>The subscription as the API answers for it, secrets masked. Also what a revision records.</summary>
        public async Task<SubscriptionGet> Read(int key)
        {
            // A missing one is a 404, which the page says as "no longer exists"; it used to be a
            // NullReferenceException and a 500.
            var subscriber =
                await dbContext.Set<Subscription>().AsNoTracking().Search("Id", key).SingleOrDefaultAsync()
                ?? throw new SWNotFoundException(key.ToString());
            var then = await ThenSteps.OfAsync(dbContext, key);
            // A scheduled job's subscription answers with its job's receiver, schedules and run, as
            // it did when they were its own - so older clients and config files see the same thing.
            var job = subscriber.Type == SubscriptionType.Receiving
                ? await ScheduledJobs.JobLinks.JobOf(dbContext, key)
                : null;

            var response =
                new SubscriptionGet
                {
                    AggregationForId = subscriber.AggregationForId,
                    DocumentFilter = subscriber.DocumentFilter.ToKeyAndValueCollection(),
                    DocumentId = subscriber.DocumentId,
                    HandlerId = subscriber.HandlerId,
                    Inactive = job?.Inactive ?? subscriber.Inactive,
                    MapperId = subscriber.MapperId,
                    ReceiverId = job?.ReceiverId,
                    HandlerVersion = subscriber.HandlerVersion,
                    MapperVersion = subscriber.MapperVersion,
                    ReceiverVersion = job?.ReceiverVersion,
                    ValidatorVersion = subscriber.ValidatorVersion,

                    // Which data source every stage of this subscription runs through. Dropped
                    // from this projection once, and the cost was quiet: the UI read every bound
                    // subscription as unbound, so opening one and saving it cleared the binding.
                    DataSourceId = job != null ? job.DataSourceId : subscriber.DataSourceId,

                    Name = subscriber.Name,
                    PartnerId = subscriber.PartnerId,
                    PartnerMatch = job == null ? null : await ScheduledJobs.JobLinks.PartnerMatchOf(dbContext, job.Id, key),
                    MapperProperties = subscriber.MapperProperties.ToKeyAndValueCollection(),
                    HandlerProperties = subscriber.HandlerProperties.ToKeyAndValueCollection(),
                    ReceiverProperties = (job?.ReceiverProperties ?? new Dictionary<string, string>()).ToKeyAndValueCollection(),
                    ValidatorProperties = subscriber.ValidatorProperties.ToKeyAndValueCollection(),
                    Type = subscriber.Type,
                    Temporary = subscriber.Temporary,
                    Then = then.Select(ThenSteps.ToModel).ToList(),
                    ResponseSubscriptionId = ThenSteps.PlainReplyTarget(then),
                    ResponseMessageTypeName = subscriber.ResponseMessageTypeName,
                    RunOnBadResponses = subscriber.RunOnBadResponses,
                    ReceiveOn = job?.ReceiveOn,
                    AggregateOn = subscriber.AggregateOn,
                    ConsecutiveFailures = job?.ConsecutiveFailures ?? await SubscriptionFailures.CountAsync(dbContext, subscriber),
                    LastException = job != null ? job.LastException : subscriber.LastException,
                    AggregationTarget = subscriber.AggregationTarget,
                    ValidatorId = subscriber.ValidatorId,
                    PausedOn = subscriber.PausedOn,
                    PausedAutomatically = subscriber.PausedAutomatically,
                    AutoPauseAfterFailures = subscriber.AutoPauseAfterFailures,
                    ExpectTraffic = subscriber.ExpectTraffic,
                    QuietSince = subscriber.QuietSince,
                    MatchExpression = subscriber.MatchExpression,
                    CategoryDescription = subscriber.Category?.Description,
                    CategoryCode = subscriber.Category?.Code,
                    CategoryId = subscriber.CategoryId,
                    WorkGroupId = subscriber.WorkGroupId,
                    RetryPolicyId = subscriber.RetryPolicyId,
                    CustomRetryPolicy = subscriber.CustomRetryPolicy,
                    Notifications = subscriber.Notifications ?? [],
                    Schedules = (job?.Schedules ?? subscriber.Schedules).Select(s => new ScheduleView
                    {
                        Backwards = s.Backwards,
                        Recurrence = s.Recurrence,
                        Days = s.On.Days,
                        Hours = s.On.Hours,
                        Minutes = s.On.Minutes
                    }).ToList()
                };

            response.HandlerProperties = await MaskPrivateProps(subscriber.HandlerId, response.HandlerProperties);
            response.MapperProperties = await MaskPrivateProps(subscriber.MapperId, response.MapperProperties);
            response.ReceiverProperties = await MaskPrivateProps(job?.ReceiverId, response.ReceiverProperties);
            response.ValidatorProperties = await MaskPrivateProps(subscriber.ValidatorId, response.ValidatorProperties);

            return response;
        }

        private Task<ICollection<KeyAndValue>> MaskPrivateProps(string adapterId, ICollection<KeyAndValue> properties) =>
            Mask(_startupValues, adapterId, properties);

        /// <summary>An adapter's settings as a client may see them: its private values replaced by the sentinel.</summary>
        internal static async Task<ICollection<KeyAndValue>> Mask(AdapterStartupValues adapter, string adapterId,
            ICollection<KeyAndValue> properties)
        {
            if (string.IsNullOrEmpty(adapterId) || properties == null || !properties.Any())
                return properties;

            IDictionary<string, StartupValue> startupValues;

            try
            {
                startupValues = await adapter.Describe(adapterId);
            }
            catch
            {
                // Fail closed: mask every property value so secrets are never leaked
                // when adapter metadata cannot be retrieved. A reference alone is never a secret.
                return properties
                    .Select(kv => AdapterSecretProperties.IsPureReference(kv.Value) ? kv : new KeyAndValue { Key = kv.Key, Value = PrivateSentinel })
                    .ToList();
            }

            return properties.Select(kv =>
            {
                if (startupValues.TryGetValue(kv.Key, out var sv) && sv.Private && !string.IsNullOrEmpty(kv.Value)
                    && !AdapterSecretProperties.IsPureReference(kv.Value))
                    return new KeyAndValue { Key = kv.Key, Value = PrivateSentinel };
                return kv;
            }).ToList();
        }
    }
}

// using Microsoft.EntityFrameworkCore;
// using SW.Bitween.Domain;
// using SW.PrimitiveTypes;
// using SW.EfCoreExtensions;
// using System;
// using System.Collections.Generic;
// using System.Linq;
// using System.Text;
// using System.Threading.Tasks;
// using SW.Bitween.Model;
//
// namespace SW.Bitween.Resources.Subscriptions
// {
//     class Get : IGetHandler<int>
//     {
//         private readonly BitweenDbContext dbContext;
//         private readonly IServerlessService serverless1, serverless2, serverless3, serverless4;
//         private readonly BitweenOptions _options;
//
//         public Get(BitweenDbContext dbContext, IServerlessService serverless1, IServerlessService serverless2,
//             IServerlessService serverless3, IServerlessService serverless4, BitweenOptions options)
//         {
//             this.dbContext = dbContext;
//             this.serverless1 = serverless1;
//             this.serverless2 = serverless2;
//             this.serverless3 = serverless3;
//             this.serverless4 = serverless4;
//             _options = options;
//         }
//
//         private static async Task<IDictionary<string, StartupValue>> GetExpectedStartupProperties(string key,
//             IServerlessService serverlessService)
//         {
//             if (string.IsNullOrEmpty(key))
//                 return new Dictionary<string, StartupValue>();
//
//             await serverlessService.StartAsync(key, null);
//             return await serverlessService.GetExpectedStartupValues();
//         }
//
//         private  ICollection<KeyAndValue> GetValuesAndHidePrivate(IDictionary<string, StartupValue> props,
//             IReadOnlyDictionary<string, string> values)
//         {
//             return props.Where(i => values.ContainsKey(i.Key)).Select(kvp =>
//             {
//                 var propValue = values.SafeGetValue(kvp.Key.ToString());
//                 return new KeyAndValue
//                 {
//                     Key = kvp.Key.ToString(),
//                     Value = $"encrypted__{AESCryptoService.Encrypt(propValue, _options.AESEncryptionKey)}"
//                 };
//             }).ToList();
//         }
//
//         public async Task<object> Handle(int key, bool lookup = false)
//         {
//             var subscriber =
//                 await dbContext.Set<Subscription>().AsNoTracking().Search("Id", key)
//                     .SingleOrDefaultAsync();
//
//
//             var mapperProperties = GetExpectedStartupProperties(subscriber.MapperId, serverless1);
//             var handlerProperties = GetExpectedStartupProperties(subscriber.HandlerId, serverless2);
//             var receiverProperties = GetExpectedStartupProperties(subscriber.ReceiverId, serverless3);
//             var validatorProperties = GetExpectedStartupProperties(subscriber.ValidatorId, serverless4);
//
//             await Task.WhenAll(new[] { mapperProperties, handlerProperties, receiverProperties, validatorProperties });
//
//
//             return
//                 new SubscriptionUpdate
//                 {
//                     AggregationForId = subscriber.AggregationForId,
//                     DocumentFilter = subscriber.DocumentFilter.ToKeyAndValueCollection(),
//                     DocumentId = subscriber.DocumentId,
//                     HandlerId = subscriber.HandlerId,
//                     Inactive = subscriber.Inactive,
//                     MapperId = subscriber.MapperId,
//                     ReceiverId = subscriber.ReceiverId,
//                     Name = subscriber.Name,
//                     PartnerId = subscriber.PartnerId,
//                     MapperProperties = GetValuesAndHidePrivate(mapperProperties.Result, subscriber.MapperProperties),
//                     HandlerProperties = GetValuesAndHidePrivate(handlerProperties.Result, subscriber.HandlerProperties),
//                     ReceiverProperties =
//                         GetValuesAndHidePrivate(receiverProperties.Result, subscriber.ReceiverProperties),
//                     ValidatorProperties =
//                         GetValuesAndHidePrivate(validatorProperties.Result, subscriber.ValidatorProperties),
//                     Type = subscriber.Type,
//                     Temporary = subscriber.Temporary,
//                     ResponseSubscriptionId = subscriber.ResponseSubscriptionId,
//                     ReceiveOn = subscriber.ReceiveOn,
//                     AggregateOn = subscriber.AggregateOn,
//                     ConsecutiveFailures = subscriber.ConsecutiveFailures,
//                     LastException = subscriber.LastException,
//                     AggregationTarget = subscriber.AggregationTarget,
//                     ValidatorId = subscriber.ValidatorId,
//                     PausedOn = subscriber.PausedOn,
//                     Schedules = subscriber.Schedules.Select(s => new ScheduleView
//                     {
//                         Backwards = s.Backwards,
//                         Recurrence = s.Recurrence,
//                         Days = s.On.Days,
//                         Hours = s.On.Hours,
//                         Minutes = s.On.Minutes
//                     }).ToList()
//                 };
//         }
//     }
//}
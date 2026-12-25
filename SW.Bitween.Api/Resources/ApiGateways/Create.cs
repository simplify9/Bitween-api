using FluentValidation;
using SW.Bitween.Domain.Gateway;
using SW.Bitween.Model;
using SW.PrimitiveTypes;
using System.Threading.Tasks;

namespace SW.Bitween.Resources.ApiGateways
{
public class Create(BitweenDbContext dbContext, RequestContext requestContext, EntryPointRevisions revisions = null)
        : ICommandHandler<ApiGatewayCreate, object>
    {
        public async Task<object> Handle(ApiGatewayCreate model)
        {
            await requestContext.EnsurePermission(dbContext, Model.Permissions.ApiGateways.Create);

            GatewayUrlName.Validate(model.UrlName);
            await GatewayUrlName.EnsureIsFree(dbContext, model.UrlName);

            var entity = new ApiGateway
            {
                Name = model.Name,
                UrlName = model.UrlName,
                Inactive = model.Inactive,
                FailureAnswer = model.FailureAnswer ?? GatewayFailureAnswer.Accurate,
            };
            if (model.Authentication != null)
                GatewayAuthentication.Apply(entity, model.Authentication);
            SyncAnswerLevels.Apply(entity, model.SyncAnswers);
            GatewayAnswers.Apply(entity, model.Answers);
            Services.EntryCheck.Apply(entity, model.Checks);

            dbContext.Add(entity);
            await dbContext.SaveChangesAsync();
            await (revisions?.RecordAsync(EntryPointKind.ApiGateway, entity.Id) ?? System.Threading.Tasks.Task.CompletedTask);
            return entity.Id;
        }

        private class Validate : AbstractValidator<ApiGatewayCreate>
        {
            public Validate() => RuleFor(i => i.Name).NotEmpty().MaximumLength(200);
        }
    }
}


using FluentValidation;
using SW.EfCoreExtensions;
using SW.Bitween.Domain.Gateway;
using SW.Bitween.Model;
using SW.PrimitiveTypes;
using System.Threading.Tasks;
using Microsoft.EntityFrameworkCore;
using System.Linq;

namespace SW.Bitween.Resources.ApiGateways
{
public class Update(BitweenDbContext dbContext, RequestContext requestContext, EntryPointRevisions revisions = null)
        : ICommandHandler<int, ApiGatewayUpdate, object>
    {
        public async Task<object> Handle(int key, ApiGatewayUpdate model)
        {
            await requestContext.EnsurePermission(dbContext, Model.Permissions.ApiGateways.Edit);

            var entity = await dbContext.Set<ApiGateway>()
                .FirstOrDefaultAsync(ag => ag.Id == key);

            if (entity == null)
                throw new SWNotFoundException($"ApiGateway with Id {key} not found");

            GatewayUrlName.Validate(model.UrlName);
            await GatewayUrlName.EnsureIsFree(dbContext, model.UrlName, key);

            entity.Name = model.Name;
            entity.UrlName = model.UrlName;
            entity.Inactive = model.Inactive;
            if (model.FailureAnswer != null) entity.FailureAnswer = model.FailureAnswer.Value;
            SyncAnswerLevels.Apply(entity, model.SyncAnswers);
            GatewayAnswers.Apply(entity, model.Answers);
            Services.EntryCheck.Apply(entity, model.Checks);
            if (model.Authentication != null)
                GatewayAuthentication.Apply(entity, model.Authentication);

            await dbContext.SaveChangesAsync();
            await (revisions?.RecordAsync(EntryPointKind.ApiGateway, key) ?? System.Threading.Tasks.Task.CompletedTask);
            return null;
        }

        private class Validate : AbstractValidator<ApiGatewayUpdate>
        {
            public Validate() => RuleFor(i => i.Name).NotEmpty().MaximumLength(200);
        }
    }
}


using SW.EfCoreExtensions;
using SW.Bitween.Domain;
using SW.Bitween.Domain.Gateway;
using SW.Bitween.Model;
using SW.PrimitiveTypes;
using System;
using System.Collections.Generic;
using System.Linq;
using System.Text;
using System.Threading.Tasks;

namespace SW.Bitween.Resources.Partners
{
public class Update(BitweenDbContext dbContext, RequestContext requestContext)
        : ICommandHandler<int, PartnerUpdate,object>
    {
        public async Task<object> Handle(int key, PartnerUpdate model)
        {
            await requestContext.EnsurePermission(dbContext, Model.Permissions.Partners.Edit);

            var entity = await dbContext.FindAsync<Partner>(key)
                         ?? throw new SWNotFoundException(key.ToString());
            entity.SetApiCredentials(model.ApiCredentials.Select(kv => new ApiCredential(kv.Key, kv.Value)));

            // Read while they are still there: SetProperties copies the model's own
            // AdapterProperties over the entity's, so the stored values are gone after it runs.
            PartnerPortalAccess.EnsureNoCaseTwins(model.AdapterProperties);
            var storedProperties = entity.AdapterProperties;
            var storedAccess = entity.PortalAccess;
            dbContext.Entry(entity).SetProperties(model);

            // A secret left untouched arrives as the sentinel, because that is all Get sent. The
            // page saves every property together, so without this an edit to the partner's name
            // would overwrite its password with a row of dots. After SetProperties, which would
            // otherwise put the mask straight back.
            entity.AdapterProperties =
                AdapterSecretProperties.Merge(storedProperties, model.AdapterProperties,
                    AdapterSecretProperties.MayKeepStoredSecrets(null, null, storedProperties,
                        model.AdapterProperties ?? new Dictionary<string, string>()));
            entity.SecretProperties = model.SecretProperties?.ToList() ?? [];
            // After SetProperties, which copied the model's, null too. A property removed in this save
            // loses its setting either way.
            entity.PortalAccess = PartnerPortalAccess.Validate(model.PortalAccess ?? storedAccess, entity.AdapterProperties);
            entity.LoginIdentity = await PartnerLoginIdentity.Validate(dbContext, model.LoginIdentity, key);
            // After SetProperties too; null keeps what is stored, as for a client that doesn't know them.
            SyncAnswerLevels.Apply(entity, model.SyncAnswers);
            await dbContext.SaveChangesAsync();
            return null;
        }
    }
}
using System.Linq;
using System.Text;
using System.Threading.Tasks;
using Microsoft.EntityFrameworkCore;
using SW.Bitween.Domain;
using SW.Bitween.Resources.Ops;
using SW.PrimitiveTypes;

namespace SW.Bitween.Resources.Documents
{
    /// <summary>
    /// The one bus message type name rule, shared by Create and Update: a name belongs to one type.
    /// </summary>
    public static class BusMessageTypeNames
    {
        /// <summary>RabbitMQ holds a queue name in a short string.</summary>
        private const int QueueNameBytes = 255;

        /// <summary>For what the bus puts after the name: ".retry", ".bad" and the like.</summary>
        private const int QueueSuffixBytes = 20;

        /// <summary>
        /// Refuses a name whose queue RabbitMQ couldn't declare. One such name stops the consumers being
        /// refreshed for every queue, so it is checked before it is stored.
        /// </summary>
        public static void EnsureFits(BrokerQueues brokerQueues, string name)
        {
            if (string.IsNullOrEmpty(name)) return;

            var room = QueueNameBytes - QueueSuffixBytes - Encoding.UTF8.GetByteCount(brokerQueues.InformationTypeQueue(""));
            if (Encoding.UTF8.GetByteCount(name.ToLower()) <= room) return;

            throw new SWValidationException("BUS_TYPE_NAME_TOO_LONG",
                $"The bus message type name is too long: keep it to {room} characters or fewer " +
                "(accented and non-Latin letters count for more than one).");
        }

        /// <summary>
        /// Refuses a name another type holds. Compared lower-cased, because that is how the bus
        /// compares them: both BasicPublisher and ConsumerDefinition derive the routing key with
        /// ToLower(), so "Foo" and "foo" are one message on the wire. ToLower() rather than a
        /// provider-specific collation - this runs on Postgres, MySql and MsSql.
        /// <para>
        /// A type paused on the bus holds its name too: its queue is still collecting messages for
        /// it, and a second type on the same name would consume them. Said as such, because
        /// "already publishes" is not what a paused type is doing.
        /// </para>
        /// </summary>
        public static async Task EnsureFree(BitweenDbContext dbContext, string name, int? exceptId = null)
        {
            if (string.IsNullOrEmpty(name)) return;

            var wanted = name.ToLower();
            var holder = await dbContext.Set<Document>()
                .AsNoTracking()
                .Where(d => exceptId == null || d.Id != exceptId)
                .Where(d => d.BusMessageTypeName != null && d.BusMessageTypeName.ToLower() == wanted)
                .Select(d => new { d.Name, d.BusEnabled })
                .FirstOrDefaultAsync();
            if (holder is null) return;

            throw new SWValidationException("DUPLICATED_BUS_TYPE_NAME", (holder.BusEnabled
                ? $"'{holder.Name}' already publishes as '{name}'. "
                : $"'{holder.Name}' is paused on the bus and still holds '{name}', because its queue is " +
                  "waiting for it. Rename or delete it to free the name. ")
                + "Names are compared ignoring case, because the bus does.");
        }
    }
}

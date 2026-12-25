#nullable enable
using System;
using System.Collections.Generic;
using System.Linq;
using System.Reflection;
using SW.Bitween.NativeAdapters;
using SW.PrimitiveTypes;

namespace SW.Bitween
{
    public class NativeAdapterDiscoveryService(
        IEnumerable<INativeInfolinkHandler> nativeHandlers,
        IEnumerable<INativeInfolinkMapper> nativeMappers,
        IEnumerable<INativeInfolinkReceiver> nativeReceivers,
        IEnumerable<INativeInfolinkValidator> nativeValidators,
        IEnumerable<INativeAdapter> nativeAdapters,
        BitweenOptions bitweenOptions)
    {
        public const string NativePrefix = "native";

        public static bool IsNative(string adapterId) =>
            adapterId != null && adapterId.StartsWith(NativePrefix, StringComparison.OrdinalIgnoreCase);
        public Dictionary<string, StartupValue> GetStartupValues(string adapterId)
        {
            var result = new Dictionary<string, StartupValue>();

            var adapter = nativeAdapters.FirstOrDefault(a => a.GetType().Name.Equals(adapterId, StringComparison.OrdinalIgnoreCase));
            if (adapter == null)
                return result;

            var properties = adapter.StartupValuesType.GetProperties(BindingFlags.Public | BindingFlags.Instance);

            foreach (var prop in properties)
            {
                var value = new StartupValue
                {
                    Type = prop.PropertyType.Name,
                    Optional = prop.GetCustomAttribute<System.ComponentModel.DataAnnotations.RequiredAttribute>() == null &&
                               (IsNullableType(prop.PropertyType) || GetDefaultValue(prop) != null),
                    Default = GetDefaultValue(prop),
                    Private = prop.GetCustomAttribute<SecureAttribute>() != null,
                    Description = prop.GetCustomAttribute<System.ComponentModel.DescriptionAttribute>()?.Description
                };

                result[prop.Name] = value;

            }

            return result;
        }
        public Dictionary<string, string> GetExpectedStartupValues(string adapterId)
        {
            var result = new Dictionary<string, string>();

            var adapter = nativeAdapters.FirstOrDefault(a => a.GetType().Name.Equals(adapterId, StringComparison.OrdinalIgnoreCase));
            if (adapter == null)
                return result;

            var properties = adapter.StartupValuesType.GetProperties(BindingFlags.Public | BindingFlags.Instance);

            foreach (var prop in properties)
            {
                var defaultValue = GetDefaultValue(prop);
                var hasRequiredAttribute =
                    prop.GetCustomAttribute<System.ComponentModel.DataAnnotations.RequiredAttribute>() != null;
                var isRequired = hasRequiredAttribute || (!IsNullableType(prop.PropertyType) && defaultValue == null);

                if (isRequired)
                {
                    result[prop.Name] = $"{prop.Name} *";
                }
                else
                {
                    // A secret's default is withheld here as it is everywhere else an adapter is
                    // described to a client - see AdapterStartupValues.WithoutSecretDefaults.
                    var shown = prop.GetCustomAttribute<SecureAttribute>() != null ? null : defaultValue;
                    result[prop.Name] = $"{prop.Name} ({shown ?? "null"})";
                }
            }

            return result;
        }


        public INativeInfolinkHandler GetNativeHandler(string adapterId, Dictionary<string, string> settings)
        {
            var result =
                nativeHandlers.FirstOrDefault(a => a.Name.Equals(adapterId, StringComparison.OrdinalIgnoreCase));
            if (result != null)
            {
                result.InitializeStartupValues(settings);
            }

            return result;
        }

        public INativeInfolinkMapper GetNativeMapper(string adapterId, Dictionary<string, string> settings)
        {
            var result =
                nativeMappers.FirstOrDefault(a => a.GetType().Name.Equals(adapterId, StringComparison.OrdinalIgnoreCase));
            if (result != null)
            {
                result.InitializeStartupValues(settings);
            }

            return result;
        }

        /// <summary>
        /// Whether the mapper with this id takes its partner and global values as context instead of
        /// out of the payload - see <see cref="IReceivesMappingContext"/>.
        /// </summary>
        /// <remarks>
        /// Deliberately does not go through <see cref="GetNativeMapper"/>: that initializes the
        /// adapter's startup values, and this is asked before the settings are assembled. Answers
        /// <c>false</c> for an unknown id, which is what a serverless mapper is here.
        /// </remarks>
        public bool MapperReceivesOwnContext(string adapterId)
        {
            if (adapterId == null) return false;

            return nativeMappers.Any(a =>
                a.GetType().Name.Equals(adapterId, StringComparison.OrdinalIgnoreCase) &&
                a is IReceivesMappingContext);
        }

        /// <summary>The built-in receiver's type, without setting it up: for asking what it can do.</summary>
        public Type? NativeReceiverType(string adapterId) =>
            nativeReceivers.FirstOrDefault(a => a.GetType().Name.Equals(adapterId, StringComparison.OrdinalIgnoreCase))?.GetType();

        public INativeInfolinkReceiver GetNativeReceiver(string adapterId, IDictionary<string, string> settings)
        {
            var result =
                nativeReceivers.FirstOrDefault(a => a.GetType().Name.Equals(adapterId, StringComparison.OrdinalIgnoreCase));
            if (result != null)
            {
                result.InitializeStartupValues(settings);
            }

            return result;
        }

        public INativeInfolinkValidator GetNativeValidator(string adapterId, IDictionary<string, string> settings)
        {
            var result =
                nativeValidators.FirstOrDefault(a => a.GetType().Name.Equals(adapterId, StringComparison.OrdinalIgnoreCase));
            if (result != null)
            {
                result.InitializeStartupValues(settings);
            }

            return result;
        }

        public List<string> GetNativeAdapters(string? type)
        {
            List<INativeAdapter> adapters;

            switch (type?.ToLower())
            {
                case "handlers":
                    adapters = nativeHandlers.Cast<INativeAdapter>().ToList();
                    break;
                case "receivers":
                    adapters = nativeReceivers.Cast<INativeAdapter>().ToList();
                    break;
                case "validators":
                    adapters = nativeValidators.Cast<INativeAdapter>().ToList();
                    break;
                case "mappers":
                    adapters = nativeMappers.Cast<INativeAdapter>().ToList();
                    break;
                case null:
                    adapters = nativeAdapters.ToList();
                    break;
                default:
                    return new List<string>();
            }

            // Rebex-backed adapters are always registered (the license key is a setting that can
            // change at runtime), so they're filtered out here while no key is set rather than
            // being offered in a picker where they could only fail.
            if (string.IsNullOrWhiteSpace(bitweenOptions.RebexLicenseKey))
                adapters = adapters.Where(a => a is not IRequiresRebexLicense).ToList();

            // A channel type's adapter only knows how to send Bitween's own messages. A channel
            // names it by picking the type, so no picker offers it.
            adapters = adapters.Where(a => a is not IChannelMessageAdapter).ToList();

            return adapters.Select(a => a.GetType().Name).ToList();
        }
        private string? GetDefaultValue(PropertyInfo property)
        {
            // Try to get default value from DefaultValueAttribute if it exists
            var defaultAttr = property.GetCustomAttribute<System.ComponentModel.DefaultValueAttribute>();
            if (defaultAttr != null)
                return defaultAttr.Value?.ToString();

            // A number or a flag starts at what the class gives it: a timeout of 100 seconds was shown as 0.
            if (property.PropertyType.IsValueType)
                return property.GetValue(Activator.CreateInstance(property.ReflectedType!))?.ToString();

            return null;
        }

        private bool IsNullableType(Type type)
        {
            return !type.IsValueType ||
                   Nullable.GetUnderlyingType(type) != null ||
                   (type.IsGenericType && type.GetGenericTypeDefinition() == typeof(Nullable<>));
        }
    }

    public class NativeAdapterInfo
    {
        public string Key { get; set; } = string.Empty;
        public string Name { get; set; } = string.Empty;
        public Type Type { get; set; } = null!;
        public string Category { get; set; } = string.Empty;
    }
}
using WixToolset.BootstrapperApplicationApi;

namespace Bitween.Setup
{
    internal static class Program
    {
        /// <summary>Burn starts this program and talks to it until Setup is done.</summary>
        private static int Main()
        {
            ManagedBootstrapperApplication.Run(new SetupApplication());
            return 0;
        }
    }
}

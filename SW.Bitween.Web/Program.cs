using System;
using System.Collections;
using System.Collections.Generic;
using System.Linq;
using System.Threading.Tasks;
using Microsoft.AspNetCore.Hosting;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Hosting;
using SW.Bitween.Services;
using SW.Logger;

namespace SW.Bitween.Web
{
    public class Program
    {
        public static void Main(string[] args)
        {
            //var id = (long)(DateTime.UtcNow.Subtract(new DateTime(2010, 1, 1)).TotalMilliseconds * 1000);
            IHost host;
            try
            {
                host = CreateHostBuilder(args)
                    // First of the hosted services, so it runs before Kestrel and the bus start.
                    // Here rather than in CreateHostBuilder: the tests' host does this work itself.
                    .ConfigureServices(services =>
                        services.Insert(0, ServiceDescriptor.Singleton<IHostedService, StartupWork>()))
                    .Build();
            }
            catch (StartupProblemException ex)
            {
                // No database to check further, and no logger yet: the list is all there is to say.
                Console.Error.WriteLine(ex.Message);
                WindowsHost.ReportToEventLog(ex.Message);
                Environment.ExitCode = 1;
                return;
            }

            try
            {
                host.Run();
            }
            catch (StartupRefusedException)
            {
                // Already logged, and the host disposed on the way out, which flushes the log.
                Environment.ExitCode = 1;
            }
        }

        public static IHostBuilder CreateHostBuilder(string[] args) =>
            Host.CreateDefaultBuilder(args)
                // Does nothing unless the Windows service manager started the process. Then it
                // reports start and stop to the service manager, which otherwise stops a service
                // that never says it started, and takes the install folder as the content root.
                // BitweenLogging sends warnings and errors to the Application event log.
                .UseWindowsService(service => service.ServiceName = "Bitween")
                .ConfigureWebHostDefaults(webBuilder =>
                {
                    webBuilder.UseStartup<Startup>();
                    webBuilder.UseKestrel(options =>
                    {
                        options.Limits.MaxRequestBodySize = 52428800; //50MB
                    });
                });

    }
}

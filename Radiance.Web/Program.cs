using Microsoft.AspNetCore.Components.Web;
using Microsoft.AspNetCore.Components.WebAssembly.Hosting;
using Radiance.Web;
using Radiance.Web.Services;

var builder = WebAssemblyHostBuilder.CreateDefault(args);
builder.RootComponents.Add<App>("#app");
builder.RootComponents.Add<HeadOutlet>("head::after");

builder.Services.AddScoped(sp =>
    new HttpClient { BaseAddress = new Uri(builder.HostEnvironment.BaseAddress) });

builder.Services.AddSingleton<IReceiverService>(_ =>
    new SignalRReceiverService("http://localhost:5120"));

builder.Services.AddSingleton<ModuleRegistry>();
builder.Services.AddSingleton<LayoutService>();
builder.Services.AddSingleton<MemoryService>();

var host = builder.Build();

// Open the SignalR transport so the app can receive DeviceList immediately.
// This does NOT start the radio — the user does that from the Status panel.
var receiver = host.Services.GetRequiredService<IReceiverService>();
await receiver.StartAsync();

await host.RunAsync();
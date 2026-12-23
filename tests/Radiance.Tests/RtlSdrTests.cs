using System.Runtime.InteropServices;
using Microsoft.Extensions.Logging.Abstractions;
using Radiance.Server.Radios;

namespace Radiance.Tests;

public class RtlSdrTests
{
    /// <summary>Stands in for librtlsdr: it records what it is asked and streams one block over and over.</summary>
    internal sealed class FakeApi : IRtlSdrApi
    {
        public readonly List<string> Asked = [];
        public readonly ManualResetEventSlim Cancelled = new();
        public bool Unplug;
        public (string, string, string)[] Dongles = [("RTLSDRBlog", "Blog V4", "00000001"), ("Realtek", "RTL2838UHIDIR", "00000001")];

        public int Count => Dongles.Length;
        public (string, string, string) Strings(int index) => Dongles[index];
        public nint Open(int index) { Asked.Add($"open {index}"); return 1; }
        public void Close(nint dev) => Asked.Add("close");
        public int[] TunerGains(nint dev) => [0, 90, 297, 496];
        int Log(string what) { lock (Asked) Asked.Add(what); return 0; }
        public int SetSampleRate(nint dev, uint hz) => Log($"rate {hz}");
        public int SetCenterFreq(nint dev, uint hz) => Log($"freq {hz}");
        public int SetManualGain(nint dev, bool manual) => Log($"manual {manual}");
        public int SetTunerGain(nint dev, int tenthsDb) => Log($"gain {tenthsDb}");
        public int SetDigitalAgc(nint dev, bool on) => Log($"digital-agc {on}");
        public int SetDirectSampling(nint dev, int mode) => Log($"direct {mode}");
        public bool HasBiasTee => true;
        public int SetBiasTee(nint dev, bool on) => Log($"bias {on}");
        public int ResetBuffer(nint dev) => 0;
        public int Cancel(nint dev) { Cancelled.Set(); return 0; }

        public int Read(nint dev, Action<nint, int> block)
        {
            var bytes = new byte[65536];                       // large, because the pause below is coarse on Windows
            Array.Fill(bytes, (byte)255);
            var buf = Marshal.AllocHGlobal(bytes.Length);
            Marshal.Copy(bytes, 0, buf, bytes.Length);
            try
            {
                do block(buf, bytes.Length);
                while (!Unplug && !Cancelled.Wait(1));
                return Unplug ? -5 : 0;
            }
            finally { Marshal.FreeHGlobal(buf); }
        }
    }

    static RadioConfig Config(Dictionary<string, double>? gains = null) => new(100_000_000, 2_048_000, false, gains ?? [], new Dictionary<string, string>());

    [Fact]
    public void Dongles_are_listed_apart_even_with_the_same_serial()
    {
        var list = new RtlSdrBackend(new FakeApi(), NullLogger.Instance).List();
        Assert.Equal(["rtlsdr:00000001", "rtlsdr:00000001#1"], list.Select(d => d.Id));
        Assert.Equal("RTL-SDR Blog V4", list[0].Name);
    }

    [Theory]
    [InlineData("Blog V4", "RTL-SDR Blog V4")]
    [InlineData("Blog V4L", "RTL-SDR Blog V4L")]
    public void Upconverting_models_are_named_and_offer_no_direct_sampling(string product, string name)
    {
        var backend = new RtlSdrBackend(new FakeApi { Dongles = [("RTLSDRBlog", product, "1")] }, NullLogger.Instance);
        Assert.Equal(name, backend.List()[0].Name);
        using var source = backend.Open("rtlsdr:1");
        Assert.DoesNotContain(source.Capabilities.Options, o => o.Id == "direct");
    }

    [Fact]
    public void It_streams_floats_takes_settings_and_closes()
    {
        var api = new FakeApi();
        var backend = new RtlSdrBackend(api, NullLogger.Instance);
        using var source = backend.Open("rtlsdr:00000001");
        Assert.Empty(RadioCapabilitiesCheck.Problems(source.Capabilities));
        Assert.DoesNotContain(source.Capabilities.Options, o => o.Id == "direct");   // a V4 has its own upconverter

        float[]? first = null;
        using var got = new ManualResetEventSlim();
        source.Start(Config(new() { ["tuner"] = 31 }), (iq, _) => { first ??= iq; got.Set(); });
        Assert.True(got.Wait(2000));
        Assert.Equal(65536, first!.Length);
        Assert.InRange(first[0], 0.99f, 1.0f);
        Assert.Contains("gain 297", api.Asked);                  // the tuner's nearest step
        Assert.True(backend.List()[0].InUse);

        source.SetAgc(true);
        source.SetOption("bias-t", "on");
        Assert.Contains("manual False", api.Asked);
        Assert.Contains("bias True", api.Asked);

        source.Dispose();
        Assert.Contains("close", api.Asked);
        Assert.False(backend.List()[0].InUse);
    }

    [Fact]
    public void Unplugging_is_reported_as_fatal()
    {
        var api = new FakeApi { Unplug = true };
        using var source = new RtlSdrBackend(api, NullLogger.Instance).Open("rtlsdr:00000001#1");
        Assert.Contains(source.Capabilities.Options, o => o.Id == "direct");
        using var told = new ManualResetEventSlim();
        var fatal = false;
        source.Notice += n => { fatal = n.Fatal; told.Set(); };
        source.Start(Config(), (_, _) => { });
        Assert.True(told.Wait(2000));
        Assert.True(fatal);
    }

    [Fact]
    public void Bytes_around_the_middle_are_near_zero()
    {
        var iq = RtlSdrSource.ToFloat([127, 128, 0]);
        Assert.Equal(2, iq.Length);                              // a lone I with no Q is dropped
        Assert.All(iq, x => Assert.InRange(x, -0.01f, 0.01f));
    }
}

public class DriverStatusTests
{
    [Fact]
    public void Each_backend_reports_its_own_driver()
    {
        var status = new RtlSdrBackend(new RtlSdrTests.FakeApi(), Microsoft.Extensions.Logging.Abstractions.NullLogger.Instance).Status();
        Assert.Equal(Radiance.Shared.DriverState.Ready, status.State);
        Assert.NotEmpty(status.Setup);
        Assert.Null(((IRadioBackend)new SimulatedBackend()).Status());
    }
}

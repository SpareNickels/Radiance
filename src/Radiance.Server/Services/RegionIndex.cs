using System.Text.Json;

namespace Radiance.Server.Services;

/// <summary>
/// Names the continent, country and state/region for a coordinate, offline, from Data/regions.json
/// (Natural Earth boundaries, built by src/radiance-ui/scripts/build-regions.mjs).
/// </summary>
sealed class RegionIndex
{
    public readonly record struct Place(string Continent, string Country, string CountryCode, string Region);

    sealed class Region
    {
        public string Name = "", Country = "", Code = "", Continent = "";
        public double MinX, MinY, MaxX, MaxY;
        public List<List<double[]>> Polys = [];      // each polygon: outer ring first, then holes (flat x,y arrays)
    }

    readonly List<Region> regions = [];
    public int Count => regions.Count;

    public static RegionIndex? Load(string path, ILogger log)
    {
        if (!File.Exists(path)) { log.LogWarning("Region data not found at {Path}; receivers will have no region", path); return null; }
        try
        {
            using var doc = JsonDocument.Parse(File.ReadAllBytes(path));
            var idx = new RegionIndex();
            foreach (var r in doc.RootElement.GetProperty("regions").EnumerateArray())
            {
                var b = r.GetProperty("b");
                var reg = new Region
                {
                    Name = r.GetProperty("n").GetString() ?? "", Country = r.GetProperty("c").GetString() ?? "",
                    Code = r.GetProperty("a").GetString() ?? "", Continent = Clean(r.GetProperty("k").GetString() ?? ""),
                    MinX = b[0].GetDouble(), MinY = b[1].GetDouble(), MaxX = b[2].GetDouble(), MaxY = b[3].GetDouble(),
                };
                foreach (var poly in r.GetProperty("p").EnumerateArray())
                    reg.Polys.Add(poly.EnumerateArray().Select(ring => ring.EnumerateArray().Select(v => v.GetDouble()).ToArray()).ToList());
                idx.regions.Add(reg);
            }
            return idx;
        }
        catch (Exception e) { log.LogWarning(e, "Region data unreadable: {Path}", path); return null; }
    }

    static string Clean(string continent) => continent.StartsWith("Seven seas", StringComparison.Ordinal) ? "" : continent;

    public Place? Find(double lat, double lon)
    {
        Region? best = null;
        foreach (var r in regions)
        {
            if (lon < r.MinX || lon > r.MaxX || lat < r.MinY || lat > r.MaxY) continue;
            foreach (var poly in r.Polys)
                if (InPolygon(poly, lon, lat)) { best = r; goto done; }
        }
        // Not inside any simplified outline (coast, small island): take the closest boundary within about 1 degree.
        {
            var bestD = 1.0;
            foreach (var r in regions)
            {
                if (lon < r.MinX - 1 || lon > r.MaxX + 1 || lat < r.MinY - 1 || lat > r.MaxY + 1) continue;
                foreach (var poly in r.Polys)
                {
                    var ring = poly[0];
                    for (var i = 0; i + 1 < ring.Length; i += 2)
                    {
                        var d = Math.Sqrt((ring[i] - lon) * (ring[i] - lon) + (ring[i + 1] - lat) * (ring[i + 1] - lat));
                        if (d < bestD) { bestD = d; best = r; }
                    }
                }
            }
        }
        done:
        return best is null ? null : new Place(best.Continent, best.Country, best.Code, best.Name);
    }

    // Outer ring contains the point and no hole does.
    static bool InPolygon(List<double[]> rings, double x, double y)
    {
        if (!InRing(rings[0], x, y)) return false;
        for (var h = 1; h < rings.Count; h++) if (InRing(rings[h], x, y)) return false;
        return true;
    }

    static bool InRing(double[] ring, double x, double y)
    {
        var inside = false;
        var n = ring.Length / 2;
        for (int i = 0, j = n - 1; i < n; j = i++)
        {
            double xi = ring[2 * i], yi = ring[2 * i + 1], xj = ring[2 * j], yj = ring[2 * j + 1];
            if ((yi > y) != (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) inside = !inside;
        }
        return inside;
    }
}

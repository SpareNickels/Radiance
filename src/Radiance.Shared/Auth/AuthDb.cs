using Microsoft.Data.Sqlite;
using System.Globalization;
using System.Text.Json;

namespace Radiance.Shared.Auth;

/// <summary>
/// The people and sign-in options, in one SQLite file (auth.db). Two processes use it at once on one computer, which SQLite is built
/// for (write-ahead logging lets the server read while the manager writes): the manager opens it for writing, and the server opens
/// it <b>read-only</b>, so the database itself, not just the code, keeps the server from changing who may sign in.
/// Every change bumps a revision number in the same transaction, so the server can tell cheaply that something changed.
/// </summary>
public static class AuthDb
{
    const int SchemaVersion = 2;

    public sealed record Snapshot(long Revision, List<User> Users, AuthSettings Settings);

    static string ConnectionString(string path, SqliteOpenMode mode) =>
        new SqliteConnectionStringBuilder { DataSource = path, Mode = mode, Pooling = false, DefaultTimeout = 5 }.ToString();

    /// <summary>Opens for reading and writing, creating and upgrading the file as needed. Only a manager calls this.</summary>
    public static SqliteConnection OpenWrite(AuthFiles files)
    {
        var c = new SqliteConnection(ConnectionString(files.Db, SqliteOpenMode.ReadWriteCreate));
        c.Open();
        Exec(c, "PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL; PRAGMA busy_timeout = 5000;");
        Exec(c, """
            CREATE TABLE IF NOT EXISTS users (
              id TEXT PRIMARY KEY, username TEXT NOT NULL UNIQUE, display_name TEXT NOT NULL, email TEXT, role TEXT NOT NULL,
              password_hash TEXT, disabled INTEGER NOT NULL DEFAULT 0, stamp TEXT NOT NULL, created_utc TEXT NOT NULL, added_by TEXT);
            CREATE UNIQUE INDEX IF NOT EXISTS users_email ON users (lower(email)) WHERE email IS NOT NULL;
            CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT);
            CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT);
            INSERT OR IGNORE INTO meta (key, value) VALUES ('revision', '1');
            """);
        AddColumnIfMissing(c, "users", "can_tune", "INTEGER NOT NULL DEFAULT 0");
        Exec(c, $"PRAGMA user_version = {SchemaVersion};");
        ImportLegacy(c, files);
        return c;
    }

    /// <summary>Opens read-only, or returns null if there is no file yet. The server's only way in.</summary>
    public static SqliteConnection? OpenRead(AuthFiles files)
    {
        if (!File.Exists(files.Db)) return null;
        var c = new SqliteConnection(ConnectionString(files.Db, SqliteOpenMode.ReadOnly));
        c.Open();
        Exec(c, "PRAGMA busy_timeout = 5000;");
        return c;
    }

    /// <summary>Everything the server needs, read in one consistent view. Null if there is no database yet.</summary>
    public static Snapshot? Read(AuthFiles files)
    {
        using var c = OpenRead(files);
        if (c is null) return null;
        using var tx = c.BeginTransaction();
        return new Snapshot(Revision(c), Users(c), Settings(c));
    }

    /// <summary>A cheap check of whether anything changed since this revision was seen. -1 if there is no database.</summary>
    public static long CurrentRevision(AuthFiles files)
    {
        using var c = OpenRead(files);
        return c is null ? -1 : Revision(c);
    }

    // ── Reading ──────────────────────────────────────────────────────────────

    public static long Revision(SqliteConnection c)
    {
        using var cmd = c.CreateCommand();
        cmd.CommandText = "SELECT value FROM meta WHERE key = 'revision'";
        return long.TryParse(cmd.ExecuteScalar()?.ToString(), out var r) ? r : 0;
    }

    public static List<User> Users(SqliteConnection c)
    {
        var list = new List<User>();
        using var cmd = c.CreateCommand();
        cmd.CommandText = "SELECT id, username, display_name, email, role, password_hash, disabled, stamp, created_utc, added_by, can_tune FROM users ORDER BY username";
        using var r = cmd.ExecuteReader();
        while (r.Read())
            list.Add(new User
            {
                Id = r.GetString(0), Username = r.GetString(1), DisplayName = r.GetString(2), Email = r.IsDBNull(3) ? null : r.GetString(3), Role = r.GetString(4),
                PasswordHash = r.IsDBNull(5) ? null : r.GetString(5), Disabled = r.GetInt32(6) != 0, Stamp = r.GetString(7),
                CreatedUtc = DateTime.Parse(r.GetString(8), CultureInfo.InvariantCulture, DateTimeStyles.RoundtripKind), AddedBy = r.IsDBNull(9) ? null : r.GetString(9), CanTune = r.GetInt32(10) != 0,
            });
        return list;
    }

    public static AuthSettings Settings(SqliteConnection c)
    {
        var d = new Dictionary<string, string?>();
        using (var cmd = c.CreateCommand())
        {
            cmd.CommandText = "SELECT key, value FROM settings";
            using var r = cmd.ExecuteReader();
            while (r.Read()) d[r.GetString(0)] = r.IsDBNull(1) ? null : r.GetString(1);
        }
        string? Get(string k) => d.TryGetValue(k, out var v) ? v : null;
        return new AuthSettings
        {
            AllowGuests = Get("allow_guests") == "1",
            PublicAddress = Get("public_address") is { Length: > 0 } a ? a : null,
            GoogleEnabled = Get("google_enabled") == "1",
            GoogleClientId = Get("google_client_id") is { Length: > 0 } id ? id : null,
            GoogleClientSecret = Get("google_client_secret") is { Length: > 0 } s ? s : null,
            AllowedDomains = Get("allowed_domains") is { Length: > 0 } j ? JsonSerializer.Deserialize<List<string>>(j) ?? [] : [],
        };
    }

    // ── Writing (managers only; these need a connection from OpenWrite) ──────

    public static void Insert(SqliteConnection c, User u)
    {
        using var cmd = c.CreateCommand();
        cmd.CommandText = "INSERT INTO users (id, username, display_name, email, role, password_hash, disabled, stamp, created_utc, added_by, can_tune) VALUES ($id,$un,$dn,$em,$ro,$ph,$di,$st,$cr,$ab,$ct)";
        Bind(cmd, u);
        cmd.ExecuteNonQuery();
    }

    public static void Update(SqliteConnection c, User u)
    {
        using var cmd = c.CreateCommand();
        cmd.CommandText = "UPDATE users SET username=$un, display_name=$dn, email=$em, role=$ro, password_hash=$ph, disabled=$di, stamp=$st, added_by=$ab, can_tune=$ct WHERE id=$id";
        Bind(cmd, u);
        cmd.ExecuteNonQuery();
    }

    public static int Delete(SqliteConnection c, string id)
    {
        using var cmd = c.CreateCommand();
        cmd.CommandText = "DELETE FROM users WHERE id = $id";
        cmd.Parameters.AddWithValue("$id", id);
        return cmd.ExecuteNonQuery();
    }

    public static void SaveSettings(SqliteConnection c, AuthSettings s)
    {
        void Put(string k, string? v)
        {
            using var cmd = c.CreateCommand();
            cmd.CommandText = "INSERT INTO settings (key, value) VALUES ($k, $v) ON CONFLICT(key) DO UPDATE SET value = excluded.value";
            cmd.Parameters.AddWithValue("$k", k);
            cmd.Parameters.AddWithValue("$v", (object?)v ?? DBNull.Value);
            cmd.ExecuteNonQuery();
        }
        Put("allow_guests", s.AllowGuests ? "1" : "0");
        Put("public_address", s.PublicAddress);
        Put("google_enabled", s.GoogleEnabled ? "1" : "0");
        Put("google_client_id", s.GoogleClientId);
        Put("google_client_secret", s.GoogleClientSecret);
        Put("allowed_domains", JsonSerializer.Serialize(s.AllowedDomains));
    }

    /// <summary>Marks that something changed. Called in the same transaction as the change.</summary>
    public static void Bump(SqliteConnection c) =>
        Exec(c, "UPDATE meta SET value = CAST(value AS INTEGER) + 1 WHERE key = 'revision'");

    /// <summary>Runs a change as one transaction that is taken up front (so two managers queue instead of failing half way) and bumps the revision.</summary>
    public static T Write<T>(AuthFiles files, Func<SqliteConnection, T> change)
    {
        using var c = OpenWrite(files);
        Exec(c, "BEGIN IMMEDIATE");
        try
        {
            var result = change(c);
            Bump(c);
            Exec(c, "COMMIT");
            return result;
        }
        catch { try { Exec(c, "ROLLBACK"); } catch { /* the original error matters more */ } throw; }
    }

    static void Bind(SqliteCommand cmd, User u)
    {
        cmd.Parameters.AddWithValue("$id", u.Id);
        cmd.Parameters.AddWithValue("$un", u.Username);
        cmd.Parameters.AddWithValue("$dn", u.DisplayName);
        cmd.Parameters.AddWithValue("$em", (object?)u.Email ?? DBNull.Value);
        cmd.Parameters.AddWithValue("$ro", u.Role);
        cmd.Parameters.AddWithValue("$ph", (object?)u.PasswordHash ?? DBNull.Value);
        cmd.Parameters.AddWithValue("$di", u.Disabled ? 1 : 0);
        cmd.Parameters.AddWithValue("$st", u.Stamp);
        cmd.Parameters.AddWithValue("$cr", u.CreatedUtc.ToString("o", CultureInfo.InvariantCulture));
        cmd.Parameters.AddWithValue("$ab", (object?)u.AddedBy ?? DBNull.Value);
        cmd.Parameters.AddWithValue("$ct", u.CanTune ? 1 : 0);
    }

    /// <summary>Upgrades an older database in place: adds a column an earlier version did not have.</summary>
    static void AddColumnIfMissing(SqliteConnection c, string table, string column, string definition)
    {
        using (var cmd = c.CreateCommand())
        {
            cmd.CommandText = $"SELECT count(*) FROM pragma_table_info('{table}') WHERE name = '{column}'";
            if (Convert.ToInt32(cmd.ExecuteScalar()) > 0) return;
        }
        Exec(c, $"ALTER TABLE {table} ADD COLUMN {column} {definition}");
    }

    static void Exec(SqliteConnection c, string sql)
    {
        using var cmd = c.CreateCommand();
        cmd.CommandText = sql;
        cmd.ExecuteNonQuery();
    }

    /// <summary>The first version kept people in users.json and settings.json. If those are there and the database is empty, bring them in once and set them aside.</summary>
    static void ImportLegacy(SqliteConnection c, AuthFiles files)
    {
        if (!File.Exists(files.LegacyUsers) && !File.Exists(files.LegacySettings)) return;
        using (var cmd = c.CreateCommand()) { cmd.CommandText = "SELECT count(*) FROM users"; if (Convert.ToInt32(cmd.ExecuteScalar()) > 0) return; }
        Exec(c, "BEGIN IMMEDIATE");
        try
        {
            foreach (var u in files.Load<List<User>>(files.LegacyUsers) ?? []) Insert(c, u);
            if (files.Load<AuthSettings>(files.LegacySettings) is { } s) SaveSettings(c, s);
            Bump(c);
            Exec(c, "COMMIT");
        }
        catch { try { Exec(c, "ROLLBACK"); } catch { } throw; }
        foreach (var f in new[] { files.LegacyUsers, files.LegacySettings })
            if (File.Exists(f)) File.Move(f, f + ".imported", overwrite: true);
    }
}

namespace Radiance.Tray;

/// <summary>
/// The People and Sign-in tabs of Radiance's settings. Only here, at the computer that runs Radiance, can someone decide who may
/// sign in, so these are not in the web page on Windows. Each change is saved at once, through the running server.
/// </summary>
static class PeopleTabs
{
    public static TabPage[] Build(PeopleClient? api)
    {
        var people = new TabPage("People"); var sign = new TabPage("Sign-in");
        if (api is null)
        {
            var off = "Radiance is not running, so people cannot be changed right now. Start it from the tray menu, then open Settings again.";
            people.Controls.Add(Ui.Text(off, 16, 16, 480, 60)); sign.Controls.Add(Ui.Text(off, 16, 16, 480, 60));
            return [people, sign];
        }
        BuildPeople(people, api); BuildSignIn(sign, api);
        return [people, sign];
    }

    static void Fail(IWin32Window owner, Exception e) => MessageBox.Show(owner, e.Message, "Radiance", MessageBoxButtons.OK, MessageBoxIcon.Warning);

    // ── People ────────────────────────────────────────────────────────────────

    static void BuildPeople(TabPage page, PeopleClient api)
    {
        var note = Ui.Text("Someone at this computer needs no password. These people sign in from other devices. Owners can tune the radio and manage people; viewers listen and watch.", 16, 10, 480, 44);
        note.ForeColor = SystemColors.GrayText;
        var list = new ListView { Left = 16, Top = 58, Width = 480, Height = 230, View = View.Details, FullRowSelect = true, MultiSelect = false, HideSelection = false };
        list.Columns.Add("Name", 120); list.Columns.Add("Role", 60); list.Columns.Add("Sign in with", 120); list.Columns.Add("Last seen", 160);
        var add = new Button { Text = "Add…", Left = 16, Top = 298, Width = 80 };
        var edit = new Button { Text = "Edit…", Left = 102, Top = 298, Width = 80, Enabled = false };
        var remove = new Button { Text = "Remove", Left = 188, Top = 298, Width = 80, Enabled = false };
        var status = Ui.Text("", 16, 334, 480, 36); status.ForeColor = SystemColors.GrayText;
        var shown = new List<PeopleClient.Person>();

        async Task Reload()
        {
            try
            {
                shown = await api.PeopleAsync();
                list.Items.Clear();
                foreach (var p in shown)
                    list.Items.Add(new ListViewItem([
                        p.Username + (p.Disabled ? " (off)" : ""), p.Role,
                        string.Join(" and ", new[] { p.HasPassword ? "password" : null, p.Email is { Length: > 0 } ? "Google" : null }.Where(x => x is not null)),
                        p.LastLoginUtc is { } t ? t.ToLocalTime().ToString("g") : "never"]));
                status.Text = shown.Count == 0 ? "Nobody has been added yet." : "";
            }
            catch (Exception e) { status.Text = "Could not load people: " + e.Message; }
        }

        PeopleClient.Person? Selected() => list.SelectedIndices.Count == 1 ? shown[list.SelectedIndices[0]] : null;
        list.SelectedIndexChanged += (_, _) => edit.Enabled = remove.Enabled = Selected() is not null;
        page.HandleCreated += async (_, _) => await Reload();

        add.Click += async (_, _) =>
        {
            using var f = new PersonForm(null, api);
            if (f.ShowDialog(page) == DialogResult.OK) await Reload();
        };
        edit.Click += async (_, _) =>
        {
            if (Selected() is not { } p) return;
            using var f = new PersonForm(p, api);
            if (f.ShowDialog(page) == DialogResult.OK) await Reload();
        };
        list.DoubleClick += (_, _) => edit.PerformClick();
        remove.Click += async (_, _) =>
        {
            if (Selected() is not { } p) return;
            if (MessageBox.Show(page, $"Remove {p.Username}? They will be signed out and can no longer sign in.", "Remove person", MessageBoxButtons.OKCancel, MessageBoxIcon.Question) != DialogResult.OK) return;
            try { await api.DeleteAsync(p.Id); await Reload(); } catch (Exception e) { Fail(page, e); }
        };
        page.Controls.AddRange([note, list, add, edit, remove, status]);
    }

    // ── Sign-in options ───────────────────────────────────────────────────────

    static void BuildSignIn(TabPage page, PeopleClient api)
    {
        var guests = new CheckBox { Text = "Let anyone who can reach Radiance listen and watch, without signing in", Left = 16, Top = 10, Width = 490 };
        var guestsNote = Ui.Text("Guests are viewers: they cannot tune the radio. Only for a private address (home network, Tailscale).", 36, 32, 460, 34); guestsNote.ForeColor = SystemColors.GrayText;
        var remote = new CheckBox { Text = "Let owners manage people from the web page on other devices", Left = 16, Top = 70, Width = 480 };
        var remoteNote = Ui.Text("Leave this off to keep every change here, at this computer.", 36, 92, 460, 20); remoteNote.ForeColor = SystemColors.GrayText;
        var google = new CheckBox { Text = "Let people sign in with Google", Left = 16, Top = 120, Width = 480 };
        var gNote = Ui.Text("Needs a free Google client and an https address (Tailscale or a tunnel). Redirect address for Google: your https address followed by /signin-google — steps are in docs/guides/google-sign-in.md.", 36, 142, 460, 48);
        gNote.ForeColor = SystemColors.GrayText;
        var id = new TextBox { Left = 136, Top = 194, Width = 360, PlaceholderText = "ends in .apps.googleusercontent.com" };
        var secret = new TextBox { Left = 136, Top = 224, Width = 360, UseSystemPasswordChar = true };
        var domains = new TextBox { Left = 136, Top = 254, Width = 360, PlaceholderText = "example.com, other.org (optional)" };
        var save = new Button { Text = "Save", Left = 136, Top = 290, Width = 80 };
        var status = Ui.Text("", 226, 294, 270, 40); status.ForeColor = SystemColors.GrayText;
        var domNote = Ui.Text("People with an address at a listed domain join as viewers. Add individuals on the People tab with their Google address.", 16, 326, 480, 40);
        domNote.ForeColor = SystemColors.GrayText;

        page.HandleCreated += async (_, _) =>
        {
            try
            {
                var s = await api.SignInAsync();
                remote.Checked = s.RemoteAdmin; guests.Checked = s.AllowGuests; google.Checked = s.GoogleEnabled; id.Text = s.GoogleClientId;
                secret.PlaceholderText = s.GoogleHasSecret ? "saved (type to replace)" : "";
                domains.Text = string.Join(", ", s.AllowedDomains);
            }
            catch (Exception e) { status.Text = "Could not load: " + e.Message; }
        };
        save.Click += async (_, _) =>
        {
            try
            {
                await api.SaveSignInAsync(remote.Checked, guests.Checked, google.Checked, id.Text, secret.Text.Length > 0 ? secret.Text : null,
                    domains.Text.Split([',', ' ', ';'], StringSplitOptions.RemoveEmptyEntries));
                secret.Clear(); status.Text = "Saved.";
                var s = await api.SignInAsync(); secret.PlaceholderText = s.GoogleHasSecret ? "saved (type to replace)" : "";
            }
            catch (Exception e) { status.Text = ""; Fail(page, e); }
        };
        page.Controls.AddRange([guests, guestsNote, remote, remoteNote, google, gNote, Ui.Text("Client ID", 16, 198, 110, 22), id, Ui.Text("Client secret", 16, 228, 110, 22), secret,
            Ui.Text("Allowed domains", 16, 258, 116, 22), domains, save, status, domNote]);
    }
}

/// <summary>Adds someone, or edits them. Leaving the password empty keeps it; a Google address lets them sign in with Google.</summary>
sealed class PersonForm : Form
{
    public PersonForm(PeopleClient.Person? p, PeopleClient api)
    {
        Font = Ui.Font; Text = p is null ? "Add a person" : "Edit " + p.Username; ClientSize = new Size(420, 290); StartPosition = FormStartPosition.CenterParent;
        FormBorderStyle = FormBorderStyle.FixedDialog; MaximizeBox = false; MinimizeBox = false; ShowInTaskbar = false; Icon = Program.AppIcon;
        var name = new TextBox { Left = 130, Top = 16, Width = 270, Text = p?.Username ?? "", ReadOnly = p is not null };
        var email = new TextBox { Left = 130, Top = 52, Width = 270, Text = p?.Email ?? "", PlaceholderText = "their Google address (optional)" };
        var role = new ComboBox { Left = 130, Top = 88, Width = 270, DropDownStyle = ComboBoxStyle.DropDownList };
        role.Items.AddRange(["viewer", "owner"]); role.SelectedItem = p?.Role ?? "viewer";
        var pass = new TextBox { Left = 130, Top = 124, Width = 270, UseSystemPasswordChar = true, PlaceholderText = p is null ? "at least 8 characters" : "leave empty to keep" };
        var off = new CheckBox { Text = "Disabled (cannot sign in)", Left = 130, Top = 160, Width = 270, Checked = p?.Disabled ?? false, Visible = p is not null };
        var hint = Ui.Text("Give them a password, a Google address, or both.", 16, 192, 390, 24); hint.ForeColor = SystemColors.GrayText;
        var ok = new Button { Text = p is null ? "Add" : "Save", Left = 240, Top = 248, Width = 80 };
        var cancel = new Button { Text = "Cancel", Left = 326, Top = 248, Width = 80, DialogResult = DialogResult.Cancel };
        ok.Click += async (_, _) =>
        {
            try
            {
                var pw = pass.Text.Length > 0 ? pass.Text : null;
                if (p is null) await api.AddAsync(name.Text.Trim(), null, email.Text.Trim(), (string)role.SelectedItem!, pw);
                else await api.EditAsync(p.Id, null, email.Text.Trim(), (string)role.SelectedItem!, pw, off.Checked);
                DialogResult = DialogResult.OK;
            }
            catch (Exception e) { MessageBox.Show(this, e.Message, "Radiance", MessageBoxButtons.OK, MessageBoxIcon.Warning); }
        };
        Controls.AddRange([Ui.Text("Name", 16, 20, 110, 22), name, Ui.Text("Google address", 16, 56, 110, 22), email, Ui.Text("Role", 16, 92, 110, 22), role,
            Ui.Text("Password", 16, 128, 110, 22), pass, off, hint, ok, cancel]);
        AcceptButton = ok; CancelButton = cancel;
    }
}

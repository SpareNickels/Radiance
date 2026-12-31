# Reaching Radiance from another device

Radiance only answers on the computer that runs it. To use it from your phone, a laptop, or a friend's device, you need a way to
reach that computer, and an **https** address for it (Google sign-in and the browser's secure features need https). Radiance does not do
this itself and does not open anything on your router. It works with two free tools that run beside it:

| | **Tailscale** | **Cloudflare Tunnel** |
|---|---|---|
| What it is | A private network between your own devices | A public https address that points at your computer |
| Who can reach it | Only devices signed in to your Tailscale account, or a device you share it with | Anyone with the link (then Radiance's sign-in) |
| On the devices that connect | **Needs the Tailscale app** on every device (it runs as a VPN profile) | **Nothing**: a link in any browser |
| On this computer | The Tailscale app | The `cloudflared` program |
| You need | A free Tailscale account | A free Cloudflare account and **a domain** on Cloudflare (about ten dollars a year) |
| Address | `https://your-pc.your-tailnet.ts.net`, stays the same | `https://radiance.yourdomain.com`, stays the same |
| Friends | They install Tailscale and you share the computer to them (or use Funnel, below) | Send them the link |
| Reachable by scanners and bots | No (not on the public internet) | Yes, so the sign-in is your protection |
| Traffic goes through | Straight between your devices (a relay is used if needed) | Cloudflare's servers, which end the https connection |
| Setup effort | Low | Medium (domain and tunnel) |

**Which one to use?**
- Only you (and a few people you trust) on your own devices: **Tailscale**. It is private, there is nothing public to attack, and it takes minutes.
- You want to send people a link, or you do not want to install anything on their devices: **Cloudflare Tunnel**.
- Both work at once. Many people use Tailscale for themselves and a Cloudflare address for everyone else.

Either way, everyone away from the computer must **sign in** (see [Signing in](../architecture.md#signing-in)); you at the computer
never do. A tunnel makes the address reachable, so add people in **Settings, People & sign-in** first. Do not open Radiance's port on your
router to the internet yourself.

Radiance's port is **4747** unless you changed it in Settings, General. Use your port wherever this guide says 4747.

---

## Option 1: Tailscale

### On the computer that runs Radiance
1. Install Tailscale from [tailscale.com/download](https://tailscale.com/download) and sign in. Pick the sign-in method you will use everywhere (a Google or Microsoft account is fine).
2. Open the Tailscale admin console, go to the **DNS** page, and turn on **MagicDNS** and **HTTPS certificates**. Tailscale gives your computer a name like
   `your-pc.your-tailnet.ts.net`.
3. In a terminal on this computer run:

   ```powershell
   tailscale serve --bg 4747
   ```

   It prints the address, `https://your-pc.your-tailnet.ts.net`. This is private to your tailnet. To turn it off later, run `tailscale serve reset`.

### On each device you want to use
1. Install the Tailscale app (Windows, Mac, Linux, iPhone, Android) and sign in to **the same account**. Leave it connected.
2. Open the address from step 3 in a browser and sign in to Radiance.

Tailscale only carries traffic meant for your own devices. The rest of the device's internet goes the normal way unless you turn on an "exit node" yourself.

### For a friend
- **Share the computer with them:** in the admin console open **Machines**, find this computer, choose **Share**, and send the link. Your friend installs Tailscale,
  makes their own free account, and accepts. They can reach only this computer. Then add them in Radiance.
- **Or make it public with Funnel** (no app for them): `tailscale funnel --bg 4747`. It needs HTTPS enabled and the funnel permission in your Tailscale
  access controls (the command will tell you what to approve). It is then as public as a Cloudflare Tunnel, so the Radiance sign-in is your only protection.
  Turn it off with `tailscale funnel reset`.

Tailscale changes its screens and commands from time to time; its [serve](https://tailscale.com/docs/reference/tailscale-cli/serve) and
[sharing](https://tailscale.com/docs/features/sharing) pages are the source of truth.

---

## Option 2: Cloudflare Tunnel

`cloudflared` makes an outbound connection to Cloudflare, so nothing is opened on your router.

### Once
1. Make a free [Cloudflare](https://dash.cloudflare.com) account and add a domain to it (buy one there or point an existing one's DNS at Cloudflare).
2. In the dashboard open **Zero Trust**, then **Networks**, then **Tunnels**, and create a tunnel. Cloudflare shows an install command for **this** computer;
   run it. It installs `cloudflared` as a Windows service that starts with Windows. If you already run a tunnel on this computer, open that one instead.
3. Add a **public hostname** to the tunnel:
   - **Subdomain and domain:** for example `radiance` on `yourdomain.com`.
   - **Service type:** HTTP.
   - **URL:** `localhost:4747`.
4. Open `https://radiance.yourdomain.com` from any device and sign in to Radiance.

Then tell Radiance the address: right-click its tray icon, choose **Settings**, and put it in **Public address** on the
**General** tab. Shared links will use it.

If you change Radiance's port, change the URL in the public hostname to match. Cloudflare moves its menus around; look for **Tunnels** and **Public hostname**.

### Good to know
- Your session passes through Cloudflare's servers. That is fine for most people but worth knowing.
- Cloudflare can put its own login (Cloudflare Access) in front of the address, so people pass that before Radiance's sign-in. It is optional and set up in Cloudflare.
- Cloudflare's terms limit serving video and large files through its CDN on free plans. Whether that covers Tunnel traffic carrying Radiance's audio is not confirmed,
  so read Cloudflare's current terms before sharing the address widely.
- Cloudflare's "quick tunnels" (a random address with no account) are not supported: they have no stable address, so they cannot do Google sign-in,
  and Cloudflare says they do not work when a `config.yaml` exists in the `.cloudflared` folder.

---

## After either one

- **Google sign-in** needs the https address from above: follow [Sign in with Google](google-sign-in.md) and use it as your address.
- **How Radiance treats these connections.** Both tools connect from the same computer, so Radiance does not accept "it came from this computer" at face value. A
  request counts as local only if it names a local address and carries no proxy headers; anything through a tunnel has them, so it must sign in. The session
  cookie is marked `Secure` when the request arrived over https.

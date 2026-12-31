# Sign in with Google

Radiance can let people sign in with a Google account instead of a password. You set it up once, in
the Radiance tray icon, under **Settings > People & sign-in** on Windows (on a machine with no tray, use `Radiance.Server users google set <client id>` and `google on`; see below). Passwords keep working, and
you can turn Google off again at any time.

## Before you start

- **Google only accepts https addresses** (and `localhost`). A plain home-network address such as `http://192.168.1.20:4747`
  cannot be used. Reach Radiance through Tailscale (`tailscale serve`) or a Cloudflare Tunnel and use that https name.
- You do this **at the computer running Radiance**. People and sign-in options cannot be changed over the network.
- It is free and takes about five minutes. Nothing about your people goes to the Radiance project: they sign in with Google straight
  to your own Radiance, using a client you own.

## Steps

1. **Pick the address people will use**, for example `https://radiance.my-tailnet.ts.net`. Your redirect address is that
   with `/signin-google` on the end. If you use more than one address, register each one: Google sends
   people back to the address they started from.
2. Open [Google Cloud, Auth platform](https://console.cloud.google.com/auth/overview) and create a project (any name).
   - **Branding:** name it "Radiance" and give your email.
   - **Audience:** choose **External**, or **Internal** if everyone is in your Google Workspace. Press **Publish app**. Sign-in
     only asks for email and name, so Google needs no review.
3. In **Clients**, create a client of type **Web application**. Under **Authorized redirect URIs** add your redirect address.
4. Copy the **Client ID** and **Client secret** into Radiance, tick **Show "Sign in with Google"**, and Save.

## Who may sign in

- **Named people.** On the **People** tab, add someone with their Google address (a password is optional). They sign in with
  Google and get the role you chose.
- **A whole domain.** In the Google settings, list a domain you control (a club or company). Anyone with a verified
  address there joins as a **listener** the first time and is listed under "Joined through a Google domain" in People. To keep one of them out, add them as a person and disable them.
  Public services such as gmail.com are refused, since anyone could sign in.
- **Everyone else** is turned back with a message. A Google account that is not on the list gets nothing.

## Turning it off

Untick **Show "Sign in with Google"**. The button goes away at once, the client details are kept in case you turn it
back on, and Google-only people simply cannot sign in until you do (give them a password to keep them in).

## Where it is kept

The client ID and the sealed client secret are in `<data>\server\auth\auth.db`; the secret is encrypted with a key
kept beside it, so copying that file to another computer does not carry the secret over.

## Without the tray (Linux, Docker)

Everything above can be done from a terminal, in the folder the server runs from (or with `--data <folder>`). The running
server notices within a couple of seconds.

```powershell
Radiance.Server users google set <client id>     # asks for the secret
Radiance.Server users domains club.example
Radiance.Server users google on
Radiance.Server users address https://radio.example.com
Radiance.Server users add pat --email pat@club.example --role listener
Radiance.Server users list
```

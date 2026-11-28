# SK.Murthy Money Tracker — VPS deployment package

A complete, self-contained project you can drop on any Linux VPS (or a local
drive) and serve as a website. No database, no build step, no Node on the
server, no external CDN, no API keys.

```
skmurthy-money/
├── README.md                        this guide
├── public/
│   └── index.html                   THE APP (125 KB, everything inside it)
├── Sample-SK.Murthy-Money-Export.xlsx   what a downloaded Excel looks like
├── server/
│   ├── nginx/skmurthy-money.conf    recommended: plain nginx site
│   ├── caddy/Caddyfile              easiest: automatic HTTPS
│   ├── apache/skmurthy-money.conf   if Apache is already installed
│   └── docker/                      if you run containers
│       ├── docker-compose.yml
│       ├── Dockerfile
│       └── nginx.conf               config used inside the container
├── scripts/
│   ├── deploy.sh                    one-shot installer (files + nginx + firewall)
│   ├── update-app.sh                swap in a new version, keep backups, roll back
│   └── quick-serve.sh               run it from the local drive, no web server
└── systemd/skmurthy-money.service   keep-alive unit for the quick-serve fallback
```

---

## 0. Know these three facts first

1. **Only `public/index.html` matters.** Everything else is a web-server config
   convenience. You can even email that one file to yourself and double-click it.
2. **Your money entries never touch the VPS.** They are saved in each device's
   browser (localStorage). The server only delivers the HTML file. So:
   - a new URL / new port / http→https = the app opens looking empty
     (your entries are still on the old address — restore a backup),
   - redeploying or updating the app cannot delete your ledger.
3. **Change the default login.** It ships as `admin / admin123`. The in-app
   login is a privacy lock, not server authentication — anyone who knows the URL
   sees the login screen. Do this the moment it is live:
   Settings → Account → change password (and Register your own user).

---

## 1. Get the files onto the VPS

From your computer (macOS / Linux / Windows PowerShell):

```bash
scp skmurthy-money-vps.zip user@YOUR-VPS-IP:~/
ssh user@YOUR-VPS-IP
cd ~ && unzip skmurthy-money-vps.zip && cd skmurthy-money
```

Or with any SFTP app (Termux on Android, or WinSCP on Windows): upload the whole
`skmurthy-money/` folder to `/home/youruser/`.

Already have the files another way? You only need `public/index.html`; put it in
a folder and point a web server at it.

---

## 2. Route A — 30-second test straight from the local drive

No install, no root, no config. Verifies the app runs before you wire up nginx.

```bash
bash scripts/quick-serve.sh                 # http://YOUR-VPS-IP:8080
```

Open that URL, log in with `admin / admin123`, add one entry. `Ctrl+C` to stop.
If this works, the app is fine and any later problem is a web-server/firewall issue.

---

## 3. Route B — nginx (recommended for a real deployment)

### One command

```bash
sudo bash scripts/deploy.sh                 # no domain: http://YOUR-VPS-IP/
sudo bash scripts/deploy.sh money.example.com
sudo bash scripts/deploy.sh --port 8080     # keep port 80 for something else
```

`deploy.sh` copies the app to `/var/www/skmurthy-money/public`, writes the site
config (backing up any old one), runs `nginx -t`, reloads nginx, opens the
firewall, and prints your URL.

### Or do it by hand (Debian / Ubuntu)

```bash
sudo mkdir -p /var/www/skmurthy-money/public
sudo install -m 644 public/index.html /var/www/skmurthy-money/public/index.html
sudo cp server/nginx/skmurthy-money.conf /etc/nginx/sites-available/skmurthy-money.conf
sudo ln -s /etc/nginx/sites-available/skmurthy-money.conf /etc/nginx/sites-enabled/
sudo rm -f /etc/nginx/sites-enabled/default           # it also wants port 80
sudo nginx -t && sudo systemctl reload nginx
```

RHEL / Alma / Fedora: copy the same file to `/etc/nginx/conf.d/skmurthy-money.conf`,
and if SELinux is enforcing, allow nginx to read the path:

```bash
sudo chcon -R -t httpd_sys_content_t /var/www/skmurthy-money
```

### Firewall / cloud security group

```bash
sudo ufw allow 80/tcp && sudo ufw allow 443/tcp        # Ubuntu
sudo firewall-cmd --permanent --add-service=http --add-service=https && sudo firewall-cmd --reload
```

Hetzner / DigitalOcean / AWS / GCP / Oracle also filter ports in their own
console — open TCP 80 and 443 there too, or nothing will load.

---

## 4. Route C — Caddy (automatic HTTPS, fewest commands)

```bash
sudo apt-get install -y caddy                     # see header of server/caddy/Caddyfile
sudo install -d -m 755 /var/www/skmurthy-money/public
sudo install -m 644 public/index.html /var/www/skmurthy-money/public/index.html
sudo cp server/caddy/Caddyfile /etc/caddy/Caddyfile
sudo nano /etc/caddy/Caddyfile                    # put your domain on line 1: money.example.com {
sudo systemctl restart caddy
```

Caddy asks Let's Encrypt for a certificate and renews it forever. Requires your
domain's A record to point at the VPS, and ports 80/443 free.

---

## 5. Route D — Docker (one command, updates by copy)

```bash
cd server/docker
docker compose up -d                              # http://YOUR-VPS-IP/
HOST_PORT=8080 docker compose up -d               # or on 8080
docker compose logs --tail 20
```

The container mounts `public/` read-only, so publishing a new version is:

```bash
cp /path/to/new/index.html ../public/index.html   # no rebuild, no restart
```

Prefer a baked image? `docker build -f server/docker/Dockerfile -t skmurthy-money:1.0 .`
from the package root, then run it with `-p 80:80`.

---

## 6. Route E — Apache (if it is already your web server)

```bash
sudo a2enmod headers deflate rewrite
sudo mkdir -p /var/www/skmurthy-money/public
sudo install -m 644 public/index.html /var/www/skmurthy-money/public/index.html
sudo cp server/apache/skmurthy-money.conf /etc/apache2/sites-available/
sudo a2ensite skmurthy-money && sudo a2dissite 000-default
sudo apachectl configtest && sudo systemctl reload apache2
```

---

## 7. HTTPS on nginx (when you have a domain)

```bash
sudo apt-get install -y certbot python3-certbot-nginx
sudo certbot --nginx -d money.example.com
sudo certbot renew --dry-run
```

Do it **before** you start saving entries: switching `http://` → `https://`
changes the origin, and the browser treats that as a different app with empty
data. If you already saved data on http, take Settings → Download backup,
switch to https, then Settings → Restore a backup.

---

## 8. Locking it down (pick one, it is your money)

**a) HTTP Basic Auth in front of everything** — a real server-side gate:

```bash
sudo apt-get install -y apache2-utils
sudo htpasswd -c /etc/nginx/skmurthy.passwd skmurthy     # type your own password
```

add inside the `server { }` block of `/etc/nginx/sites-available/skmurthy-money.conf`:

```nginx
    location / {
        auth_basic           "SK.Murthy Money Tracker";
        auth_basic_user_file /etc/nginx/skmurthy.passwd;
        try_files $uri $uri/ /index.html;
        autoindex off;
        add_header Cache-Control "no-cache, must-revalidate" always;
    }
```

then `sudo nginx -t && sudo systemctl reload nginx`.
(The extra prompt does not affect stored entries — the origin is unchanged.)

**b) Only your IP** — for a home line, inside the `server` block:

```nginx
    allow 203.0.113.45;   # your home/office IP
    deny  all;
```

**c) Keep the URL unguessable** — serve it on a high port with a path you never
share. Weaker than a) and b), but better than nothing.

**d) Always**: change the in-app password, and never reuse it elsewhere.

---

## 9. Updating the app later

```bash
bash scripts/update-app.sh /path/to/new/index.html    # validates size + title, keeps a .bak copy
bash scripts/update-app.sh --list                     # saved copies
bash scripts/update-app.sh --rollback                 # undo the last update
```

For Docker route: copy the file into `public/` (Section 5).
For hand-made nginx setups: `sudo install -m 644 new-index.html /var/www/skmurthy-money/public/index.html`.
Hard-reload once on each device.

Put it on a schedule if you like (pull from your own storage every night):

```cron
0 3 * * * root /usr/bin/rsync -a /backup/skmurthy/index.html /var/www/skmurthy-money/public/index.html
```

---

## 10. Making the data survive 365+ days

The VPS guarantees the **app** is reachable; the **entries** live on the device,
so:

1. **Add to Home Screen** on the phone (Safari → Share → Add to Home Screen;
   Chrome → ⋮ → Add to Home screen). Installed apps are outside Safari's
   7-day storage purge and get their own icon.
2. Use it at least once a week from that icon — interaction resets the timer.
3. Tap the **monthly backup card** the app shows on Home
   (or Settings → Download backup). Keep the `.json` in Google Drive / email.
   Settings → Restore a backup merges entries back by ID, no duplicates.

The app already requests persistent browser storage and tells you in Settings →
"Storage on this phone" whether it was granted.

---

## 11. Verification checklist

```bash
curl -I http://127.0.0.1/                     # 200, no "Server:" leak needed
curl -s http://127.0.0.1/ | grep -c "SK.Murthy Money Tracker"      # >= 1
curl -s http://127.0.0.1/ | grep -Eo 'src="http|href="http' | head  # empty = fully offline
curl -s -o /dev/null -w "%{size_download} bytes\n" http://127.0.0.1/  # ~125526 (or ~25 KB with gzip)
```

Then on the phone: open URL → login → add an entry → Reports → **Download Excel**
→ open the file in Excel (Difference must read 0) → close the browser, reopen,
entry still there.

---

## 12. Troubleshooting

| Symptom | Fix |
|---|---|
| Page never loads | Provider security group / `ufw` not open for that port; test `curl` from the VPS itself first |
| 403 Forbidden | `chmod -R a+rX /var/www/skmurthy-money` and SELinux context (Route B) |
| 404 on `/` | `root` in the config does not point at the folder holding `index.html` |
| nginx "conflicting server name" | the stock `/etc/nginx/sites-enabled/default` is still enabled |
| Blank page | the file was truncated on upload — compare byte counts with `wc -c` |
| "Not secure" warning | no certificate yet: Section 7 (or use the Docker/Caddy route) |
| Biometric login does nothing | Face ID / fingerprint needs HTTPS; on plain http it silently falls back to password |
| Entries missing after moving host/port/http→https | expected: they live on the old origin — restore your backup |
| Excel totals look wrong | opening balance in Settings must match your real starting cash |

---

## 13. Remove it cleanly

```bash
sudo rm -f /etc/nginx/sites-enabled/skmurthy-money.conf /etc/nginx/sites-available/skmurthy-money.conf
sudo systemctl reload nginx
sudo rm -rf /var/www/skmurthy-money
```

Nothing is stored server-side, so this leaves no data behind on the VPS. Your
entries remain on the devices (and in your backup files) — export a backup first
if you plan to keep using the app elsewhere.

# Public HTTPS deployment on the CS 562 Jetstream VM

This directory records the Caddy and systemd configuration for the study.

Public URL: https://149.165.147.109.sslip.io

Caddy listens on ports 80/443, redirects HTTP to HTTPS, renews the certificate,
and proxies the frontend and API to Python at `127.0.0.1:3001`. The hostname is
provided by sslip.io and depends on this VM keeping its public IP. Python runs
as `exouser` through `clarity-study.service`; closing SSH does not stop the app.
Both services are enabled at boot. There is no need for ngrok or SSH forwarding.

The live copies are `/etc/caddy/Caddyfile` and
`/etc/systemd/system/clarity-study.service`. The original package Caddyfile is
backed up as `/etc/caddy/Caddyfile.pre-clarity`.

## Manage the app on the VM

```sh
sudo systemctl status clarity-study caddy
sudo systemctl restart clarity-study
sudo journalctl -u clarity-study -n 50 --no-pager
sudo journalctl -u caddy -n 50 --no-pager
```

After changing Python code or `.env`, restart `clarity-study`. Frontend changes
require rebuilding `dist/` before they are visible. The current build is already
installed. Do not run a second backend on port 3001 while this service is active.
SQLite submissions remain in `data/study.sqlite`; preserve the data directory.

## Apply configuration changes

```sh
sudo install -m 0644 deployment/Caddyfile /etc/caddy/Caddyfile
sudo caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile
sudo systemctl reload caddy
sudo install -m 0644 deployment/clarity-study.service /etc/systemd/system/clarity-study.service
sudo systemctl daemon-reload
sudo systemctl restart clarity-study
```

To stop public access while retaining data, run `sudo systemctl stop caddy`.
Use `sudo systemctl stop clarity-study` to stop the application as well. These
commands do not remove saved results. Public visitors can submit client-supplied
study data; the app's existing request caps do not authenticate participants.

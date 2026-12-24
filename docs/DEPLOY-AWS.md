# Running Twiggy on one AWS server

[twiggygenie.duckdns.org](https://twiggygenie.duckdns.org) was deployed on 25 December 2026 with the Install, Settings and Start sections below. The Update and Back up commands have been tested on a separate Linux machine, not on this server. One EC2 instance runs two containers. Caddy obtains the HTTPS certificate and forwards requests to the app on loopback. SQLite lives in the `twiggy-data` Docker volume on the instance disk. [OPERATIONS.md](OPERATIONS.md) explains the limits, recovery and health checks behind these settings.

## Server

- Ubuntu Server 24.04 LTS, 64-bit x86, `t3.small`, 16 GB gp3 disk, in Mumbai (`ap-south-1`).
- Inbound TCP 80 and 443 from anywhere. Restrict SSH to the EC2 Instance Connect prefix list, `com.amazonaws.ap-south-1.ec2-instance-connect`. Keep 7860 closed.
- An Elastic IP, so the address survives a stop and start.
- A host name that points to that IP. This deployment uses a free DuckDNS name. End it with a letter or number, not a hyphen. Caddy cannot obtain a certificate before the name resolves.

## Install

The build downloads the dataset and checks its checksum. Run `db:init` once, for a new installation only. It refuses to overwrite an existing database.

```sh
sudo apt-get update && sudo apt-get install -y docker.io git
git clone https://github.com/GHOSTRIDER74/twiggy-genie.git
cd twiggy-genie
sudo docker build -t twiggy-genie .
sudo docker volume create twiggy-data
sudo docker run --rm -v twiggy-data:/app/data twiggy-genie npm run db:init
```

Use the named volume. It takes the ownership set in the image, so the app's non-root user can write to it. A root-owned host folder mounted in its place fails with `EACCES`.

## Settings

Caddy reaches the app through Docker's default bridge. The app must trust that one address, or every visitor shares a single rate limit. This command reads the address, asks for the two model keys without showing them, and writes a private `~/twiggy.env` outside the repository. Replace the host name first. Enter the keys only at the prompts, never in the command itself. The braces make the terminal read the whole block before it asks.

```sh
SITE=YOUR-NAME.duckdns.org
{
read -rsp "Gemini key: " G; echo; read -rsp "Groq key: " Q; echo
GW=$(sudo docker network inspect bridge --format '{{(index .IPAM.Config 0).Gateway}}')
(umask 077; printf 'PUBLIC_ORIGIN=https://%s\nTRUSTED_PROXIES=%s\nGENIE_MODE=hybrid\nGEMINI_API_KEY=%s\nGROQ_API_KEY=%s\n' "$SITE" "$GW" "$G" "$Q" > ~/twiggy.env)
unset G Q
}
```

Check the settings and the length of each key without printing the keys. A length that is a multiple of the real one means the key was pasted more than once.

```sh
grep -v KEY ~/twiggy.env
awk -F= '/KEY/{print $1, length($2)}' ~/twiggy.env
```

Never commit this file. A Compose or other custom network has a different gateway. Update `TRUSTED_PROXIES` if you move the app to one.

## Start

```sh
sudo docker run -d --name twiggy --stop-timeout 45 --restart unless-stopped \
  -v twiggy-data:/app/data -p 127.0.0.1:7860:7860 \
  --env-file ~/twiggy.env twiggy-genie
curl http://127.0.0.1:7860/ready
```

Wait for `{"ok":true}`, then start Caddy with the same host name.

```sh
SITE=YOUR-NAME.duckdns.org
printf '%s {\n  reverse_proxy 127.0.0.1:7860\n}\n' "$SITE" > ~/Caddyfile
sudo docker run -d --name caddy --network host --restart unless-stopped \
  -v ~/Caddyfile:/etc/caddy/Caddyfile:ro \
  -v caddy-data:/data -v caddy-config:/config caddy:2
```

Open `https://YOUR-NAME.duckdns.org/ready`, then complete the hosted checks in [SUBMISSION.md](SUBMISSION.md). The MCP address is `https://YOUR-NAME.duckdns.org/mcp`.

## Update

Stopping first lets active chats finish. The volume keeps accounts and orders.

```sh
cd ~/twiggy-genie && git pull && sudo docker build -t twiggy-genie .
sudo docker stop twiggy && sudo docker rm twiggy
sudo docker run -d --name twiggy --stop-timeout 45 --restart unless-stopped \
  -v twiggy-data:/app/data -p 127.0.0.1:7860:7860 \
  --env-file ~/twiggy.env twiggy-genie
```

Never run `docker volume rm twiggy-data`. It deletes every account and order.

## Back up

Use a new file name each time, then store the copy off the server.

```sh
sudo docker exec twiggy npm run db:backup -- /app/data/backup-001.sqlite
sudo docker cp twiggy:/app/data/backup-001.sqlite ~/
```

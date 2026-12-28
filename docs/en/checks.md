# Go.Data checks

[Português](../pt-BR/verificacoes.md) · [Installation](installation.md) · [Post-installation](post-installation.md) ·
[Upgrade](upgrade.md)

These commands only read the server, they change nothing.

## Before the installation

```bash
lsb_release -d
grep -m1 -wo avx /proc/cpuinfo
free -h
df -h /opt
```

- Ubuntu 22.04 (pm2 or Docker) or 24.04 (Docker only).
- `avx`. Without that line, MongoDB 7.0 does not run. On a virtual machine, ask for the `host` processor type.
- At least 4 GB of total memory and 20 GB of free disk space.

## After the installation or the upgrade

On pm2, MongoDB must be `active` and the `godata` process must be `online`:

```bash
systemctl is-active mongod
pm2 status
```

On Docker, `mongo` and `godata` must be `healthy`:

```bash
cd /opt/godata
docker compose ps
```

In both cases, Go.Data answers with a line that starts with `{"started":`:

```bash
curl http://127.0.0.1:3000/status
```

In the browser:

- The login screen shows `2.51.0 - build 2026.10.1`.
- A backup created in **System configuration > Backups** ends with the status **Success**.

## Before the upgrade

```bash
lsb_release -d
df -h /opt
```

On pm2, see the MongoDB version and the API folder in use (`exec cwd`). Replace `godata` with the name shown in
`pm2 list`:

```bash
mongod --version
pm2 describe godata | grep cwd
```

On Docker, see the version in use:

```bash
cd /opt/godata
docker compose images
```

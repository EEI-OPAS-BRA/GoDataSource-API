# Go.Data post-installation

[Português](../pt-BR/pos-instalacao.md) · [Installation](installation.md) · [Checks](checks.md) ·
[Upgrade](upgrade.md) · [Backup](backup.md)

Nothing here is mandatory: Go.Data already works after the installation. These are suggestions, and each team can do
it their own way. Just make sure to have a daily backup, kept outside the server.

## 1. pm2

### 1.1. Start with the server

Save the list of processes and create the pm2 service:

```bash
pm2 save
pm2 startup
```

`pm2 startup` shows a command that starts with `sudo`. Copy and run that command.

If Go.Data does not come back after a server restart, recover the saved list:

```bash
pm2 resurrect
```

### 1.2. Everyday commands

- `pm2 status`: shows whether Go.Data is running.
- `pm2 logs godata`: shows the logs (leave with CTRL+C).
- `pm2 restart godata`: restarts it.
- `pm2 stop godata`: stops it.
- `pm2 start godata`: starts it again.

### 1.3. Limit the size of the logs

```bash
pm2 install pm2-logrotate
```

### 1.4. Daily backup

Go.Data comes with a script that saves the database and the `config` folder in `/opt/godata/dumps` and deletes copies
older than 14 days. Try it:

```bash
/opt/godata/atual/deploy/scripts/godata-backup.sh /opt/godata
```

The last line must start with `backup ok`. To schedule it, first see the Node.js folder:

```bash
dirname $(which node)
```

Open the scheduler:

```bash
crontab -e
```

Add these two lines at the end, replacing `/node/folder` with the folder from the previous command:

```text
PATH=/node/folder:/usr/bin:/bin
30 2 * * * /opt/godata/atual/deploy/scripts/godata-backup.sh /opt/godata >> /opt/godata/dumps/backup.log 2>&1
```

The backup runs every day at 2:30. If you prefer, use a systemd timer or the backup tool of your institution.

### 1.5. MongoDB password

After the installation, MongoDB only accepts connections from the server itself, but it does not ask for a password.
We recommend creating one, especially if other people or systems use the same server. Open MongoDB:

```bash
mongosh
```

Inside MongoDB, paste and run **one command at a time**. First, create the administrator (the second command asks for
a password):

```javascript
use admin
```

```javascript
db.createUser({ user: "admin", pwd: passwordPrompt(), roles: ["root"] })
```

Then create the Go.Data user, with another password:

```javascript
use go-data
```

```javascript
db.createUser({ user: "godata", pwd: passwordPrompt(), roles: ["readWrite", "dbAdmin"] })
```

Both `createUser` commands must answer `{ ok: 1 }`. Leave MongoDB:

```javascript
exit
```

Give the password of the `godata` user to Go.Data:

```bash
nano /opt/godata/config/datasources.json
```

```json
{
  "mongoDb": {
    "user": "godata",
    "password": "godata-user-password",
    "authSource": "go-data"
  }
}
```

Turn on authentication in MongoDB:

```bash
sudo nano /etc/mongod.conf
```

Replace the line `#security:` with:

```yaml
security:
  authorization: enabled
```

Restart MongoDB, apply the configuration and restart Go.Data:

```bash
chmod 600 /opt/godata/config/datasources.json
sudo systemctl restart mongod
cd /opt/godata/atual
node deploy/lib/merge-config.js --defaults deploy/defaults --overrides /opt/godata/config --server-dir server
pm2 restart godata
```

## 2. Docker

### 2.1. Start with the server

The containers come back on their own when the server restarts. Just make sure that Docker starts with the server:

```bash
sudo systemctl enable docker
```

### 2.2. Everyday commands

Run these in the `/opt/godata` folder:

- `docker compose ps`: shows whether Go.Data is running.
- `docker compose logs -f godata`: shows the logs (leave with CTRL+C).
- `docker compose restart godata`: restarts it.
- `docker compose stop`: stops it.
- `docker compose up -d`: starts it again.

The data is in `/opt/godata/data`. Do not delete that folder.

### 2.3. Daily backup

Go.Data comes with a script that saves the database, the `config` folder and `.env` in `/opt/godata/dumps` and
deletes copies older than 14 days. Try it:

```bash
/opt/godata/deploy/scripts/godata-backup.sh /opt/godata
```

The last line must start with `backup ok`. Open the scheduler:

```bash
crontab -e
```

Add this line at the end:

```text
30 2 * * * /opt/godata/deploy/scripts/godata-backup.sh /opt/godata >> /opt/godata/dumps/backup.log 2>&1
```

The backup runs every day at 2:30. If you prefer, use a systemd timer or the backup tool of your institution.

## 3. For both

### 3.1. Copy the backups elsewhere

The backups are on the same disk as the database. Copy the `/opt/godata/dumps` folder often to another server or to the
backup tool of your institution. Restrict the access, because it has health data and passwords.

Also copy the attachments sent by the users, which are in `/opt/godata/atual/server/storage` (pm2) or in
`/opt/godata/data/storage` (Docker).

To restore a backup, follow the [backup manual](backup.md).

### 3.2. Backups from the system screen

Go.Data also makes its own backups, in **System configuration > Backups**. On pm2, open **Quick actions > Automatic
backup settings** and change the **Location** to `/opt/godata/backups`, outside the version folder.

**Changed VMs or restored the database of another server? Review that folder.** The path is stored in the database and
still points to the old server. If the folder does not exist on the new one, the automatic backups stop, and the log
shows `Configured backup location: ... is not OK`, with `ENOENT`. On pm2:

1. Create the folder with the user that runs Go.Data: `mkdir -p /opt/godata/backups`.
2. Change the **Location**, as above, and save.
3. In **Quick actions > Create backup**, make a backup and check that the file appeared in the folder.

On Docker, the path is adjusted by itself on every start. In both cases, set up the `crontab` schedule again, because it
does not come with the database.

# Go.Data backup manual

[Português](../pt-BR/backup.md) · [Installation](installation.md) · [Post-installation](post-installation.md) ·
[Upgrade](upgrade.md)

This manual shows the ways to back up and to restore that exist. Choose the one that fits your server. Whoever operates
the installation is responsible for its backups: keep a copy outside the server, with restricted access, and test the
restore from time to time.

> **Warning:** the restore commands in this manual are destructive. They delete the current data of the database, and
> there is no way to undo it without another backup. Check the server, the database and the file before running them.
> The use of the commands in this manual is the responsibility of whoever operates the installation.

## What to keep

| What | On pm2 | On Docker |
| --- | --- | --- |
| Database | MongoDB on the server | `mongo` container |
| Configuration | `/opt/godata/config` | `/opt/godata/config` and `/opt/godata/.env` |
| Attachments | `/opt/godata/atual/server/storage` | `/opt/godata/data/storage` |

On Docker, do not copy the `data/mongo` folder while the system is running: use one of the ways below.

## Ways to back up

### On the system screen

In **System configuration > Backups**, open **Quick actions > Create backup**. In **Automatic backup settings**, set the
frequency, the folder and how many days to keep. The `.zip` file has the data, the system configuration and the
attachments.

### With the Go.Data script

`godata-backup.sh` saves the database and the configuration in the `/opt/godata/dumps` folder. It does not save the
attachments. See how to use it and schedule it in the post-installation, for [pm2](post-installation.md#14-daily-backup)
or for [Docker](post-installation.md#23-daily-backup).

### With mongodump

It is MongoDB's own tool, useful for a one-off copy of the database on pm2:

```bash
mongodump --db go-data --out backup-godata/
```

See the options in the [MongoDB documentation](https://www.mongodb.com/docs/database-tools/mongodump/).

## Ways to restore

A restore replaces the current data with the data of the backup, and whatever was recorded after it is lost. Before
restoring, back up the current state and warn the users. Use a backup of the same Go.Data version.

In the commands, `--drop` deletes the current data before putting in the data of the backup. Without it, the two get
mixed.

### On the screen

In **System configuration > Backups**, click **Restore backup** on the line of the backup you want.

### Script file, on pm2

The script creates a single compressed file, so the command uses `--archive` and `--gzip`. Stop Go.Data and restore,
replacing `FILE` with the name of the file:

```bash
pm2 stop godata
mongorestore --archive=/opt/godata/dumps/FILE.archive.gz --gzip --drop
```

If MongoDB asks for a password, add `--username admin` and `--authenticationDatabase admin`. Then start:

```bash
pm2 start godata
```

### Script file, on Docker

Stop Go.Data and copy the file into the MongoDB container:

```bash
cd /opt/godata
docker compose stop godata
docker compose cp dumps/FILE.archive.gz mongo:/tmp/backup.gz
```

Restore. The command asks for the password in the `MONGO_ROOT_PASSWORD` line of `.env`:

```bash
docker compose exec mongo mongorestore --username root --authenticationDatabase admin --archive=/tmp/backup.gz --gzip --drop
```

Delete the copy and start:

```bash
docker compose exec mongo rm /tmp/backup.gz
docker compose up -d
```

### mongodump folder

On pm2, with Go.Data stopped, from the folder that has the backup:

```bash
mongorestore --db go-data --drop backup-godata/go-data/
```

### Screen backup, on the terminal

For when the screen does not open. Stop Go.Data and replace `FILE` with the name of the `.zip` file.

On pm2, with the backups in `/opt/godata/backups`:

```bash
cd /opt/godata/atual
npm run restore-backup -- --file=/opt/godata/backups/FILE.zip
```

On Docker, with the file in `/opt/godata/data/backups`:

```bash
cd /opt/godata
docker compose run --rm godata npm run restore-backup -- --file=/opt/godata/backups/FILE.zip
```

The end must show `Successfully restored backup`. Then start Go.Data.

## After restoring

Log in and check the cases, the contacts and some attachments. The attachments are not part of the script file nor of
`mongodump`: if needed, copy their folder back.

If the backup came from another server, review the folder of the automatic backups, as in the
[post-installation](post-installation.md#32-backups-from-the-system-screen).

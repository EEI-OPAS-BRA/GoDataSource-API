# Go.Data upgrade manual

[Português](../pt-BR/atualizacao.md) · [Installation](installation.md) · [Checks](checks.md) ·
[Post-installation](post-installation.md) · [Backup](backup.md) · [Release notes](release-notes.md)

## Disclaimer

- This distribution is a fork of WHO's Go.Data. It is not a WHO release and is not endorsed by WHO.
- The software is provided as is, without warranty, under the GPL-3.0 license.
- The backup is mandatory. The upgrade changes the database, and the only way to undo it is to restore the backup.
- Set a maintenance window and warn the users. If you can, test on a copy first.
- Whoever operates the installation is responsible for its data. Adapt the commands to your environment.

## Which case is yours

| What you have today | Follow |
| --- | --- |
| WHO's Go.Data, or any installation that did not follow our manual | [1. Clean installation](#1-clean-installation) |
| Go.Data on pm2, installed with our [installation manual](installation.md) | [2. Version change on pm2](#2-version-change-on-pm2) |
| Go.Data on Docker, installed with our [installation manual](installation.md) | [3. Version change on Docker](#3-version-change-on-docker) |

To find out, run `ls /opt/godata`. With our manual, the folder has `atual` and `versions` (pm2) or `docker-compose.yml`
(Docker). When in doubt, follow the clean installation, which works for everyone.

The clean installation already uses MongoDB 7.0. If you prefer to upgrade your MongoDB, follow the
[official documentation](https://www.mongodb.com/docs/v7.0/release-notes/7.0-upgrade-standalone/).

## Before you start

Read the [release notes](release-notes.md) and always use a stable version, such as `2026.10.1`. Versions with `-rc` in
the name are release candidates, for testing, and must not go to production. In the commands, replace what is between
braces, including the braces, with your values:

- **Process name:** shown in `pm2 list`.
- **Database name:** shown in `database`, in the `server/datasources.json` file of Go.Data. The most common is
  `go-data`.
- **Old folder:** the folder of the Go.Data in use, which has the `server` folder. It is in the `exec cwd` line of the
  `pm2 describe` command, followed by the process name.

## 1. Clean installation

You install the new version from scratch and bring the data of the old one. The new installation can be on a new server
or on the same one.

### 1.1. Stop the old Go.Data and take the backup

From your home folder:

```bash
pm2 stop {old-process-name}
mongodump --db {old-database-name} --out backup-godata-preinstall/
```

If MongoDB asks for a password, add `--username` with the user and `--authenticationDatabase admin`. On Windows,
`mongodump` is part of the
[MongoDB Database Tools](https://www.mongodb.com/docs/database-tools/installation/installation-windows/).

Check that the `backup-godata-preinstall` folder has the database files. Also keep the old Go.Data folder, which has the
configuration and the attachments: the files the users send through the system, such as documents and images, which
stay outside the database, in the `server/storage` folder. If you will use a new server, copy both to your home folder
on it.

### 1.2. Install the new version

Follow the [installation manual](installation.md), with pm2 or Docker, until the new Go.Data opens in the browser.

When configuring, bring from the old `server/config.json` only the values that are yours, such as the address. **Keep
the same `timezone`**, because changing it can shift the dates already recorded.

**If it is on the same server, with Docker**, there is nothing else to prepare.

**If it is on the same server, with pm2**, it must have Ubuntu 22.04 and MongoDB 7.0. Before installing, remove the old
process from pm2:

```bash
pm2 delete {old-process-name}
pm2 save --force
pm2 kill
```

`pm2 kill` also stops the other pm2 applications, if any. To bring them back, use `pm2 resurrect`. During the
installation:

- after installing Node.js 22, run `nvm alias default 22`;
- in step 1.4, before applying the configuration, create `/opt/godata/config/datasources.json` with another database
  name. That way the old database stays as it is:

```json
{
  "mongoDb": {
    "database": "{new-database-name}"
  }
}
```

### 1.3. Restore the database and the attachments

The restore replaces the data of the new installation with the data of the backup. The new database is called `go-data`
and the new process `godata`, if you did not change the names during the installation.

**On pm2**, from the folder that has the backup:

```bash
pm2 stop {new-process-name}
mongorestore --db {new-database-name} --drop backup-godata-preinstall/{old-database-name}/
```

Copy the attachments:

```bash
cp -r {old-folder}/server/storage/. /opt/godata/atual/server/storage/
```

**On Docker**, stop Go.Data and copy the backup into the MongoDB container:

```bash
cd /opt/godata
docker compose stop godata
docker compose cp ~/backup-godata-preinstall/{old-database-name} mongo:/tmp/backup
```

Restore. The command asks for the password in the `MONGO_ROOT_PASSWORD` line of `.env`:

```bash
docker compose exec mongo mongorestore --username root --authenticationDatabase admin --db {new-database-name} --drop /tmp/backup
```

Copy the attachments and delete the copy of the backup left in the container:

```bash
sudo cp -r {old-folder}/server/storage/. data/storage/
docker compose exec mongo rm -r /tmp/backup
```

In both cases, the end of the restore must show `0 document(s) failed to restore`.

### 1.4. Upgrade the database and start

**On pm2:**

It is extremely important to run `migrate-database` on every upgrade: it is what applies the migrations of the new
version to the database.

It is extremely important to run `migrate-database` on every upgrade: it is what applies the migrations of the new
version to the database.

```bash
cd /opt/godata/atual
npm run migrate-database
```

It takes a few minutes, and warnings may appear. If it ends without an error, start:

```bash
pm2 start {new-process-name}
```

**On Docker**, the migrations are applied automatically on start:

```bash
docker compose up -d
docker compose logs -f --since 1m godata
```

Wait for the line `starting Go.Data 2026.10.1` and leave the log with CTRL+C.

Follow [Final checks](#final-checks). If you used a new server, only then move the system address to it.

### 1.5. If you need to go back

The old database and folder did not change. If the new installation is on the same server, stop it first. Then start the
old Go.Data:

```bash
pm2 start {old-process-name}
```

If you removed the old process from pm2, create it again. Run `nvm alias default` with the old version of Node.js
(`nvm ls` shows the installed ones), open a new terminal and run:

```bash
pm2 kill
cd {old-folder}
pm2 start npm --name {old-process-name} --time -- start
pm2 save
```

What was recorded on the new version does not go back to the old one.

## 2. Version change on pm2

### 2.1. Stop Go.Data and take the backup

Write down the version in use, shown at the end of the answer:

```bash
readlink /opt/godata/atual
```

From your home folder:

```bash
pm2 stop {process-name}
mongodump --db {database-name} --out backup-godata-preinstall/
```

If MongoDB asks for a password, add `--username` with the user and `--authenticationDatabase admin`.

### 2.2. Install the new version

Download the new version and install the dependencies as in
[step 1.3 of the installation manual](installation.md#13-download-godata). Then apply the configuration you already have
and copy the attachments:

```bash
cd /opt/godata/atual
node deploy/lib/merge-config.js --defaults deploy/defaults --overrides /opt/godata/config --server-dir server
cp -r /opt/godata/versions/{old-version}/server/storage/. server/storage/
```

### 2.3. Upgrade the database and start

```bash
cd /opt/godata/atual
npm run migrate-database
```

It takes a few minutes, and warnings may appear. If it ends without an error, start:

```bash
pm2 delete {process-name}
pm2 start npm --name {process-name} --time -- start
pm2 save
```

If you changed the `apiKey`, apply the [API key](installation.md#api-key-apikey) again. Then follow
[Final checks](#final-checks).

### 2.4. If you need to go back

From the folder that has the backup:

```bash
pm2 delete {process-name}
mongorestore --db {database-name} --drop backup-godata-preinstall/{database-name}/
```

Point the shortcut back and start the old version:

```bash
ln -sfn versions/{old-version} /opt/godata/atual
cd /opt/godata/atual
pm2 start npm --name {process-name} --time -- start
pm2 save
```

Whatever was recorded after the backup is lost.

## 3. Version change on Docker

### 3.1. Stop Go.Data and take the backup

```bash
cd /opt/godata
docker compose stop godata
./deploy/scripts/godata-backup.sh /opt/godata
```

The last line must start with `backup ok` and shows the file created in the `dumps` folder. Keep a copy of it.

### 3.2. Change the version

Open the `.env` file, write down the current version and change the number in the `GODATA_VERSION=` line to the new
version:

```bash
nano /opt/godata/.env
```

Download and start:

```bash
docker compose pull godata
docker compose up -d
docker compose logs -f godata
```

The migrations are applied automatically, which takes a few minutes. Wait for the line `starting Go.Data 2026.10.1` and
leave the log with CTRL+C. Then follow [Final checks](#final-checks).

### 3.3. If you need to go back

Put the old number back in the `GODATA_VERSION=` line of `.env` and restore the file of step 3.1 with the
[backup manual](backup.md#script-file-on-docker). Whatever was recorded after the backup is lost.

## Final checks

- Log in with the user and password you already used and check the cases, the contacts and the attachments.
- Follow the [post-installation](post-installation.md), with the automatic start and the daily backup.
- **If you did the clean installation with pm2, change the folder of the system backups**, as the
  [post-installation](post-installation.md#32-backups-from-the-system-screen) shows. The database still points to the
  old folder, and on a new server the automatic backups and the ones from the screen fail. On Docker, the change is
  automatic.
- **If you changed servers**, make a backup from the screen to test it and set up the `crontab` schedule again, because it
  does not come with the database.
- Coming from a 2.x version: the residence address becomes mandatory for cases and contacts, and the Portuguese texts
  of the system are rewritten. Review the new options in the settings of each outbreak.

## If the upgrade fails

- No data is deleted, but the database may be half upgraded. Do not repeat the command: restore the backup, fix the
  cause and try again.
- On pm2, the reason is on the screen. On Docker, it is in `docker compose logs godata`.
- On Docker, after a failure Go.Data no longer starts by itself and the log shows `refusing to start`. After restoring
  the backup, delete the failure mark and restart:

```bash
cd /opt/godata
sudo rm -f data/state/migration-failed data/state/db-command-running
docker compose restart godata
```

# Go.Data installation manual

[Português](../pt-BR/instalacao.md) · [Checks](checks.md) · [Post-installation](post-installation.md) ·
[Upgrade](upgrade.md) · [Backup](backup.md)

## Disclaimer

- This distribution is a fork of WHO's Go.Data. It is not a WHO release and WHO does not endorse it.
- The software is provided as is, without warranty, under the GPL-3.0 license.
- This manual is a guide for a new installation, on a clean server. Adapt the commands to your environment and to the
  rules of your institution.
- If there is already a Go.Data in use, first see [If you already have Go.Data](#if-you-already-have-godata).
- Whoever operates the installation is responsible for the data, the backups, the security of the server, access
  control and compliance with data protection law.
- Report problems in the [repository issues](https://github.com/EEI-OPAS-BRA/GoDataSource-API/issues).

## Before you start

Minimum server requirements:

- 64-bit Ubuntu Server 22.04. With Docker, 24.04 also works.
- A 2-core processor with the AVX instructions (required by MongoDB 7.0).
- 4 GB of memory and 20 GB of free disk space.
- Internet access.
- A user with `sudo`, other than `root`. Only use `sudo` in the commands that show it.

To check the server, see [Checks](checks.md).

There are two ways to install. Choose one:

- [1. Installation with pm2](#1-installation-with-pm2): MongoDB and Go.Data run directly on the server.
- [2. Installation with Docker](#2-installation-with-docker): MongoDB and Go.Data run in containers.

Then go to the [first access](#3-first-access).

The commands install version `2026.10.0` in the `/opt/godata` folder. Always use a stable version. Versions with `-rc`
in the name are release candidates, for testing, and on the
[releases page](https://github.com/EEI-OPAS-BRA/GoDataSource-API/releases) they are marked as **Pre-release**: do not
use them in production. For another stable version, change the number in the `VERSION=` line and, on Docker, also in
`.env`.

### If you already have Go.Data

We recommend a clean installation, if possible on a new VM. The old VM stays as it is and is your way back if something
goes wrong.

Set a maintenance window, warn the users and stop the current Go.Data. Replace `godata` with the name shown in
`pm2 list`:

```bash
pm2 stop godata
```

Back up the database, replacing `go-data` with the name of your database:

```bash
mongodump --db go-data --out backup-godata-preinstall/
```

If MongoDB asks for a password, add `--username` with the user and `--authenticationDatabase admin`.

Keep that backup outside the old VM, together with the `server` folder of the current Go.Data, which has the
configuration and the attachments. To bring the data to the new installation, follow the
[upgrade manual](upgrade.md).

## 1. Installation with pm2

### 1.1. Prerequisites

**System packages**

```bash
sudo apt update
sudo apt install -y build-essential curl wget nano
```

**MongoDB 7.0**

Follow the [official MongoDB 7.0 documentation](https://www.mongodb.com/docs/v7.0/tutorial/install-mongodb-on-ubuntu/),
choosing Ubuntu 22.04 (Jammy) and the latest release. Then start MongoDB:

```bash
sudo systemctl enable --now mongod
```

Check the version, which must start with `7.0`:

```bash
mongosh --quiet --eval "db.version()"
```

**Node.js 22, with nvm**

```bash
curl -o- https://raw.githubusercontent.com/nvm-sh/nvm/v0.42.0/install.sh | bash
```

Close the terminal, open it again and install Node.js:

```bash
nvm install 22
node --version
```

**pm2**

```bash
npm install -g pm2@7
```

### 1.2. Create the folders

```bash
sudo mkdir -p /opt/godata
sudo chown $USER: /opt/godata
chmod 750 /opt/godata
cd /opt/godata
mkdir versions config backups dumps
```

### 1.3. Download Go.Data

```bash
VERSION=2026.10.0
cd /opt/godata/versions
wget https://github.com/EEI-OPAS-BRA/GoDataSource-API/releases/download/v$VERSION/godata-$VERSION.tar.gz
tar -xzf godata-$VERSION.tar.gz
mv godata-$VERSION $VERSION
ln -sfn versions/$VERSION /opt/godata/atual
```

The `atual` link points to the version in use. Now install the dependencies:

```bash
cd /opt/godata/atual
npm ci --omit=dev
```

Warnings (`npm warn`) are expected.

### 1.4. Configure

Create the configuration file:

```bash
nano /opt/godata/config/config.json
```

Paste the content below and adjust the values:

```json
{
  "host": "0.0.0.0",
  "port": 3000,
  "public": {
    "protocol": "http",
    "host": "127.0.0.1",
    "port": 3000
  },
  "enableConfigRewrite": false,
  "authToken": {
    "ttl": 3600
  },
  "timezone": "America/Sao_Paulo",
  "dateDisplayFormat": "DD/MM/YYYY",
  "dateTimeDisplayFormat": "DD/MM/YYYY HH:mm",
  "alternateUniqueIdentifierQueryOnImport": {
    "case": true,
    "contact": true,
    "contactOfContact": false,
    "labResult": true
  }
}
```

- `host`: with `0.0.0.0`, Go.Data answers on the network. If there is a proxy (nginx, for example) on the same VM, use
  `127.0.0.1`.
- `port`: port of Go.Data on the server.
- `public`: address the users open in the browser, used in the links of the emails. Replace `127.0.0.1` with the IP
  address of the VM or with your domain. If you have a domain with HTTPS, use `"protocol": "https"`, the domain in
  `"host"` (for example, `"godata.example.org"`) and `"port": ""`. This only states the address: the HTTPS certificate
  belongs in your proxy.
- `authToken.ttl`: login time, in seconds. After that time without use, the person has to log in again. `3600` is 1
  hour. The Go.Data default is `600` (10 minutes).
- `timezone`: time zone. Set it before entering any data.
- `alternateUniqueIdentifierQueryOnImport`: with `true`, importing a spreadsheet updates the record that already exists,
  instead of treating it as new. See [how it works](#updating-records-through-the-import).

Mind the quotes and commas. Then apply the configuration:

```bash
cd /opt/godata/atual
node deploy/lib/merge-config.js --defaults deploy/defaults --overrides /opt/godata/config --server-dir server
```

The command shows nothing when it works. Run it again whenever you change a file in the `config` folder.

### 1.5. Create the database

**Warning:** `init-database` erases whatever is in the database. Use it only on a new installation. First check that
the database is empty:

```bash
cd /opt/godata/atual
node deploy/lib/db-state.js db-empty --datasources server/datasources.json
```

If the answer is `no`, the database already has data: stop here. Only continue if it is `yes`:

```bash
npm run init-database
```

It takes a few minutes. Warnings may appear and do not affect the installation.

### 1.6. Start Go.Data

```bash
cd /opt/godata/atual
pm2 start npm --name godata --time -- start
pm2 status
```

The `godata` process must show as `online`. Go to the [first access](#3-first-access).

## 2. Installation with Docker

### 2.1. Prerequisites

Install Docker by following the [official documentation](https://docs.docker.com/engine/install/ubuntu/). Then follow
the [step to use Docker without sudo](https://docs.docker.com/engine/install/linux-postinstall/).

Check, without `sudo`:

```bash
docker ps
docker compose version
```

### 2.2. Create the folder and download the files

```bash
sudo mkdir -p /opt/godata
sudo chown $USER: /opt/godata
chmod 750 /opt/godata
cd /opt/godata
mkdir config dumps
```

```bash
VERSION=2026.10.0
wget https://github.com/EEI-OPAS-BRA/GoDataSource-API/archive/refs/tags/v$VERSION.tar.gz
tar -xzf v$VERSION.tar.gz
cp -r GoDataSource-API-$VERSION/deploy .
cp -r deploy/docker/docker-compose.yml deploy/docker/mongo-init .
cp deploy/docker/.env.example .env
chmod 600 .env
```

### 2.3. Set the version and the passwords

MongoDB needs two passwords: the administrator's and the one Go.Data uses to connect. Run this command twice and copy
both results:

```bash
openssl rand -hex 24
```

Open the `.env` file:

```bash
nano /opt/godata/.env
```

Leave the lines of the file like this, with one generated password in each `PASSWORD` line:

```text
GODATA_VERSION=2026.10.0
GODATA_BIND=0.0.0.0
GODATA_PORT=3000
GODATA_DB=go-data
MONGO_ROOT_PASSWORD=paste-the-first-password-here
GODATA_MONGO_PASSWORD=paste-the-second-password-here
```

Save with CTRL+O and Enter, and leave with CTRL+X.

- `GODATA_BIND`: with `0.0.0.0`, Go.Data answers on the network. If there is a proxy on the same VM, use `127.0.0.1`.
  Control the access to the port in the network firewall, because Docker opens the port even with `ufw` on in the VM.
- Do not change the passwords after the first start: MongoDB only reads them once.

### 2.4. Configure

Create the configuration file:

```bash
nano /opt/godata/config/config.json
```

Paste the content below and adjust the values:

```json
{
  "public": {
    "protocol": "http",
    "host": "127.0.0.1",
    "port": 3000
  },
  "enableConfigRewrite": false,
  "authToken": {
    "ttl": 3600
  },
  "timezone": "America/Sao_Paulo",
  "dateDisplayFormat": "DD/MM/YYYY",
  "dateTimeDisplayFormat": "DD/MM/YYYY HH:mm",
  "alternateUniqueIdentifierQueryOnImport": {
    "case": true,
    "contact": true,
    "contactOfContact": false,
    "labResult": true
  }
}
```

- `public`: address the users open in the browser, used in the links of the emails. Replace `127.0.0.1` with the IP
  address of the VM or with your domain. If you have a domain with HTTPS, use `"protocol": "https"`, the domain in
  `"host"` (for example, `"godata.example.org"`) and `"port": ""`. This only states the address: the HTTPS certificate
  belongs in your proxy.
- `authToken.ttl`: login time, in seconds. After that time without use, the person has to log in again. `3600` is 1
  hour. The Go.Data default is `600` (10 minutes).
- `timezone`: time zone. Set it before entering any data.
- `alternateUniqueIdentifierQueryOnImport`: with `true`, importing a spreadsheet updates the record that already exists,
  instead of treating it as new. See [how it works](#updating-records-through-the-import).

### 2.5. Start Go.Data

```bash
cd /opt/godata
docker compose up -d
docker compose logs -f godata
```

On the first start, the database is created automatically, which takes a few minutes. Wait for the line
`starting Go.Data 2026.10.0` and leave the log with CTRL+C. Go to the first access.

## 3. First access

Open `http://VM-IP:3000` in the browser and log in with:

- Email: `admin@who.int`
- Password: `admin`

Do this right after starting Go.Data and before giving the address to the users, because this initial password is
public. The system asks for a new one on the first access: choose a strong password. To change the language, open the
user menu, in the top right corner, and click **Language**.

Then create one user for each person and do not share `admin@who.int`.

The installation is ready. Now see the [post-installation](post-installation.md), with the automatic start and the
daily backup.

## 4. Configuration files

Go.Data reads two files from the `server` folder:

- `config.json`: system options, such as the address, the time zone and the login time.
- `datasources.json`: the connection to MongoDB (`mongoDb` key) and the mail server (`email` key), used for password
  resets.

Do not edit those two files, because they are generated again on every upgrade and, on Docker, also on every start: what
was changed in them is lost. Your values stay in the
`/opt/godata/config` folder, in files with the same names, with only the keys you want to change. The rest comes from
the defaults of the version.

After changing a file in that folder, apply it:

- **pm2:** run the command at the end of step 1.4 again and restart with `pm2 restart godata`.
- **Docker:** restart with `docker compose restart godata`. The connection to MongoDB comes from `.env`, so
  `datasources.json` is only used for the email.

### Updating records through the import

The `alternateUniqueIdentifierQueryOnImport` key tells which records the spreadsheet import recognizes and updates:

- `case` and `contact`: cases and contacts, by their ID (the CASE ID column, for a case). With `false`, the ones that
  already exist are refused with `The visual identifier ... is not unique`.
- `labResult`: lab results, by the sample ID. If a sample can have more than one test in your service, use `false`: with
  `true`, the test imported later replaces the previous one.
- `contactOfContact`: contacts of contacts, by their ID.

To update, the spreadsheet also needs the "Updated at" column, with a date and time later than those of the record. Write
it as text, in UTC (three hours ahead of Brasília): 19:04 on 23 December 2026 is `2026-12-23T22:04:47.000Z`. With an older
date, the row counts as imported, but the record does not change.

To check what is in effect:

- **pm2:** `grep -A 6 alternateUnique /opt/godata/atual/server/config.json`
- **Docker:** `docker compose exec godata grep -A 6 alternateUnique server/config.json`

### API key (`apiKey`)

It is a code that the Go.Data screen sends to the API to open the login page. It must be the same on both sides: in
`config.json` and in the `client/dist/assets/runtime-config.json` file. If they differ, the login page does not open.

Both already come with the same default value, and you can keep it. The key is not a password and does not protect the
data, because any browser can read it.

To change it, add the key to `/opt/godata/config/config.json`:

```json
"apiKey": "your-key"
```

On Docker, just restart. On pm2, apply it with this command, and repeat it after every upgrade:

```bash
cd /opt/godata/atual
node deploy/lib/merge-config.js --defaults deploy/defaults --overrides /opt/godata/config --server-dir server --runtime-config client/dist/assets/runtime-config.json
pm2 restart godata
```

## 5. Common problems

- **MongoDB does not start:** see the reason with `sudo tail -n 50 /var/log/mongodb/mongod.log`. A processor without
  AVX is the most common cause.
- **Go.Data does not open on pm2:** see the reason with `pm2 logs godata`.
- **Go.Data does not open on Docker:** see the reason with `docker compose logs godata`. If the first creation
  of the database was interrupted, start over: in the `/opt/godata` folder, run `docker compose down`,
  `sudo mv data data-old` and `docker compose up -d`.
- **`Configured backup location ... is not OK`:** the folder of the automatic backups does not exist on this server. It is
  common after changing VMs. Follow the [post-installation](post-installation.md#32-backups-from-the-system-screen).
- **`invalid JSON`:** there is a wrong quote or comma in the file shown. The message has the line and the column.
- **`permission denied` on a `docker` command:** log out of the server and log in again, so that the `docker` group
  applies.

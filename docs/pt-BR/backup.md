# Manual de backup do Go.Data

[English](../en/backup.md) · [Instalação](instalacao.md) · [Pós-instalação](pos-instalacao.md) ·
[Atualização](atualizacao.md)

Este manual mostra as formas de backup e de restauração que existem. Escolha a que combina com o seu servidor. Quem
opera a instalação é responsável pelos seus backups: guarde uma cópia fora do servidor, com acesso restrito, e teste a
restauração de vez em quando.

> **Atenção:** os comandos de restauração deste manual são destrutivos. Eles apagam os dados atuais do banco, e não há
> como desfazer sem outro backup. Confira o servidor, o banco e o arquivo antes de executar. O uso dos comandos deste
> manual é de responsabilidade de quem opera a instalação.

## O que guardar

| O quê | No pm2 | No Docker |
| --- | --- | --- |
| Banco de dados | MongoDB do servidor | Contêiner `mongo` |
| Configuração | `/opt/godata/config` | `/opt/godata/config` e `/opt/godata/.env` |
| Anexos | `/opt/godata/atual/server/storage` | `/opt/godata/data/storage` |

No Docker, não copie a pasta `data/mongo` com o sistema no ar: use uma das formas abaixo.

## Formas de fazer backup

### Pela tela do sistema

Em **Sistema > Backups**, abra **Ações rápidas > Criar backup**. Em **Configurações de backup automático**, defina a
frequência, a pasta e por quantos dias guardar. O arquivo `.zip` tem os dados, a configuração do sistema e os anexos.

### Pelo script do Go.Data

O `godata-backup.sh` salva o banco e a configuração na pasta `/opt/godata/dumps`. Ele não salva os anexos. Veja como
usar e agendar na pós-instalação, para o [pm2](pos-instalacao.md#14-backup-diário) ou para o
[Docker](pos-instalacao.md#23-backup-diário).

### Pelo mongodump

É a ferramenta do próprio MongoDB, útil para uma cópia avulsa do banco no pm2:

```bash
mongodump --db go-data --out backup-godata/
```

Veja as opções na [documentação do MongoDB](https://www.mongodb.com/docs/database-tools/mongodump/).

## Formas de restaurar

A restauração troca os dados atuais pelos do backup, e o que foi registrado depois dele se perde. Antes de restaurar,
faça um backup do estado atual e avise os usuários. Use um backup da mesma versão do Go.Data.

Nos comandos, o `--drop` apaga os dados atuais antes de colocar os do backup. Sem ele, os dois ficam misturados.

### Pela tela

Em **Sistema > Backups**, clique em **Restaurar backup** na linha do backup desejado.

### Arquivo do script, no pm2

O script gera um arquivo único e compactado, por isso o comando usa `--archive` e `--gzip`. Pare o Go.Data e restaure,
trocando `ARQUIVO` pelo nome do arquivo:

```bash
pm2 stop godata
mongorestore --archive=/opt/godata/dumps/ARQUIVO.archive.gz --gzip --drop
```

Se o MongoDB pede senha, acrescente `--username admin` e `--authenticationDatabase admin`. Depois, inicie:

```bash
pm2 start godata
```

### Arquivo do script, no Docker

Pare o Go.Data e copie o arquivo para dentro do contêiner do MongoDB:

```bash
cd /opt/godata
docker compose stop godata
docker compose cp dumps/ARQUIVO.archive.gz mongo:/tmp/backup.gz
```

Restaure. O comando pede a senha que está na linha `MONGO_ROOT_PASSWORD` do `.env`:

```bash
docker compose exec mongo mongorestore --username root --authenticationDatabase admin --archive=/tmp/backup.gz --gzip --drop
```

Apague a cópia e inicie:

```bash
docker compose exec mongo rm /tmp/backup.gz
docker compose up -d
```

### Pasta do mongodump

No pm2, com o Go.Data parado, a partir da pasta onde está o backup:

```bash
mongorestore --db go-data --drop backup-godata/go-data/
```

### Backup da tela, pelo terminal

Serve para quando a tela não abre. Pare o Go.Data e troque `ARQUIVO` pelo nome do arquivo `.zip`.

No pm2, com os backups em `/opt/godata/backups`:

```bash
cd /opt/godata/atual
npm run restore-backup -- --file=/opt/godata/backups/ARQUIVO.zip
```

No Docker, com o arquivo em `/opt/godata/data/backups`:

```bash
cd /opt/godata
docker compose run --rm godata npm run restore-backup -- --file=/opt/godata/backups/ARQUIVO.zip
```

O fim deve mostrar `Successfully restored backup`. Depois, inicie o Go.Data.

## Depois de restaurar

Entre no sistema e confira os casos, os contatos e alguns anexos. Os anexos não fazem parte do arquivo do script nem do
`mongodump`: se for preciso, copie de volta a pasta deles.

Se o backup veio de outro servidor, revise a pasta dos backups automáticos, como na
[pós-instalação](pos-instalacao.md#32-backups-pela-tela-do-sistema).

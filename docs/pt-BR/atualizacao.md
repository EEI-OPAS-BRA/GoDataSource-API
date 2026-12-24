# Manual de atualização do Go.Data

[English](../en/upgrade.md) · [Instalação](instalacao.md) · [Verificações](verificacoes.md) ·
[Pós-instalação](pos-instalacao.md) · [Backup](backup.md) · [Notas de versão](notas-de-versao.md)

## Aviso

- Esta distribuição é uma derivação (fork) do Go.Data da OMS. Não é uma versão da OMS e não tem o seu endosso.
- O software é fornecido no estado em que se encontra, sem garantias, sob a licença GPL-3.0.
- O backup é obrigatório. A atualização altera o banco de dados, e a única forma de desfazer é restaurar o backup.
- Separe uma janela de manutenção e avise os usuários. Se puder, teste antes numa cópia.
- Quem opera a instalação é responsável pelos seus dados. Adapte os comandos ao seu ambiente.

## Qual é o seu caso

| O que você tem hoje | Siga |
| --- | --- |
| Go.Data da OMS, ou qualquer instalação que não seguiu o nosso manual | [1. Instalação limpa](#1-instalação-limpa) |
| Go.Data no pm2, instalado pelo nosso [manual de instalação](instalacao.md) | [2. Troca de versão no pm2](#2-troca-de-versão-no-pm2) |
| Go.Data no Docker, instalado pelo nosso [manual de instalação](instalacao.md) | [3. Troca de versão no Docker](#3-troca-de-versão-no-docker) |

Para descobrir, execute `ls /opt/godata`. Com o nosso manual, a pasta tem `atual` e `versions` (pm2) ou
`docker-compose.yml` (Docker). Na dúvida, siga a instalação limpa, que serve para todos.

A instalação limpa já usa o MongoDB 7.0. Se você prefere atualizar o seu MongoDB, siga a
[documentação oficial](https://www.mongodb.com/docs/v7.0/release-notes/7.0-upgrade-standalone/).

## Antes de começar

Leia as [notas de versão](notas-de-versao.md) e use sempre uma versão estável, como `2026.10.1`. As versões com `-rc` no
nome são candidatas, para teste, e não devem ir para produção. Nos comandos, troque o que está entre chaves, inclusive
as chaves, pelos seus valores:

- **Nome do processo:** aparece em `pm2 list`.
- **Nome do banco:** aparece em `database`, no arquivo `server/datasources.json` do Go.Data. O mais comum é `go-data`.
- **Pasta antiga:** a pasta do Go.Data em uso, que tem a pasta `server`. Aparece na linha `exec cwd` do comando
  `pm2 describe`, seguido do nome do processo.

## 1. Instalação limpa

Você instala a versão nova do zero e traz os dados da antiga. A instalação nova pode ficar num servidor novo ou no
mesmo.

### 1.1. Pare o Go.Data antigo e faça o backup

A partir da sua pasta pessoal:

```bash
pm2 stop {nome-do-processo-antigo}
mongodump --db {nome-do-banco-antigo} --out backup-godata-preinstall/
```

Se o MongoDB pede senha, acrescente `--username` com o usuário e `--authenticationDatabase admin`. No Windows, o
`mongodump` faz parte das
[MongoDB Database Tools](https://www.mongodb.com/docs/database-tools/installation/installation-windows/).

Confira se a pasta `backup-godata-preinstall` tem os arquivos do banco. Guarde também a pasta antiga do Go.Data, que
tem a configuração e os anexos: os arquivos que os usuários enviam pelo sistema, como documentos e imagens, e que ficam
fora do banco, na pasta `server/storage`. Se for usar um servidor novo, copie as duas para a sua pasta pessoal nele.

### 1.2. Instale a versão nova

Siga o [manual de instalação](instalacao.md), com pm2 ou Docker, até o Go.Data novo abrir no navegador.

Ao configurar, traga do `server/config.json` antigo só os valores que são seus, como o endereço. **Mantenha o mesmo
`timezone`**, porque mudá-lo pode deslocar as datas já registradas.

**Se for no mesmo servidor, com Docker**, não há mais nada a preparar.

**Se for no mesmo servidor, com pm2**, ele precisa ter Ubuntu 22.04 e MongoDB 7.0. Antes de instalar, tire o processo
antigo do pm2:

```bash
pm2 delete {nome-do-processo-antigo}
pm2 save --force
pm2 kill
```

O `pm2 kill` para também as outras aplicações do pm2, se houver. Para trazê-las de volta, use `pm2 resurrect`. Durante a
instalação:

- depois de instalar o Node.js 22, execute `nvm alias default 22`;
- no passo 1.4, antes de aplicar a configuração, crie o `/opt/godata/config/datasources.json` com outro nome de banco.
  Assim o banco antigo fica intacto:

```json
{
  "mongoDb": {
    "database": "{nome-do-banco-novo}"
  }
}
```

### 1.3. Restaure o banco e os anexos

A restauração troca os dados da instalação nova pelos do backup. O banco novo se chama `go-data`, e o processo novo,
`godata`, se você não mudou os nomes na instalação.

**No pm2**, a partir da pasta onde está o backup:

```bash
pm2 stop {nome-do-processo-novo}
mongorestore --db {nome-do-banco-novo} --drop backup-godata-preinstall/{nome-do-banco-antigo}/
```

Copie os anexos:

```bash
cp -r {pasta-antiga}/server/storage/. /opt/godata/atual/server/storage/
```

**No Docker**, pare o Go.Data e copie o backup para dentro do contêiner do MongoDB:

```bash
cd /opt/godata
docker compose stop godata
docker compose cp ~/backup-godata-preinstall/{nome-do-banco-antigo} mongo:/tmp/backup
```

Restaure. O comando pede a senha que está na linha `MONGO_ROOT_PASSWORD` do `.env`:

```bash
docker compose exec mongo mongorestore --username root --authenticationDatabase admin --db {nome-do-banco-novo} --drop /tmp/backup
```

Copie os anexos e apague a cópia do backup que ficou no contêiner:

```bash
sudo cp -r {pasta-antiga}/server/storage/. data/storage/
docker compose exec mongo rm -r /tmp/backup
```

Nos dois casos, o fim da restauração deve mostrar `0 document(s) failed to restore`.

### 1.4. Atualize o banco e inicie

**No pm2:**

É extremamente importante executar o `migrate-database` em toda atualização: é ele que aplica as migrations da versão
nova no banco.

É extremamente importante executar o `migrate-database` em toda atualização: é ele que aplica as migrations da versão
nova no banco.

```bash
cd /opt/godata/atual
npm run migrate-database
```

Leva alguns minutos, e avisos (warnings) podem aparecer. Se terminar sem erro, inicie:

```bash
pm2 start {nome-do-processo-novo}
```

**No Docker**, as migrations são aplicadas sozinhas no início:

```bash
docker compose up -d
docker compose logs -f --since 1m godata
```

Espere a linha `starting Go.Data 2026.10.1` e saia do log com CTRL+C.

Siga a [conferência](#conferência). Se usou um servidor novo, só então passe o endereço do sistema para ele.

### 1.5. Se precisar voltar

O banco e a pasta antigos não mudaram. Se a instalação nova está no mesmo servidor, pare-a antes. Depois, inicie o
Go.Data antigo:

```bash
pm2 start {nome-do-processo-antigo}
```

Se você tirou o processo antigo do pm2, crie-o de novo. Execute `nvm alias default` com a versão antiga do Node.js
(`nvm ls` mostra as instaladas), abra um terminal novo e execute:

```bash
pm2 kill
cd {pasta-antiga}
pm2 start npm --name {nome-do-processo-antigo} --time -- start
pm2 save
```

O que foi registrado na versão nova não volta para a antiga.

## 2. Troca de versão no pm2

### 2.1. Pare o Go.Data e faça o backup

Anote a versão em uso, que aparece no fim da resposta:

```bash
readlink /opt/godata/atual
```

A partir da sua pasta pessoal:

```bash
pm2 stop {nome-do-processo}
mongodump --db {nome-do-banco} --out backup-godata-preinstall/
```

Se o MongoDB pede senha, acrescente `--username` com o usuário e `--authenticationDatabase admin`.

### 2.2. Instale a versão nova

Baixe a versão nova e instale as dependências como no
[passo 1.3 do manual de instalação](instalacao.md#13-baixe-o-godata). Depois, aplique a configuração que você já tem e
copie os anexos:

```bash
cd /opt/godata/atual
node deploy/lib/merge-config.js --defaults deploy/defaults --overrides /opt/godata/config --server-dir server
cp -r /opt/godata/versions/{versao-antiga}/server/storage/. server/storage/
```

### 2.3. Atualize o banco e inicie

```bash
cd /opt/godata/atual
npm run migrate-database
```

Leva alguns minutos, e avisos (warnings) podem aparecer. Se terminar sem erro, inicie:

```bash
pm2 delete {nome-do-processo}
pm2 start npm --name {nome-do-processo} --time -- start
pm2 save
```

Se você trocou a `apiKey`, aplique de novo a [chave da API](instalacao.md#chave-da-api-apikey). Depois, siga a
[conferência](#conferência).

### 2.4. Se precisar voltar

A partir da pasta onde está o backup:

```bash
pm2 delete {nome-do-processo}
mongorestore --db {nome-do-banco} --drop backup-godata-preinstall/{nome-do-banco}/
```

Volte o atalho e inicie a versão antiga:

```bash
ln -sfn versions/{versao-antiga} /opt/godata/atual
cd /opt/godata/atual
pm2 start npm --name {nome-do-processo} --time -- start
pm2 save
```

O que foi registrado depois do backup se perde.

## 3. Troca de versão no Docker

### 3.1. Pare o Go.Data e faça o backup

```bash
cd /opt/godata
docker compose stop godata
./deploy/scripts/godata-backup.sh /opt/godata
```

A última linha deve começar com `backup ok` e mostra o arquivo criado na pasta `dumps`. Guarde uma cópia dele.

### 3.2. Troque a versão

Abra o arquivo `.env`, anote a versão atual e troque o número da linha `GODATA_VERSION=` pelo da versão nova:

```bash
nano /opt/godata/.env
```

Baixe e inicie:

```bash
docker compose pull godata
docker compose up -d
docker compose logs -f godata
```

As migrations são aplicadas sozinhas, o que leva alguns minutos. Espere a linha `starting Go.Data 2026.10.1` e saia do
log com CTRL+C. Depois, siga a [conferência](#conferência).

### 3.3. Se precisar voltar

Volte o número antigo na linha `GODATA_VERSION=` do `.env` e restaure o arquivo do passo 3.1 pelo
[manual de backup](backup.md#arquivo-do-script-no-docker). O que foi registrado depois do backup se perde.

## Conferência

- Entre com o usuário e a senha que você já usava e confira os casos, os contatos e os anexos.
- Siga a [pós-instalação](pos-instalacao.md), com o início automático e o backup diário.
- **Se fez a instalação limpa com pm2, troque a pasta dos backups do sistema**, como mostra a
  [pós-instalação](pos-instalacao.md#32-backups-pela-tela-do-sistema). O banco ainda aponta para a pasta antiga, e num
  servidor novo os backups automáticos e pela tela falham. No Docker, a troca é automática.
- **Se trocou de servidor**, faça um backup pela tela para testar e refaça o agendamento do `crontab`, que não vem com o
  banco.
- Vindo de uma versão 2.x: o endereço de residência passa a ser obrigatório para casos e contatos, e os textos em
  português do sistema são regravados. Revise as novas opções nas configurações de cada surto.

## Se a atualização falhar

- Nenhum dado é apagado, mas o banco pode ter ficado pela metade. Não repita o comando: restaure o backup, resolva a
  causa e tente de novo.
- No pm2, o motivo aparece na tela. No Docker, aparece em `docker compose logs godata`.
- No Docker, depois de uma falha o Go.Data não inicia mais sozinho e o log mostra `refusing to start`. Depois de
  restaurar o backup, apague a marca da falha e reinicie:

```bash
cd /opt/godata
sudo rm -f data/state/migration-failed data/state/db-command-running
docker compose restart godata
```

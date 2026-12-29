# Pós-instalação do Go.Data

[English](../en/post-installation.md) · [Instalação](instalacao.md) · [Verificações](verificacoes.md) ·
[Atualização](atualizacao.md) · [Backup](backup.md)

Nada aqui é obrigatório: o Go.Data já funciona depois da instalação. São sugestões, e cada equipe pode fazer do seu
jeito. Só não deixe de ter um backup diário, guardado fora do servidor.

## 1. pm2

### 1.1. Iniciar junto com o servidor

Salve a lista de processos e crie o serviço do pm2:

```bash
pm2 save
pm2 startup
```

O `pm2 startup` mostra na tela um comando que começa com `sudo`. Copie e execute esse comando.

Se o Go.Data não voltar depois de reiniciar o servidor, recupere a lista salva:

```bash
pm2 resurrect
```

### 1.2. Comandos do dia a dia

- `pm2 status`: mostra se o Go.Data está no ar.
- `pm2 logs godata`: mostra os logs (saia com CTRL+C).
- `pm2 restart godata`: reinicia.
- `pm2 stop godata`: para.
- `pm2 start godata`: inicia de novo.

### 1.3. Limitar o tamanho dos logs

```bash
pm2 install pm2-logrotate
```

### 1.4. Backup diário

O Go.Data traz um script que salva o banco e a pasta `config` em `/opt/godata/dumps` e apaga as cópias com mais de 14
dias. Teste:

```bash
/opt/godata/atual/deploy/scripts/godata-backup.sh /opt/godata
```

A última linha deve começar com `backup ok`. Para agendar, veja primeiro a pasta do Node.js:

```bash
dirname $(which node)
```

Abra o agendador:

```bash
crontab -e
```

Acrescente estas duas linhas no fim, trocando `/pasta/do/node` pela pasta do comando anterior:

```text
PATH=/pasta/do/node:/usr/bin:/bin
30 2 * * * /opt/godata/atual/deploy/scripts/godata-backup.sh /opt/godata >> /opt/godata/dumps/backup.log 2>&1
```

O backup roda todo dia às 2h30. Se preferir, use um timer do systemd ou a ferramenta de backup da sua instituição.

### 1.5. Senha no MongoDB

Na instalação, o MongoDB só aceita conexões do próprio servidor, mas não pede senha. Recomendamos criar uma,
principalmente se outras pessoas ou sistemas usam o mesmo servidor. Abra o MongoDB:

```bash
mongosh
```

Dentro do MongoDB, cole e execute **um comando por vez**. Primeiro, crie o administrador (o segundo comando pede uma
senha):

```javascript
use admin
```

```javascript
db.createUser({ user: "admin", pwd: passwordPrompt(), roles: ["root"] })
```

Depois, crie o usuário do Go.Data, com outra senha:

```javascript
use go-data
```

```javascript
db.createUser({ user: "godata", pwd: passwordPrompt(), roles: ["readWrite", "dbAdmin"] })
```

Os dois `createUser` devem responder `{ ok: 1 }`. Saia do MongoDB:

```javascript
exit
```

Informe a senha do usuário `godata` ao Go.Data:

```bash
nano /opt/godata/config/datasources.json
```

```json
{
  "mongoDb": {
    "user": "godata",
    "password": "senha-do-usuario-godata",
    "authSource": "go-data"
  }
}
```

Ligue a autenticação no MongoDB:

```bash
sudo nano /etc/mongod.conf
```

Troque a linha `#security:` por:

```yaml
security:
  authorization: enabled
```

Reinicie o MongoDB, aplique a configuração e reinicie o Go.Data:

```bash
chmod 600 /opt/godata/config/datasources.json
sudo systemctl restart mongod
cd /opt/godata/atual
node deploy/lib/merge-config.js --defaults deploy/defaults --overrides /opt/godata/config --server-dir server
pm2 restart godata
```

## 2. Docker

### 2.1. Iniciar junto com o servidor

Os contêineres voltam sozinhos quando o servidor reinicia. Só confira se o Docker inicia com o servidor:

```bash
sudo systemctl enable docker
```

### 2.2. Comandos do dia a dia

Execute na pasta `/opt/godata`:

- `docker compose ps`: mostra se o Go.Data está no ar.
- `docker compose logs -f godata`: mostra os logs (saia com CTRL+C).
- `docker compose restart godata`: reinicia.
- `docker compose stop`: para.
- `docker compose up -d`: inicia de novo.

Os dados ficam em `/opt/godata/data`. Não apague essa pasta.

### 2.3. Backup diário

O Go.Data traz um script que salva o banco, a pasta `config` e o `.env` em `/opt/godata/dumps` e apaga as cópias com
mais de 14 dias. Teste:

```bash
/opt/godata/deploy/scripts/godata-backup.sh /opt/godata
```

A última linha deve começar com `backup ok`. Abra o agendador:

```bash
crontab -e
```

Acrescente esta linha no fim:

```text
30 2 * * * /opt/godata/deploy/scripts/godata-backup.sh /opt/godata >> /opt/godata/dumps/backup.log 2>&1
```

O backup roda todo dia às 2h30. Se preferir, use um timer do systemd ou a ferramenta de backup da sua instituição.

## 3. Para as duas formas

### 3.1. Copiar os backups para outro lugar

Os backups ficam no mesmo disco do banco. Copie com frequência a pasta `/opt/godata/dumps` para outro servidor ou para a
ferramenta de backup da sua instituição. Limite o acesso, porque ela tem dados de saúde e senhas.

Copie também os anexos enviados pelos usuários, que ficam em `/opt/godata/atual/server/storage` (pm2) ou em
`/opt/godata/data/storage` (Docker).

Para restaurar um backup, siga o [manual de backup](backup.md).

### 3.2. Backups pela tela do sistema

O Go.Data também faz backups próprios, em **Sistema > Backups**. No pm2, abra **Ações rápidas > Configurações de
backup automático** e troque o **Local** para `/opt/godata/backups`, fora da pasta da versão.

**Trocou de VM ou restaurou o banco de outro servidor? Revise essa pasta.** O caminho fica gravado no banco e continua
apontando para o servidor antigo. Se a pasta não existe no novo, os backups automáticos param, e o log mostra
`Configured backup location: ... is not OK`, com `ENOENT`. No pm2:

1. Crie a pasta com o usuário que roda o Go.Data: `mkdir -p /opt/godata/backups`.
2. Troque o **Local**, como acima, e salve.
3. Em **Ações rápidas > Criar backup**, faça um backup e confira se o arquivo apareceu na pasta.

No Docker, o caminho é ajustado sozinho a cada início. Nos dois casos, refaça o agendamento do `crontab`, que não vem
com o banco.

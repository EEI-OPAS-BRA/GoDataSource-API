# Manual de instalação do Go.Data

[English](../en/installation.md) · [Verificações](verificacoes.md) · [Pós-instalação](pos-instalacao.md) ·
[Atualização](atualizacao.md) · [Backup](backup.md)

## Aviso

- Esta distribuição é uma derivação (fork) do Go.Data da OMS. Não é uma versão da OMS e não tem o seu endosso.
- O software é fornecido no estado em que se encontra, sem garantias, sob a licença GPL-3.0.
- Este manual é um guia para uma instalação nova, num servidor limpo. Adapte os comandos ao seu ambiente e às regras da
  sua instituição.
- Se já existe um Go.Data em uso, veja antes [Se você já tem um Go.Data](#se-você-já-tem-um-godata).
- Quem opera a instalação é responsável pelos dados, pelos backups, pela segurança do servidor, pelo controle de
  acesso e pelo cumprimento da legislação de proteção de dados.
- Problemas devem ser relatados nas [issues do repositório](https://github.com/EEI-OPAS-BRA/GoDataSource-API/issues).

## Antes de começar

Requisitos mínimos do servidor:

- Ubuntu Server 22.04 de 64 bits. Com Docker, também serve o 24.04.
- Processador de 2 núcleos, com as instruções AVX (exigidas pelo MongoDB 7.0).
- 4 GB de memória e 20 GB livres em disco.
- Acesso à internet.
- Um usuário com `sudo`, que não seja o `root`. Só use `sudo` nos comandos em que ele aparece.

Para conferir o servidor, veja [Verificações](verificacoes.md).

Há duas formas de instalar. Escolha uma:

- [1. Instalação com pm2](#1-instalação-com-pm2): o MongoDB e o Go.Data rodam direto no servidor.
- [2. Instalação com Docker](#2-instalação-com-docker): o MongoDB e o Go.Data rodam em contêineres.

Depois, siga para o [primeiro acesso](#3-primeiro-acesso).

Os comandos instalam a versão `2026.10.0` na pasta `/opt/godata`. Use sempre uma versão estável. As versões com `-rc` no
nome são candidatas, para teste, e na [página de versões](https://github.com/EEI-OPAS-BRA/GoDataSource-API/releases)
aparecem marcadas como **Pre-release**: não as use em produção. Para outra versão estável, troque o número na linha
`VERSAO=` e, no Docker, também no `.env`.

### Se você já tem um Go.Data

Recomendamos uma instalação limpa, se possível numa VM nova. A VM antiga fica intacta e serve de retorno, se algo der
errado.

Separe uma janela de manutenção, avise os usuários e pare o Go.Data atual. Troque `godata` pelo nome mostrado em
`pm2 list`:

```bash
pm2 stop godata
```

Faça um backup do banco, trocando `go-data` pelo nome do seu banco:

```bash
mongodump --db go-data --out backup-godata-preinstall/
```

Se o MongoDB pede senha, acrescente `--username` com o usuário e `--authenticationDatabase admin`.

Guarde fora da VM antiga esse backup e a pasta `server` do Go.Data atual, que tem a configuração e os anexos. Para
levar os dados para a instalação nova, siga o [manual de atualização](atualizacao.md).

## 1. Instalação com pm2

### 1.1. Pré-requisitos

**Pacotes do sistema**

```bash
sudo apt update
sudo apt install -y build-essential curl wget nano
```

**MongoDB 7.0**

Siga a [documentação oficial do MongoDB 7.0](https://www.mongodb.com/docs/v7.0/tutorial/install-mongodb-on-ubuntu/),
escolhendo Ubuntu 22.04 (Jammy) e a versão mais recente (Latest Release). Depois, ligue o MongoDB:

```bash
sudo systemctl enable --now mongod
```

Confira a versão, que deve começar com `7.0`:

```bash
mongosh --quiet --eval "db.version()"
```

**Node.js 22, pelo nvm**

```bash
curl -o- https://raw.githubusercontent.com/nvm-sh/nvm/v0.42.0/install.sh | bash
```

Feche o terminal, abra de novo e instale o Node.js:

```bash
nvm install 22
node --version
```

**pm2**

```bash
npm install -g pm2@7
```

### 1.2. Crie as pastas

```bash
sudo mkdir -p /opt/godata
sudo chown $USER: /opt/godata
chmod 750 /opt/godata
cd /opt/godata
mkdir versions config backups dumps
```

### 1.3. Baixe o Go.Data

```bash
VERSAO=2026.10.0
cd /opt/godata/versions
wget https://github.com/EEI-OPAS-BRA/GoDataSource-API/releases/download/v$VERSAO/godata-$VERSAO.tar.gz
tar -xzf godata-$VERSAO.tar.gz
mv godata-$VERSAO $VERSAO
ln -sfn versions/$VERSAO /opt/godata/atual
```

O atalho `atual` aponta para a versão em uso. Agora instale as dependências:

```bash
cd /opt/godata/atual
npm ci --omit=dev
```

Avisos (`npm warn`) são esperados.

### 1.4. Configure

Crie o arquivo de configuração:

```bash
nano /opt/godata/config/config.json
```

Cole o conteúdo abaixo e ajuste os valores:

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

- `host`: com `0.0.0.0`, o Go.Data atende na rede. Se houver um proxy (nginx, por exemplo) na mesma VM, use `127.0.0.1`.
- `port`: porta do Go.Data no servidor.
- `public`: endereço que os usuários abrem no navegador, usado nos links dos e-mails. Troque `127.0.0.1` pelo IP da VM
  ou pelo seu domínio. Se você tem domínio com HTTPS, use `"protocol": "https"`, o domínio em `"host"` (por exemplo,
  `"godata.exemplo.gov.br"`) e `"port": ""`. Isso só informa o endereço: o certificado HTTPS fica no seu proxy.
- `authToken.ttl`: tempo de login, em segundos. Depois desse tempo sem uso, a pessoa precisa entrar de novo. `3600` é 1
  hora. O padrão do Go.Data é `600` (10 minutos).
- `timezone`: fuso horário. Defina antes de cadastrar dados.
- `alternateUniqueIdentifierQueryOnImport`: com `true`, a importação de planilha atualiza o registro que já existe, em
  vez de tratá-lo como novo. Veja [como funciona](#atualizar-registros-pela-importação).

Atenção às aspas e às vírgulas. Depois, aplique a configuração:

```bash
cd /opt/godata/atual
node deploy/lib/merge-config.js --defaults deploy/defaults --overrides /opt/godata/config --server-dir server
```

O comando não mostra nada quando dá certo. Execute-o de novo sempre que mudar um arquivo da pasta `config`.

### 1.5. Crie o banco de dados

**Atenção:** o `init-database` apaga tudo o que houver no banco. Use só numa instalação nova. Confira antes se o banco
está vazio:

```bash
cd /opt/godata/atual
node deploy/lib/db-state.js db-empty --datasources server/datasources.json
```

Se a resposta for `no`, o banco já tem dados: pare aqui. Só continue se for `yes`:

```bash
npm run init-database
```

Leva alguns minutos. Avisos (warnings) podem aparecer e não interferem na instalação.

### 1.6. Inicie o Go.Data

```bash
cd /opt/godata/atual
pm2 start npm --name godata --time -- start
pm2 status
```

O processo `godata` deve aparecer como `online`. Siga para o [primeiro acesso](#3-primeiro-acesso).

## 2. Instalação com Docker

### 2.1. Pré-requisitos

Instale o Docker pela [documentação oficial](https://docs.docker.com/engine/install/ubuntu/). Depois, siga o
[passo para usar o Docker sem sudo](https://docs.docker.com/engine/install/linux-postinstall/).

Confira, sem `sudo`:

```bash
docker ps
docker compose version
```

### 2.2. Crie a pasta e baixe os arquivos

```bash
sudo mkdir -p /opt/godata
sudo chown $USER: /opt/godata
chmod 750 /opt/godata
cd /opt/godata
mkdir config dumps
```

```bash
VERSAO=2026.10.0
wget https://github.com/EEI-OPAS-BRA/GoDataSource-API/archive/refs/tags/v$VERSAO.tar.gz
tar -xzf v$VERSAO.tar.gz
cp -r GoDataSource-API-$VERSAO/deploy .
cp -r deploy/docker/docker-compose.yml deploy/docker/mongo-init .
cp deploy/docker/.env.example .env
chmod 600 .env
```

### 2.3. Defina a versão e as senhas

O MongoDB precisa de duas senhas: a do administrador e a que o Go.Data usa para se conectar. Execute este comando duas
vezes e copie os dois resultados:

```bash
openssl rand -hex 24
```

Abra o arquivo `.env`:

```bash
nano /opt/godata/.env
```

Deixe as linhas do arquivo assim, com uma senha gerada em cada linha `PASSWORD`:

```text
GODATA_VERSION=2026.10.0
GODATA_BIND=0.0.0.0
GODATA_PORT=3000
GODATA_DB=go-data
MONGO_ROOT_PASSWORD=cole-aqui-a-primeira-senha
GODATA_MONGO_PASSWORD=cole-aqui-a-segunda-senha
```

Salve com CTRL+O e Enter, e saia com CTRL+X.

- `GODATA_BIND`: com `0.0.0.0`, o Go.Data atende na rede. Se houver um proxy na mesma VM, use `127.0.0.1`. Controle o
  acesso à porta no firewall da rede, porque o Docker abre a porta mesmo com o `ufw` ligado na VM.
- Não mude as senhas depois do primeiro início: o MongoDB só as lê uma vez.

### 2.4. Configure

Crie o arquivo de configuração:

```bash
nano /opt/godata/config/config.json
```

Cole o conteúdo abaixo e ajuste os valores:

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

- `public`: endereço que os usuários abrem no navegador, usado nos links dos e-mails. Troque `127.0.0.1` pelo IP da VM
  ou pelo seu domínio. Se você tem domínio com HTTPS, use `"protocol": "https"`, o domínio em `"host"` (por exemplo,
  `"godata.exemplo.gov.br"`) e `"port": ""`. Isso só informa o endereço: o certificado HTTPS fica no seu proxy.
- `authToken.ttl`: tempo de login, em segundos. Depois desse tempo sem uso, a pessoa precisa entrar de novo. `3600` é 1
  hora. O padrão do Go.Data é `600` (10 minutos).
- `timezone`: fuso horário. Defina antes de cadastrar dados.
- `alternateUniqueIdentifierQueryOnImport`: com `true`, a importação de planilha atualiza o registro que já existe, em
  vez de tratá-lo como novo. Veja [como funciona](#atualizar-registros-pela-importação).

### 2.5. Inicie o Go.Data

```bash
cd /opt/godata
docker compose up -d
docker compose logs -f godata
```

No primeiro início, o banco de dados é criado sozinho, o que leva alguns minutos. Espere a linha
`starting Go.Data 2026.10.0` e saia do log com CTRL+C. Siga para o primeiro acesso.

## 3. Primeiro acesso

Abra `http://IP-DA-VM:3000` no navegador e entre com:

- E-mail: `admin@who.int`
- Senha: `admin`

Faça isso logo depois de iniciar o Go.Data e antes de liberar o endereço aos usuários, porque essa senha inicial é
pública. O sistema pede a troca no primeiro acesso: escolha uma senha forte. Para usar o sistema em português, abra o
menu do usuário, no canto superior direito, e clique em **Language**.

Depois, crie um usuário para cada pessoa e não compartilhe o `admin@who.int`.

A instalação está pronta. Veja agora a [pós-instalação](pos-instalacao.md), com o início automático e o backup diário.

## 4. Arquivos de configuração

O Go.Data lê dois arquivos da pasta `server`:

- `config.json`: opções do sistema, como o endereço, o fuso horário e o tempo de login.
- `datasources.json`: conexão com o MongoDB (chave `mongoDb`) e servidor de e-mail (chave `email`), usado na troca de
  senha.

Não edite esses dois arquivos, porque eles são gerados de novo a cada atualização e, no Docker, também a cada início: o
que foi mudado neles se perde. Os seus valores ficam na pasta
`/opt/godata/config`, em arquivos com os mesmos nomes, só com as chaves que você quer mudar. O resto vem do padrão da
versão.

Depois de mudar um arquivo dessa pasta, aplique:

- **pm2:** execute de novo o comando do fim do passo 1.4 e reinicie com `pm2 restart godata`.
- **Docker:** reinicie com `docker compose restart godata`. A conexão com o MongoDB vem do `.env`, então o
  `datasources.json` só é usado para o e-mail.

### Atualizar registros pela importação

A chave `alternateUniqueIdentifierQueryOnImport` diz quais registros a importação de planilha reconhece e atualiza:

- `case` e `contact`: casos e contatos, pelo ID (a coluna CASE ID, no caso). Com `false`, o que já existe é recusado com
  `The visual identifier ... is not unique`.
- `labResult`: resultados de laboratório, pelo ID da amostra. Se uma amostra pode ter mais de um exame no seu serviço, use
  `false`: com `true`, o exame importado depois substitui o anterior.
- `contactOfContact`: contatos de contatos, pelo ID.

Para atualizar, a planilha também precisa da coluna "Atualizado em", com data e hora mais recentes que as do registro.
Escreva como texto, no horário UTC (três horas a mais que o de Brasília): 19h04 de 23/12/2026 é
`2026-12-23T22:04:47.000Z`. Com uma data mais antiga, a linha conta como importada, mas o registro não muda.

Para conferir o que está valendo:

- **pm2:** `grep -A 6 alternateUnique /opt/godata/atual/server/config.json`
- **Docker:** `docker compose exec godata grep -A 6 alternateUnique server/config.json`

### Chave da API (`apiKey`)

É um código que a tela do Go.Data envia à API para abrir a página de login. Ele precisa ser igual nos dois lados: no
`config.json` e no arquivo `client/dist/assets/runtime-config.json`. Se for diferente, a página de login não abre.

Os dois já vêm com o mesmo valor padrão, e você pode mantê-lo. A chave não é uma senha e não protege os dados, porque
qualquer navegador consegue lê-la.

Para trocar, acrescente a chave em `/opt/godata/config/config.json`:

```json
"apiKey": "sua-chave"
```

No Docker, basta reiniciar. No pm2, aplique com este comando, e repita-o depois de cada atualização:

```bash
cd /opt/godata/atual
node deploy/lib/merge-config.js --defaults deploy/defaults --overrides /opt/godata/config --server-dir server --runtime-config client/dist/assets/runtime-config.json
pm2 restart godata
```

## 5. Problemas comuns

- **O MongoDB não inicia:** veja o motivo com `sudo tail -n 50 /var/log/mongodb/mongod.log`. Um processador sem AVX é
  a causa mais comum.
- **O Go.Data não abre no pm2:** veja o motivo com `pm2 logs godata`.
- **O Go.Data não abre no Docker:** veja o motivo com `docker compose logs godata`. Se a primeira criação
  do banco foi interrompida, recomece: na pasta `/opt/godata`, execute `docker compose down`,
  `sudo mv data data-antiga` e `docker compose up -d`.
- **`Configured backup location ... is not OK`:** a pasta dos backups automáticos não existe neste servidor. É comum
  depois de trocar de VM. Siga a [pós-instalação](pos-instalacao.md#32-backups-pela-tela-do-sistema).
- **`invalid JSON`:** há um erro de aspas ou vírgula no arquivo indicado. A mensagem mostra a linha e a coluna.
- **`permission denied` num comando `docker`:** saia do servidor e entre de novo, para o grupo `docker` valer.

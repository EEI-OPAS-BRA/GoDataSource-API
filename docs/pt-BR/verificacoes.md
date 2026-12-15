# Verificações do Go.Data

[English](../en/checks.md) · [Instalação](instalacao.md) · [Pós-instalação](pos-instalacao.md) ·
[Atualização](atualizacao.md)

Estes comandos só leem o servidor, não alteram nada.

## Antes da instalação

```bash
lsb_release -d
grep -m1 -wo avx /proc/cpuinfo
free -h
df -h /opt
```

- Ubuntu 22.04 (pm2 ou Docker) ou 24.04 (só Docker).
- `avx`. Sem essa linha, o MongoDB 7.0 não roda. Numa máquina virtual, peça o tipo de processador `host`.
- Pelo menos 4 GB de memória total e 20 GB livres em disco.

## Depois da instalação ou da atualização

No pm2, o MongoDB deve estar `active` e o processo `godata`, `online`:

```bash
systemctl is-active mongod
pm2 status
```

No Docker, `mongo` e `godata` devem estar `healthy`:

```bash
cd /opt/godata
docker compose ps
```

Nos dois casos, o Go.Data responde com uma linha que começa com `{"started":`:

```bash
curl http://127.0.0.1:3000/status
```

No navegador:

- A tela de login mostra `2.51.0 - build 2026.10.0`.
- Um backup criado em **Sistema > Backups** termina com o status **Sucesso**.

## Antes da atualização

```bash
lsb_release -d
df -h /opt
```

No pm2, veja a versão do MongoDB e a pasta da API em uso (`exec cwd`). Troque `godata` pelo nome mostrado em
`pm2 list`:

```bash
mongod --version
pm2 describe godata | grep cwd
```

No Docker, veja a versão em uso:

```bash
cd /opt/godata
docker compose images
```

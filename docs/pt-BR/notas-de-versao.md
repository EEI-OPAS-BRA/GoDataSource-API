# Notas de versão

Todas as mudanças relevantes para quem usa ou administra o Go.Data estão neste arquivo, da versão mais recente para
a mais antiga. As versões seguem o calendário de publicação (`ANO.MÊS.CORREÇÃO`) e indicam a versão do Go.Data da OMS
usada como base.

[English](../en/release-notes.md)

## 2026.10.1 (base OMS 2.51.0)

Publicada em dezembro de 2026.

### Resumo

Versão de correção da importação de planilhas. A tela não muda.

### Correções

- A importação volta a atualizar os casos que já existem quando a planilha tem uma coluna "ID" de outro sistema. O caso
  é encontrado pelo ID do caso, em vez de ser recusado com `The visual identifier ... is not unique`.
- As datas em células de data do Excel deixam de ser gravadas com um dia a menos em servidores com o fuso do Brasil.
  Vale para arquivos `.xlsx`, `.xls` e `.ods`. Datas já importadas não são alteradas.
- Um contato que já existe não é mais excluído quando a linha da planilha aponta para um caso não encontrado.

### Mudanças de comportamento

- A importação passa a atualizar, por padrão, casos, contatos e resultados de laboratório que já existem, quando
  "Atualizado em" é mais recente. Um resultado com o mesmo ID de amostra substitui o anterior. Para desligar, use
  `false` na chave `alternateUniqueIdentifierQueryOnImport` do
  [`config.json`](instalacao.md#4-arquivos-de-configuração).

### Instalação e compatibilidade

- Para atualizar a partir da 2026.10.0, siga a troca de versão do [manual de atualização](atualizacao.md).
- Os manuais reforçam o `npm run migrate-database` na atualização e trazem a revisão da pasta dos backups automáticos
  depois de trocar de servidor.

## 2026.10.0 (base OMS 2.51.0)

Publicada em 15 de dezembro de 2026.

### Resumo

Primeira versão estável distribuída para as instalações estaduais e municipais. É baseada no Go.Data 2.51.0 da OMS
e reúne adaptações para a vigilância no Brasil: visibilidade geográfica pelo endereço de notificação e pela cadeia de
residência, criação de registros entre municípios, novos campos de endereço, datas no padrão brasileiro e tradução
completa para o português.

### Novidades

- Visibilidade geográfica configurável por surto. Além do município de residência, a equipe passa a acessar os casos
  pelo endereço de notificação e os contatos diretos dos casos residentes no seu território.
- Criação de casos e contatos com endereço em outro município, configurável por surto, também na criação individual
  de contatos.
- Campos de endereço Logradouro, Número, Complemento e Bairro, habilitados por surto na configuração de campos. Os
  valores são salvos e exibidos no cadastro.
- Campos de endereço opcionais por surto e opção de impedir a exclusão de endereços.
- Opção "Expandido por padrão" na configuração de campos do surto, para que listas do cadastro, como Documentos,
  apareçam abertas sem clique adicional.
- Datas e horas exibidas e exportadas no formato configurado no servidor, com opção de exportar datas sem horário.
- Edição em massa das respostas de questionário de contatos, configurável por surto.
- Colunas de localização por tipo de endereço nas listas de casos, contatos e relacionamentos, com filtro de
  localização por tipo de endereço.
- Novas colunas na lista de relacionamentos: classificação, data de notificação, data de início dos sintomas e equipe
  de acompanhamento, também disponíveis na exportação.
- Pesquisa sem distinção entre maiúsculas e minúsculas.
- Consulta de contatos e seus relacionamentos pela API, com o atalho "Consulta via API" na tela de contatos.
- Tradução completa para o português do Brasil, reaplicada a cada atualização do banco de dados.

### Correções

- As cadeias de transmissão seguem a mesma visibilidade geográfica das listas.
- Os filtros das cadeias de transmissão por localização, classificação e faixa etária retornam apenas os registros
  selecionados.
- As cadeias de transmissão voltam a ser geradas quando há filtro de datas.
- Registros cadastrados apenas com endereço de notificação passam a ser vistos somente pelas equipes do local de
  notificação, e não mais por todas as equipes do surto.
- O painel de acompanhamentos deixa de apresentar erro para contatos sem residência habitual.
- A lista de localizações é atualizada imediatamente ao trocar de surto.
- Surtos e modelos deixam de ser substituídos indevidamente.
- O filtro de usuário responsável passa a listar usuários com acesso a todos os surtos, e o e-mail continua visível ao
  lado do nome.
- A importação de casos e contatos passa a mapear o usuário responsável.
- Os acompanhamentos passam a ser gerados e exibidos para todas as pessoas que o surto permite ao usuário ver,
  inclusive as de fora da sua área.

### Mudanças de comportamento

- O endereço de residência habitual passa a ser obrigatório para casos e contatos, exceto em surtos configurados com
  endereço opcional.
- Usuários com restrição geográfica recebem acesso negado ao abrir diretamente registros fora do seu território.
- Pessoas fora do território do usuário aparecem nas cadeias de transmissão de forma mascarada, identificadas apenas
  pelo ID visual, e seus nomes são omitidos nos relacionamentos.
- Quem cria usuários vê e atribui apenas as permissões que possui. Administradores do sistema mantêm todas as
  permissões e veem todos os surtos.
- A localização passa a ser obrigatória na criação de contatos em grupo.
- Os textos em português dos termos do sistema são regravados a cada atualização do banco. Traduções personalizadas
  por importação de planilha nesses termos são substituídas.
- A tela de login e o menu lateral passam a exibir "build 2026.10.0" ao lado da versão.

### Instalação e compatibilidade

- Base: Go.Data 2.51.0 da OMS.
- Duas formas de instalar: com pm2, no Ubuntu 22.04, com Node.js 22 e MongoDB 7.0; ou com Docker, no Ubuntu 22.04 ou
  24.04, com a imagem publicada. O passo a passo está no [manual de instalação](instalacao.md).
- Atualização a partir de qualquer versão 2.x da OMS instalada pelo código-fonte ou pelo instalador da OMS. As
  migrações do banco de dados são executadas na atualização e não têm desfazer automático, por isso o backup é
  obrigatório. Servidores com MongoDB anterior ao 7.0 fazem uma instalação limpa e trazem os dados pelo backup.
- O passo a passo da atualização, com backup e retorno à versão anterior, está no
  [manual de atualização](atualizacao.md).

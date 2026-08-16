# Spec: perfis isolados de provedor

Módulo: `provider-profiles`  
Status: implementado e validado no Linux em 2026-08-16

## Objetivo

Permitir que o ClaudeBR inicie dois papéis Claude Code sem compartilhar credenciais ou configuração:

- **Principal:** usa a assinatura Anthropic e o diretório padrão `~/.claude`.
- **Implementador:** usa um diretório exclusivo, inicialmente `~/.claudebr/profiles/implementer`, configurado pelo usuário para acessar o OmniRoute e um modelo econômico.

O módulo não escolhe ainda o modelo por papel nem executa o fluxo plano → implementação → revisão. Ele entrega o limite de segurança e a interface interna que os módulos seguintes usarão.

O primeiro alvo de execução e validação é Linux. A resolução dos caminhos deve usar APIs portáveis do Node.js para não bloquear a validação posterior no Windows.

## Tech stack

- Node.js `>=22.13.0`
- TypeScript `5.9.3`, modo estrito e ESM
- `@anthropic-ai/claude-agent-sdk` `0.3.222`
- Testes nativos do Node.js, compilados por `tsconfig.test.json`

## Contrato funcional

### Perfil principal

- Usa o diretório Claude padrão do usuário; nenhum arquivo é copiado para o repositório.
- Não recebe `ANTHROPIC_BASE_URL`, `ANTHROPIC_AUTH_TOKEN`, `ANTHROPIC_API_KEY` nem seletores de modelo provenientes do perfil implementador.
- Pode usar as credenciais locais já administradas pelo Claude Code.
- Uma configuração de gateway herdada pelo processo não pode fazer o perfil declarado como assinatura ser silenciosamente redirecionado. A inicialização deve falhar com diagnóstico claro.

### Perfil implementador

- Usa um `CLAUDE_CONFIG_DIR` distinto do principal.
- O diretório é configurado fora do repositório e nunca é servido ao navegador.
- O ClaudeBR não copia, importa nem encaminha credenciais OAuth da assinatura.
- Se o perfil implementador contiver um arquivo de credenciais da assinatura, a validação falha antes de iniciar uma tarefa.
- Endpoint, token e aliases de modelo continuam sob responsabilidade da configuração local desse perfil. Segredos não fazem parte do objeto enviado à interface.
- O processo recebe apenas o ambiente necessário ao CLI e o `CLAUDE_CONFIG_DIR` daquele perfil. Variáveis Anthropic sensíveis herdadas são removidas antes da criação do processo; a configuração exclusiva pode então aplicar as variáveis do gateway.

### Registro local

O backend expõe apenas metadados seguros de perfis conhecidos:

```ts
export type ClaudeProviderProfile = {
  id: 'primary' | 'implementer'
  role: 'subscription' | 'gateway'
  configDir: string
  label: string
}

export type ProviderProfileStatus = {
  id: ClaudeProviderProfile['id']
  ready: boolean
  issue?: 'missing-config' | 'directory-collision' | 'credential-collision' | 'route-collision' | 'unavailable'
}
```

O token, o conteúdo de `settings.json` e o conteúdo de arquivos de credenciais nunca aparecem nesses tipos, em logs, eventos NDJSON, respostas HTTP ou armazenamento do navegador.

### Ambiente do Agent SDK

O Agent SDK trata `Options.env` como o ambiente completo do processo filho, não como uma extensão implícita. Portanto, a construção deve ser explícita e testável:

```ts
const env = buildClaudeEnvironment({
  inherited: process.env,
  profile,
})

const claudeQuery = query({
  prompt,
  options: {
    cwd,
    env,
    settingSources: ['user', 'project', 'local'],
  },
})
```

`settingSources` deve preservar as instruções e configurações do projeto selecionado. Sob `CLAUDE_CONFIG_DIR`, a fonte `user` aponta para o diretório isolado do respectivo perfil e carrega seu `settings.json`; as fontes `project` e `local` preservam `CLAUDE.md` e as configurações do projeto. Os testes devem provar que a fonte `user` do implementador não resolve para `~/.claude`.

## Comandos

```bash
# desenvolvimento web
npm run dev

# compilação
npm run build

# testes
npm test

# verificação obrigatória antes de concluir mudanças
npm run check
```

## Estrutura do projeto

```text
src/provider-profiles.ts       resolução, validação e ambiente seguro dos perfis
src/provider-profiles.test.ts  testes unitários de isolamento e sanitização
src/cli.ts                     consumidor do perfil principal no terminal
src/web-server.ts              consumidor dos perfis no backend web
web/                           recebe apenas status e rótulos seguros
README.md                      configuração manual e diagnóstico dos perfis
```

Os caminhos são propostos; qualquer alteração durante o plano deve atualizar primeiro esta especificação.

## Estilo de código

- Tipos explícitos nas fronteiras e uniões literais para estados finitos.
- Funções puras para resolução, validação e sanitização; efeitos de filesystem ficam em uma camada curta.
- Erros apresentados ao usuário em português do Brasil; nomes técnicos e variáveis permanecem intactos.
- Nenhum `any`, mutação global ou alteração de `process.env`.

```ts
export function assertProfileIsolation(
  primary: ClaudeProviderProfile,
  implementer: ClaudeProviderProfile,
): void {
  if (primary.configDir === implementer.configDir) {
    throw new Error('Os perfis principal e implementador precisam usar diretórios diferentes.')
  }
}
```

## Estratégia de testes

Testes unitários devem começar antes da implementação e comprovar:

1. diretórios iguais são recusados;
2. o ambiente do implementador não herda token, chave, endpoint nem aliases de modelo Anthropic;
3. o ambiente principal não recebe variáveis do gateway implementador;
4. variáveis operacionais necessárias, como `PATH`, são preservadas;
5. um perfil gateway com credencial de assinatura é recusado sem ler ou exibir seu conteúdo;
6. metadados serializados nunca incluem segredos nem conteúdo de configuração;
7. caminhos usam o diretório pessoal resolvido pelo Node.js, sem concatenar separadores específicos do Linux;
8. o SDK recebe o `CLAUDE_CONFIG_DIR` e as fontes `user`, `project` e `local`, com a fonte `user` resolvida dentro do perfil correto;
9. falhas produzem diagnóstico em português e não iniciam uma consulta paga.

Depois dos testes unitários, um teste de integração com processo falso deve capturar o ambiente recebido. A validação manual em Linux deve iniciar cada perfil, confirmar o provedor/modelo reportado e demonstrar que encerrar um não altera o outro.

`npm run check` deve terminar com código zero antes da conclusão do módulo.

## Limites

### Sempre fazer

- Resolver caminhos com `node:os` e `node:path`.
- Tratar o navegador como entrada não confiável; ele escolhe apenas IDs conhecidos.
- Redigir segredos e limitar diagnósticos a nomes de variáveis e categorias de erro.
- Preservar a decisão de permissão do usuário; este módulo não concede ferramentas automaticamente.
- Manter compatibilidade com projetos que usam `CLAUDE.md`, `.claude/settings.json`, skills, agents, hooks e MCPs de projeto.
- Atualizar README e testes quando o contrato dos perfis mudar.

### Perguntar antes

- Adicionar dependência npm.
- Criar uma tela que receba ou persista tokens.
- Alterar arquivos em `~/.claude`, `~/.claudebr` ou qualquer diretório fora do repositório.
- Migrar automaticamente uma configuração existente do OmniRoute.
- Mudar a localização padrão dos perfis depois que ela for publicada.

### Nunca fazer

- Copiar `.credentials.json`, cookies, OAuth, API keys ou tokens entre perfis.
- Colocar segredos no repositório, `localStorage`, URL, logs ou eventos do chat.
- Modificar variáveis de ambiente globais, do shell ou do usuário.
- Usar o endpoint externo para o perfil principal quando ele estiver declarado como assinatura.
- Contornar perguntas de permissão do Claude Code.
- Implementar nesta etapa seleção de modelos, orquestração por papéis, cards ou loop automático.

## Critérios de sucesso

- O perfil principal continua funcionando com a assinatura existente sem qualquer alteração em `~/.claude`.
- O perfil implementador pode ser sondado com seu próprio diretório e gateway sem acessar credenciais do principal.
- Os dois perfis podem ser iniciados na mesma execução do ClaudeBR e reportam identidades de rota independentes.
- Uma colisão de diretório, credencial ou rota bloqueia somente o perfil inválido e apresenta correção acionável.
- Nenhum segredo atravessa a API web ou aparece no chat.
- As instruções, skills, hooks e MCPs do projeto continuam disponíveis para o perfil implementador, conforme as fontes de configuração escolhidas.
- Todos os testes automatizados passam e a validação manual Linux é registrada no README.

## Fontes oficiais e evidências

- `CLAUDE_CONFIG_DIR` substitui o local em que o Claude Code guarda configurações, dados e plugins, permitindo configurações isoladas: https://code.claude.com/docs/en/env-vars
- A estrutura do diretório Claude inclui credenciais, histórico, configurações e plugins; o diretório pode ser alterado por `CLAUDE_CONFIG_DIR`: https://code.claude.com/docs/en/claude-directory
- O Claude Code documenta gateways LLM por `ANTHROPIC_BASE_URL` e variáveis de autenticação: https://code.claude.com/docs/en/llm-gateway
- A seleção de modelos aceita aliases e identificadores aceitos pelo endpoint configurado: https://code.claude.com/docs/en/model-config
- O tipo `Options` da versão instalada do Agent SDK documenta que `env` assume por padrão `process.env` e que, quando informado, deve incluir as variáveis que o processo filho necessita. Essa evidência está no `sdk.d.ts` instalado com `@anthropic-ai/claude-agent-sdk` `0.3.222`.

A documentação oficial comprova o mecanismo de isolamento e de gateway, mas não garante compatibilidade específica entre DeepSeek Flash V4 e OmniRoute, nem oferece garantia sobre políticas de conta da Anthropic. Essa combinação permanece **não verificada** até um probe local, e nenhuma credencial da assinatura deverá ser enviada ao gateway durante essa validação.

## Decisões aprovadas

1. O diretório padrão será `~/.claudebr/profiles/implementer`.
2. O MVP apenas detectará uma configuração criada manualmente nesse diretório; não haverá formulário web para token.
3. Um perfil implementador inválido bloqueará a implementação quando esse papel tiver sido escolhido explicitamente. Planejamento e revisão com o perfil principal continuam disponíveis.

# Fixtures do spike

Os testes criam workspaces temporários em `/tmp` e os removem no final. Não há
credenciais, imagens do usuário ou arquivos de projeto reais versionados nesta
pasta.

Os testes offline usam workspaces temporários. A fase final oficial precisou
de um `cwd` normal do projeto e de um ambiente fora do sandbox, porque o
servidor autentica pelo estado oficial do Antigravity e pode abrir comunicação
localhost; o relatório não copia esse estado. O workspace real deve ser
fornecido explicitamente ao runner e precisa ser gravável antes de qualquer
repetição autenticada.

`multimodal-probe.svg` é um fixture sintético versionado para testes offline.
Os anexos da fase final foram gerados no próprio runner: texto, blob binário e
um WAV de silêncio. Os bytes binários não são versionados nem registrados no
log, que usa `<BINARY_DATA_REDACTED>`.

# Proteção dos dados armazenados no IndexedDB

Documento separado da criptografia de backups, conforme solicitado. Descreve como o acesso e os dados ficam
protegidos **dentro do navegador**, o que já está implementado na Fase 1 e o que será aplicado nas fases seguintes.
Código: `src/infra/crypto/`, `src/infra/auth/` · Testes: `tests/integration/crypto.test.ts`, `tests/integration/auth.test.ts`.

## 1. Hierarquia de chaves

```
senha do administrador ──PBKDF2-SHA256 (600.000 it.)──► KEK-senha ───────┐
                                                                         ├─ AES-256-GCM protege ─► Chave Mestra (MK)
chave de recuperação (160 bits) ──HKDF-SHA256──► KEK-recuperação ─────────┘   (256 bits aleatórios)

MK ──HKDF-SHA256 ("armovig/data-key/v1")────────► chave de dados   (AES-256-GCM, não exportável)
MK ──HKDF-SHA256 ("armovig/blind-index-key/v1")─► chave de índice  (HMAC-SHA256, não exportável)
```

- A **MK** é gerada uma vez, na configuração inicial, e **nunca é gravada em claro**. No IndexedDB ficam somente
  duas cópias **cifradas** dela (tabela `keyring`): uma pela senha, outra pela chave de recuperação.
- Cada cópia usa sal e IV próprios e um AAD distinto (`…/password-wrap`, `…/recovery-wrap`).
- No login, a MK é decifrada, usada **imediatamente** para derivar as chaves de sessão não exportáveis e o buffer
  é sobrescrito com zeros (melhor esforço — ver Limites).
- As chaves de sessão vivem apenas na memória da aba. Bloqueio manual, por inatividade, recarregar a página ou
  restaurar backup as descartam.

## 2. Senha e chave de recuperação (B8)

| Operação                        | O que acontece                                                                                         | Dados                            |
| ------------------------------- | ------------------------------------------------------------------------------------------------------ | -------------------------------- |
| Configuração inicial            | Gera MK e chave de recuperação; mostra a chave; só grava após confirmação                              | —                                |
| Login                           | Senha → KEK → decifra MK. Falha de autenticação GCM = senha incorreta                                  | Intactos                         |
| Trocar senha                    | Exige senha atual; re-embrulha a MK com a nova senha                                                   | **Não são recifrados**; intactos |
| Recuperar acesso                | Chave de recuperação → decifra MK → nova senha + **nova** chave de recuperação; grava após confirmação | **Preservados** (a MK não muda)  |
| Gerar nova chave de recuperação | Exige senha atual; a anterior deixa de funcionar                                                       | Intactos                         |

- **Chave de recuperação**: 20 bytes aleatórios (160 bits), exibidos em Base32 Crockford em 8 grupos de 4
  caracteres. Tolerante a minúsculas, espaços e às confusões I/L→1 e O→0. Por ter alta entropia, a KEK é
  derivada com HKDF (sem custo de iterações).
- **Tentativas incorretas** (senha ou chave): 5 livres; depois espera de 30 s, dobrando até 15 min. Toda falha
  é auditada. É uma barreira para a interface; contra quem copia o banco, a defesa é o custo do PBKDF2.
- **Parâmetros validados antes de derivar (0.1.1):** o chaveiro inteiro é conferido antes de qualquer cálculo
  (iterações PBKDF2 de 600.000 a 10.000.000, sais de 16 bytes, IVs de 12 bytes, blocos de 48 bytes, contexto
  HKDF exato). Chaveiro adulterado ⇒ mensagem de chaveiro inválido, imediata, sem contar como tentativa.
- **Não existe recuperação sem a senha ou a chave.** Se ambas forem perdidas, a única saída é restaurar um
  backup e usar a senha/chave vigentes naquele backup.

## 3. O que está cifrado hoje (Fase 1)

| Dado                                                       | Situação                                                                                                |
| ---------------------------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| Chave mestra                                               | Cifrada (AES-256-GCM), duas vezes                                                                       |
| Senha do administrador                                     | **Não armazenada** (nem hash) — apenas protege a MK                                                     |
| Chave de recuperação                                       | **Não armazenada** — apenas protege a MK                                                                |
| Nome do administrador, configurações, histórico de backups | Em claro (não sensíveis)                                                                                |
| Auditoria                                                  | Em claro, **com mascaramento** de campos sensíveis (senha, material de chave, CPF, dados bancários/PIX) |

A Fase 1 ainda não armazena dados pessoais de funcionários ou clientes.

## 4. Cifragem de campos sensíveis (pronta para a Fase 2)

Implementada e testada em `src/infra/crypto/fieldCipher.ts`; será aplicada pelos repositórios ao criar os
cadastros:

- `encryptField / decryptField`: AES-256-GCM com a chave de dados e **AAD = tabela + campo + ID do registro**.
  Um valor copiado para outro registro ou campo não decifra (teste: `crypto.test.ts`).
- `blindIndex`: HMAC-SHA256 do valor normalizado, com propósito separado (ex.: `cpf`). Permite **CPF único** e
  busca exata **sem guardar o CPF em claro**.

Campos previstos para cifragem (a confirmar na Fase 2): CPF (+ índice cego), RG, dados bancários e PIX,
contato de emergência, anexos/documentos pessoais. Nomes, cargos, postos e valores operacionais permanecem em
claro para permitir busca, ordenação e relatórios (minimização x usabilidade — decisão a registrar em ADR na
Fase 2).

## 5. Outras proteções

- **Uma aba ativa** (Web Locks API): evita gravações concorrentes.
- **Transações**: cada operação composta grava dados + auditoria juntos, ou nada.
- **CSP** no build de produção: o app só carrega recursos da própria origem; nenhuma requisição a terceiros.
- **Armazenamento persistente** solicitado ao navegador após a configuração.
- Nenhuma geolocalização ou rastreamento é coletado na Fase 1.

## 6. Limites (honestos)

1. **Dispositivo desbloqueado e sessão aberta**: quem usa a máquina com o ERP aberto tem o acesso do
   administrador. Mitigação: bloqueio por inatividade.
2. **Malware ou extensão maliciosa no navegador** pode ler a memória/DOM da aba. Fora do alcance de um app web.
3. **Apagar o banco**: quem tem acesso ao dispositivo pode apagar os dados do site (não os ler). Mitigação:
   backups cifrados fora do dispositivo.
4. **Auditoria** (atualizado na 0.1.1, ADR 0008):
   - **Detectado localmente:** alteração de qualquer entrada, remoção ou reordenação no meio, renumeração (o
     `seq` entra no hash v2), buraco na numeração v2 e rebaixamento de v2 para v1.
   - **NÃO detectado localmente:** a remoção das **últimas** entradas. A cadeia restante continua válida. Também
     não é detectada a remoção das últimas entradas seguida de uma entrada nova: como a numeração é "último + 1",
     não fica buraco.
   - **Detectado na conferência externa:** em **Auditoria → Conferir com um backup**, a trilha local precisa
     conter o registro da âncora do backup com o mesmo hash. Isso detecta truncamento e substituição até a data
     daquele backup, desde que o backup esteja guardado **fora** do dispositivo.
   - **Sem proteção possível sem servidor:** quem controla o dispositivo pode recalcular a cadeia inteira, porque
     não há segredo nem servidor. Os backups periódicos preservam cópias independentes da cadeia.
   - **Backup sem referência (0.1.2):** um backup sem registros de auditoria, com âncora incoerente ou com cadeia
     inválida resulta em **"Não foi possível verificar a trilha com este backup"** (`nao_verificavel`). Esse
     resultado **não** confirma a integridade e não gera alerta de sucesso. Backups 0.1.0 com registros usam o
     último registro da cadeia contida neles, depois de verificá-la. Se a cadeia local não se verifica, o
     resultado é sempre "divergência na cadeia local".
   - **Recomendação:** anotar periodicamente o "último registro nº X · hash" exibido após a verificação.
   - **Fora desta versão,** por decisão da Central de Comando: o marcador HMAC de último registro.
5. **Limpeza de memória** em JavaScript é melhor esforço: o motor pode manter cópias temporárias.
6. **PBKDF2** (e não Argon2id) por ser o único KDF de senha nativo da WebCrypto (ADR 0004).
7. **Justificativas da auditoria** (0.1.1): são sanitizadas automaticamente antes da gravação. São removidos
   CPF, CNPJ, e-mail, telefone, cartão, chave de recuperação, UUID, tokens, sequências longas de dígitos e
   valores após "senha:", "token:" e rótulos semelhantes. Controles e invisíveis também saem, e o texto é
   limitado a 500 caracteres. O original nunca é gravado; a entrada recebe `justificationRedacted: true`. A
   sanitização é heurística: nomes próprios e dados escritos por extenso não são reconhecidos.

## 7. LGPD (pontos de atenção para as próximas fases)

Finalidade e minimização na definição dos campos (Fase 2); acesso restrito ao administrador (D2); retenção e
eliminação a definir com o responsável; dados ficam apenas no dispositivo e nos backups gerados pelo próprio
usuário — a guarda dos arquivos é responsabilidade da empresa.

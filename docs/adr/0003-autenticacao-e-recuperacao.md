# ADR 0003 — Autenticação local, chave mestra e recuperação (B8)

- Status: aceita (B8 aprovado em 16/12/2026).

## Decisão

- Chave mestra (MK) aleatória de 256 bits, cifrada (AES-256-GCM) duas vezes: pela senha (PBKDF2) e pela chave
  de recuperação (HKDF). Nunca gravada em claro. A senha e a chave de recuperação **não são armazenadas**.
- Login = decifrar a MK (a tag GCM confirma a senha). Chaves de sessão derivadas por HKDF, não exportáveis,
  só em memória.
- Recuperação: chave de recuperação → MK → nova senha + nova chave; dados preservados (MK inalterada).
- Operações que emitem chave são em duas etapas: nada é gravado até o usuário confirmar que guardou a chave.
- Atraso progressivo após 5 falhas; bloqueio por inatividade; uma aba ativa.

## Alternativas rejeitadas

- Hash de senha + dados em claro: não protege dados em repouso.
- Pergunta secreta / e-mail: não existe servidor; perguntas secretas são fracas.
- Senha como única proteção: perda da senha = perda total (contraria B8).

## Consequências

Sem senha **e** sem chave de recuperação, os dados cifrados não podem ser abertos (inclusive pelo suporte).
Mitigação: chave guardada fora do dispositivo e backups.

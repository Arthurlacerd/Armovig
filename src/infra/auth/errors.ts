export class InvalidCredentialsError extends Error {
  constructor(message = 'Senha incorreta.') {
    super(message);
    this.name = 'InvalidCredentialsError';
  }
}

export class InvalidRecoveryKeyError extends Error {
  constructor(message = 'Chave de recuperação inválida ou incorreta.') {
    super(message);
    this.name = 'InvalidRecoveryKeyError';
  }
}

export class ThrottledError extends Error {
  constructor(readonly until: string) {
    super('Muitas tentativas incorretas. Aguarde para tentar novamente.');
    this.name = 'ThrottledError';
  }
}

export class PasswordPolicyError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PasswordPolicyError';
  }
}

export class AlreadyInitializedError extends Error {
  constructor() {
    super('O sistema já foi configurado neste dispositivo.');
    this.name = 'AlreadyInitializedError';
  }
}

export class NotInitializedError extends Error {
  constructor() {
    super('O sistema ainda não foi configurado neste dispositivo.');
    this.name = 'NotInitializedError';
  }
}

export class KeyringInvalidError extends Error {
  constructor() {
    super(
      'O chaveiro de acesso deste dispositivo está inválido ou corrompido. Restaure um backup para recuperar os dados.',
    );
    this.name = 'KeyringInvalidError';
  }
}

export class InsufficientFundsError extends Error {
  constructor(
    readonly userId: string,
    readonly requestedMicro: bigint,
    readonly availableMicro: bigint,
  ) {
    super(
      `Insufficient funds for ${userId}: requested ${requestedMicro} micro-USD, available ${availableMicro}`,
    );
    this.name = 'InsufficientFundsError';
  }
}

export class InvalidHoldError extends Error {
  constructor(readonly holdId: string, message: string) {
    super(`Hold ${holdId}: ${message}`);
    this.name = 'InvalidHoldError';
  }
}

export class InvalidAmountError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'InvalidAmountError';
  }
}

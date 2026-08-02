export class BiGatewayError extends Error {
  constructor(message: string) {
    super(message);
    this.name = new.target.name;
    Object.setPrototypeOf(this, new.target.prototype);
  }
}

export class BiQueryError extends BiGatewayError {
  constructor(
    message: string,
    public readonly status?: number,
    public readonly raw?: unknown,
  ) {
    super(message);
  }
}

export class BiTimeoutError extends BiGatewayError {
  constructor(
    message: string,
    public readonly elapsedMs: number,
    public readonly queryPreview: string,
  ) {
    super(message);
  }
}

export class ParameterMismatchError extends BiGatewayError {
  constructor(message: string) {
    super(message);
  }
}

export class UnsupportedParameterTypeError extends BiGatewayError {
  constructor(message: string) {
    super(message);
  }
}

export class ResultTruncatedError extends BiGatewayError {
  constructor(message: string) {
    super(message);
  }
}

export class StatementRejectedError extends BiGatewayError {
  constructor(message: string) {
    super(message);
  }
}

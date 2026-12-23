/** Ошибка, которую видит человек: что не так, где именно и что сделать. */
export class FormulaError extends Error {
  constructor(
    message: string,
    readonly at = 0,
    readonly len = 0,
  ) {
    super(message);
    this.name = 'FormulaError';
  }
}

class GrabitError extends Error {
  constructor(message, hint = null) {
    super(message);
    this.hint = hint;
  }
}

module.exports = { GrabitError };

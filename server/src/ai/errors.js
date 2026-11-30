// Failures of the outside AI and translation services. `code` is safe to show the patient's screen
// (it maps to a plain message there); `message` is for the server log and never contains health data.
export class AiError extends Error {
  constructor(code, message, status = null) {
    super(message);
    this.name = 'AiError';
    this.code = code;
    this.status = status;
  }
}

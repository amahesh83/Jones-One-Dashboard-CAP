// A server message may already end with a full stop, and a sentence built around it adds its own (AUD-55).
export const noStop = (text) => String(text ?? '').replace(/[.\s]+$/, '');

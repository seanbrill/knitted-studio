// What goes wrong for a model, in a line the person can act on. `kind` says which: config,
// auth, rate, server, network, request, too_long, limit, cancelled.
export class AgentError extends Error { constructor(m, kind = "agent") { super(m); this.kind = kind; } }

/** What is said when a conversation will not fit what a model can read. */
export const TOO_LONG = "This conversation has grown too long to send to the model. Start a new chat: everything your model made is saved.";

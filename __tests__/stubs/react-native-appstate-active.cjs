// AppState with a settable currentState (globalThis.__appState, default active).
module.exports = { AppState: { get currentState() { return globalThis.__appState ?? 'active'; }, addEventListener: () => ({ remove() {} }) } };

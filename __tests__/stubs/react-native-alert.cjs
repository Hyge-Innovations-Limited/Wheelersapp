// Records Alert.alert calls on globalThis (the bundle gets its own copy of this file) so a test can tap a button.
const calls = (globalThis.__alertCalls ??= []);
module.exports = { Alert: { alert: (...args) => calls.push(args) } };

import { useCallback } from "react";

import { useWalletPin } from "@/components/wallet-pin-sheet";
import { getAccessTokenWithRetry } from "@/lib/access-token";
import { ApiError, startStellarApproval, type StellarApproval, type StellarSendInput } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { PasskeyCancelled, passkeysAvailable, signWithPasskey } from "@/lib/passkeys";

/**
 * Confirming a move on the Stellar wallet. The server makes a passkey
 * challenge for exactly this move; the phone signs it (Face ID or a
 * fingerprint). Someone with no passkey types their wallet PIN instead.
 *
 *   const confirm = useStellarConfirm();
 *   const approval = await confirm.ask({ kind: "swap", quoteId });  // null: they backed out
 *   … send it with the move; on a wrong PIN: confirm.again(error)
 *   confirm.done();  … render {confirm.sheet}
 */
export function useStellarConfirm() {
  const { getAccessToken } = useAuth();
  const token = useCallback(() => getAccessTokenWithRetry(getAccessToken), [getAccessToken]);
  const pinGate = useWalletPin(token);

  const ask = useCallback(
    async (move: { kind: "swap" | "ride"; quoteId: string } | ({ kind: "send" } & StellarSendInput)): Promise<StellarApproval | null> => {
      const accessToken = await token();
      if (!accessToken) throw new Error("Please sign in again.");
      const started = await startStellarApproval({ accessToken, ...move });
      if (started.challengeId && started.options) {
        if (!passkeysAvailable()) throw new Error("Confirm with your passkey: update the app to the latest version.");
        try {
          const response = await signWithPasskey(started.options);
          return { challengeId: started.challengeId, response };
        } catch (error) {
          if (error instanceof PasskeyCancelled) return null;
          throw error;
        }
      }
      const pin = await pinGate.ask();
      return pin ? { pin } : null;
    },
    [pinGate, token],
  );

  /** A wrong PIN: ask again with the server's words. Null when it was not a PIN problem, or they backed out. */
  const again = useCallback(
    async (error: unknown): Promise<StellarApproval | null> => {
      if (!(error instanceof ApiError && pinGate.isPinError(error))) return null;
      const pin = await pinGate.ask(error.message);
      return pin ? { pin } : null;
    },
    [pinGate],
  );

  return { ask, again, done: pinGate.done, sheet: pinGate.sheet, isPinError: pinGate.isPinError };
}

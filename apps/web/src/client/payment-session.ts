import type { PaymentSession } from "@dito/model";

export type PendingPayment = { session: PaymentSession; token: string; txHash?: string };
const key = "dito.payment";
export function readPayment(): PendingPayment | null {
  try {
    const value = JSON.parse(localStorage.getItem(key) ?? "null") as PendingPayment | null;
    return value?.session?.id && value.token ? value : null;
  } catch { return null; }
}
export function savePayment(value: PendingPayment): boolean {
  try { localStorage.setItem(key, JSON.stringify(value)); return true; } catch { return false; }
}
export function clearPayment(): void {
  try { localStorage.removeItem(key); } catch { /* Confirmation stays idempotent if storage is unavailable. */ }
}


export function assertPaymentNetwork(session: PaymentSession, expected: PaymentSession["rewardNetwork"]): void {
  if (session.rewardNetwork !== expected ||
      (expected === "sepolia" && session.mode !== "sepolia" && session.mode !== "memory") ||
      (expected === "hedera-testnet" && session.mode !== "hedera")) {
    throw new Error("The checkout network does not match your selection. No payment was sent. Cancel this unpaid checkout and try again.");
  }
}

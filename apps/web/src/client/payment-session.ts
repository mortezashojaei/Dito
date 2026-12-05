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

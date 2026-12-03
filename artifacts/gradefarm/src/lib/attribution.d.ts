// Types for attribution.js (imported from main.tsx).
export interface SavedAttribution {
  ref: string | null
  utm: Record<string, string>
  landing: string
  firstSeen: number
}
export function captureAttribution(loc?: Location | null): SavedAttribution | null
export function pendingAttribution(now?: number): SavedAttribution | null
export function pendingRefCode(): string | null
export function clearAttribution(): void
export function acquisitionDone(userId: string): boolean
export function markAcquisitionDone(userId: string): void
export function cleanRefCode(raw: unknown): string | null
export function parseLanding(pathname?: string, search?: string): { ref: string | null; utm: Record<string, string>; landing: string }
export function mergeAttribution(saved: SavedAttribution | null, landing: { ref: string | null; utm: Record<string, string>; landing: string }, now?: number): SavedAttribution | null
export function referralLink(code: string, origin?: string): string

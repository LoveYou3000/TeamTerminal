export const APP_VERSION = "0.1.0";
export const APP_NAME = "TeamTerminal";

export function newId(): string {
  return crypto.randomUUID();
}

export function nowIso(date: Date = new Date()): string {
  return date.toISOString();
}

export const isProduction = process.env.NODE_ENV === "production";

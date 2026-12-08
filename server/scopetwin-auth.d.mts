import type { RequestHandler } from "express";

export interface AuthOptions {
  databaseUrl?: string;
  secure?: boolean;
  origins?: string[];
}

export interface AuthService {
  middleware: RequestHandler;
  close(): void;
}

export function createScopeTwinAuth(
  options?: AuthOptions
): AuthService;

export const scopeTwinAuth: AuthService;
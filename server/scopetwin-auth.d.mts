import type { RequestHandler } from 'express';
export function createScopeTwinAuth(options?: {directory?: string; secure?: boolean; origins?: string[]}): {middleware: RequestHandler; close(): void};
export const scopeTwinAuth: ReturnType<typeof createScopeTwinAuth>;

/**
 * Firebase Auth & Firestore have been retired in favor of the unified single
 * Google Drive connection (`src/lib/googleDriveAuth.ts` + `src/lib/eqaaDriveSync.ts`).
 *
 * This module performs zero runtime initialization and makes zero network calls.
 */
export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null,
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    operationType,
    path,
  };
  throw new Error(JSON.stringify(errInfo));
}

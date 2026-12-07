import crypto from 'crypto';

/**
 * Generates a cryptographically random temporary password for newly
 * provisioned users when an explicit password is not provided.
 */
export function generateTemporaryPassword(): string {
  return crypto.randomBytes(9).toString('base64url');
}

/**
 * @nexus/shared - Database URI Masking Utility
 * Redacts credentials from MongoDB and PostgreSQL connection strings before logging.
 */

export function maskConnectionUri(uri: string): string {
  return uri.replace(/([a-z][a-z0-9+.-]*:\/\/)([^/@]+)@/i, '$1***:***@');
}

import { CATALOGS } from './catalogs';

export type DbErrorKey = keyof (typeof CATALOGS)['es']['errors']['db'] & string;

export function isKnownDbErrorKey(name: string): name is DbErrorKey {
  return Object.prototype.hasOwnProperty.call(CATALOGS.es.errors.db, name);
}

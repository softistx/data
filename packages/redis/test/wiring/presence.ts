import { z } from 'zod';
import { definePresence } from '../../src/presence/define-presence';

/** Who is looking at a document, each for 30 seconds. */
export const viewers = definePresence({
	name: 'viewers',
	key: (p: { doc: string }) => p.doc,
	ttl: '30s',
	schema: z.object({ name: z.string(), color: z.string().default('grey') }),
});

export const typists = definePresence({
	name: 'typists',
	key: (doc: string) => doc,
	ttl: 500,
	schema: z.object({ name: z.string() }),
});

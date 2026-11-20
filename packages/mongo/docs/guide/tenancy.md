# Tenancy

When one collection holds the documents of several tenants (workspaces,
organisations, accounts), every read and write must carry the tenant. Writing
that filter by hand in each query is how one forgotten line leaks a row.
`scopeToTenant` writes it once.

```ts
import {
  defineCollection,
  getCollection,
  id,
  scopeToTenant,
  tenantField,
} from '@softistx/mongo';
import type { ObjectId } from 'mongodb';
import { z } from 'zod';

const notes = defineCollection({
  name: 'notes',
  schema: z.object({ _id: id(), ...tenantField, text: z.string() }),
  indexes: [{ key: { tenantId: 1, text: 1 }, name: 'notes_tenant_text' }],
  timestamps: true,
  softDelete: true,
});

const notesOf = (tenantId: ObjectId) =>
  scopeToTenant(getCollection(db, notes), tenantId);

const mine = notesOf(tenantId);
const note = await mine.create({ text: 'hello' }); // note.tenantId === tenantId
await mine.getById(note._id);
```

`tenantField` is `{ tenantId: objectId() }`: spread it into the schema. A
collection without the field does not compile with `scopeToTenant`.

## What the scope does

| Call | Effect |
| --- | --- |
| `findFirst`, `findMany`, `count`, `exists`, `deleteMany`, `hardDeleteMany`, `updateMany` | the filter becomes `{ ...filter, tenantId }`: a `tenantId` the caller wrote is overridden |
| `deleteMany`, `hardDeleteMany`, `updateMany` | the caller's own filter must not be empty (`TypeError`, checked before the tenant is added, as on the collection) |
| `findById`, `getById` | another tenant's document is `undefined` / `NotFoundError` |
| `create`, `createMany` | `tenantId` is stamped **after** the spread of the values, so a smuggled one is overwritten; the types refuse it too |
| `update`, `delete`, `restore` | ownership is checked first (`NotFoundError` for another tenant's document), then the write goes on the `_id`: two round trips. `restore` looks among the archived and exists with a soft delete only |
| `paginateByCursor` | the filter is scoped and the cursor is bound to the tenant: another tenant's cursor is an `InvalidCursorError` |

`update` and `updateMany` take the collection's options (`{ audit: false }`).
`updateMany(filter, patch, { withDeleted: true })` is the collection's own
bookkeeping on archived documents: it takes `$addToSet` and `$pull` only (a
`TypeError` otherwise) and writes no stamp and no version, with the same
coercion and `_id` check as any `updateMany`. Its hooks follow `audit`: the
`after` hooks run unless the call passes `{ audit: false }`.

## The tenant never changes

A patch that writes or removes the tenant field is a `TypeError`, whether it is
a plain field, a path under any operator (`$set: { 'tenantId.x': 1 }`,
`$unset`, `$inc`...), or either side of a `$rename`. The types remove the field
from `create`, `update` and `updateMany` arguments; under an operator they do
not, so that case is refused at run time only. Since `_id` is immutable as
well, a document never leaves its tenant, which is why checking ownership
before a write by id is enough.

The check runs on the patch the caller gave, before any hook. If a
`beforeUpdate` hook returns a patch, re-run the check on what it returns: a
hook that writes the tenant field is not caught by the scope.

## Another field name

```ts
import { scopeToTenant, tenantFieldOf } from '@softistx/mongo';

const memos = defineCollection({
  name: 'memos',
  schema: z.object({ _id: id(), ...tenantFieldOf('orgId'), text: z.string() }),
});

const scope = scopeToTenant(getCollection(db, memos), orgId, { field: 'orgId' });
scope.field; // 'orgId'
```

The field must be an ObjectId in the schema; the scope's `tenantId` argument is
an `ObjectId` whatever the field is called.

## A guard spec

Make a spec that fails when a tenant-owned collection has an index that does
not start with the tenant, or a definition `isTenantOwned` cannot read:

```ts
import { isTenantOwned } from '@softistx/mongo';
import * as collections from './collections';

const definitions = Object.entries(collections);

test('every definition has an object schema', () => {
  const shapeless = definitions
    .filter(([, definition]) => !('shape' in definition.schema))
    .map(([name]) => name);
  expect(shapeless).toEqual([]);
});

test('every tenant-owned index starts with tenantId', () => {
  for (const [, definition] of definitions.filter(([, d]) => isTenantOwned(d))) {
    for (const index of definition.indexes) {
      expect(Object.keys(index.key)[0]).toBe('tenantId');
    }
  }
});
```

`isTenantOwned(definition, field?)` reads `schema.shape`; a definition whose
schema has none (wrapped or not an object) is reported as not owned, hence the
first test.

## Limits

- The scope covers the repository's methods. `raw`, `aggregate` and the
  driver's `Db` are not scoped: keep them out of application code.
- `upsert`, `distinct`, `groupBy`, `aggregateRead`, `populate` and `paginate` (by page number)
  are not on the scope; reach for them through the collection with an explicit
  tenant filter, or ask for them to be added.
- A cursor from a plain `paginateByCursor` (no scope) is refused by a scoped
  call, and the reverse.

See also the [troubleshooting entries](../troubleshooting.md) for the refusals
above.

# Tenancy

When one collection holds the documents of several tenants (schools, clinics,
organisations), every read and write must carry the tenant. Writing that filter
by hand in each query is how one forgotten line leaks a row. `scoped` writes it
once.

```ts
import { defineCollection, getCollection, id, scoped, tenantField } from '@softistx/mongo';
import { z } from 'zod';

const notes = defineCollection({
  name: 'notes',
  schema: z.object({ _id: id(), ...tenantField, text: z.string() }),
  indexes: [{ key: { tenantId: 1, text: 1 }, name: 'notes_tenant_text' }],
  timestamps: true,
  softDelete: true,
});

const notesOf = (tenantId: ObjectId) => scoped(getCollection(db, notes), tenantId);

const mine = notesOf(tenantId);
const note = await mine.create({ text: 'hello' }); // note.tenantId === tenantId
await mine.getById(note._id);
```

`tenantField` is `{ tenantId: objectId() }`: spread it into the schema. A
collection without the field does not compile with `scoped`.

## What the scope does

| Call | Effect |
| --- | --- |
| `findFirst`, `findMany`, `count`, `exists`, `deleteMany`, `hardDeleteMany`, `updateMany` | the filter becomes `{ ...filter, tenantId }`: a `tenantId` the caller wrote is overridden |
| `findById`, `getById` | another tenant's document is `undefined` / `NotFoundError` |
| `create`, `createMany` | `tenantId` is stamped **after** the spread of the values, so a smuggled one is overwritten; the types refuse it too |
| `update`, `delete`, `restore` | ownership is checked first (`NotFoundError` for another tenant's document); `restore` looks among the archived |
| `paginateByCursor` | the filter is scoped and the cursor is bound to the tenant: another tenant's cursor is an `InvalidCursorError` |

`updateMany(filter, patch, { withDeleted: true })` patches archived documents
too, as bookkeeping: it takes `$addToSet` and `$pull` only (a `TypeError`
otherwise), and goes through the driver, so no stamp is written and no version
is raised.

## The tenant never changes

A patch that writes or removes the tenant field is a `TypeError`, whether it is
a plain field, a path under any operator (`$set: { 'tenantId.x': 1 }`,
`$unset`, `$inc`...), or either side of a `$rename`. The types remove the field
from `create` and `update` arguments, and `refuseTenantField(patch, field?)`
catches what the types did not see. Since `_id` is immutable as well, a document
never leaves its tenant, which is why checking ownership before a write by id
is enough.

## Another field name

```ts
import { scoped, tenantFieldOf } from '@softistx/mongo';

const memos = defineCollection({
  name: 'memos',
  schema: z.object({ _id: id(), ...tenantFieldOf('orgId'), text: z.string() }),
});

const scope = scoped(getCollection(db, memos), orgId, { field: 'orgId' });
```

The field must be an ObjectId in the schema; the scope's `tenantId` argument is
an `ObjectId` whatever the field is called.

## A guard spec

Make a spec that fails when a tenant-owned collection can be reached without a
scope, or when an index forgets the tenant:

```ts
import { isTenantOwned, tenantOwned } from '@softistx/mongo';
import * as collections from './collections';

test('every definition has an object schema', () => {
  const shapeless = Object.entries(collections)
    .filter(([, definition]) => !('shape' in definition.schema))
    .map(([name]) => name);
  expect(shapeless).toEqual([]);
});

test('every tenant-owned index starts with tenantId', () => {
  for (const definition of tenantOwned(collections)) {
    for (const index of definition.indexes) {
      expect(Object.keys(index.key)[0]).toBe('tenantId');
    }
  }
});
```

`isTenantOwned(definition, field?)` reads `schema.shape`; a definition whose
schema has none (wrapped or not an object) is reported as not owned, hence the
first test. `tenantOwned(definitions, field?)` filters a record of definitions.

## Limits

- The scope covers the repository's methods. `raw`, `aggregate` and the
  driver's `Db` are not scoped: keep them out of application code.
- `upsert`, `distinct`, `groupBy`, `populate` and `paginate` (by page number)
  are not on the scope; reach for them through the collection with an explicit
  tenant filter, or ask for them to be added.
- A cursor from a plain `paginateByCursor` (no scope) is refused by a scoped
  call, and the reverse.

---
"@softistx/mongo": minor
---

Add `scopeToTenant(collection, tenantId, { field? })`, a repository bound to one tenant: every filter gets the tenant field set over any caller value, `create` and `createMany` stamp it after the spread, writes by id check ownership first, patches touching the field (plain, under any operator, either side of `$rename`) are refused, an empty filter on `deleteMany`, `hardDeleteMany` and `updateMany` is refused before the tenant is added, and cursors are bound to the tenant. Also exports `tenantField`, `tenantFieldOf`, `isTenantOwned` and the `Scoped`, `ScopedOptions` and `TenantOwned` types, and the `BookkeepingPatch` type. `updateMany` takes `{ withDeleted: true }`, bookkeeping with `$addToSet` and `$pull` on archived documents (typed by an overload), without stamps or version; its hooks follow `audit`. Fixes #393.

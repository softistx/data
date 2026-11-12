---
"@softistx/mongo": minor
---

Add `scoped(collection, tenantId, { field? })`, a repository bound to one tenant: every filter gets the tenant field set over any caller value, `create` and `createMany` stamp it after the spread, writes by id check ownership first, patches touching the field (plain, under any operator, either side of `$rename`) are refused, and cursors are bound to the tenant. Also exports `tenantField`, `tenantFieldOf`, `isTenantOwned`, `tenantOwned`, `patchTouches`, `refuseTenantField`, and the `Scoped`, `ScopedOptions` and `TenantOwned` types. Fixes #393.

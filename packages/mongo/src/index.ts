export {
	type Scored,
	type ScoreMeta,
	type ScoreStage,
	scoreMeta,
	withScore,
} from './collection/aggregation/search';
export type {
	AggregateReadOptions,
	ByRelation,
	DistinctOf,
	Group,
	GroupByOptions,
	GroupKeyOf,
	Measure,
	Measures,
	NumericFieldOf,
	OnRelation,
	Populated,
	ReferenceFieldOf,
	RelatedCollection,
	Relations,
} from './collection/aggregation/types';
export { resetAutoSync } from './collection/auto-sync';
export type {
	ChangeHandler,
	ChangeOf,
	ChangeOptions,
	ChangeSubscription,
	ChangeType,
	CloseReason,
	CreateChange,
	DeleteChange,
	RestoreChange,
	ResumeToken,
	UpdateChange,
} from './collection/changes/types';
export {
	type CollectionSource,
	getCollection,
} from './collection/get-collection';
export type {
	AfterHook,
	BeforeHook,
	CollectionHooks,
	CreateArgs,
	DeleteArgs,
	DeleteHookContext,
	DeleteManyArgs,
	HookContext,
	UpdateArgs,
	UpdateManyArgs,
	UpsertArgs,
	WriteOperation,
} from './collection/hooks/types';
export type { OrderPathOf } from './collection/paths';
export type {
	ActorOf,
	BookkeepingPatch,
	CollectionApi,
	CollectionOptions,
	CountOptions,
	CursorPaginateOptions,
	ExpectedVersion,
	FieldPath,
	FilterOf,
	FindFirstOptions,
	FindManyOptions,
	IfStamp,
	ManyPatch,
	NewOf,
	OrderDirection,
	PaginateOptions,
	Patch,
	ProjectionOf,
	ProjectionOperator,
	PushOf,
	ReadOptions,
	RemovablePath,
	SetOf,
	SortOf,
	TypedCollection,
	UpdateOperators,
	UpdateOptions,
	UpsertOf,
	WritableDocumentOf,
	WritableFieldOf,
	WritablePath,
} from './collection/types';
export {
	closeMongo,
	connectMongo,
	type MongoConnection,
	type PingResult,
} from './connection/connect';
export {
	type CappedOption,
	type ClusteredIndexOption,
	creationOptionsOf,
	type MongoCollectionOptions,
	type TimeseriesGranularity,
	type TimeseriesOption,
} from './definition/collection-options';
export {
	type AnyCollectionDefinition,
	type CollectionConfig,
	type CollectionDefinition,
	type CollectionIndex,
	type DocumentOf,
	defineCollection,
	type FieldOf,
	type IdOf,
	type IndexKey,
	type ReadDocumentOf,
	type StampedSchema,
} from './definition/define-collection';
export {
	type ActorField,
	actorFieldOf,
	type DeletedAtField,
	deletedAtField,
	id,
	type ObjectIdField,
	objectId,
	STAMP_FIELDS,
	type StampKind,
	type TimestampField,
	timestampField,
	type VersionField,
	versionField,
} from './definition/fields';
export {
	MONGO_JSON_SCHEMA_KEYWORDS,
	toMongoJsonSchema,
} from './definition/json-schema';
export {
	isObjectId,
	isObjectIdString,
	isValidObjectId,
	objectIdParam,
	toObjectId,
	toObjectIds,
	tryObjectId,
} from './definition/object-id';
export type {
	AutoEmbedField,
	FullTextDefinition,
	ResolvedSearchIndex,
	SearchIndex,
	SearchPath,
	VectorField,
	VectorFilterField,
	VectorSearchDefinition,
} from './definition/search-indexes';
export {
	type ActorsChoice,
	type ActorsOption,
	type FieldForName,
	type LockChoice,
	type LockOption,
	type MemberNameOf,
	type NameFor,
	type NameOption,
	resolveStampNames,
	type SoftDeleteChoice,
	type SoftDeleteOption,
	type StampNames,
	type StampNamesOf,
	type StampOptions,
	type StampShape,
	stampShapeOf,
	type TimestampsChoice,
	type TimestampsOption,
} from './definition/stamps';
export {
	resolveValidation,
	type ValidationAction,
	type ValidationConfig,
	type ValidationLevel,
} from './definition/validation';
export type {
	FixedOnUpdate,
	NewDocumentOf,
	SetByCollection,
	StampNameOf,
	VersionNameOf,
} from './definition/writable';
export {
	ConflictError,
	ConnectionError,
	CorruptFileError,
	DataError,
	type DataErrorCode,
	type DataErrorOptions,
	InvalidCursorError,
	InvalidIdError,
	NotFoundError,
	OptimisticLockError,
	UriConflictError,
	ValidationError,
	type ValidationIssue,
} from './errors/data-error';
export {
	isSearchUnavailable,
	SearchUnavailableError,
} from './errors/search-unavailable-error';
export { toDataError } from './errors/to-data-error';
export {
	WiringError,
	type WiringErrorCode,
	type WiringErrorOptions,
} from './errors/wiring-error';
export { WriteStageError } from './errors/write-stage-error';
export {
	type CursorPayload,
	decodeCursor,
	encodeCursor,
} from './pagination/cursor';
export {
	type CursorPage,
	cursorLimit,
	DEFAULT_MAX_PAGE_SIZE,
	DEFAULT_PAGE_SIZE,
	type Page,
	type PageOptions,
	type PageWindow,
	pageWindow,
	toPage,
} from './pagination/page';
export {
	diffIndexes,
	type IndexDiff,
	indexMatches,
	indexNameOf,
	type NormalizedIndex,
	normalizeIndex,
} from './sync/index-diff';
export {
	collModForOptions,
	diffCollectionOptions,
	immutableOptionsError,
	type OptionMismatch,
} from './sync/options-diff';
export {
	clearCollectionRegistry,
	registerCollection,
	registeredCollections,
} from './sync/registry';
export {
	definitionCovers,
	diffSearchIndexes,
	type LiveSearchIndex,
	type SearchIndexDiff,
} from './sync/search-diff';
export { syncAll } from './sync/sync-all';
export {
	type SyncOptions,
	type SyncReport,
	syncCollection,
	syncCollections,
} from './sync/sync-collection';
export {
	hasValidator,
	type LiveValidation,
	validationMatches,
	type WantedValidation,
} from './sync/validator-diff';
export { isTenantOwned, tenantField, tenantFieldOf } from './tenancy/owned';
export {
	type Scoped,
	type ScopedOptions,
	scopeToTenant,
	type TenantOwned,
} from './tenancy/scoped';
export {
	type TransactionHost,
	type WithTransactionOptions,
	withTransaction,
} from './transaction/with-transaction';
export { defineMongo } from './wiring/config/define-mongo';
export type {
	NoTransactionsInDatabase,
	TransactionsConfig,
} from './wiring/config/transactions';
export type {
	BucketsIn,
	BucketsOf,
	CollectionsIn,
	CollectionsOf,
	DatabaseConfig,
	DbMemberName,
	DbName,
	MongoConfig,
	MongoConfigInput,
	NoBucketCollision,
	NoBucketsToOption,
	NoCollision,
	NoOwnedBucketOption,
	Unwired,
	WiredBucketOptions,
	WiredCollectionOptions,
} from './wiring/config/types';
export { type DiscoverOptions, discoverCollections } from './wiring/discover';
export { openMongo } from './wiring/open-mongo';
export type {
	BucketSyncReport,
	DbScope,
	DerivedConfig,
	DerivedDatabaseOptions,
	Mongo,
	MongoActor,
	MongoOf,
	MongoTransactionOptions,
	SoleScope,
} from './wiring/types';

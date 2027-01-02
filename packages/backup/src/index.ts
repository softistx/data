export type { BoundBackup } from './backups/bind-backup';
export { bindBackup } from './backups/bind-backup';
export type { BindBackupOptions } from './backups/context';
export type { Created, CreateOptions } from './backups/create-options';
export type { BackupInfo, Listing, ListOptions } from './backups/list';
export type { CreateProgress } from './backups/progress';
export type { Restored, RestoreOptions } from './backups/restore';
export type { Verified, VerifyOptions } from './backups/verify';
export type { SigningKeys } from './crypto/signing';
export { generateSigningKeys } from './crypto/signing';
export type {
	BackupDefinition,
	BackupDefinitionInput,
} from './definition/define-backup';
export { defineBackup } from './definition/define-backup';
export type {
	BackupErrorCode,
	BackupErrorOptions,
	RepositoryOutcome,
} from './errors/backup-error';
export { BackupError } from './errors/backup-error';
export type { BackupKind } from './format/manifest';
export { checkS3Bucket } from './repository/check/check-s3-bucket';
export type {
	CheckS3BucketOptions,
	S3BucketCheck,
	S3BucketPoints,
	S3CheckAnswer,
	S3DefaultRetention,
	S3DeleteVersionAnswer,
	S3Versioning,
} from './repository/check/types';
export type { LocalRepositoryOptions } from './repository/local';
export { localRepository } from './repository/local';
export type { S3RepositoryOptions } from './repository/s3';
export { s3Repository } from './repository/s3';
export type { S3Target } from './repository/s3-request';
export type {
	ObjectVersion,
	Repository,
	RepositoryHistory,
} from './repository/types';
export type {
	AlteredBackup,
	HiddenBackup,
	HiddenListing,
	HiddenOptions,
} from './rotation/hidden/list';
export type { Unhidden, UnhideOptions } from './rotation/hidden/unhide';
export type { HoldOptions, HoldResult } from './rotation/holds';
export type { Decision, KeepPolicy } from './rotation/policy';
export type { Pruned, PruneOptions } from './rotation/prune';
export type {
	DirectoryOptions,
	DirectoryTargetOptions,
} from './source/directory';
export { directorySource, directoryTarget } from './source/directory';
export type {
	BackupSource,
	RestoreTarget,
	Since,
	SourceEntry,
	SourceOptions,
} from './source/types';

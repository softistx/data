import { DataError, type DataErrorOptions } from './data-error';

/**
 * A pipeline given to `aggregateRead` holds a stage that writes: `$out` or
 * `$merge`, at the top or inside a `$facet`, `$lookup` or `$unionWith`
 * sub-pipeline. It is refused before anything is sent. `stage` names the
 * stage and `path` where it was found by position, e.g. `pipeline[1].$facet{0}[1]`; neither
 * holds a value or a name the caller chose.
 */
export class WriteStageError extends DataError {
	override name = 'WriteStageError';
	override readonly code = 'WRITE_STAGE' as const;
	readonly stage: string;
	readonly path: string;

	constructor(
		message: string,
		options: DataErrorOptions & { stage: string; path: string },
	) {
		super(message, options);
		this.stage = options.stage;
		this.path = options.path;
	}
}

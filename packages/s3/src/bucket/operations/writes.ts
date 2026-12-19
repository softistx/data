import { S3Error } from '../../errors/s3-error';
import { type BucketContext, callOf, keyOf } from '../context';
import { checkOption, checkSize, checkType, effectiveType } from '../guards';
import type {
	CallOptions,
	PutBody,
	PutOptions,
	StreamBody,
	StreamOptions,
} from '../types';
import { type Counted, countedStream } from './counted-stream';
import { checkTimeout, deadlineOf, withDeadline } from './deadline';
import { type PutRequest, removeObject, storeObject } from './fetch-object';
import { fetchBody } from './put-body';
import { checkDeclaredSize, classify } from './sized-body';

/**
 * Writes it, once the bucket's content type and size have accepted it. Both
 * guards run before `write` is called, so a refused body is never sent.
 */
export async function putObject<P>(
	context: BucketContext<P>,
	params: P,
	body: PutBody | StreamBody,
	options: PutOptions & CallOptions & StreamOptions = {},
): Promise<void> {
	const key = keyOf(context, params);
	const where = callOf(context, 'put');
	const write = classify(key, body, options.size, where);
	const type = effectiveType(write.body, options.type);
	checkType(context, key, type, where);
	if (write.size === undefined) checkSize(context, key, write.body, where);
	else checkDeclaredSize(context, key, write.size, where);
	// Refused here with the other two, so every guard on this call answers
	// before anything is sent, and every one of them is an `S3Error`.
	const forwarded = passed(key, options, where);
	if (write.size !== undefined) {
		await putStream(
			context,
			key,
			write.body,
			write.size,
			type,
			forwarded,
			// Only the call's own: the bucket's default is sized for whole
			// requests, and does not apply to a transfer that is idle-bound.
			checkTimeout(key, options.timeoutMs, where),
			where,
		);
		return;
	}
	const timeoutMs = deadlineOf(context, key, 'put', options);
	if (timeoutMs !== undefined) {
		await withDeadline(context, key, 'put', timeoutMs, async (signal) =>
			storeObject(
				context,
				key,
				{
					...headOf(type, forwarded),
					body: await fetchBody(write.body, signal),
				},
				signal,
			),
		);
		return;
	}
	// The very type `checkType` approved, and nothing else: `type` is not one
	// of the keys `passed` forwards, so no option can carry a second one in
	// beside it.
	await context.client.write(key, write.body, {
		...forwarded,
		...(type ? { type } : {}),
	});
}

/**
 * A streamed PUT: the declared `size` goes as `Content-Length` and the body
 * is counted as it is read, so nothing is held whole and a short or long
 * stream aborts the transfer. Always over `fetch`, with or without a
 * deadline, since Bun's own `write` neither takes a length nor honours a signal.
 *
 * `timeoutMs` is an **idle** deadline: it bounds each wait, for the source's
 * next chunk, for the service to take it, and for the service's answer after
 * the last byte, and starts over after each. A slow transfer that keeps
 * moving is never cut; a stall is `TIMEOUT`.
 */
async function putStream<P>(
	context: BucketContext<P>,
	key: string,
	source: StreamBody,
	size: number,
	type: string | undefined,
	forwarded: PutOptions,
	timeoutMs: number | undefined,
	where: string,
): Promise<void> {
	const controller = new AbortController();
	let timer: ReturnType<typeof setTimeout> | undefined;
	const watch = (waiting: boolean) => {
		clearTimeout(timer);
		timer =
			waiting && timeoutMs !== undefined
				? setTimeout(() => controller.abort(), timeoutMs)
				: undefined;
	};
	const counted: Counted = countedStream(source, size, key, where, watch);
	const head = headOf(type, forwarded);
	const request = {
		...head,
		body: counted.body,
		headers: { ...head.headers, 'Content-Length': String(size) },
	};
	try {
		// Waiting on the connection counts: `fetch` pulls nothing until it is up.
		watch(true);
		await storeObject(context, key, request, controller.signal);
	} catch (reason) {
		// The deadline first: aborting cancels the source, and a source that
		// is cancelled looks like one that ended short.
		if (!controller.signal.aborted) throw counted.failure() ?? reason;
		throw new S3Error(
			'TIMEOUT',
			key,
			`${where}: nothing moved in ${timeoutMs}ms`,
		);
	} finally {
		watch(false);
	}
}

/**
 * What a PUT under a deadline sends: `acl` and `storageClass` signed into
 * the URL (Bun signs both into the query), and the rest as plain headers —
 * measured on SeaweedFS 4.47, a presigned PUT stores an unsigned
 * `Content-Type`, `Content-Disposition` and `Content-Encoding`. Never given
 * to `presign`, which would write the type and disposition as GET response
 * overrides. A type is always named: `fetch` would otherwise guess one from a
 * string or a `Blob`, where Bun's own `write` stores `application/octet-stream`.
 * The body is added by the caller: read inside the deadline when it has to be.
 */
function headOf(
	type: string | undefined,
	options: PutOptions,
): Required<Pick<PutRequest, 'headers' | 'signed'>> {
	// Bun's own rule for the type it stores, measured on Bun 1.5: the type as
	// `Bun.file` normalises it (lower case, `;charset=utf-8` on a text type).
	// A `Blob` stopped adding the charset in Bun 1.5, so it no longer matches.
	const headers: Record<string, string> = {
		'Content-Type': Bun.file('/dev/null', {
			type: type ?? 'application/octet-stream',
		}).type,
	};
	if (options.contentDisposition) {
		headers['Content-Disposition'] = options.contentDisposition;
	}
	if (options.contentEncoding) {
		headers['Content-Encoding'] = options.contentEncoding;
	}
	const signed: NonNullable<PutRequest['signed']> = {};
	if (options.acl) signed.acl = options.acl;
	if (options.storageClass) signed.storageClass = options.storageClass;
	return { headers, signed };
}

/**
 * The options this package forwards, and only those.
 *
 * `PutOptions` refuses the rest at compile time, and that is not enough:
 * measured, spreading the caller's object straight through let a `bucket`
 * key **redirect the write to another bucket** — the object was stored
 * somewhere the definition never described, and the call reported success.
 * Options that arrive from outside a handler are not typed, so the list is
 * applied at run time as well. A key that is not here is dropped, never sent.
 */
type Forwardable = Exclude<keyof PutOptions, 'type'>;

const PASSED = [
	'acl',
	'storageClass',
	'contentDisposition',
	'contentEncoding',
] as const satisfies readonly Forwardable[];

/**
 * `satisfies` proves every key listed is real; it proves nothing about one
 * that is **missing**. Widen `PutOptions` and forget to list the new key
 * here, and the type would advertise an option the run time silently drops —
 * which is the failure this allowlist exists to prevent, in the other
 * direction. This line is what fails the build instead.
 */
type Unforwarded = Exclude<Forwardable, (typeof PASSED)[number]>;
const _nothingForgotten: [Unforwarded] extends [never] ? true : Unforwarded =
	true;
void _nothingForgotten;

function passed(key: string, options: PutOptions, where: string): PutOptions {
	const forwarded: Record<string, unknown> = {};
	for (const name of PASSED) {
		const value = options[name];
		if (value === undefined) continue;
		checkOption(key, name, value, where);
		forwarded[name] = value;
	}
	return forwarded as PutOptions;
}

/** Removes it. S3 does not say whether anything was there, and nor does this. */
export async function deleteObject<P>(
	context: BucketContext<P>,
	params: P,
	options?: CallOptions,
): Promise<void> {
	const key = keyOf(context, params);
	const timeoutMs = deadlineOf(context, key, 'delete', options);
	if (timeoutMs === undefined) {
		await context.client.delete(key);
		return;
	}
	await withDeadline(context, key, 'delete', timeoutMs, (signal) =>
		removeObject(context, key, signal),
	);
}

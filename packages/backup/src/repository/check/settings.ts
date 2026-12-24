import { type Answer, type Ask, succeeded } from './ask';
import type { S3DefaultRetention, S3Versioning } from './types';

export async function versioningOf(ask: Ask): Promise<S3Versioning> {
	const answer = await ask('GET', '', { versioning: '' });
	if (answer.status === 403) return 'not-allowed';
	if (
		!succeeded(answer) ||
		!/<VersioningConfiguration[\s/>]/.test(answer.text)
	) {
		return 'failed';
	}
	return /<Status>Enabled<\/Status>/.test(answer.text) ? 'on' : 'off';
}

export async function retentionOf(ask: Ask): Promise<S3DefaultRetention> {
	return readRetention(await ask('GET', '', { 'object-lock': '' }));
}

function readRetention(answer: Answer): S3DefaultRetention {
	if (answer.status === 403) return { state: 'not-allowed' };
	if (answer.code === 'ObjectLockConfigurationNotFoundError') {
		return { state: 'off' };
	}
	const { text } = answer;
	if (!succeeded(answer) || !/<ObjectLockConfiguration[\s/>]/.test(text)) {
		return { state: 'failed' };
	}
	if (!/<DefaultRetention>/.test(text)) return { state: 'off' };
	const mode = /<Mode>(GOVERNANCE|COMPLIANCE)<\/Mode>/.exec(text)?.[1];
	const found = /<(Days|Years)>([1-9]\d*)<\/\1>/.exec(text);
	if (!mode || !found) return { state: 'failed' };
	return {
		state: 'on',
		mode: mode === 'COMPLIANCE' ? 'compliance' : 'governance',
		duration: {
			unit: found[1] === 'Days' ? 'days' : 'years',
			count: Number(found[2]),
		},
	};
}

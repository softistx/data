import { describe, expect, test } from 'bun:test';
import { createTextCollector } from './text-collector';

describe('createTextCollector', () => {
	test('holds white space until something visible follows', () => {
		const collector = createTextCollector(100);
		collector.add('  ');
		collector.breakPage();
		expect(collector.text()).toBe('');
		collector.add('a\0b\fc');
		collector.add('\n');
		expect(collector.text()).toBe('  \fa b c');
		expect(collector.cut).toBe(false);
	});

	test('takes nothing more after a cut', () => {
		const collector = createTextCollector(3);
		collector.add('ab€');
		collector.add('c');
		expect(collector.text()).toBe('ab');
		expect([collector.full, collector.cut]).toEqual([true, true]);
	});

	test('a lone surrogate becomes U+FFFD, within the budget', () => {
		const collector = createTextCollector(3);
		collector.add('\uD800');
		expect(collector.text()).toBe('�');
		expect(collector.cut).toBe(false);
	});
});

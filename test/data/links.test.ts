import { describe, expect, it } from 'vitest';
import { relinked } from '../../src/data/links';

describe('relinked', () => {
	it('PayPay → PayPay 2 in plain, path and alias links', () => {
		expect(relinked('[[PayPay]]', 'PayPay', 'PayPay 2')).toBe('[[PayPay 2]]');
		expect(relinked('[[Tane/wallets/PayPay]]', 'PayPay', 'PayPay 2')).toBe('[[PayPay 2]]');
		expect(relinked('[[PayPay|Pay]]', 'PayPay', 'PayPay 2')).toBe('[[PayPay 2|Pay]]');
	});

	it('lists change item by item; other values stay as they are', () => {
		expect(relinked(['[[PayPay]]', '[[Yucho]]'], 'PayPay', 'X')).toEqual(['[[X]]', '[[Yucho]]']);
		expect(relinked('[[PayPay card]]', 'PayPay', 'X')).toBe('[[PayPay card]]');
		expect(relinked(1280, 'PayPay', 'X')).toBe(1280);
	});
});
